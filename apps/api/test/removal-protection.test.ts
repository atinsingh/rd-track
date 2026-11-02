import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adultOn, familyRulesPayloadV1 } from '@openkin/contracts';
import { loadConfig } from '../src/config';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { decryptSecret, removalCode, removalCounter } from '../src/lib/crypto';
import { setConsentStatus } from '../src/modules/consent';
import { containIncident, suspendForMisuse } from '../src/modules/family/removal';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { Client, login, testEnv, type TestEnv } from './helpers';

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
const auth = (d: EnrolledDevice) => ({ authorization: `Device ${d.credential}` });

async function rules(d: EnrolledDevice) {
  const r = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: auth(d) });
  expect(r.statusCode, r.body).toBe(200);
  const envelope = JSON.parse(r.body) as { payload_b64: string };
  const payload = JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8'));
  familyRulesPayloadV1.parse(payload);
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
       WHERE table_name = 'devices' AND column_name LIKE ANY (ARRAY['removal_%', 'last_removal_counter', 'lifecycle_%']) ORDER BY 1`,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const by: Record<string, any> = Object.fromEntries(cols.rows.map((c: { column_name: string }) => [c.column_name, c]));
    expect(by.removal_secret_enc.data_type).toBe('bytea');
    expect(by.removal_secret_version.data_type).toBe('integer');
    expect(by.removal_protection).toMatchObject({ data_type: 'text', is_nullable: 'NO', column_default: "'off'::text" });
    expect(by.last_removal_counter.data_type).toBe('bigint');
    expect(by.lifecycle_state).toMatchObject({ is_nullable: 'NO', column_default: "'active'::text" });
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

describe('OK-163a AC2 the removal secret (RC14-9 default from configuration)', () => {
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

  it('new devices take removal_protection from REMOVAL_PROTECTION_DEFAULT, which defaults to off', async () => {
    expect(loadConfig().removalProtectionDefault).toBe('off');
    expect(loadConfig({ removalProtectionDefault: 'on' }).removalProtectionDefault).toBe('on');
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

describe('OK-163a AC3 the signed fields', () => {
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

describe('OK-163a step-up (≤ 5 min since the session last authenticated; RC14-2)', () => {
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

describe('OK-163a AC4 approval', () => {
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
    const held = env.app.inject({ method: 'GET', url: `/v1/device/sync?revision=${rev}&inbox=0`, headers: auth(pc) });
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

describe('OK-163a AC5 the parent code', () => {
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

  it('with under 2 minutes left in the step it also returns the next step’s code', async () => {
    const d = await freshDevice();
    // Forward to the next point with exactly 2 minutes left in a step, then sign in (step-up).
    let counter = removalCounter(env.clock.now());
    if ((counter + 1) * 600_000 - 120_000 < env.clock.t) counter += 1;
    const stepEnd = (counter + 1) * 600_000;
    env.clock.t = stepEnd - 120_000;
    const c = await ana();
    const at120 = await c.post(`/v1/family/devices/${d.id}/removal-code`);
    expect(at120.status).toBe(200);
    expect(at120.body.next).toBeUndefined();
    env.clock.t = stepEnd - 119_000;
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
    expect(notes).toEqual([{ user_id: f.parents[1]!.id, email_template: 'account_security', title: 'notify.family.account_security.title', ref_type: 'device', ref_id: d.id }]);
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

describe('OK-163a AC10 release states', () => {
  it('consent revoked or rejected: still active, with removal_protection off, and PUT {on} is refused (RC14-1)', async () => {
    for (const status of ['revoked', 'rejected'] as const) {
      const fam = await makeFamily(env.deps, { parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
      const d = await enrollDevice(env.deps, fam.children[0]!);
      expect((await rules(d)).removal_protection).toBe('on');
      const id = (await env.sys.query(`SELECT id FROM consent_records WHERE organization_id = $1`, [fam.orgId])).rows[0].id;
      if (status === 'rejected') {
        // A record moves pending → rejected; a later rejected record wins as the latest decision.
        await env.sys.query(
          `INSERT INTO consent_records (organization_id, parent_id, method, status, created_at, updated_at) VALUES ($1, $2, 'seeded', 'rejected', $3, $3)`,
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
      expect(r.status, status).toBe(409);
      expect(r.body.error.code).toBe('consent_not_verified');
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
    expect(BigInt(released[0].id)).toBeLessThan(BigInt(suspended[0].id));
    // The suspended credential still fetches its signed lifecycle, and nothing else.
    expect((await rules(d)).lifecycle).toEqual({ state: 'released', reason: 'misuse' });
    const s = await env.app.inject({ method: 'GET', url: '/v1/device/sync?revision=0', headers: auth(d) });
    expect(s.statusCode).toBe(401);
    expect(JSON.parse(s.body).error.code).toBe('device_revoked');
    // After 7 days the credential gets nothing at all.
    env.clock.advance(7 * 86_400_000 + 1000);
    expect((await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: auth(d) })).statusCode).toBe(401);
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
    const s = await env.app.inject({ method: 'GET', url: '/v1/device/sync?revision=0', headers: auth(d2) });
    expect(JSON.parse(s.body).error.code).toBe('device_revoked');
  });
});

describe('OK-163a AC9 removal-started (RC14-7)', () => {
  let fam: FamilyFixture;
  let c: Client;
  beforeAll(async () => {
    fam = await makeFamily(env.deps, { parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Ed', birthYear: 2013, birthMonth: 3 }] });
  });
  const started = (d: EnrolledDevice, body: object) => env.app.inject({ method: 'POST', url: '/v1/device/removal-started', headers: auth(d), payload: body });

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
    // Computing the step counter is easy; it proves nothing until a parent has been shown its code.
    expect((await started(d, { via: 'code', counter })).statusCode).toBe(409);
    c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.post(`/v1/family/devices/${d.id}/removal-code`)).body.counter).toBe(counter);
    expect((await started(d, { via: 'code', counter: counter + 5 })).statusCode).toBe(409);
    await env.sys.query(`UPDATE devices SET last_removal_counter = $2 WHERE id = $1`, [d.id, counter]);
    expect((await started(d, { via: 'code', counter })).statusCode).toBe(409);
    await env.sys.query(`UPDATE devices SET last_removal_counter = NULL WHERE id = $1`, [d.id]);
    env.clock.advance(30_000);
    const r = await started(d, { via: 'code', counter });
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

describe('OK-163a device events: removal_attempt', () => {
  const post = (d: EnrolledDevice, body: object) => env.app.inject({ method: 'POST', url: '/v1/device/events', headers: auth(d), payload: body });

  it('stores kind and time in device_removal_events', async () => {
    const d = await freshDevice();
    const at = env.clock.iso(-60_000);
    const r = await post(d, { events: [{ type: 'removal_attempt', kind: 'uninstall', at }, { type: 'removal_attempt', kind: 'admin_uninstall', at }] });
    expect(r.statusCode, r.body).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ accepted: 2 });
    const rows = (await env.sys.query(`SELECT organization_id, kind, at FROM device_removal_events WHERE device_id = $1 ORDER BY kind`, [d.id])).rows;
    expect(rows.map((x: { kind: string }) => x.kind)).toEqual(['admin_uninstall', 'uninstall']);
    expect(rows[0].organization_id).toBe(f.orgId);
    expect(new Date(rows[0].at).toISOString()).toBe(at);
  });

  it('refuses an unknown kind, an extra field and a time far in the future, storing nothing', async () => {
    const d = await freshDevice();
    for (const e of [
      { type: 'removal_attempt', kind: 'factory_reset', at: env.clock.iso() },
      { type: 'removal_attempt', kind: 'vpn', at: env.clock.iso(), app: 'com.vpn' },
      { type: 'removal_attempt', kind: 'vpn', at: env.clock.iso(3_600_000) },
    ]) {
      expect((await post(d, { events: [e] })).statusCode, JSON.stringify(e)).toBe(400);
    }
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_events WHERE device_id = $1`, [d.id])).rows[0].n).toBe(0);
  });
});
