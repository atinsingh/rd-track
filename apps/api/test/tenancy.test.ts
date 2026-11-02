import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createPool, withTx } from '../src/db/pool';
import { NO_SCOPE, currentScope, withScope, withSystemScope } from '../src/db/tenant-scope';
import { GLOBAL_TABLES } from '../src/db/family-table-lint';
import { metrics } from '../src/lib/metrics';
import { enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { TEST_APP_DB, TEST_PLATFORM_DB, TEST_SYSTEM_DB, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-101a: fail-closed tenant scope (ADR-0014). A request starts in NO_SCOPE, which sees no
 * family's rows; '*' matches everything only for the worker's `rd_system` role.
 */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 1 }] });
  await enrollDevice(env.deps, { id: a.children[0]!.id });
  await enrollDevice(env.deps, { id: b.children[0]!.id });
});
afterAll(() => env.close());

/** Every table that holds a family's rows: those with an organization_id (and organizations). */
async function familyTables(): Promise<string[]> {
  const r = await env.sys.query<{ table_name: string }>(
    `SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE'
     ORDER BY 1`,
  );
  // Global tables hold no family's rows (data_access_log: rd_app may not even read it, OK-103).
  const global = new Set(GLOBAL_TABLES.map((g) => g.name));
  return ['organizations', ...r.rows.map((x) => x.table_name).filter((t) => !global.has(t))];
}

async function rawCount(url: string, table: string, scope: string | null): Promise<number> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    if (scope !== null) await c.query(`SELECT set_config('rd.org_id', $1, true)`, [scope]);
    const r = await c.query(`SELECT count(*)::int AS n FROM ${c.escapeIdentifier(table)}`);
    await c.query('ROLLBACK');
    return r.rows[0].n;
  } finally {
    await c.end();
  }
}

describe('OK-101a fail-closed tenant scope', () => {
  it('AC1: outside any scope, and in NO_SCOPE, every family table returns 0 rows', async () => {
    expect(currentScope()).toBe(NO_SCOPE);
    const tables = await familyTables();
    expect(tables).toEqual(expect.arrayContaining(['organizations', 'users', 'child_profiles', 'devices', 'family_rules', 'audit_logs']));
    for (const t of tables) {
      const unscoped = await env.deps.pool.query(`SELECT count(*)::int AS n FROM ${t}`);
      expect(unscoped.rows[0].n, `${t} with no scope`).toBe(0);
      const none = await withScope(NO_SCOPE, () => env.deps.pool.query(`SELECT count(*)::int AS n FROM ${t}`));
      expect(none.rows[0].n, `${t} in NO_SCOPE`).toBe(0);
      expect(await rawCount(TEST_APP_DB, t, null), `${t} as rd_app with no setting`).toBe(0);
    }
    // The fixtures did write rows: the system scope sees both families.
    const orgs = await env.sys.query(`SELECT count(*)::int AS n FROM organizations WHERE id = ANY($1)`, [[a.orgId, b.orgId]]);
    expect(orgs.rows[0]!.n).toBe(2);
  });

  it('AC1: a request with no user or device auth runs in NO_SCOPE and sees no family rows', async () => {
    const app = await buildApp(env.deps);
    let seen: { scope: string; users: number } | null = null;
    app.get('/test/no-auth-probe', { config: { auth: 'public', audience: 'public' } }, async () => {
      const r = await env.deps.pool.query(`SELECT count(*)::int AS n FROM users`);
      seen = { scope: currentScope(), users: (r.rows[0] as { n: number }).n };
      return { ok: true };
    });
    expect((await app.inject({ method: 'GET', url: '/test/no-auth-probe' })).statusCode).toBe(200);
    expect(seen).toEqual({ scope: NO_SCOPE, users: 0 });
    await app.close();
  });

  it("AC2: '*' matches 0 rows for rd_app and rd_platform, and every row for rd_system", async () => {
    for (const t of ['users', 'child_profiles', 'devices', 'organizations']) {
      expect(await rawCount(TEST_APP_DB, t, '*'), `rd_app ${t}`).toBe(0);
      expect(await rawCount(TEST_PLATFORM_DB, t, '*'), `rd_platform ${t}`).toBe(0);
      expect(await rawCount(TEST_SYSTEM_DB, t, '*'), `rd_system ${t}`).toBeGreaterThan(0);
    }
  });

  it("AC2: code can't enter '*' with withScope; withSystemScope sees all rows and is counted by reason", async () => {
    expect(() => withScope('*', async () => 1)).toThrow(/withSystemScope/);
    const before = metrics.get('system_scope_entries_total', { reason: 'test.fixture' });
    const n = await withSystemScope('test.fixture', async () => (await env.deps.pool.query(`SELECT count(DISTINCT organization_id)::int AS n FROM users WHERE organization_id = ANY($1)`, [[a.orgId, b.orgId]])).rows[0].n);
    expect(n).toBe(2);
    expect(metrics.get('system_scope_entries_total', { reason: 'test.fixture' })).toBe(before + 1);
  });

  it('AC2: an API pool without the rd_system connection refuses the system scope', async () => {
    const appOnly = createPool({ app: TEST_APP_DB });
    try {
      await expect(withSystemScope('test.fixture', () => appOnly.query('SELECT 1'))).rejects.toThrow(/rd_system/);
    } finally {
      await appOnly.end();
    }
  });

  it("AC4: a pooled connection that served one family's scope carries nothing to the next unit of work", async () => {
    const one = createPool({ app: TEST_APP_DB, max: 1 });
    try {
      const mine = await withScope(a.orgId, () => one.query(`SELECT count(*)::int AS n FROM users`));
      expect(mine.rows[0].n).toBeGreaterThan(0);
      await withScope(a.orgId, () => withTx(one, (tx) => tx.query('SELECT 1')));
      // Same physical connection (max 1), no scope now.
      const next = await one.query(`SELECT count(*)::int AS n FROM users`);
      expect(next.rows[0].n).toBe(0);
      const setting = await one.query(`SELECT coalesce(current_setting('rd.org_id', true), '') AS s`);
      expect(['', NO_SCOPE]).toContain(setting.rows[0].s);
    } finally {
      await one.end();
    }
  });

  it("AC4: after Ana's request, an unauthenticated request on the same connection sees 0 family rows", async () => {
    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    expect((await ana.get('/v1/me')).status).toBe(200);
    const app = await buildApp(env.deps);
    let users = -1;
    app.get('/test/after-ana', { config: { auth: 'public', audience: 'public' } }, async () => {
      users = (await env.deps.pool.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n;
      return {};
    });
    await app.inject({ method: 'GET', url: '/test/after-ana' });
    expect(users).toBe(0);
    await app.close();
  });

  it('AC5: a scope violation answers with the error envelope only: no stack, no row content', async () => {
    const app = await buildApp(env.deps);
    app.get('/test/violation', { config: { auth: 'public', audience: 'public' } }, async () => {
      // A write with no verified scope: RLS WITH CHECK refuses it.
      await env.deps.pool.query(`INSERT INTO teams (organization_id, name) VALUES ($1, 'Maya secret team')`, [a.orgId]);
      return {};
    });
    const res = await app.inject({ method: 'GET', url: '/test/violation' });
    expect(res.statusCode).toBe(500);
    const body = JSON.parse(res.body);
    expect(Object.keys(body)).toEqual(['error']);
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message', 'request_id']);
    expect(res.body).not.toMatch(/row-level|Maya|teams|stack|at \w+ \(/);
    await app.close();

    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    const other = await ana.get(`/v1/family/children/${b.children[0]!.id}`);
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('not_found');
    expect(JSON.stringify(other.body)).not.toContain(b.children[0]!.id);
    expect(JSON.stringify(other.body)).not.toContain('Bo');
  });
});

describe('OK-101a fixture factory', () => {
  it('AC6: makeFamily gives parents who can sign in and children with jurisdiction and birth month', async () => {
    expect(a.parents.map((p) => p.displayName)).toEqual(['Ana', 'Marc']);
    const marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
    const kids = await marc.get('/v1/family/children');
    expect(kids.status).toBe(200);
    expect(kids.body.items.map((c: { id: string }) => c.id)).toEqual([a.children[0]!.id]);
    expect(a.children[0]).toMatchObject({ displayName: 'Maya', jurisdiction: 'CA-QC', birthYear: 2014, birthMonth: 5 });
  });

  it('AC6: enrollDevice makes an active device credential and a key pair, without the link flow', async () => {
    const d = await enrollDevice(env.deps, { id: a.children[0]!.id });
    expect(d.orgId).toBe(a.orgId);
    expect(d.deviceKey.publicKey.asymmetricKeyType).toBe('ed25519');
    const res = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: `Device ${d.credential}` } });
    expect(res.statusCode).toBe(200);
  });

  it('AC6: both refuse to run when NODE_ENV=production', async () => {
    const was = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(makeFamily(env.deps, {})).rejects.toThrow(/production/);
      await expect(enrollDevice(env.deps, { id: a.children[0]!.id })).rejects.toThrow(/production/);
    } finally {
      process.env.NODE_ENV = was;
    }
  });
});
