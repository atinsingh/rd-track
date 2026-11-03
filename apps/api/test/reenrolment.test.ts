import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFINER_ALLOWLIST } from '../src/db/definer-allowlist';
import { withScope } from '../src/db/tenant-scope';
import { fingerprintHmac } from '../src/modules/devices/links';
import { childForTier, tierAt } from '../src/modules/visibility';
import { connectChildDevice, deviceInject, linkChild, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-110b: re-enrolment across families and after a removal (FR-18, FR-78, FR-4, RK-15,
 * ADR-0013; review S2-3). A computer active in family A that family B approves for one of its
 * children is ended in A (signed `ended`, then 401 `device_revoked`), and both families get a
 * `device_reenrolled` alert whose data is `{device_name}` only. A computer a removed teen used
 * in the last 90 days (`child_tombstones`) can be bound, but its new child starts in the
 * category tier with a pending change; after 90 days it is a fresh computer.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
const FP = (c: string) => c.repeat(64);
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let c: FamilyFixture;
let avaLaptop: EnrolledDevice;

const alertsOf = async (orgId: string) =>
  (await env.sys.query(`SELECT child_id, device_id, kind, data FROM family_alerts WHERE organization_id = $1 AND kind = 'device_reenrolled' ORDER BY created_at, id`, [orgId])).rows;
const tierNow = (orgId: string, childId: string) => withScope(orgId, async () => tierAt(await childForTier(env.deps.pool, childId), env.clock.now()));
const pending = async (childId: string) => (await env.sys.query(`SELECT * FROM pending_profile_changes WHERE child_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [childId])).rows;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Ava', birthYear: 2015, birthMonth: 4 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Ben'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2015, birthMonth: 6 }] });
  c = await makeFamily(env.deps, {
    name: 'The Gamma family',
    parents: ['Cy'],
    consent: 'verified',
    children: [
      { name: 'Tess', birthYear: 2010, birthMonth: 2 },
      { name: 'Una', birthYear: 2016, birthMonth: 8 },
      { name: 'Vic', birthYear: 2016, birthMonth: 9 },
      { name: 'Wes', birthYear: 2010, birthMonth: 5 },
    ],
  });
  avaLaptop = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Ava’s laptop', fingerprint: FP('a') });
});
afterAll(() => env.close());

describe('OK-110b AC1 a computer moves from family A to family B', () => {
  it('B’s approval ends it in A: the signed `ended`, then 401 device_revoked on every other route', async () => {
    await linkChild(env, b, b.children[0]!.id, { name: 'Family PC', fingerprint: FP('a'), stopBefore: 'token' });
    const rules = await deviceInject(env, avaLaptop, { method: 'GET', url: '/v1/device/family-rules' });
    expect(rules.statusCode, rules.body).toBe(200);
    const doc = JSON.parse(Buffer.from(JSON.parse(rules.body).payload_b64, 'base64').toString('utf8'));
    expect(doc.lifecycle).toEqual({ state: 'ended', reason: 'reenrolled' });
    expect(doc).not.toHaveProperty('rules');
    const other = await deviceInject(env, avaLaptop, { method: 'GET', url: '/v1/device/requests' });
    expect(other.statusCode).toBe(401);
    expect(JSON.parse(other.body).error.code).toBe('device_revoked');
  });

  it('both families get a device_reenrolled alert with {device_name} only; nothing of the other family', async () => {
    await env.drain();
    const inA = await alertsOf(a.orgId);
    const inB = await alertsOf(b.orgId);
    expect(inA).toEqual([{ child_id: a.children[0]!.id, device_id: avaLaptop.id, kind: 'device_reenrolled', data: { device_name: 'Ava’s laptop' } }]);
    expect(inB).toEqual([{ child_id: b.children[0]!.id, device_id: null, kind: 'device_reenrolled', data: { device_name: 'Family PC' } }]);
    for (const [fam, otherFam] of [
      [a, b],
      [b, a],
    ] as const) {
      const parent = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
      const list = await parent.get('/v1/family/alerts');
      const item = list.body.items.find((i: { kind: string }) => i.kind === 'device_reenrolled');
      expect(item, fam.name).toBeDefined();
      const json = JSON.stringify(list.body);
      for (const leak of [otherFam.name, otherFam.orgId, otherFam.parents[0]!.email, otherFam.parents[0]!.displayName, otherFam.children[0]!.id, otherFam.children[0]!.displayName]) {
        expect(json, `${fam.name} sees ${leak}`).not.toContain(leak);
      }
    }
  });

  it('the job runs once: a second drain writes nothing more', async () => {
    await env.drain();
    expect(await alertsOf(a.orgId)).toHaveLength(1);
    expect(await alertsOf(b.orgId)).toHaveLength(1);
  });

  it('a computer with no device in another family raises nothing', async () => {
    await linkChild(env, b, b.children[0]!.id, { name: 'New tablet', fingerprint: FP('b'), stopBefore: 'token' });
    await env.drain();
    expect(await alertsOf(b.orgId)).toHaveLength(1);
  });

  it('the rebinding definer is on the allow-list', () => {
    expect(DEFINER_ALLOWLIST.map((d) => d.name)).toContain('rd_computer_rebound');
  });
});

describe('OK-110b AC2, AC3 a removed teen’s computer', () => {
  it('within 90 days: the new under-13 child is bound, but starts in the category tier with a pending change', async () => {
    const cy = await login(env.app, c.parents[0]!.email, c.parents[0]!.password);
    const tess = c.children[0]!;
    await connectChildDevice(env, c, tess.id, { name: 'Tess laptop', fingerprint: FP('c') });
    expect((await cy.req('DELETE', `/v1/family/children/${tess.id}`, { confirm_name: 'Tess' })).status).toBe(204);
    env.clock.advance(10 * DAY);
    await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
    const una = c.children[1]!;
    expect(await tierNow(c.orgId, una.id)).toBe('detail');
    await connectChildDevice(env, c, una.id, { name: 'Tess laptop', fingerprint: FP('c') });
    expect(await tierNow(c.orgId, una.id)).toBe('category');
    const p = await pending(una.id);
    expect(p).toHaveLength(1);
    expect(p[0].changes).toEqual({ birth_year: 2016 });
    expect(p[0].notice_revision).toBeGreaterThan(0);
    // The parents see why: the child's pending change (OK-158 renders it).
    expect((await cy.get(`/v1/family/children/${una.id}`)).body.pending_change).toMatchObject({ fields: ['birth_year'], effective_at: null });
    const audit = (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = 'profile.downgrade_requested' AND target_user_id = $1`, [una.id])).rows;
    expect(audit[0].metadata).toMatchObject({ fields: ['birth_year'], change_id: p[0].id, reason: 'tombstone' });
  });

  it('after 90 days the computer is a fresh one', async () => {
    const cy = await login(env.app, c.parents[0]!.email, c.parents[0]!.password);
    const wes = c.children[3]!;
    await connectChildDevice(env, c, wes.id, { name: 'Wes laptop', fingerprint: FP('d') });
    expect((await cy.req('DELETE', `/v1/family/children/${wes.id}`, { confirm_name: 'Wes' })).status).toBe(204);
    const hmac = fingerprintHmac(env.deps, FP('d'));
    // Only the owner may age a tombstone (rd_system has no UPDATE on it).
    const owner = new pg.Client({ connectionString: TEST_DB });
    await owner.connect();
    const tomb = await owner.query(`UPDATE child_tombstones SET deleted_at = $1 WHERE install_fingerprint_hmac = $2 RETURNING id`, [new Date(env.clock.t - 91 * DAY).toISOString(), hmac]);
    await owner.end();
    expect(tomb.rowCount).toBe(1);
    const vic = c.children[2]!;
    await connectChildDevice(env, c, vic.id, { name: 'Wes laptop', fingerprint: FP('d') });
    expect(await tierNow(c.orgId, vic.id)).toBe('detail');
    expect(await pending(vic.id)).toHaveLength(0);
  });
});
