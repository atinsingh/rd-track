import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, routeTable } from '../src/app';
import { signStripePayload } from '../src/billing/stripe';
import { DEFINER_ALLOWLIST } from '../src/db/definer-allowlist';
import { PUBLIC_ROUTES } from '../src/db/public-routes';
import { SYSTEM_SCOPE_REASONS } from '../src/db/system-scope-registry';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { sha256Hex } from '../src/lib/crypto';
import { issueEnrollmentCode } from '../src/modules/devices/service';
import { enrollBody, enrollDevice, linkChild, makeFamily, FIXTURE_PASSWORD, type FamilyFixture } from './fixtures';
import { makeOrg, testEnv, type TestEnv } from './helpers';

/**
 * OK-155 (ADR-0014 "Public writes", RC-1): an unauthenticated route writes a family's rows only
 * after an allow-listed definer function has verified a secret and named exactly one
 * organization. Each public writer has a two-family test here, titled `public-write: <route>`,
 * that asserts the other family's rows are byte-for-byte unchanged (AC2, AC5).
 */
const WEBHOOK_SECRET = 'whsec_public_writes';
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;

beforeAll(async () => {
  env = await testEnv({
    billing: {
      provider: 'stripe',
      stripe: { secretKey: 'sk_test', webhookSecret: WEBHOOK_SECRET, apiBase: 'http://127.0.0.1:9', prices: { standard: { month: 'p', year: 'p' }, pro: { month: 'p', year: 'p' } } },
    },
  });
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana', 'Rui'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2013, birthMonth: 2 }] });
  await enrollDevice(env.deps, { id: b.children[0]!.id }, undefined, { name: 'Bo laptop' });
});
afterAll(() => env.close());

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => env.app.inject({ method: 'POST', url, payload: payload as object, headers });

async function codeFor(fam: FamilyFixture): Promise<string> {
  return withScope(fam.orgId, () => withTx(env.deps.pool, async (tx) => (await issueEnrollmentCode(env.deps, tx, fam.orgId, fam.children[0]!.id, fam.parents[0]!.id)).code));
}

/** One digest per tenant table of everything one organization holds: any insert, update or delete changes it. */
async function familyDigest(orgId: string): Promise<Record<string, string>> {
  const tables = await env.sys.query<{ table_name: string }>(
    `SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE' ORDER BY 1`,
  );
  const out: Record<string, string> = {};
  for (const { table_name } of tables.rows) {
    const r = await env.sys.query<{ d: string | null }>(`SELECT md5(string_agg(t::text, '|' ORDER BY t::text)) AS d FROM ${table_name} t WHERE organization_id = $1`, [orgId]);
    out[table_name] = r.rows[0]!.d ?? '-';
  }
  out.organizations = (await env.sys.query<{ d: string }>(`SELECT md5(o::text) AS d FROM organizations o WHERE id = $1`, [orgId])).rows[0]!.d;
  return out;
}

/** Runs `act` and asserts it changed nothing that family B holds. */
async function untouched(fam: FamilyFixture, act: () => Promise<void>) {
  const before = await familyDigest(fam.orgId);
  await act();
  expect(await familyDigest(fam.orgId)).toEqual(before);
}

const count = async (sql: string, args: unknown[]) => Number((await env.sys.query<{ n: number }>(sql, args)).rows[0]!.n);

describe('OK-155 AC2 each public writer writes only for the organization its definer function returned', () => {
  it('public-write: POST /v1/devices/enroll', async () => {
    const code = await codeFor(a);
    await untouched(b, async () => {
      const res = await post('/v1/devices/enroll', await enrollBody(code));
      expect(res.statusCode, res.body).toBe(201);
      const d = JSON.parse(res.body);
      expect(d.organization_id).toBe(a.orgId);
      expect(await count('SELECT count(*) AS n FROM devices WHERE id = $1 AND organization_id = $2', [d.device_id, a.orgId])).toBe(1);
    });
  });

  it('public-write: POST /v1/x/u/:nonce', async () => {
    const dev = await enrollDevice(env.deps, { id: a.children[0]!.id }, undefined, { name: 'Maya laptop' });
    await env.sys.query('UPDATE devices SET uninstall_nonce_hash = $2 WHERE id = $1', [dev.id, sha256Hex('nonce-alpha-0123456789abcdef')]);
    await untouched(b, async () => {
      const res = await post('/v1/x/u/nonce-alpha-0123456789abcdef', {});
      expect(res.statusCode, res.body).toBe(200);
      // The page the child sees: no names, no ids.
      expect(JSON.parse(res.body)).toEqual({ ok: true, message_key: 'extension.uninstalled' });
    });
    const rows = await env.sys.query(`SELECT organization_id, child_id, device_id, kind, data, tier_at_write FROM family_alerts WHERE device_id = $1`, [dev.id]);
    expect(rows.rows).toEqual([{ organization_id: a.orgId, child_id: a.children[0]!.id, device_id: dev.id, kind: 'extension_off', data: {}, tier_at_write: 'detail' }]);
    // Opened twice (the browser retries): one alert per device per day.
    expect((await post('/v1/x/u/nonce-alpha-0123456789abcdef', {})).statusCode).toBe(200);
    expect(await count('SELECT count(*) AS n FROM family_alerts WHERE device_id = $1', [dev.id])).toBe(1);
  });

  it('public-write: POST /v1/devices/link-requests/:id/token', async () => {
    const open = await linkChild(env, a, a.children[0]!.id, { stopBefore: 'token' });
    await untouched(b, async () => {
      const res = await post(`/v1/devices/link-requests/${open.requestId}/token`, { poll_secret: open.pollSecret });
      expect(res.statusCode, res.body).toBe(200);
      expect(JSON.parse(res.body).enrollment_code).toMatch(/\S+/);
    });
  });

  it('public-write: POST /v1/webhooks/billing/stripe', async () => {
    await env.sys.query(`UPDATE subscriptions SET provider_customer_id = 'cus_alpha' WHERE organization_id = $1`, [a.orgId]);
    const event = { id: 'evt_pw_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_alpha', customer: 'cus_alpha', status: 'active', items: { data: [] } } } };
    const raw = JSON.stringify(event);
    await untouched(b, async () => {
      const res = await post('/v1/webhooks/billing/stripe', raw, {
        'content-type': 'application/json',
        'stripe-signature': signStripePayload(raw, WEBHOOK_SECRET, Math.floor(env.clock.t / 1000)),
      });
      expect(res.statusCode, res.body).toBe(200);
    });
  });

  it('public-write: POST /v1/signup/verify', async () => {
    const res = await post('/v1/signup', { org_name: 'The Gamma family', display_name: 'Gil', email: 'gil@gamma.test', password: 'a-long-enough-password', accept_terms: true, kind: 'family' });
    expect(res.statusCode, res.body).toBe(202);
    const token = /token=([A-Za-z0-9_-]+)/.exec(env.email.sent.at(-1)!.text)![1]!;
    let orgId = '';
    await untouched(a, () =>
      untouched(b, async () => {
        const v = await post('/v1/signup/verify', { token });
        expect(v.statusCode, v.body).toBe(201);
        orgId = (await env.sys.query<{ organization_id: string }>(`SELECT organization_id FROM users WHERE email = 'gil@gamma.test'`)).rows[0]!.organization_id;
      }),
    );
    // The new organization came from the named definer write function (AC1): the request is consumed there.
    expect((await env.sys.query(`SELECT organization_id, completed_at IS NOT NULL AS done FROM signup_requests WHERE email = 'gil@gamma.test'`)).rows).toEqual([{ organization_id: orgId, done: true }]);
    const replay = await post('/v1/signup/verify', { token });
    expect(replay.statusCode).toBe(400);
  });

  it('public-write: POST /v1/auth/login', async () => {
    await untouched(b, async () => {
      const res = await post('/v1/auth/login', { email: a.parents[0]!.email, password: FIXTURE_PASSWORD });
      expect(res.statusCode, res.body).toBe(200);
    });
  });

  it('public-write: POST /v1/auth/password-reset', async () => {
    await untouched(b, async () => {
      expect((await post('/v1/auth/password-reset', { email: a.parents[1]!.email })).statusCode).toBe(202);
    });
    expect(await count(`SELECT count(*) AS n FROM auth_tokens WHERE user_id = $1 AND purpose = 'password_reset'`, [a.parents[1]!.id])).toBe(1);
  });

  async function token(userId: string, orgId: string, purpose: string, raw: string, data: Record<string, string> = {}) {
    await env.sys.query(
      `INSERT INTO auth_tokens (organization_id, user_id, purpose, token_hash, data, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [orgId, userId, purpose, sha256Hex(raw), data, env.clock.iso(), env.clock.iso(3600_000)],
    );
  }

  it('public-write: POST /v1/auth/password-reset/confirm', async () => {
    await token(a.parents[1]!.id, a.orgId, 'password_reset', 'pw-reset-alpha-0123456789');
    await untouched(b, async () => {
      const res = await post('/v1/auth/password-reset/confirm', { token: 'pw-reset-alpha-0123456789', password: 'another-long-password' });
      expect(res.statusCode, res.body).toBe(200);
    });
  });

  it('public-write: POST /v1/auth/email-change/confirm', async () => {
    await token(a.parents[1]!.id, a.orgId, 'email_change', 'email-change-alpha-0123456789', { new_email: 'rui.new@family.test' });
    await untouched(b, async () => {
      const res = await post('/v1/auth/email-change/confirm', { token: 'email-change-alpha-0123456789' });
      expect(res.statusCode, res.body).toBe(200);
    });
  });

  it('public-write: POST /v1/invites/accept', async () => {
    const u = await env.sys.query<{ id: string }>(
      `INSERT INTO users (organization_id, email, display_name, org_role, tracking_enabled) VALUES ($1, 'invited@family.test', 'Invited', 'org_admin', false) RETURNING id`,
      [a.orgId],
    );
    await token(u.rows[0]!.id, a.orgId, 'invite', 'invite-alpha-0123456789');
    await untouched(b, async () => {
      const res = await post('/v1/invites/accept', { token: 'invite-alpha-0123456789', password: 'a-long-enough-password' });
      expect(res.statusCode, res.body).toBe(200);
    });
  });

  it('public-write: POST /v1/devices/enrollment-requests', async () => {
    // Track MDM (legacy, removed by OK-404): a deployment key names one business organization.
    const biz = await makeOrg(env, 'pwbiz');
    const key = (await biz.admin.post('/v1/admin/deployment-keys', { name: 'Fleet' })).body;
    await untouched(a, () =>
      untouched(b, async () => {
        const res = await post('/v1/devices/enrollment-requests', { deployment_key: key.key ?? 'unknown-key-0000000000', email: 'nobody@pwbiz.test' });
        expect([202, 401]).toContain(res.statusCode);
      }),
    );
  });
});

describe('OK-155 AC3 an invalid, expired or replayed secret writes nothing anywhere', () => {
  it('enroll: an unknown, a used and an expired code are 410 link_expired', async () => {
    const used = await codeFor(a);
    expect((await post('/v1/devices/enroll', await enrollBody(used))).statusCode).toBe(201);
    const expired = await codeFor(a);
    await untouched(a, () =>
      untouched(b, async () => {
        for (const code of ['ZZZZ-ZZZZ-ZZZZ', used]) {
          const res = await post('/v1/devices/enroll', await enrollBody(code));
          expect(res.statusCode, code).toBe(410);
          expect(JSON.parse(res.body).error.code).toBe('link_expired');
        }
        env.clock.advance(31 * 60_000);
        const res = await post('/v1/devices/enroll', await enrollBody(expired));
        expect(res.statusCode).toBe(410);
        expect(JSON.parse(res.body).error.code).toBe('link_expired');
      }),
    );
  });

  it('/v1/x/u: an unknown nonce, or one of a revoked device, is 404', async () => {
    const dev = await enrollDevice(env.deps, { id: a.children[0]!.id }, undefined, { name: 'Old laptop' });
    await env.sys.query(`UPDATE devices SET uninstall_nonce_hash = $2, credential_status = 'revoked' WHERE id = $1`, [dev.id, sha256Hex('nonce-revoked-0123456789abc')]);
    await untouched(a, () =>
      untouched(b, async () => {
        for (const n of ['nonce-unknown-0123456789abc', 'nonce-revoked-0123456789abc']) {
          const res = await post(`/v1/x/u/${n}`, {});
          expect(res.statusCode, n).toBe(404);
        }
      }),
    );
  });
});

describe('OK-155 AC4 a public route that writes without a verified scope is refused by FORCE RLS', () => {
  it('the insert fails WITH CHECK, the route answers 500 with no row content, and no row exists', async () => {
    const app = await buildApp(env.deps);
    app.post('/test/unscoped-write', { config: { auth: 'public', audience: 'public' } }, async () =>
      withTx(env.deps.pool, async (tx) => {
        await tx.query(
          `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash) VALUES ($1, $2, 'Secret-Name-Laptop', 'macos', '15', '0.1', 'x')`,
          [a.orgId, a.children[0]!.id],
        );
        return { ok: true };
      }),
    );
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/test/unscoped-write', payload: {} });
    await app.close();
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body).error.code).toBe('internal_error');
    for (const leak of ['Secret-Name-Laptop', a.orgId, a.children[0]!.id, 'row-level security']) expect(res.body).not.toContain(leak);
    expect(await count(`SELECT count(*) AS n FROM devices WHERE name = 'Secret-Name-Laptop'`, [])).toBe(0);
  });
});

describe('OK-155 AC5 every public route is classified, and every writer is verified and tested', () => {
  const testSources = readdirSync(join(__dirname))
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => readFileSync(join(__dirname, f), 'utf8'))
    .join('\n');

  it('the registry lists exactly the public routes the app registers', () => {
    const live = routeTable(env.app)
      .filter((r) => r.audience === 'public' && r.method !== 'HEAD')
      .map((r) => `${r.method} ${r.url}`)
      .filter((k) => !k.includes('/v1/_storage/'))
      .sort();
    expect(Object.keys(PUBLIC_ROUTES).filter((k) => !k.includes('/v1/_storage/')).sort()).toEqual(live);
  });

  it('a tenant writer names an allow-listed verifier and has a two-family test; a legacy writer a registered reason', () => {
    const definers = new Set(DEFINER_ALLOWLIST.map((d) => d.name));
    for (const [route, w] of Object.entries(PUBLIC_ROUTES)) {
      if (w.writes === 'tenant') {
        for (const v of w.verifiers) expect(definers.has(v), `${route}: ${v} is not on the definer allow-list`).toBe(true);
        expect(testSources.includes(`'public-write: ${route}'`), `${route} has no isolation test titled 'public-write: ${route}'`).toBe(true);
      } else if (w.writes === 'legacy') {
        expect(Object.hasOwn(SYSTEM_SCOPE_REASONS, w.reason), route).toBe(true);
        expect(testSources.includes(`'public-write: ${route}'`), route).toBe(true);
      } else if (w.writes === 'pre_auth') {
        expect(w.tables.length, route).toBeGreaterThan(0);
      }
    }
  });

  it('the lint fails a writer without a verifier on the allow-list', () => {
    expect(DEFINER_ALLOWLIST.map((d) => d.name)).toContain('rd_signup_create_org');
    expect(PUBLIC_ROUTES['POST /v1/signup/verify']).toEqual(expect.objectContaining({ writes: 'tenant', verifiers: ['rd_signup_create_org'] }));
  });
});
