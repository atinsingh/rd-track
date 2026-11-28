import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setConsentStatus } from '../src/modules/family-consent';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-164 AC1 and AC5 (PRD FR-7, FR-87): `GET /v1/family/devices`, what the Removal protection
 * screen and the Rules row read. Each of the family's children's devices, with its protection
 * (protected, not protected yet, or turned off by a parent), whether a parent code can be shown
 * for it, and an open approval's expiry. While consent is revoked or rejected the switch is
 * locked off, with the reason. Never another family's devices, and never what a child tried
 * (OK-164 AC6: no attempt kind reaches this screen).
 */

let env: TestEnv;
let f: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let mac: EnrolledDevice;
let pc: EnrolledDevice;
let samPc: EnrolledDevice;
let theirs: EnrolledDevice;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ removalProtectionDefault: 'off' });
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Sam', birthYear: 2011, birthMonth: 3 },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Lees', consent: 'verified', children: [{ name: 'Ada', birthYear: 2016, birthMonth: 2 }] });
  mac = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s MacBook' });
  pc = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s PC', os: 'windows' });
  samPc = await enrollDevice(env.deps, f.children[1]!, undefined, { name: 'Sam’s laptop', os: 'windows' });
  theirs = await enrollDevice(env.deps, other.children[0]!, undefined, { name: 'Ada’s laptop' });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
});

const list = async () => {
  const r = await ana.get('/v1/family/devices');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { items: Record<string, unknown>[]; protection_locked: string | null };
};
const byId = async (id: string) => (await list()).items.find((d) => d.id === id)!;

describe('OK-164 GET /v1/family/devices', () => {
  it("lists this family's children's devices only, by child, each with its protection", async () => {
    const body = await list();
    expect(body.protection_locked).toBeNull();
    expect(body.items.map((d) => d.id)).toEqual([mac.id, pc.id, samPc.id]);
    expect(body.items.map((d) => d.id)).not.toContain(theirs.id);
    expect(body.items[0]).toEqual({
      id: mac.id,
      child_id: f.children[0]!.id,
      child_name: 'Maya',
      name: 'Maya’s MacBook',
      os: 'macos',
      removal_protection: 'off',
      protection: 'not_protected',
      // CC-2: what holds (the switch and the device's own report).
      effective: 'off',
      turned_off_at: null,
      parent_code: true,
      removal_allowed_until: null,
      // OK-145 AC3: the last heartbeat and whether it is within 10 minutes (none yet here).
      last_seen_at: body.items[0]!.last_seen_at,
      online: body.items[0]!.online,
    });
  });

  it('protected after it is turned on; "turned off" (with the time) after a parent turns it off', async () => {
    expect((await ana.put(`/v1/family/devices/${mac.id}/removal-protection`, { state: 'on' })).status).toBe(200);
    // On, but the device hasn't confirmed it yet (CC-2).
    expect(await byId(mac.id)).toMatchObject({ removal_protection: 'on', protection: 'protected', effective: 'waiting', turned_off_at: null });
    env.clock.advance(1000);
    expect((await ana.put(`/v1/family/devices/${mac.id}/removal-protection`, { state: 'off' })).status).toBe(200);
    const off = await byId(mac.id);
    expect(off).toMatchObject({ removal_protection: 'off', protection: 'turned_off' });
    // The audit row's time (the database clock, not the test clock).
    expect(Date.parse(off.turned_off_at as string)).not.toBeNaN();
    expect((await ana.put(`/v1/family/devices/${mac.id}/removal-protection`, { state: 'on' })).status).toBe(200);
    expect(await byId(mac.id)).toMatchObject({ protection: 'protected', turned_off_at: null });
  });

  it('shows an open approval until it expires', async () => {
    const r = await ana.post(`/v1/family/devices/${pc.id}/removal-approvals`);
    expect(r.status).toBe(201);
    expect((await byId(pc.id)).removal_allowed_until).toBe(r.body.expires_at);
    env.clock.advance(10 * 60_000 + 1000);
    expect((await byId(pc.id)).removal_allowed_until).toBeNull();
  });

  it('a device with no removal secret offers no parent code', async () => {
    await env.sys.query('UPDATE devices SET removal_secret_enc = NULL WHERE id = $1', [samPc.id]);
    expect((await byId(samPc.id)).parent_code).toBe(false);
  });

  it('never names what a child tried (AC6): no attempt kind in the response', async () => {
    await env.sys.query(`INSERT INTO device_removal_events (organization_id, device_id, kind, at) VALUES ($1, $2, 'extension', now())`, [f.orgId, samPc.id]);
    const raw = JSON.stringify(await list());
    expect(raw).not.toMatch(/"kind"|extension|uninstall|stop_service|device_admin/);
  });

  it('leaves out ended devices', async () => {
    const gone = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Old laptop' });
    expect((await list()).items.map((d) => d.id)).toContain(gone.id);
    await env.sys.query(`UPDATE devices SET credential_status = 'revoked', lifecycle_state = 'ended', lifecycle_reason = 'device_removed', lifecycle_at = now() WHERE id = $1`, [gone.id]);
    expect((await list()).items.map((d) => d.id)).not.toContain(gone.id);
  });

  it('while consent is revoked: locked off, with the reason', async () => {
    const id = (await env.sys.query(`SELECT id FROM family_consent_records WHERE organization_id = $1`, [f.orgId])).rows[0].id;
    await withScope(f.orgId, () => withTx(env.deps.pool, (tx) => setConsentStatus(env.deps, tx, { organizationId: f.orgId, id, status: 'revoked', actor: { kind: 'system' } })));
    const body = await list();
    expect(body.protection_locked).toBe('consent');
    for (const d of body.items) expect(d).toMatchObject({ removal_protection: 'off', protection: 'not_protected' });
  });
});
