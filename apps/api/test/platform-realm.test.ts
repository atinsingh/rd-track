import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { encryptSecret, newTotpSecret, totp } from '../src/lib/crypto';
import { createPlatformAdmin } from '../src/modules/platform/routes';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_APP_DB, makeOrg, testEnv, type Org, type TestEnv } from './helpers';

/**
 * CR2-6 / CR2-7: the operator console runs on the `rd_platform` role (ADR-0014, §8.1), the API's
 * role `rd_app` holds nothing of the operator tables but the names it shows in audit logs, and
 * the legacy cross-tenant console never lists, opens or changes a family.
 */
let env: TestEnv;
let fam: FamilyFixture;
let biz: Org;
let h: Record<string, string>;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { name: 'The Morenos', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  biz = await makeOrg(env, 'realm-biz');
  const secret = newTotpSecret();
  await createPlatformAdmin(env.deps.platformPool!, 'realm@vendor.test', 'Realm', 'operator-password-1', encryptSecret(env.deps.config.appEncryptionKey, secret));
  const res = await env.app.inject({ method: 'POST', url: '/platform/v1/auth/login', payload: { email: 'realm@vendor.test', password: 'operator-password-1' } });
  expect(res.statusCode, res.body).toBe(200);
  const raw = res.headers['set-cookie'];
  h = { cookie: (Array.isArray(raw) ? raw[0]! : raw!).split(';')[0]!, 'x-rd-csrf': '1' };
  expect((await env.app.inject({ method: 'POST', url: '/platform/v1/auth/mfa/verify', headers: h, payload: { code: totp(secret, env.clock.t) } })).statusCode).toBe(200);
});
afterAll(() => env.close());

describe('CR2-7 the platform realm runs as rd_platform', () => {
  it('rd_app can read an operator’s id and name (audit logs) but nothing else of the operator tables', async () => {
    const c = new pg.Client({ connectionString: TEST_APP_DB });
    await c.connect();
    try {
      await expect(c.query('SELECT id, display_name FROM platform_admins')).resolves.toBeDefined();
      await expect(c.query('SELECT password_hash FROM platform_admins')).rejects.toThrow(/permission denied/);
      await expect(c.query('SELECT email FROM platform_admins')).rejects.toThrow(/permission denied/);
      await expect(c.query('SELECT 1 FROM platform_sessions')).rejects.toThrow(/permission denied/);
      await expect(c.query(`INSERT INTO platform_admins (email, display_name, password_hash) VALUES ('x@y.test', 'x', 'x')`)).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
  });

  it('operators sign in and work through the rd_platform pool', async () => {
    const me = await env.app.inject({ method: 'GET', url: '/platform/v1/me', headers: h });
    expect(me.statusCode, me.body).toBe(200);
    expect(JSON.parse(me.body).email).toBe('realm@vendor.test');
  });

  it('production refuses to start without SYSTEM_DATABASE_URL or PLATFORM_DATABASE_URL (no silent fallback)', () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { NODE_ENV: 'production', DATABASE_URL: 'postgres://a', APP_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64') });
      delete process.env.SYSTEM_DATABASE_URL;
      delete process.env.PLATFORM_DATABASE_URL;
      expect(() => loadConfig()).toThrow(/SYSTEM_DATABASE_URL|PLATFORM_DATABASE_URL/);
    } finally {
      process.env = saved;
    }
  });
});

describe('CR2-6 the legacy operator console never reaches a family', () => {
  it('lists business tenants only', async () => {
    const r = await env.app.inject({ method: 'GET', url: '/platform/v1/organizations', headers: h });
    expect(r.statusCode).toBe(200);
    const ids = JSON.parse(r.body).items.map((t: { id: string }) => t.id);
    expect(ids).toContain(biz.id);
    expect(ids).not.toContain(fam.orgId);
    expect(r.body).not.toMatch(/Morenos/);
  });

  it('a family’s detail and subscription answer 404 and change nothing', async () => {
    expect((await env.app.inject({ method: 'GET', url: `/platform/v1/organizations/${fam.orgId}`, headers: h })).statusCode).toBe(404);
    const before = (await env.sys.query('SELECT plan, status FROM subscriptions WHERE organization_id = $1', [fam.orgId])).rows[0];
    const p = await env.app.inject({ method: 'PATCH', url: `/platform/v1/organizations/${fam.orgId}/subscription`, headers: h, payload: { status: 'canceled' } });
    expect(p.statusCode).toBe(404);
    expect((await env.sys.query('SELECT plan, status FROM subscriptions WHERE organization_id = $1', [fam.orgId])).rows[0]).toEqual(before);
  });
});
