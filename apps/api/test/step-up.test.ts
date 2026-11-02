import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totp } from '../src/lib/crypto';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-164 AC3 (PRD FR-87, RC14-2; arch §16.1): `POST /v1/auth/step-up` refreshes the session's
 * last authentication, so a parent whose sign-in is more than 5 minutes old can confirm it is
 * them ("Confirm it's you") and then approve a removal, show a parent code or switch protection.
 * It checks the password (and the MFA code when the account has MFA), is rate-limited like
 * sign-in, and audits every try, failed ones included.
 */

const STEP_UP_MS = 5 * 60_000;
const RATE = 20;

let env: TestEnv;
let f: FamilyFixture;
let mac: EnrolledDevice;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ authRateLimitPerMinute: RATE });
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana', 'Marc', 'Rosa'],
    consent: 'verified',
    children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }],
  });
  mac = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s MacBook' });
});

const session = async (userId: string) =>
  (await env.sys.query(`SELECT authenticated_at FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`, [userId])).rows[0] as {
    authenticated_at: Date;
  };
const audits = async (userId: string) =>
  (await env.sys.query(`SELECT action, result, actor_id, metadata FROM audit_logs WHERE action = 'auth.step_up' AND target_id = $1 ORDER BY id`, [userId])).rows as {
    action: string;
    result: string;
    actor_id: string | null;
    metadata: Record<string, unknown> | null;
  }[];
const code = (c: Client) => c.post(`/v1/family/devices/${mac.id}/removal-code`);

describe('OK-164 POST /v1/auth/step-up', () => {
  it('a stale session is refused, confirms with the password, and the retried action then works', async () => {
    const ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    env.clock.advance(STEP_UP_MS + 60_000);
    const stale = await code(ana);
    expect(stale.status).toBe(403);
    expect(stale.body.error.code).toBe('step_up_required');

    const r = await ana.post('/v1/auth/step-up', { password: f.parents[0]!.password });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ ok: true, authenticated_at: env.clock.iso() });
    expect(new Date((await session(f.parents[0]!.id)).authenticated_at).toISOString()).toBe(env.clock.iso());

    const retried = await code(ana);
    expect(retried.status, JSON.stringify(retried.body)).toBe(200);
    expect(retried.body.code).toMatch(/^\d{8}$/);

    const rows = await audits(f.parents[0]!.id);
    expect(rows.at(-1)).toMatchObject({ action: 'auth.step_up', result: 'success', actor_id: f.parents[0]!.id });
    // The password is never written anywhere.
    expect(JSON.stringify(rows)).not.toContain(f.parents[0]!.password);
  });

  it('a wrong password → 401 step_up_failed, an audit row (denied), and the session stays stale', async () => {
    const ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    const before = (await session(f.parents[0]!.id)).authenticated_at;
    env.clock.advance(STEP_UP_MS + 60_000);
    const n = (await audits(f.parents[0]!.id)).length;

    const r = await ana.post('/v1/auth/step-up', { password: 'not-the-password' });
    expect(r.status).toBe(401);
    // Not `unauthenticated`: the session is still good, so the app must not sign the parent out.
    expect(r.body.error.code).toBe('step_up_failed');

    const rows = await audits(f.parents[0]!.id);
    expect(rows).toHaveLength(n + 1);
    expect(rows.at(-1)).toMatchObject({ action: 'auth.step_up', result: 'denied', actor_id: f.parents[0]!.id });
    expect(JSON.stringify(rows)).not.toContain('not-the-password');
    expect(new Date((await session(f.parents[0]!.id)).authenticated_at).toISOString()).toBe(new Date(before).toISOString());
    expect((await code(ana)).body.error.code).toBe('step_up_required');
  });

  it('needs a session and a well-formed body', async () => {
    const anon = await env.app.inject({ method: 'POST', url: '/v1/auth/step-up', payload: { password: 'x' }, headers: { 'x-rd-csrf': '1' } });
    expect(anon.statusCode).toBe(401);
    expect(JSON.parse(anon.body).error.code).toBe('unauthenticated');
    const marc = await login(env.app, f.parents[1]!.email, f.parents[1]!.password);
    expect((await marc.post('/v1/auth/step-up', {})).status).toBe(400);
    expect((await marc.post('/v1/auth/step-up', { password: f.parents[1]!.password, extra: 1 })).status).toBe(400);
  });

  it('an account with MFA needs its code too', async () => {
    const rosa = await login(env.app, f.parents[2]!.email, f.parents[2]!.password);
    const start = await rosa.post('/v1/auth/mfa/enroll');
    expect(start.status).toBe(200);
    const secret = start.body.secret_base32 as string;
    expect((await rosa.post('/v1/auth/mfa/enroll/confirm', { code: totp(secret, env.clock.t) })).status).toBe(200);
    env.clock.advance(STEP_UP_MS + 60_000);

    const noCode = await rosa.post('/v1/auth/step-up', { password: f.parents[2]!.password });
    expect(noCode.status).toBe(401);
    expect(noCode.body.error.code).toBe('mfa_code_required');
    const wrong = await rosa.post('/v1/auth/step-up', { password: f.parents[2]!.password, code: totp(secret, env.clock.t + 10 * 60_000) });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('step_up_failed');
    expect((await code(rosa)).body.error.code).toBe('step_up_required');

    const ok = await rosa.post('/v1/auth/step-up', { password: f.parents[2]!.password, code: totp(secret, env.clock.t) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await code(rosa)).status).toBe(200);
    const rows = await audits(f.parents[2]!.id);
    expect(rows.map((r) => r.result)).toEqual(['denied', 'success']);
  });

  it('is rate-limited like sign-in (per session)', async () => {
    const marc = await login(env.app, f.parents[1]!.email, f.parents[1]!.password);
    const statuses: number[] = [];
    for (let i = 0; i < RATE + 1; i++) statuses.push((await marc.post('/v1/auth/step-up', { password: 'wrong-password' })).status);
    expect(statuses.slice(0, RATE)).toEqual(Array(RATE).fill(401));
    expect(statuses[RATE]).toBe(429);
    // Another parent's session has its own budget.
    const ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    expect((await ana.post('/v1/auth/step-up', { password: f.parents[0]!.password })).status).toBe(200);
  });
});

describe('CR2v-7 every sign-in path that proves who the person is starts a fresh session', () => {
  const sessionOf = async (userId: string) =>
    (await env.sys.query(`SELECT authenticated_at FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`, [userId])).rows[0] as {
      authenticated_at: Date | null;
    };

  it('accepting an invite (a new password) is a fresh authentication', async () => {
    const { makeOrg } = await import('./helpers');
    const org = await makeOrg(env, 'suinv');
    expect((await org.admin.post('/v1/admin/users', { email: 'invited@suinv.test', display_name: 'Invited' })).status).toBe(201);
    const token = /\/invite\?token=([A-Za-z0-9_-]+)/.exec(env.email.sent.filter((m) => m.to === 'invited@suinv.test').at(-1)!.text)![1]!;
    const r = await env.app.inject({ method: 'POST', url: '/v1/invites/accept', payload: { token, password: 'my-own-password-1' }, headers: { 'x-rd-csrf': '1' } });
    expect(r.statusCode, r.body).toBe(200);
    const id = (await env.sys.query(`SELECT id FROM users WHERE email = 'invited@suinv.test'`)).rows[0].id;
    expect(new Date((await sessionOf(id)).authenticated_at!).toISOString()).toBe(env.clock.iso());
  });

  it('completing a signup is a fresh authentication', async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/signup',
      payload: { org_name: 'The Step family', display_name: 'Sam Step', email: 'sam@step.test', password: 'a-long-enough-password', accept_terms: true, kind: 'family' },
    });
    expect(res.statusCode).toBe(202);
    const token = /token=([A-Za-z0-9_-]+)/.exec(env.email.sent.filter((m) => m.to === 'sam@step.test').at(-1)!.text)![1]!;
    expect((await env.app.inject({ method: 'POST', url: '/v1/signup/verify', payload: { token } })).statusCode).toBe(201);
    const id = (await env.sys.query(`SELECT id FROM users WHERE email = 'sam@step.test'`)).rows[0].id;
    expect(new Date((await sessionOf(id)).authenticated_at!).toISOString()).toBe(env.clock.iso());
  });

  it('changing the password (which checks the current one) refreshes it; reading /v1/me does not', async () => {
    const marc = await login(env.app, f.parents[1]!.email, f.parents[1]!.password);
    env.clock.advance(STEP_UP_MS + 60_000);
    const before = (await sessionOf(f.parents[1]!.id)).authenticated_at;
    expect((await marc.get('/v1/me')).status).toBe(200);
    expect((await sessionOf(f.parents[1]!.id)).authenticated_at).toEqual(before);
    expect((await code(marc)).status).toBe(403);
    const r = await marc.post('/v1/me/password', { current_password: f.parents[1]!.password, new_password: 'another-long-password-2' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(new Date((await sessionOf(f.parents[1]!.id)).authenticated_at!).toISOString()).toBe(env.clock.iso());
    expect((await code(marc)).status).toBe(200);
  });
});
