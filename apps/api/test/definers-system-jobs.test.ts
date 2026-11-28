import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFINER_ALLOWLIST } from '../src/db/definer-allowlist';
import { NO_SCOPE, currentScope, withSystemScope } from '../src/db/tenant-scope';
import { enqueue } from '../src/jobs/queue';
import { SYSTEM_JOBS, SYSTEM_SCOPE_REASONS, forEachOrganization, lintSystemScopeUse } from '../src/jobs/system-jobs';
import { runBillingLifecycle } from '../src/modules/billing/service';
import { metrics } from '../src/lib/metrics';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_APP_DB, testEnv, type TestEnv } from './helpers';

/** OK-101b: the few database paths that cross families are listed, owned and tested. */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'The Alpha family' });
  b = await makeFamily(env.deps, { name: 'The Beta family' });
});
afterAll(() => env.close());

describe('OK-101b definer allow-list', () => {
  it('AC1: the SECURITY DEFINER functions in pg_proc are exactly the allow-list', async () => {
    const r = await env.sys.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef ORDER BY 1`,
    );
    expect(r.rows.map((x) => x.proname).sort()).toEqual(DEFINER_ALLOWLIST.map((d) => d.name).sort());
    // The seven lookups of ADR-0014 / RC-5, and the audit purge, are all on it.
    expect(DEFINER_ALLOWLIST.map((d) => d.name)).toEqual(
      expect.arrayContaining(['rd_auth_device', 'rd_auth_session', 'rd_login_lookup', 'rd_email_exists', 'rd_link_request', 'rd_stripe_org', 'rd_uninstall_nonce', 'rd_audit_purge']),
    );
    for (const d of DEFINER_ALLOWLIST) expect(d.owner, d.name).toMatch(/^(ADR-0014|ADR-0019|OK-\d+)/);
  });

  it('AC2: every definer function is owned by rd_system and pins search_path', async () => {
    const r = await env.sys.query<{ proname: string; owner: string; config: string[] | null }>(
      `SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.proconfig AS config
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosecdef`,
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const f of r.rows) {
      expect(f.owner, f.proname).toBe('rd_system');
      expect((f.config ?? []).some((c) => /^search_path=pg_catalog, ?public$/.test(c)), `${f.proname} ${f.config}`).toBe(true);
    }
  });

  it('rd_audit_purge deletes only audit rows older than a year; every other path stays append-only', async () => {
    await env.sys.query(
      `INSERT INTO audit_logs (organization_id, actor_type, action, result, created_at) VALUES ($1, 'system', 'old.thing', 'success', now() - interval '400 days'),
       ($1, 'system', 'recent.thing', 'success', now() - interval '10 days')`,
      [a.orgId],
    );
    // Setting the flag yourself is not enough: only rd_system may purge.
    const c = new pg.Client({ connectionString: TEST_APP_DB });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('rd.org_id', $1, true), set_config('rd.allow_audit_purge', 'on', true)`, [a.orgId]);
      await expect(c.query(`DELETE FROM audit_logs WHERE action = 'old.thing'`)).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
    const n = await env.sys.query<{ n: number }>(`SELECT rd_audit_purge() AS n`);
    expect(n.rows[0]!.n).toBeGreaterThanOrEqual(1);
    const left = await env.sys.query(`SELECT action FROM audit_logs WHERE organization_id = $1 AND action IN ('old.thing', 'recent.thing')`, [a.orgId]);
    expect(left.rows.map((x) => x.action)).toEqual(['recent.thing']);
  });
});

describe('OK-101b system-jobs registry', () => {
  it('AC3: an org-less job that is not a registered system job fails, logged, and touches no rows', async () => {
    const before = metrics.get('unregistered_system_job_total', { kind: 'export.generate' });
    const exportsBefore = (await env.sys.query(`SELECT count(*)::int AS n FROM export_jobs`)).rows[0].n;
    const id = await withSystemScope('test.fixture', () => enqueue(env.deps.pool, 'export.generate', { export_id: '00000000-0000-4000-8000-000000000000' }));
    await env.drain();
    const job = (await env.sys.query(`SELECT status, last_error FROM jobs WHERE id = $1`, [id])).rows[0];
    expect(job.last_error).toMatch(/not a registered system job/);
    expect(metrics.get('unregistered_system_job_total', { kind: 'export.generate' })).toBe(before + 1);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM export_jobs`)).rows[0].n).toBe(exportsBefore);
  });

  it('AC3: the registry names its jobs, each with an owner', () => {
    for (const k of ['retention.run', 'billing.lifecycle', 'audit.purge', 'organizations.purge']) expect(SYSTEM_JOBS).toHaveProperty(k);
    for (const [k, v] of Object.entries(SYSTEM_JOBS)) expect(v.owner, k).toBeTruthy();
  });

  it('AC4: a registry job selects org ids in the system scope and processes each family in its own scope', async () => {
    const seen: { org: string; scope: string; users: string[]; crossWrite: string }[] = [];
    await forEachOrganization(env.deps.pool, 'billing.lifecycle', `SELECT id AS organization_id FROM organizations WHERE id = ANY($1) ORDER BY name`, [[a.orgId, b.orgId]], async (orgId) => {
      const users = (await env.deps.pool.query<{ organization_id: string }>(`SELECT DISTINCT organization_id FROM users`)).rows.map((r) => r.organization_id);
      const other = orgId === a.orgId ? b.orgId : a.orgId;
      const crossWrite = await env.deps.pool
        .query(`INSERT INTO teams (organization_id, name) VALUES ($1, 'cross')`, [other])
        .then(() => 'written', (e: Error) => (/row-level security/.test(e.message) ? 'refused' : e.message));
      seen.push({ org: orgId, scope: currentScope(), users, crossWrite });
    });
    expect(seen).toEqual([
      { org: a.orgId, scope: a.orgId, users: [a.orgId], crossWrite: 'refused' },
      { org: b.orgId, scope: b.orgId, users: [b.orgId], crossWrite: 'refused' },
    ]);
    expect(currentScope()).toBe(NO_SCOPE);
  });

  it('AC4: billing.lifecycle across two families writes each family only its own events', async () => {
    await env.sys.query(`UPDATE subscriptions SET status = 'past_due', plan = 'family' WHERE organization_id = ANY($1)`, [[a.orgId, b.orgId]]);
    await runBillingLifecycle(env.deps);
    const ev = await env.sys.query<{ organization_id: string; n: number }>(
      `SELECT organization_id, count(*)::int AS n FROM domain_events WHERE type = 'billing.payment_failed' AND organization_id = ANY($1) GROUP BY 1`,
      [[a.orgId, b.orgId]],
    );
    expect(Object.fromEntries(ev.rows.map((r) => [r.organization_id, r.n]))).toEqual({ [a.orgId]: 1, [b.orgId]: 1 });
  });

  it('withSystemScope refuses a reason that is not registered, and the test reason in production', async () => {
    expect(SYSTEM_SCOPE_REASONS).toHaveProperty('test.fixture');
    expect(() => withSystemScope('made.up', async () => 1)).toThrow(/not a registered system-scope reason/);
    const was = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => withSystemScope('test.fixture', async () => 1)).toThrow(/production/);
    } finally {
      process.env.NODE_ENV = was;
    }
  });
});

describe('OK-101b AC5: lint — withSystemScope only where a registered reason allows it', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
    });
  }

  it('passes on the source tree', () => {
    const root = join(__dirname, '../src');
    const problems = sources(root).flatMap((file) => lintSystemScopeUse(file.slice(root.length + 1), readFileSync(file, 'utf8')));
    expect(problems).toEqual([]);
  });

  it('fails a call with an unregistered reason, a call from a file the reason does not allow, and a computed reason', () => {
    expect(lintSystemScopeUse('modules/family/service.ts', `await withSystemScope('made.up', () => x)`)).toEqual([
      expect.stringMatching(/modules\/family\/service.ts:1: 'made.up' is not a registered/),
    ]);
    expect(lintSystemScopeUse('modules/family/service.ts', `withSystemScope('retention.run', f)`)).toEqual([
      expect.stringMatching(/'retention.run' is not allowed in modules\/family\/service.ts/),
    ]);
    expect(lintSystemScopeUse('modules/family/service.ts', `withSystemScope(reason, f)`)).toEqual([expect.stringMatching(/literal/)]);
    expect(lintSystemScopeUse('modules/retention/service.ts', `withSystemScope('retention.run', f)`)).toEqual([]);
  });
});
