import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { familyRulesDocumentV1, protectionState } from '@rd/contracts';
import { buildApp } from '../src/app';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { removalCode, removalCounter } from '../src/lib/crypto';
import { metrics } from '../src/lib/metrics';
import { recordConsent, setConsentStatus } from '../src/modules/family-consent';
import { issueRemovalSecret } from '../src/modules/family/removal';
import { MAX_SIGNER_CLOCK_SKEW_MS } from '../src/modules/family/clock';
import { approveBody, deviceInject, enrollDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture, newFingerprint } from './fixtures';
import { login, newDeviceKey, testEnv, type TestEnv } from './helpers';

/**
 * Code counsel v1.2 "fix now" (CC-1 to CC-4, server side) and the slice 2g UAT findings
 * DEF-UAT-2G-01 and DEF-UAT-2G-02 (`04-code-counsel-v1.2.md`, `06-uat-scripts.md` §4.2).
 */

const HOLD_MS = 600;
const STEP = 600_000;

let env: TestEnv;
let f: FamilyFixture;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ syncHoldMs: HOLD_MS, removalProtectionDefault: 'on' });
  f = await makeFamily(env.deps, { name: 'The Morenos', parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
});

const ana = () => login(env.app, f.parents[0]!.email, f.parents[0]!.password);
const fresh = (fam = f) => enrollDevice(env.deps, fam.children[0]!);
const device = async (id: string) => (await env.sys.query(`SELECT * FROM devices WHERE id = $1`, [id])).rows[0];

async function rulesVia(app: TestEnv['app'], d: EnrolledDevice) {
  const r = await app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: signedHeaders({ clock: { t: env.deps.now().getTime() } }, d, 'GET', '/v1/device/family-rules') });
  return { status: r.statusCode, body: r.body, payload: r.statusCode === 200 ? familyRulesDocumentV1.parse(JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'))) : null };
}

/** A family device's heartbeat (`heartbeat.v1`, OK-156): `protection` is unchanged from CC-2. */
const heartbeat = (protection?: object) => ({
  schema: 'heartbeat.v1',
  client_version: '0.4.0',
  // A change of protection is a state change (FR-57): reported at once, outside the 2/min limit.
  trigger: 'state_change',
  applied_policy_revision: null,
  revision_floor: null,
  extension_state: {},
  account_type: 'standard',
  ...(protection ? { protection } : {}),
});
const beat = (d: EnrolledDevice, protection?: object) => deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: heartbeat(protection) });

// ───────────── CC-1 one clock for everything the server signs ─────────────

describe('CC-1 approvals, removal_allowed_until and issued_at come from the database clock', () => {
  it('an approval on an instance whose clock runs ahead still reaches a device served by one whose clock lags', async () => {
    const d = await fresh();
    // Two API instances on one database: A runs 500 ms ahead of the database, B 500 ms behind.
    env.deps.now = () => new Date(env.clock.t + 500);
    const b = await buildApp({ ...env.deps, now: () => new Date(env.clock.t - 500) }, { logger: false });
    try {
      const c = await ana();
      const r = await c.post(`/v1/family/devices/${d.id}/removal-approvals`);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const { payload } = await rulesVia(b, d);
      const p = payload as { issued_at: string; removal_allowed_issued_at?: string };
      // The document is never older than the approval it carries, so the device honours it.
      expect(Date.parse(p.issued_at)).toBeGreaterThanOrEqual(Date.parse(p.removal_allowed_issued_at!));
      expect(protectionState(payload as never, new Date(p.issued_at))).toEqual({ state: 'off', reason: 'removal_allowed' });
      expect(r.body.approved_at).toBe(env.clock.iso());
    } finally {
      env.deps.now = env.clock.now;
      await b.close();
    }
  });

  it('signs issued_at = max(database now, approved_at)', async () => {
    const d = await fresh();
    const c = await ana();
    expect((await c.post(`/v1/family/devices/${d.id}/removal-approvals`)).status).toBe(201);
    // An approval stamped later than this transaction's clock (another writer's clock): never a document older than it.
    const later = env.clock.iso(800);
    await env.sys.query(`UPDATE device_removal_approvals SET approved_at = $2 WHERE device_id = $1`, [d.id, later]);
    const { payload } = await rulesVia(env.app, d);
    expect((payload as { issued_at: string }).issued_at).toBe(later);
    expect(protectionState(payload as never, new Date(later))).toEqual({ state: 'off', reason: 'removal_allowed' });
  });

  it('refuses to sign (503, an error log line and a counter) when the app clock and the database clock differ by more than 60 s', async () => {
    const d = await fresh();
    const c = await ana();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = metrics.get('signer_clock_skew_total', { route: 'family_rules' });
    try {
      env.deps.now = () => new Date(env.clock.t + MAX_SIGNER_CLOCK_SKEW_MS - 1000);
      expect((await rulesVia(env.app, d)).status).toBe(200);
      env.deps.now = () => new Date(env.clock.t + MAX_SIGNER_CLOCK_SKEW_MS + 1000);
      const r = await rulesVia(env.app, d);
      expect(r.status).toBe(503);
      expect(JSON.parse(r.body).error.code).toBe('signer_clock_skew');
      expect(metrics.get('signer_clock_skew_total', { route: 'family_rules' })).toBe(before + 1);
      expect(err.mock.calls.map((x) => String(x[0])).some((l) => /"level":"error".*signer clock skew/.test(l))).toBe(true);
      // Behind as well as ahead; and the approval route signs nothing either.
      env.deps.now = () => new Date(env.clock.t - MAX_SIGNER_CLOCK_SKEW_MS - 1000);
      expect((await rulesVia(env.app, d)).status).toBe(503);
      const before2 = (await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_approvals WHERE device_id = $1`, [d.id])).rows[0].n;
      env.deps.now = () => new Date(env.clock.t + 5 * 60_000);
      const a = await c.post(`/v1/family/devices/${d.id}/removal-approvals`);
      expect(a.status).toBe(503);
      expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_approvals WHERE device_id = $1`, [d.id])).rows[0].n).toBe(before2);
    } finally {
      env.deps.now = env.clock.now;
      err.mockRestore();
    }
  });

  it('with the real database clock: issued_at is the transaction’s time, and a skewed app clock is refused', async () => {
    const d = await fresh();
    const saved = { now: env.deps.now, dbNow: env.deps.dbNow };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      env.deps.dbNow = undefined; // production: SELECT clock_timestamp() in the signing transaction
      env.deps.now = () => new Date();
      const t0 = Date.now();
      const ok = await rulesVia(env.app, d);
      expect(ok.status, ok.body).toBe(200);
      const issued = Date.parse((ok.payload as { issued_at: string }).issued_at);
      expect(issued).toBeGreaterThanOrEqual(t0 - 1000);
      expect(issued).toBeLessThanOrEqual(Date.now() + 1000);
      env.deps.now = () => new Date(Date.now() + 2 * 60_000);
      expect((await rulesVia(env.app, d)).status).toBe(503);
    } finally {
      env.deps.now = saved.now;
      env.deps.dbNow = saved.dbNow;
      err.mockRestore();
    }
  });
});

// ───────────── CC-2 the effective state ─────────────

describe('CC-2 the heartbeat reports protection {state, reason}; the parent sees the effective state', () => {
  // An agent whose platform guard holds protection (CCb-1: at or above the macOS minimum; the
  // cap itself is protection-min-version.test.ts).
  beforeAll(() => {
    env.deps.config.familyProtectionMinVersions = { macos: '0.4.0' };
  });
  afterAll(() => {
    env.deps.config.familyProtectionMinVersions = {};
  });
  it('stores the device’s report; refuses an unknown state', async () => {
    const d = await fresh();
    const r = await beat(d, { state: 'unsupported', reason: 'play_policy' });
    expect(r.statusCode, r.body).toBe(200);
    expect(await device(d.id)).toMatchObject({ protection_state: 'unsupported', protection_reason: 'play_policy' });
    expect((await beat(d, { state: 'on' })).statusCode).toBe(200);
    expect(await device(d.id)).toMatchObject({ protection_state: 'on', protection_reason: null });
    expect((await beat(d, { state: 'maybe' })).statusCode).toBe(400);
    // An agent from before OK-163 sends no protection: the stored report stays.
    expect((await beat(d)).statusCode).toBe(200);
    expect((await device(d.id)).protection_state).toBe('on');
  });

  it('GET /v1/family/devices: effective is on, waiting, off or unsupported', async () => {
    const fam = await makeFamily(env.deps, { parents: ['Jo'], consent: 'verified', children: [{ name: 'Kit', birthYear: 2015, birthMonth: 4 }] });
    const d = await fresh(fam);
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const eff = async () => (await c.get('/v1/family/devices')).body.items.find((x: { id: string }) => x.id === d.id) as { effective: string; protection: string };
    // On by default, but the device hasn't said so yet.
    expect(await eff()).toMatchObject({ protection: 'protected', effective: 'waiting' });
    await beat(d, { state: 'off', reason: 'old_build' });
    expect((await eff()).effective).toBe('waiting');
    await beat(d, { state: 'on' });
    expect((await eff()).effective).toBe('on');
    await beat(d, { state: 'unsupported', reason: 'play_policy' });
    expect((await eff()).effective).toBe('unsupported');
    await beat(d, { state: 'on' });
    expect((await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'off' })).status).toBe(200);
    expect(await eff()).toMatchObject({ protection: 'turned_off', effective: 'off' });
  });
});

// ───────────── CC-3 the default applies at enrolment only ─────────────

describe('CC-3 REMOVAL_PROTECTION_DEFAULT applies only when a device is enrolled', () => {
  it('a device enrolled before 051 (off, no secret) gets a secret and keeps its protection', async () => {
    const d = await fresh();
    // As before migration 051: no secret, protection off.
    await env.sys.query(`UPDATE devices SET removal_secret_enc = NULL, removal_secret_version = NULL, removal_protection = 'off' WHERE id = $1`, [d.id]);
    const audits = async () => (await env.sys.query(`SELECT count(*)::int AS n FROM audit_logs WHERE target_id = $1 AND action LIKE '%removal_protection%'`, [d.id])).rows[0].n;
    const before = await audits();
    const secret = await withScope(f.orgId, () => withTx(env.deps.pool, (tx) => issueRemovalSecret(env.deps, tx, d.id)));
    expect(secret).toHaveLength(32);
    expect(await device(d.id)).toMatchObject({ removal_protection: 'off', removal_secret_version: 1 });
    expect(await audits()).toBe(before);
    // A rotation leaves it alone too.
    await withScope(f.orgId, () => withTx(env.deps.pool, (tx) => issueRemovalSecret(env.deps, tx, d.id)));
    expect(await device(d.id)).toMatchObject({ removal_protection: 'off', removal_secret_version: 2 });
  });

  it('the enrolment writes the default and an audit row removal_protection.default_applied (system actor)', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Ka', birthYear: 2014, birthMonth: 2 }] });
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const open = JSON.parse((await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Ka’s laptop', os: 'windows', install_fingerprint: newFingerprint() } })).body);
    expect((await c.post(`/v1/devices/link-requests/${open.request_id}/approve`, approveBody(env.deps, open.request_id, fam.children[0]!.id))).status).toBe(200);
    const tok = JSON.parse((await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${open.request_id}/token`, payload: { poll_secret: open.poll_secret } })).body);
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/devices/enroll',
      // OK-111: a child's device enrols with its own key.
      payload: { code: tok.enrollment_code, device_name: 'Ka’s laptop', os: 'windows', os_version: '11', agent_version: '0.2.0', device_public_key: newDeviceKey().device_public_key },
    });
    expect(res.statusCode, res.body).toBe(201);
    const id = JSON.parse(res.body).device_id;
    expect((await device(id)).removal_protection).toBe('on');
    const rows = (await env.sys.query(`SELECT actor_type, metadata FROM audit_logs WHERE action = 'removal_protection.default_applied' AND target_id = $1`, [id])).rows;
    expect(rows).toEqual([{ actor_type: 'system', metadata: { from: null, to: 'on', reason: 'default' } }]);
  });
});

// ───────────── CC-4 the server accepts the same ±1-step window as the device ─────────────

describe('CC-4 the shown-step rule and removal-started accept the device’s window', () => {
  const started = (d: EnrolledDevice, body: object) => deviceInject(env, d, { method: 'POST', url: '/v1/device/removal-started', payload: body });

  it('with exactly 2 minutes left in a step the next code is shown (the device accepts it from then)', async () => {
    const d = await fresh();
    let counter = removalCounter(env.clock.now());
    if ((counter + 1) * STEP - 120_000 < env.clock.t) counter += 1;
    env.clock.t = (counter + 1) * STEP - 120_000;
    const c = await ana();
    const r = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(r.status).toBe(200);
    expect(r.body.next).toMatchObject({ counter: counter + 1, code: removalCode(d.removalSecret, counter + 1) });
  });

  it('a code the device accepted as the previous step (first 2 minutes of the next) still starts the removal within one window', async () => {
    const d = await fresh();
    const c = await ana();
    const shown = (await c.post(`/v1/family/devices/${d.id}/removal-code`)).body as { code: string; counter: number };
    // The device accepted it at the very end of its edge (step + 1, 119 s in), then the uninstall
    // starts 9 minutes later: inside the 10-minute window that acceptance opened.
    env.clock.t = (shown.counter + 1) * STEP + 119_000 + 9 * 60_000;
    const r = await started(d, { via: 'code', counter: shown.counter, code: shown.code });
    expect(r.statusCode, r.body).toBe(200);
  });

  it('but not after that window', async () => {
    const d = await fresh();
    const c = await ana();
    const shown = (await c.post(`/v1/family/devices/${d.id}/removal-code`)).body as { code: string; counter: number };
    env.clock.t = (shown.counter + 1) * STEP + 120_000 + 10 * 60_000;
    expect((await started(d, { via: 'code', counter: shown.counter, code: shown.code })).statusCode).toBe(409);
  });
});

// ───────────── DEF-UAT-2G-01 consent changes bump the revision ─────────────

describe('DEF-UAT-2G-01 revoking or restoring consent bumps the rules revision and wakes held syncs', () => {
  it('revoke → revision + 1 (protection off in the new document); restore → revision + 1 again', async () => {
    const fam = await makeFamily(env.deps, { parents: ['Jin'], consent: 'verified', children: [{ name: 'Ada', birthYear: 2015, birthMonth: 6 }] });
    const d = await fresh(fam);
    const first = (await rulesVia(env.app, d)).payload as { revision: number; removal_protection: string };
    expect(first.removal_protection).toBe('on');
    // A held sync at the current revision: the revoke must wake it.
    const held = deviceInject(env, d, { method: 'GET', url: `/v1/device/sync?revision=${first.revision}&inbox=0` });
    await new Promise((r) => setTimeout(r, 100));
    const id = (await env.sys.query(`SELECT id FROM family_consent_records WHERE organization_id = $1`, [fam.orgId])).rows[0].id;
    await withScope(fam.orgId, () => withTx(env.deps.pool, (tx) => setConsentStatus(env.deps, tx, { organizationId: fam.orgId, id, status: 'revoked', actor: { kind: 'system' } })));
    const woke = await held;
    expect(woke.statusCode).toBe(200);
    expect(JSON.parse(woke.body).policy_revision).toBe(first.revision + 1);
    const revoked = (await rulesVia(env.app, d)).payload as { revision: number; removal_protection: string };
    expect(revoked).toMatchObject({ revision: first.revision + 1, removal_protection: 'off' });
    env.clock.advance(1000);
    await withScope(fam.orgId, () =>
      withTx(env.deps.pool, (tx) => recordConsent(env.deps, tx, { organizationId: fam.orgId, parentId: fam.parents[0]!.id, method: 'seeded', status: 'verified', actor: { kind: 'system' } })),
    );
    const restored = (await rulesVia(env.app, d)).payload as { revision: number; removal_protection: string };
    expect(restored).toMatchObject({ revision: first.revision + 2, removal_protection: 'on' });
  });
});

// ───────────── DEF-UAT-2G-02 the toggle's consent refusal ─────────────

describe('DEF-UAT-2G-02 PUT …/removal-protection {on} while consent is revoked: localised, about consent', () => {
  it('answers 403 consent_required with the protection message, in French for fr-CA', async () => {
    const fam = await makeFamily(env.deps, { parents: ['Jin'], consent: 'verified', children: [{ name: 'Ada', birthYear: 2015, birthMonth: 6 }] });
    const d = await fresh(fam);
    const id = (await env.sys.query(`SELECT id FROM family_consent_records WHERE organization_id = $1`, [fam.orgId])).rows[0].id;
    await withScope(fam.orgId, () => withTx(env.deps.pool, (tx) => setConsentStatus(env.deps, tx, { organizationId: fam.orgId, id, status: 'revoked', actor: { kind: 'system' } })));
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const put = (lang: string) =>
      env.app.inject({
        method: 'PUT',
        url: `/v1/family/devices/${d.id}/removal-protection`,
        payload: { state: 'on' },
        headers: { cookie: c.cookie, 'x-rd-csrf': '1', 'accept-language': lang },
      });
    const en = JSON.parse((await put('en-US')).body).error;
    expect(en).toMatchObject({ code: 'consent_required', details: { message_key: 'error.removal_protection_consent_required' } });
    expect(en.message).toMatch(/consent isn’t confirmed/);
    expect(en.message).not.toMatch(/device can connect/i);
    const fr = await put('fr-CA');
    expect(fr.statusCode).toBe(403);
    const frErr = JSON.parse(fr.body).error;
    expect(frErr.details.message_key).toBe('error.removal_protection_consent_required');
    expect(frErr.message).toMatch(/consentement/);
    expect(frErr.message).not.toBe(en.message);
  });
});
