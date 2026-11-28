import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adultOn, familyRulesDocumentV1, familyRulesLifecycleV1, protectionState } from '@rd/contracts';
import { loadConfig } from '../src/config';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { decryptSecret, removalCode, removalCounter } from '../src/lib/crypto';
import { setConsentStatus } from '../src/modules/family-consent';
import { revokeDevice } from '../src/modules/devices/service';
import { containIncident, suspendForMisuse } from '../src/modules/family/removal';
import { deviceInject, approveBody, enrollDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture, newFingerprint } from './fixtures';
import { Client, login, newDeviceKey, testEnv, type TestEnv } from './helpers';

/**
 * OK-163a: removal protection, the server core (PRD FR-7, FR-7b, FR-87; ADR-0016; arch §6.6,
 * §16.1; recheck RC14-1, RC14-2, RC14-5, RC14-7, RC14-9). The server stores the per-device
 * state, signs it into `family-rules.v1`, lets a parent (with step-up) approve a removal, show
 * a one-time code or switch protection, and issues the release states.
 */

const HOLD_MS = 600;
const STEP_UP_MS = 5 * 60_000;

let env: TestEnv;
let f: FamilyFixture;
let other: FamilyFixture;
let maya: string;
let mac: EnrolledDevice;
let pc: EnrolledDevice;
let theirs: EnrolledDevice;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ syncHoldMs: HOLD_MS, removalProtectionDefault: 'on' });
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Leo', birthYear: 2017, birthMonth: 12 },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Lees', consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 1 }] });
  maya = f.children[0]!.id;
  mac = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s MacBook' });
  pc = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s PC', os: 'windows' });
  theirs = await enrollDevice(env.deps, other.children[0]!);
});

const ana = () => login(env.app, f.parents[0]!.email, f.parents[0]!.password);

async function rules(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  const envelope = JSON.parse(r.body) as { payload_b64: string };
  const payload = JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8'));
  // The full rules, or the lifecycle-only variant for an ended, released or paused device.
  familyRulesDocumentV1.parse(payload);
  return payload;
}

const revision = async (c: Client) => (await c.get('/v1/family/rules')).body.revision as number;

async function device(id: string) {
  return (await env.sys.query(`SELECT * FROM devices WHERE id = $1`, [id])).rows[0];
}

async function audits(action: string, targetId: string) {
  return (await env.sys.query(`SELECT * FROM audit_logs WHERE action = $1 AND target_id = $2 ORDER BY id`, [action, targetId])).rows;
}

async function freshDevice(fam = f, child = 0, opts: Parameters<typeof enrollDevice>[3] = {}) {
  return enrollDevice(env.deps, fam.children[child]!, undefined, opts);
}

describe('OK-163a AC1 the schema (migration 051)', () => {
  it('devices gain the removal columns; the column default is off', async () => {
    const cols = await env.sys.query(
      `SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
       WHERE table_name = 'devices' AND column_name LIKE ANY (ARRAY['removal_%', 'last_removal_counter', 'lifecycle_%', 'protection_%']) ORDER BY 1`,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const by: Record<string, any> = Object.fromEntries(cols.rows.map((c: { column_name: string }) => [c.column_name, c]));
    expect(by.removal_secret_enc.data_type).toBe('bytea');
    expect(by.removal_secret_version.data_type).toBe('integer');
    expect(by.removal_protection).toMatchObject({ data_type: 'text', is_nullable: 'NO', column_default: "'off'::text" });
    expect(by.last_removal_counter.data_type).toBe('bigint');
    expect(by.lifecycle_state).toMatchObject({ is_nullable: 'NO', column_default: "'active'::text" });
    // CR1v-1: the heartbeat's protection {state, reason} (RC14-3; OK-129 fills them). No default:
    // NULL means "not reported yet", never "off".
    expect(by.protection_state).toMatchObject({ data_type: 'text', is_nullable: 'YES', column_default: null });
    expect(by.protection_reason).toMatchObject({ data_type: 'text', is_nullable: 'YES', column_default: null });
    expect((await device(mac.id)).protection_state).toBeNull();
    for (const ok of ['on', 'off', 'unsupported']) await env.sys.query(`UPDATE devices SET protection_state = $2 WHERE id = $1`, [mac.id, ok]);
    await env.sys.query(`UPDATE devices SET protection_state = NULL, protection_reason = NULL WHERE id = $1`, [mac.id]);
    await expect(env.sys.query(`UPDATE devices SET protection_state = 'maybe' WHERE id = $1`, [mac.id])).rejects.toThrow(/check/i);
    await expect(env.sys.query(`UPDATE devices SET removal_protection = 'maybe' WHERE id = $1`, [mac.id])).rejects.toThrow(/check/i);
    await expect(env.sys.query(`UPDATE devices SET lifecycle_state = 'gone' WHERE id = $1`, [mac.id])).rejects.toThrow(/check/i);
  });

  it('the approval and event tables have FORCE RLS: the API sees only its own family', async () => {
    for (const t of ['device_removal_approvals', 'device_removal_events']) {
      const r = await env.sys.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1`, [t]);
      expect(r.rows[0], t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    }
    await env.sys.query(`INSERT INTO device_removal_events (organization_id, device_id, kind, at) VALUES ($1, $2, 'vpn', now())`, [other.orgId, theirs.id]);
    const seen = await withScope(f.orgId, () => env.deps.pool.query(`SELECT count(*)::int AS n FROM device_removal_events`));
    expect(seen.rows[0].n).toBe(0);
    // Composite FK: a row can't pair one family's organization with another's device.
    await expect(
      env.sys.query(`INSERT INTO device_removal_events (organization_id, device_id, kind, at) VALUES ($1, $2, 'vpn', now())`, [f.orgId, theirs.id]),
    ).rejects.toThrow(/foreign key/);
    await expect(
      env.sys.query(`INSERT INTO device_removal_approvals (organization_id, device_id, approved_by, approved_at, expires_at, via) VALUES ($1, $2, $3, now(), now() + interval '10 minutes', 'app')`, [
        f.orgId,
        theirs.id,
        f.parents[0]!.id,
      ]),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('OK-163a AC2 and AC3 the removal secret (RC14-9 default from configuration)', () => {
  it('is 32 random bytes, stored encrypted, version 1, returned once at enrolment', async () => {
    const row = await device(mac.id);
    expect(row.removal_secret_version).toBe(1);
    expect(Buffer.isBuffer(row.removal_secret_enc)).toBe(true);
    const plain = Buffer.from(decryptSecret(env.deps.config.appEncryptionKey, row.removal_secret_enc.toString('utf8')), 'base64');
    expect(plain).toHaveLength(32);
    expect(plain.equals(mac.removalSecret)).toBe(true);
    expect(row.removal_secret_enc.includes(mac.removalSecret)).toBe(false);
    expect((await device(pc.id)).removal_secret_enc.equals(row.removal_secret_enc)).toBe(false);
  });

  it('new devices take removal_protection from REMOVAL_PROTECTION_DEFAULT, which defaults to on (owner decision 2026-11-02)', async () => {
    expect(loadConfig().removalProtectionDefault).toBe('on');
    expect(loadConfig({ removalProtectionDefault: 'off' }).removalProtectionDefault).toBe('off');
    expect((await device(mac.id)).removal_protection).toBe('on'); // this env sets 'on'
    const prev = process.env.REMOVAL_PROTECTION_DEFAULT;
    process.env.REMOVAL_PROTECTION_DEFAULT = 'sometimes';
    try {
      expect(() => loadConfig()).toThrow(/REMOVAL_PROTECTION_DEFAULT/);
    } finally {
      if (prev === undefined) delete process.env.REMOVAL_PROTECTION_DEFAULT;
      else process.env.REMOVAL_PROTECTION_DEFAULT = prev;
    }
  });
});

describe('OK-163a AC4 the signed fields', () => {
  it('every family-rules.v1 carries removal_protection, removal_secret_version and protection_until', async () => {
    const p = await rules(mac);
    expect(p).toMatchObject({ removal_protection: 'on', removal_secret_version: 1, protection_until: '2032-05-01', lifecycle: { state: 'active' } });
    expect(p.protection_until).toBe(adultOn(2014, 5));
    expect(p).not.toHaveProperty('removal_allowed_until');
    // Leo, born December 2017: the first of December 2035.
    const leo = await freshDevice(f, 1);
    expect((await rules(leo)).protection_until).toBe('2035-12-01');
  });
});

describe('OK-163a AC5–AC7 step-up (≤ 5 min since the session last authenticated; RC14-2)', () => {
  it('refuses all three routes with 403 step_up_required and writes nothing', async () => {
    const c = await ana();
    env.clock.advance(STEP_UP_MS + 1000);
    const before = await revision(c);
    for (const [method, url, body] of [
      ['POST', `/v1/family/devices/${mac.id}/removal-approvals`, {}],
      ['POST', `/v1/family/devices/${mac.id}/removal-code`, {}],
      ['PUT', `/v1/family/devices/${mac.id}/removal-protection`, { state: 'off' }],
    ] as const) {
      const r = await c.req(method, url, body);
      expect(r.status, `${method} ${url}`).toBe(403);
      expect(r.body.error.code).toBe('step_up_required');
    }
    expect(await revision(c)).toBe(before);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_approvals WHERE device_id = $1`, [mac.id])).rows[0].n).toBe(0);
    expect((await device(mac.id)).removal_protection).toBe('on');
  });

  it('a new sign-in (password) is fresh; at exactly 5 minutes it still is', async () => {
    const c = await ana();
    env.clock.advance(STEP_UP_MS);
    const r = await c.post(`/v1/family/devices/${pc.id}/removal-code`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });

  it('records the authentication time on the session at sign-in and at MFA', async () => {
    await ana();
    const s = (await env.sys.query(`SELECT authenticated_at FROM user_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [f.parents[0]!.id])).rows[0];
    expect(new Date(s.authenticated_at).toISOString()).toBe(env.clock.iso());
  });
});

describe('OK-163a AC5 approval', () => {
  it('signs removal_allowed_until for that device only, bumps the revision and audits', async () => {
    const c = await ana();
    const rev = await revision(c);
    const r = await c.post(`/v1/family/devices/${mac.id}/removal-approvals`);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const now = env.clock.now().getTime();
    expect(r.body).toEqual({ device_id: mac.id, approved_at: new Date(now).toISOString(), expires_at: new Date(now + 600_000).toISOString() });
    expect(await revision(c)).toBe(rev + 1);
    const p = await rules(mac);
    expect(p.removal_allowed_until).toBe(r.body.expires_at);
    expect(p.issued_at).toBe(r.body.approved_at);
    expect(await rules(pc)).not.toHaveProperty('removal_allowed_until');
    const a = await audits('family.removal_approved', mac.id);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actor_type: 'user', actor_id: f.parents[0]!.id });
    // Ten minutes later the window has closed: the field is gone.
    env.clock.advance(600_000);
    expect(await rules(mac)).not.toHaveProperty('removal_allowed_until');
  });

  it('wakes the held sync of the family’s devices', async () => {
    const c = await ana();
    const rev = await revision(c);
    const held = deviceInject(env, pc, { method: 'GET', url: `/v1/device/sync?revision=${rev}&inbox=0` });
    await new Promise((r) => setTimeout(r, 100));
    expect((await c.post(`/v1/family/devices/${pc.id}/removal-approvals`)).status).toBe(201);
    const s = await held;
    expect(s.statusCode).toBe(200);
    expect(JSON.parse(s.body).policy_revision).toBe(rev + 1);
  });

  it('another family’s device is 404; an unknown id is 404', async () => {
    const c = await ana();
    expect((await c.post(`/v1/family/devices/${theirs.id}/removal-approvals`)).status).toBe(404);
    expect((await c.post(`/v1/family/devices/00000000-0000-4000-8000-000000000000/removal-approvals`)).status).toBe(404);
    expect((await c.post(`/v1/family/devices/not-a-uuid/removal-approvals`)).status).toBe(404);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_approvals WHERE device_id = $1`, [theirs.id])).rows[0].n).toBe(0);
  });
});

describe('OK-163a AC7 the parent code', () => {
  it('is the current 600-s step’s 8-digit TOTP; the same within a step; audited with the actor', async () => {
    const d = await freshDevice();
    const c = await ana();
    const r1 = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    const counter = removalCounter(env.clock.now());
    expect(r1.body).toEqual({ code: removalCode(d.removalSecret, counter), counter, expires_at: new Date((counter + 1) * 600_000).toISOString() });
    expect(r1.body.code).toMatch(/^\d{8}$/);
    env.clock.advance(60_000);
    const r2 = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(r2.body).toEqual(r1.body);
    const a = await audits('family.removal_code_viewed', d.id);
    expect(a).toHaveLength(2);
    expect(a[0]).toMatchObject({ actor_type: 'user', actor_id: f.parents[0]!.id });
    expect(JSON.stringify(a)).not.toContain(r1.body.code);
  });

  it('with 2 minutes or less left in the step it also returns the next step’s code (CC-4: from when the device accepts it)', async () => {
    const d = await freshDevice();
    // Forward to a point with 2 min 1 s left in a step, then sign in (step-up).
    let counter = removalCounter(env.clock.now());
    if ((counter + 1) * 600_000 - 121_000 < env.clock.t) counter += 1;
    const stepEnd = (counter + 1) * 600_000;
    env.clock.t = stepEnd - 121_000;
    const c = await ana();
    const at121 = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(at121.status).toBe(200);
    expect(at121.body.next).toBeUndefined();
    env.clock.t = stepEnd - 120_000;
    const r = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(r.body.next).toEqual({ code: removalCode(d.removalSecret, counter + 1), counter: counter + 1, expires_at: new Date(stepEnd + 600_000).toISOString() });
  });

  it('notifies the co-parent (not the viewer), with no child data in the email', async () => {
    const d = await freshDevice();
    await env.drain();
    env.email.sent.length = 0;
    const c = await ana();
    expect((await c.post(`/v1/family/devices/${d.id}/removal-code`)).status).toBe(200);
    const notes = (await env.sys.query(`SELECT user_id, email_template, title, ref_type, ref_id FROM notifications WHERE ref_id = $1`, [d.id])).rows;
    expect(notes).toEqual([{ user_id: f.parents[1]!.id, email_template: 'removal_code_viewed', title: 'notify.family.removal_code_viewed.title', ref_type: 'device', ref_id: d.id }]);
    await env.drain();
    const sent = env.email.sent.filter((m) => m.to === f.parents[1]!.email);
    expect(sent).toHaveLength(1);
    const text = JSON.stringify(sent[0]);
    for (const leak of ['Maya', 'Moreno', 'MacBook', d.id, maya]) expect(text).not.toContain(leak);
    expect(env.email.sent.some((m) => m.to === f.parents[0]!.email)).toBe(false);
  });

  it('is rate-limited per session', async () => {
    const d = await freshDevice();
    const c = await ana();
    const statuses: number[] = [];
    for (let i = 0; i < env.deps.config.removalCodeRateLimitPerMinute + 1; i++) statuses.push((await c.post(`/v1/family/devices/${d.id}/removal-code`)).status);
    expect(statuses.slice(0, -1).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it('another family’s device is 404', async () => {
    const c = await ana();
    expect((await c.post(`/v1/family/devices/${theirs.id}/removal-code`)).status).toBe(404);
    expect(await audits('family.removal_code_viewed', theirs.id)).toHaveLength(0);
  });
});

describe('OK-163a AC6 the protection switch', () => {
  it('signs removal_protection off, bumps the revision, audits and tells the co-parent', async () => {
    const d = await freshDevice();
    const c = await ana();
    const rev = await revision(c);
    const r = await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'off' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ device_id: d.id, removal_protection: 'off' });
    expect(await revision(c)).toBe(rev + 1);
    expect((await rules(d)).removal_protection).toBe('off');
    expect(await audits('family.removal_protection_changed', d.id)).toHaveLength(1);
    expect((await env.sys.query(`SELECT user_id FROM notifications WHERE ref_id = $1`, [d.id])).rows).toEqual([{ user_id: f.parents[1]!.id }]);
    expect((await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'on' })).status).toBe(200);
    expect((await rules(d)).removal_protection).toBe('on');
  });

  it('refuses a malformed body and another family’s device', async () => {
    const c = await ana();
    expect((await c.put(`/v1/family/devices/${mac.id}/removal-protection`, { state: 'maybe' })).status).toBe(400);
    expect((await c.put(`/v1/family/devices/${theirs.id}/removal-protection`, { state: 'off' })).status).toBe(404);
    expect((await device(theirs.id)).removal_protection).toBe('on');
  });
});

describe('OK-163a AC9 release states', () => {
  it('consent revoked or rejected: still active, with removal_protection off, and PUT {on} is refused (RC14-1)', async () => {
    for (const status of ['revoked', 'rejected'] as const) {
      const fam = await makeFamily(env.deps, { parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
      const d = await enrollDevice(env.deps, fam.children[0]!);
      expect((await rules(d)).removal_protection).toBe('on');
      const id = (await env.sys.query(`SELECT id FROM family_consent_records WHERE organization_id = $1`, [fam.orgId])).rows[0].id;
      if (status === 'rejected') {
        // A record moves pending → rejected; a later rejected record wins as the latest decision.
        await env.sys.query(
          `INSERT INTO family_consent_records (organization_id, parent_id, method, status, created_at, updated_at) VALUES ($1, $2, 'seeded', 'rejected', $3, $3)`,
          [fam.orgId, fam.parents[0]!.id, env.clock.iso(1000)],
        );
      } else {
        await withScope(fam.orgId, () => withTx(env.deps.pool, (tx) => setConsentStatus(env.deps, tx, { organizationId: fam.orgId, id, status, actor: { kind: 'system' } })));
      }
      const p = await rules(d);
      expect(p.lifecycle.state, status).toBe('active');
      expect(p.removal_protection, status).toBe('off');
      const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
      const r = await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'on' });
      // CR1v-2: the documented gated code; DEF-UAT-2G-02: with the protection message's EN/FR key.
      expect(r.status, status).toBe(403);
      expect(r.body.error).toMatchObject({ code: 'consent_required', details: { message_key: 'error.removal_protection_consent_required' } });
      expect((await rules(d)).removal_protection).toBe('off');
    }
  });

  it('misuse suspension: a signed released is issued before the credential is suspended', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Al', birthYear: 2012, birthMonth: 4 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!);
    await withScope(fam.orgId, () => withTx(env.deps.pool, (tx) => suspendForMisuse(env.deps, tx, { organizationId: fam.orgId, actor: { kind: 'system' } })));
    const row = await device(d.id);
    expect(row).toMatchObject({ lifecycle_state: 'released', credential_status: 'suspended' });
    const released = await audits('device.released', d.id);
    const suspended = await audits('device.suspended', d.id);
    expect(released).toHaveLength(1);
    expect(suspended).toHaveLength(1);
    // The audit ids show the order of the statements in one transaction (CR1v-20); what the device
    // relies on is the next assertion: the suspended credential still gets the signed `released`.
    expect(BigInt(released[0].id)).toBeLessThan(BigInt(suspended[0].id));
    // The suspended credential still fetches its signed lifecycle, and nothing else.
    expect((await rules(d)).lifecycle).toEqual({ state: 'released', reason: 'misuse' });
    const s = await deviceInject(env, d, { method: 'GET', url: '/v1/device/sync?revision=0' });
    expect(s.statusCode).toBe(401);
    expect(JSON.parse(s.body).error.code).toBe('device_revoked');
    // After 7 days the credential gets nothing at all.
    env.clock.advance(7 * 86_400_000 + 1000);
    expect((await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' })).statusCode).toBe(401);
  });

  it('incident containment (a family, or *): signed paused, never released', async () => {
    const one = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Cy', birthYear: 2013, birthMonth: 7 }] });
    const d1 = await enrollDevice(env.deps, one.children[0]!);
    const d2 = await enrollDevice(env.deps, other.children[0]!);
    await containIncident(env.deps, one.orgId);
    expect((await device(d1.id)).lifecycle_state).toBe('paused');
    expect((await device(d2.id)).lifecycle_state).toBe('active');
    expect((await rules(d1)).lifecycle.state).toBe('paused');
    const releasedBefore = (await env.sys.query(`SELECT count(*)::int AS n FROM devices WHERE lifecycle_state = 'released'`)).rows[0].n;
    const n = await containIncident(env.deps, '*');
    expect(n).toBeGreaterThan(1);
    const states = (await env.sys.query(`SELECT DISTINCT lifecycle_state FROM devices WHERE lifecycle_reason = 'incident'`)).rows.map((r: { lifecycle_state: string }) => r.lifecycle_state);
    expect(states).toEqual(['paused']);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM devices WHERE lifecycle_state = 'released'`)).rows[0].n).toBe(releasedBefore);
    expect((await rules(d2)).lifecycle.state).toBe('paused');
    const s = await deviceInject(env, d2, { method: 'GET', url: '/v1/device/sync?revision=0' });
    expect(JSON.parse(s.body).error.code).toBe('device_revoked');
  });
});

describe('OK-163a AC8 removal-started (RC14-7)', () => {
  let fam: FamilyFixture;
  let c: Client;
  beforeAll(async () => {
    fam = await makeFamily(env.deps, { parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Ed', birthYear: 2013, birthMonth: 3 }] });
  });
  const started = (d: EnrolledDevice, body: object) => deviceInject(env, d, { method: 'POST', url: '/v1/device/removal-started', payload: body });

  it('with an open approval: ended (removed_with_approval), revoked, and the next rules are a signed ended', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.post(`/v1/family/devices/${d.id}/removal-approvals`)).status).toBe(201);
    env.clock.advance(60_000);
    const r = await started(d, { via: 'approval' });
    expect(r.statusCode, r.body).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ state: 'ended', reason: 'removed_with_approval' });
    expect(await device(d.id)).toMatchObject({ lifecycle_state: 'ended', lifecycle_reason: 'removed_with_approval', credential_status: 'revoked' });
    const a = (await env.sys.query(`SELECT started_at FROM device_removal_approvals WHERE device_id = $1`, [d.id])).rows;
    expect(new Date(a[0].started_at).toISOString()).toBe(env.clock.iso());
    expect((await rules(d)).lifecycle).toEqual({ state: 'ended', reason: 'removed_with_approval' });
    expect(await audits('device.removal_started', d.id)).toHaveLength(1);
    // Every other route: device_revoked.
    expect((await started(d, { via: 'approval' })).statusCode).toBe(401);
    // The device leaves the family's device count.
    expect((await c.get('/v1/family/children')).body.items[0].devices).toBe(0);
  });

  it('without a live approval → 409, and nothing changes', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    expect((await started(d, { via: 'approval' })).statusCode).toBe(409);
    c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.post(`/v1/family/devices/${d.id}/removal-approvals`)).status).toBe(201);
    env.clock.advance(600_000);
    const r = await started(d, { via: 'approval' });
    expect(r.statusCode).toBe(409);
    expect(JSON.parse(r.body).error.code).toBe('no_removal_approval');
    expect((await device(d.id)).lifecycle_state).toBe('active');
  });

  it('with a code a parent was shown: ended; a counter no parent was shown → 409; a used one → 409', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    const counter = removalCounter(env.clock.now());
    const code = (n: number) => removalCode(d.removalSecret, n);
    // Computing the step counter is easy; it proves nothing until a parent has been shown its code.
    expect((await started(d, { via: 'code', counter, code: code(counter) })).statusCode).toBe(409);
    c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.post(`/v1/family/devices/${d.id}/removal-code`)).body.counter).toBe(counter);
    expect((await started(d, { via: 'code', counter: counter + 5, code: code(counter + 5) })).statusCode).toBe(409);
    await env.sys.query(`UPDATE devices SET last_removal_counter = $2 WHERE id = $1`, [d.id, counter]);
    expect((await started(d, { via: 'code', counter, code: code(counter) })).statusCode).toBe(409);
    await env.sys.query(`UPDATE devices SET last_removal_counter = NULL WHERE id = $1`, [d.id]);
    env.clock.advance(30_000);
    const r = await started(d, { via: 'code', counter, code: code(counter) });
    expect(r.statusCode, r.body).toBe(200);
    expect(await device(d.id)).toMatchObject({ lifecycle_state: 'ended', lifecycle_reason: 'removed_with_approval', last_removal_counter: counter });
    // The shown step is used; a next step shown with it (under 2 minutes left) stays unused.
    const rows = (await env.sys.query(`SELECT via, counter, started_at FROM device_removal_approvals WHERE device_id = $1 ORDER BY counter`, [d.id])).rows;
    expect(rows[0]).toMatchObject({ via: 'code', counter });
    expect(new Date(rows[0].started_at).toISOString()).toBe(env.clock.iso());
    expect(rows.slice(1).every((x: { counter: number; started_at: Date | null }) => x.counter === counter + 1 && x.started_at === null)).toBe(true);
  });

  it('an ended device cannot be approved again (409), and code approvals never reach the signed rules', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(await rules(d)).not.toHaveProperty('removal_allowed_until');
    await c.post(`/v1/family/devices/${d.id}/removal-approvals`);
    await started(d, { via: 'approval' });
    const r = await c.post(`/v1/family/devices/${d.id}/removal-approvals`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('device_ended');
    expect((await c.post(`/v1/family/devices/${d.id}/removal-code`)).status).toBe(409);
  });
});

describe('OK-163a AC10 device events: removal_attempt', () => {
  const post = (d: EnrolledDevice, body: object) => deviceInject(env, d, { method: 'POST', url: '/v1/device/events', payload: body });

  it('stores kind and time in device_removal_events', async () => {
    const d = await freshDevice();
    const at = env.clock.iso(-60_000);
    const r = await post(d, { events: [{ type: 'removal_attempt', kind: 'uninstall', at }, { type: 'removal_attempt', kind: 'admin_uninstall', at }] });
    expect(r.statusCode, r.body).toBe(200);
    // CC-6 (OK-163b): a result per event.
    expect(JSON.parse(r.body)).toEqual({ accepted: 2, results: [{ result: 'accepted' }, { result: 'accepted' }] });
    const rows = (await env.sys.query(`SELECT organization_id, kind, at FROM device_removal_events WHERE device_id = $1 ORDER BY kind`, [d.id])).rows;
    expect(rows.map((x: { kind: string }) => x.kind)).toEqual(['admin_uninstall', 'uninstall']);
    expect(rows[0].organization_id).toBe(f.orgId);
    expect(new Date(rows[0].at).toISOString()).toBe(at);
  });

  it('refuses an extra field and a time out of the window, storing nothing (an unknown kind is stored as other since CC-6, OK-163b)', async () => {
    const d = await freshDevice();
    for (const e of [
      { type: 'removal_attempt', kind: 'Factory Reset', at: env.clock.iso() },
      { type: 'removal_attempt', kind: 'vpn', at: env.clock.iso(), app: 'com.vpn' },
    ]) {
      expect((await post(d, { events: [e] })).statusCode, JSON.stringify(e)).toBe(400);
    }
    // The time window (v1.2 review, mutant M2): at most 7 days old, at most 5 minutes ahead → else 422.
    for (const at of [env.clock.iso(3_600_000), env.clock.iso(5 * 60_000 + 1000), env.clock.iso(-7 * 86_400_000 - 1000), env.clock.iso(-32 * 86_400_000)]) {
      const r = await post(d, { events: [{ type: 'removal_attempt', kind: 'vpn', at }] });
      expect(r.statusCode, at).toBe(422);
      expect(JSON.parse(r.body).error.code).toBe('event_time_out_of_range');
    }
    for (const at of [env.clock.iso(5 * 60_000), env.clock.iso(-7 * 86_400_000 + 1000)]) {
      expect((await post(d, { events: [{ type: 'removal_attempt', kind: 'vpn', at }] })).statusCode, at).toBe(200);
    }
    await env.sys.query(`DELETE FROM device_removal_events WHERE device_id = $1`, [d.id]);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_events WHERE device_id = $1`, [d.id])).rows[0].n).toBe(0);
  });
});

// ───────────── v1.2 code review fixes (04-code-review1-v1.2, 04-code-review2-v1.2) ─────────────

/** The signed payload as served, whichever variant (full rules or lifecycle-only). */
async function signed(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  const envelope = JSON.parse(r.body) as { payload_b64: string; signature_b64: string; key_id: string };
  return { envelope, payload: JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8')) };
}

describe('CR2v-1 protection_until never moves later (RK-20)', () => {
  it('a birth date edited to a younger child keeps the first protection_until; an older one moves it earlier', async () => {
    // An under-13 (OK-142a: a teen's downgrading edit waits, so it would not reach the profile).
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Ty', birthYear: 2015, birthMonth: 6 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!);
    expect((await rules(d)).protection_until).toBe('2033-06-01');
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const younger = await c.req('PATCH', `/v1/family/children/${fam.children[0]!.id}`, { birth_year: 2016, birth_month: 9 });
    expect(younger.status, JSON.stringify(younger.body)).toBe(200);
    expect((await rules(d)).protection_until).toBe('2033-06-01');
    // A device enrolled after the edit gets the same, first date.
    const later = await enrollDevice(env.deps, fam.children[0]!);
    expect((await rules(later)).protection_until).toBe('2033-06-01');
    // Back and forth changes nothing; an older birth date moves it earlier, for good.
    await c.req('PATCH', `/v1/family/children/${fam.children[0]!.id}`, { birth_year: 2015, birth_month: 6 });
    expect((await rules(d)).protection_until).toBe('2033-06-01');
    await c.req('PATCH', `/v1/family/children/${fam.children[0]!.id}`, { birth_year: 2015, birth_month: 2 });
    expect((await rules(d)).protection_until).toBe('2033-02-01');
    await c.req('PATCH', `/v1/family/children/${fam.children[0]!.id}`, { birth_year: 2017, birth_month: 2 });
    expect((await rules(d)).protection_until).toBe('2033-02-01');
    // The stored value, set at the child's creation, is what every document carries.
    const row = (await env.sys.query(`SELECT protection_until::text AS p FROM child_profiles WHERE user_id = $1`, [fam.children[0]!.id])).rows[0];
    expect(row.p).toBe('2033-02-01');
  });
});

describe('CR2v-3 / CR2v-6 a signed lifecycle-only ended on child or device removal', () => {
  it('removing a child: ended before the revoke; the next fetch is a signed lifecycle-only ended, with no rules', async () => {
    const fam = await makeFamily(env.deps, { parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Lu', birthYear: 2014, birthMonth: 5 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!);
    expect((await rules(d)).lifecycle.state).toBe('active');
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.req('DELETE', `/v1/family/children/${fam.children[0]!.id}`, { confirm_name: 'Lu' })).status).toBe(204);
    expect(await device(d.id)).toMatchObject({ lifecycle_state: 'ended', lifecycle_reason: 'child_removed', credential_status: 'revoked' });
    const { envelope, payload } = await signed(d);
    expect(familyRulesLifecycleV1.parse(payload)).toEqual({
      type: 'family-rules',
      schema: 'family-rules.v1',
      minor: payload.minor,
      device_id: d.id,
      revision: payload.revision,
      issued_at: env.clock.iso(),
      not_after: new Date(env.clock.t + 8 * 86_400_000).toISOString(),
      server_time: env.clock.iso(),
      lifecycle: { state: 'ended', reason: 'child_removed' },
      removal_protection: 'off',
      removal_secret_version: 1,
      protection_until: '2032-05-01',
    });
    // Data minimisation: no rules, lists, budgets, names, or the child's ids.
    const text = Buffer.from(envelope.payload_b64, 'base64').toString('utf8');
    for (const leak of ['"rules"', 'protected_domains', 'adults', 'budget', 'Ana', fam.children[0]!.id, fam.orgId]) expect(text).not.toContain(leak);
    // The release table says off (the Rust verifier reads such a document: family_rules_fixture.rs).
    expect(protectionState(payload, env.clock.now())).toEqual({ state: 'off', reason: 'ended' });
    // Every other route: 401; after 7 days, family-rules too.
    expect((await deviceInject(env, d, { method: 'GET', url: '/v1/device/sync?revision=0' })).statusCode).toBe(401);
    env.clock.advance(7 * 86_400_000 + 1000);
    expect((await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' })).statusCode).toBe(401);
  });

  it('revoking a device: the same signed lifecycle-only ended', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Mo', birthYear: 2015, birthMonth: 3 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!);
    const actor = { kind: 'user' as const, userId: fam.parents[0]!.id, organizationId: fam.orgId, orgRole: 'org_admin' as const, displayName: 'Ana', sessionId: '00000000-0000-4000-8000-000000000000', mfaVerified: true, authenticatedAt: env.clock.now() };
    await withScope(fam.orgId, () => withTx(env.deps.pool, (tx) => revokeDevice(env.deps, tx, actor, d.id)));
    expect(await device(d.id)).toMatchObject({ lifecycle_state: 'ended', lifecycle_reason: 'device_removed', credential_status: 'revoked' });
    const { payload } = await signed(d);
    expect(familyRulesLifecycleV1.parse(payload).lifecycle).toEqual({ state: 'ended', reason: 'device_removed' });
    expect(payload).not.toHaveProperty('rules');
    expect(protectionState(payload, env.clock.now())).toEqual({ state: 'off', reason: 'ended' });
  });

  it('released and paused devices get the lifecycle-only document too; paused keeps its protection', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Jo', birthYear: 2013, birthMonth: 8 }] });
    const d1 = await enrollDevice(env.deps, fam.children[0]!);
    await containIncident(env.deps, fam.orgId);
    const paused = (await signed(d1)).payload;
    expect(familyRulesLifecycleV1.parse(paused)).toMatchObject({ lifecycle: { state: 'paused', reason: 'incident' }, removal_protection: 'on', protection_until: '2031-08-01' });
    expect(protectionState(paused, env.clock.now())).toEqual({ state: 'on' });
    const fam2 = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Al', birthYear: 2012, birthMonth: 4 }] });
    const d2 = await enrollDevice(env.deps, fam2.children[0]!);
    await withScope(fam2.orgId, () => withTx(env.deps.pool, (tx) => suspendForMisuse(env.deps, tx, { organizationId: fam2.orgId, actor: { kind: 'system' } })));
    const released = (await signed(d2)).payload;
    expect(familyRulesLifecycleV1.parse(released).lifecycle).toEqual({ state: 'released', reason: 'misuse' });
    expect(protectionState(released, env.clock.now())).toEqual({ state: 'off', reason: 'released' });
  });

  it('an approved removal: the next fetch is a lifecycle-only ended', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Ri', birthYear: 2013, birthMonth: 1 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!);
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.post(`/v1/family/devices/${d.id}/removal-approvals`)).status).toBe(201);
    expect((await deviceInject(env, d, { method: 'POST', url: '/v1/device/removal-started', payload: { via: 'approval' } })).statusCode).toBe(200);
    const { payload } = await signed(d);
    expect(familyRulesLifecycleV1.parse(payload).lifecycle).toEqual({ state: 'ended', reason: 'removed_with_approval' });
  });

  it('a business device’s deactivation sets no family lifecycle', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Ny', birthYear: 2013, birthMonth: 1 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!);
    // Sanity: an active family device still gets its full rules.
    expect((await signed(d)).payload).toHaveProperty('rules');
    const biz = (await env.sys.query(`SELECT count(*)::int AS n FROM devices d JOIN organizations o ON o.id = d.organization_id WHERE o.kind = 'business' AND d.lifecycle_state <> 'active'`)).rows[0].n;
    expect(biz).toBe(0);
  });
});

describe('CR2v-4 removal-started {via: code} carries the code itself', () => {
  let fam: FamilyFixture;
  beforeAll(async () => {
    fam = await makeFamily(env.deps, { parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Iv', birthYear: 2013, birthMonth: 3 }] });
  });
  const started = (d: EnrolledDevice, body: object) => deviceInject(env, d, { method: 'POST', url: '/v1/device/removal-started', payload: body });
  const showCode = async (d: EnrolledDevice) => {
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const r = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(r.status).toBe(200);
    return r.body as { code: string; counter: number };
  };

  it('a counter without its code is 400; a wrong code for a shown step is 409, audited, and ends nothing', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    const shown = await showCode(d);
    expect((await started(d, { via: 'code', counter: shown.counter })).statusCode).toBe(400);
    const wrong = String((Number(shown.code) + 1) % 100_000_000).padStart(8, '0');
    const r = await started(d, { via: 'code', counter: shown.counter, code: wrong });
    expect(r.statusCode).toBe(409);
    expect(JSON.parse(r.body).error.code).toBe('no_removal_approval');
    expect((await device(d.id)).lifecycle_state).toBe('active');
    const denied = await audits('device.removal_started', d.id);
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({ result: 'denied' });
    expect(JSON.stringify(denied)).not.toContain(wrong);
    // The right code still works afterwards (a wrong try doesn't use the step).
    expect((await started(d, { via: 'code', counter: shown.counter, code: shown.code })).statusCode).toBe(200);
  });

  it('a shown code after its window is refused (mutant M3)', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    const shown = await showCode(d);
    // Its step, the 120-s edge the device still accepts it in (CC-4), then one 10-minute window.
    env.clock.t = (shown.counter + 1) * 600_000 + 120_000 + 10 * 60_000;
    expect((await started(d, { via: 'code', counter: shown.counter, code: shown.code })).statusCode).toBe(409);
    expect((await device(d.id)).lifecycle_state).toBe('active');
  });

  it('via approval never accepts a shown code’s row (mutant M4)', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    await showCode(d);
    const r = await started(d, { via: 'approval' });
    expect(r.statusCode).toBe(409);
    expect((await device(d.id)).lifecycle_state).toBe('active');
  });

  it('the code of another device’s secret is refused', async () => {
    const d = await enrollDevice(env.deps, fam.children[0]!);
    const other = await enrollDevice(env.deps, fam.children[0]!);
    const shown = await showCode(d);
    expect((await started(d, { via: 'code', counter: shown.counter, code: removalCode(other.removalSecret, shown.counter) })).statusCode).toBe(409);
  });
});

describe('CR1v-5 the signed rules carry the approval’s issued_at', () => {
  it('removal_allowed_issued_at is the approval time, also in a document issued later', async () => {
    const d = await freshDevice();
    const c = await ana();
    const r = await c.post(`/v1/family/devices/${d.id}/removal-approvals`);
    expect(r.status).toBe(201);
    env.clock.advance(5 * 60_000);
    const p = await rules(d);
    expect(p).toMatchObject({ removal_allowed_until: r.body.expires_at, removal_allowed_issued_at: r.body.approved_at });
    expect(p.issued_at).not.toBe(r.body.approved_at);
    expect(protectionState(p, new Date(Date.parse(p.issued_at) + 60_000))).toEqual({ state: 'off', reason: 'removal_allowed' });
  });
});

describe('CR1v-4 / CR2v-10 the co-parent notices', () => {
  const notes = async (deviceId: string) =>
    (await env.sys.query(`SELECT user_id, kind, email_template, title, body FROM notifications WHERE ref_id = $1 ORDER BY created_at, id`, [deviceId])).rows;

  it('turning protection on and off both notify the co-parent with removal_protection_changed', async () => {
    const d = await freshDevice();
    const c = await ana();
    expect((await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'off' })).status).toBe(200);
    expect((await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'on' })).status).toBe(200);
    expect(await notes(d.id)).toEqual([
      { user_id: f.parents[1]!.id, kind: 'removal_protection_off', email_template: 'removal_protection_changed', title: 'notify.family.removal_protection_changed.off.title', body: 'notify.family.removal_protection_changed.off.body' },
      { user_id: f.parents[1]!.id, kind: 'removal_protection_on', email_template: 'removal_protection_changed', title: 'notify.family.removal_protection_changed.on.title', body: 'notify.family.removal_protection_changed.on.body' },
    ]);
  });

  it('the bell says what happened; the email names nobody and no device', async () => {
    const d = await freshDevice();
    await env.drain();
    env.email.sent.length = 0;
    const c = await ana();
    await c.put(`/v1/family/devices/${d.id}/removal-protection`, { state: 'off' });
    await c.post(`/v1/family/devices/${d.id}/removal-code`);
    const marc = await login(env.app, f.parents[1]!.email, f.parents[1]!.password);
    const bell = (await marc.get('/v1/me/notifications')).body.items.slice(0, 2).map((n: { title: string }) => n.title);
    expect(bell).toEqual(['A removal code was viewed', 'Removal protection was turned off for a device']);
    await env.drain();
    const sent = env.email.sent.filter((m) => m.to === f.parents[1]!.email);
    expect(sent.map((m) => m.familyTemplate).sort()).toEqual(['removal_code_viewed', 'removal_protection_changed']);
    for (const m of sent) for (const leak of ['Maya', 'Moreno', 'Ana', 'MacBook', 'Test laptop', d.id, maya]) expect(JSON.stringify(m)).not.toContain(leak);
  });
});

describe('OK-163a AC3 production enrolment returns the removal secret once (CR1v-11)', () => {
  it('the real enrol route issues the secret in its transaction and returns it once; nothing returns it again', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Ka', birthYear: 2014, birthMonth: 2 }] });
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const open = JSON.parse((await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Ka’s laptop', os: 'windows', install_fingerprint: newFingerprint() } })).body);
    expect((await c.post(`/v1/devices/link-requests/${open.request_id}/approve`, approveBody(env.deps, open.request_id, fam.children[0]!.id))).status).toBe(200);
    const tok = JSON.parse((await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${open.request_id}/token`, payload: { poll_secret: open.poll_secret } })).body);
    // OK-111: a child's device enrols with its own key and signs its calls.
    const { deviceKey, device_public_key } = newDeviceKey();
    const body = { code: tok.enrollment_code, device_name: 'Ka’s laptop', os: 'windows', os_version: '11', agent_version: '0.2.0', device_public_key };
    const res = await env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: body });
    expect(res.statusCode, res.body).toBe(201);
    const enrolled = JSON.parse(res.body);
    expect(enrolled.removal_secret).toEqual({ secret_b64: expect.any(String), version: 1 });
    const secret = Buffer.from(enrolled.removal_secret.secret_b64, 'base64');
    expect(secret).toHaveLength(32);
    // It is the device's stored secret (the parent's code matches it), with the configured default.
    expect(await device(enrolled.device_id)).toMatchObject({ removal_secret_version: 1, removal_protection: 'on' });
    const shown = await c.post(`/v1/family/devices/${enrolled.device_id}/removal-code`);
    expect(shown.body.code).toBe(removalCode(secret, shown.body.counter));
    // Never again: the code is single use, and no device or parent route carries the secret.
    const again = await env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: body });
    // A used code is 410 link_expired (OK-155 AC3, OK-111 AC3).
    expect(again.statusCode).toBe(410);
    expect(again.body).not.toContain(enrolled.removal_secret.secret_b64);
    for (const url of ['/v1/device/family-rules']) {
      const r = await env.app.inject({ method: 'GET', url, headers: signedHeaders(env, { credential: enrolled.device_credential, deviceKey }, 'GET', url) });
      expect(r.statusCode, url).toBe(200);
      const decoded = Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8');
      expect(decoded + r.body).not.toContain(enrolled.removal_secret.secret_b64);
    }
    expect(JSON.stringify((await c.get('/v1/family/devices')).body)).not.toContain(enrolled.removal_secret.secret_b64);
  });

  it('a business device’s enrolment carries no removal secret', async () => {
    const { makeOrg } = await import('./helpers');
    const org = await makeOrg(env, 'rpbiz');
    const code = (await org.admin.post('/v1/admin/enrollment-codes', { user_id: org.users.emp!.id })).body.code;
    const res = await env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: { enrollment_code: code, device_name: 'Work', os: 'macos', os_version: '15', agent_version: '0.2.0' } });
    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body)).not.toHaveProperty('removal_secret');
  });
});

describe('CR1v-17 the code route is limited per session, not per address', () => {
  it('a second session from the same address is still served after the first is limited', async () => {
    const d = await freshDevice();
    const first = await ana();
    for (let i = 0; i < env.deps.config.removalCodeRateLimitPerMinute; i++) await first.post(`/v1/family/devices/${d.id}/removal-code`);
    expect((await first.post(`/v1/family/devices/${d.id}/removal-code`)).status).toBe(429);
    const second = await ana();
    expect((await second.post(`/v1/family/devices/${d.id}/removal-code`)).status).toBe(200);
  });
});

describe('CR2v-9 the device events route is limited per device', () => {
  it('429 past the limit, for that device only', async () => {
    const d = await freshDevice();
    const other = await freshDevice();
    const post = (x: EnrolledDevice) =>
      deviceInject(env, x, { method: 'POST', url: '/v1/device/events', payload: { events: [{ type: 'removal_attempt', kind: 'vpn', at: env.clock.iso() }] } });
    const statuses: number[] = [];
    for (let i = 0; i < env.deps.config.deviceEventsRateLimitPerMinute + 1; i++) statuses.push((await post(d)).statusCode);
    expect(statuses.slice(0, -1).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await post(other)).statusCode).toBe(200);
  });
});

it.todo('OK-163a AC8: with a frozen clock no device_silent alert is written 31 min after an approved removal (the silence sweep is OK-207)');
