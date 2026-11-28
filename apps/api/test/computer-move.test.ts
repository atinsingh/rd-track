import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFINER_ALLOWLIST } from '../src/db/definer-allowlist';
import { approveBody, connectChildDevice, deviceInject, devicePublicKeyB64, linkChild, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';
import { generateKeyPairSync } from 'node:crypto';

/**
 * Batch 2b gate, lane 1: CCc-3 + CR2c-1 + CR2c-6 (Critical). Another family's approval never ends
 * a family's protected device (FR-7: protection lifts only on what a child can't forge). Family
 * A's device on a computer ends when family B links that computer only on proof from the
 * computer (A's device, signed with its key, said it is leaving for B's request), on A's
 * parent's approval (FR-87, step-up), or when A removes the child. Until then B's enrolment
 * completes, A's device stays active and protected, A's parents are told (no child data, nothing
 * of B), and B learns nothing of another family. Every link request carries the fingerprint.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const FP = (c: string) => c.repeat(64);
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let avaLaptop: EnrolledDevice;
let avaDesktop: EnrolledDevice;

const lifecycle = async (d: EnrolledDevice) => (await env.sys.query(`SELECT lifecycle_state, lifecycle_reason, credential_status, move_held_at FROM devices WHERE id = $1`, [d.id])).rows[0];
const alertsOf = async (orgId: string) => (await env.sys.query(`SELECT kind, data FROM family_alerts WHERE organization_id = $1 ORDER BY created_at, id`, [orgId])).rows;
const noticesOf = async (orgId: string) =>
  (await env.sys.query(`SELECT user_id, kind, email_template, ref_type, ref_id, title, body FROM notifications WHERE organization_id = $1 ORDER BY created_at, id`, [orgId])).rows;
async function signedDoc(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  return { status: r.statusCode, doc: r.statusCode === 200 ? JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8')) : null };
}
/** B's computer enrols with the code its approved request brought. */
async function enrolB(code: string) {
  const key = generateKeyPairSync('ed25519');
  const r = await env.app.inject({
    method: 'POST',
    url: '/v1/devices/enroll',
    payload: { code, os: 'macos', os_version: '15.6', device_public_key: devicePublicKeyB64(key.publicKey), device_name: 'Family PC', agent_version: '0.3.0' },
  });
  expect(r.statusCode, r.body).toBe(201);
  return JSON.parse(r.body);
}

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana', 'Al'], consent: 'verified', children: [{ name: 'Ava', birthYear: 2015, birthMonth: 4 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Ben'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2015, birthMonth: 6 }] });
  avaLaptop = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Ava’s laptop', fingerprint: FP('a') });
  avaDesktop = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Ava’s desktop', fingerprint: FP('f') });
  await env.drain();
});
afterAll(() => env.close());

describe('CR2c-6 every link request carries the computer’s fingerprint', () => {
  // ADR-0019: Track's computer app sends no fingerprint, so the request is taken; a family can
  // still never approve one without it (the next test, 422 fingerprint_required).
  it('a link request without install_fingerprint is taken (Track’s app), and links to Track', async () => {
    const r = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', payload: { device_name: 'Laptop', os: 'macos' } });
    expect(r.statusCode).toBe(201);
    expect(JSON.parse(r.body).approve_url).toMatch(new RegExp(`^${env.deps.config.webUrl}/connect\\?`));
  });

  it('an older request with none can’t be approved for a family child (422 fingerprint_required)', async () => {
    const id = (
      await env.sys.query(`SELECT rd_link_request_create($1, $2, $3, $4, NULL, NULL, $5, $6) AS id`, [
        'f'.repeat(64),
        'ABCD-EFGH',
        'Old laptop',
        'macos',
        new Date(NOW + 300_000).toISOString(),
        new Date(NOW).toISOString(),
      ])
    ).rows[0].id as string;
    const ben = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
    const r = await ben.post(`/v1/devices/link-requests/${id}/approve`, approveBody(env.deps, id, b.children[0]!.id, { nearby: true }));
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('fingerprint_required');
  });
});

describe('CR2c-1 probe: B approves a request carrying A’s fingerprint, without the computer', () => {
  let code: string;
  it('the approval ends nothing in A: A’s device still gets its rules and stays active', async () => {
    const link = await linkChild(env, b, b.children[0]!.id, { name: 'Family PC', fingerprint: FP('a') });
    code = link.enrollmentCode!;
    const { status, doc } = await signedDoc(avaLaptop);
    expect(status).toBe(200);
    expect(doc.lifecycle).toEqual({ state: 'active' });
    expect(doc).toHaveProperty('rules');
    expect(await lifecycle(avaLaptop)).toMatchObject({ lifecycle_state: 'active', credential_status: 'active', move_held_at: null });
    await env.drain();
    expect(await alertsOf(a.orgId)).toEqual([]);
    expect(await alertsOf(b.orgId)).toEqual([]);
  });

  it('B’s enrolment completes without proof: A’s device stays protected, the move is held and A’s parents are told; B learns nothing', async () => {
    const enrolled = await enrolB(code);
    expect(enrolled.organization_id).toBe(b.orgId);
    await env.drain();
    expect(await lifecycle(avaLaptop)).toMatchObject({ lifecycle_state: 'active', credential_status: 'active' });
    expect((await lifecycle(avaLaptop)).move_held_at).not.toBeNull();
    const { doc } = await signedDoc(avaLaptop);
    expect(doc.lifecycle).toEqual({ state: 'active' });
    // A's two parents: a security notice about A's own device, no child name, nothing of B.
    const inA = (await noticesOf(a.orgId)).filter((n) => n.kind === 'device.move_held');
    expect(inA.map((n) => n.user_id).sort()).toEqual(a.parents.map((p) => p.id).sort());
    for (const n of inA) {
      expect(n).toMatchObject({ email_template: 'device_move_held', ref_type: 'device', ref_id: avaLaptop.id, title: 'notify.family.device_move_held.title' });
      const json = JSON.stringify(n);
      for (const leak of [b.name, b.orgId, b.parents[0]!.email, b.parents[0]!.displayName, b.children[0]!.displayName, 'Family PC', 'Ava']) expect(json).not.toContain(leak);
    }
    const audit = (await env.sys.query(`SELECT metadata FROM audit_logs WHERE organization_id = $1 AND action = 'device.move_held'`, [a.orgId])).rows;
    expect(audit).toEqual([{ metadata: { device_id: avaLaptop.id } }]);
    // B: no alert, no notice that names or implies another family.
    expect(await alertsOf(b.orgId)).toEqual([]);
    expect((await noticesOf(b.orgId)).filter((n) => /move|reenrol/.test(n.kind))).toEqual([]);
  });

  it('A’s parent allows its removal (step-up): then it ends in A, reason reenrolled', async () => {
    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    const r = await ana.post(`/v1/family/devices/${avaLaptop.id}/removal-approvals`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await lifecycle(avaLaptop)).toMatchObject({ lifecycle_state: 'ended', lifecycle_reason: 'reenrolled', credential_status: 'revoked', move_held_at: null });
    const { doc } = await signedDoc(avaLaptop);
    expect(doc.lifecycle).toEqual({ state: 'ended', reason: 'reenrolled' });
    // A's alert, with A's device id, as for a move by proof; B still hears nothing.
    await env.drain();
    expect((await env.sys.query(`SELECT device_id FROM family_alerts WHERE organization_id = $1 AND kind = 'device_reenrolled'`, [a.orgId])).rows).toEqual([{ device_id: avaLaptop.id }]);
    expect(await alertsOf(b.orgId)).toEqual([]);
  });
});

describe('CCc-3 the proof: A’s own device says it is leaving for B’s request', () => {
  it('POST /v1/device/leaving names a request for this computer; another computer’s request is 404', async () => {
    const other = await linkChild(env, b, b.children[0]!.id, { name: 'Elsewhere', fingerprint: FP('9'), stopBefore: 'approve' });
    const bad = await deviceInject(env, avaDesktop, { method: 'POST', url: '/v1/device/leaving', payload: { link_request_id: other.requestId } });
    expect(bad.statusCode).toBe(404);
    expect((await deviceInject(env, avaDesktop, { method: 'POST', url: '/v1/device/leaving', payload: { link_request_id: 'nope' } })).statusCode).toBe(400);
    // Unsigned: refused like every family device call.
    const unsigned = await env.app.inject({ method: 'POST', url: '/v1/device/leaving', headers: { authorization: `Device ${avaDesktop.credential}` }, payload: { link_request_id: other.requestId } });
    expect(unsigned.statusCode).toBe(401);
  });

  it('with the proof, B’s enrolment ends A’s device (signed ended, reenrolled); A and B are each told with their own device’s name only', async () => {
    const link = await linkChild(env, b, b.children[0]!.id, { name: 'Family PC 2', fingerprint: FP('f'), stopBefore: 'approve' });
    const said = await deviceInject(env, avaDesktop, { method: 'POST', url: '/v1/device/leaving', payload: { link_request_id: link.requestId } });
    expect(said.statusCode, said.body).toBe(200);
    expect(JSON.parse(said.body)).toEqual({ status: 'recorded' });
    // Saying it is not enough: nothing ends before B's enrolment.
    expect(await lifecycle(avaDesktop)).toMatchObject({ lifecycle_state: 'active' });
    const ben = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
    expect((await ben.post(`/v1/devices/link-requests/${link.requestId}/approve`, approveBody(env.deps, link.requestId, b.children[0]!.id, { nearby: true }))).status).toBe(200);
    expect(await lifecycle(avaDesktop)).toMatchObject({ lifecycle_state: 'active' });
    const tok = await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${link.requestId}/token`, payload: { poll_secret: link.pollSecret } });
    await enrolB(JSON.parse(tok.body).enrollment_code);
    expect(await lifecycle(avaDesktop)).toMatchObject({ lifecycle_state: 'ended', lifecycle_reason: 'reenrolled', credential_status: 'revoked' });
    const { doc } = await signedDoc(avaDesktop);
    expect(doc.lifecycle).toEqual({ state: 'ended', reason: 'reenrolled' });
    await env.drain();
    const inA = (await alertsOf(a.orgId)).filter((x) => x.kind === 'device_reenrolled');
    expect(inA).toHaveLength(2);
    expect(inA).toEqual(
      expect.arrayContaining([
        { kind: 'device_reenrolled', data: { device_name: 'Ava’s laptop' } },
        { kind: 'device_reenrolled', data: { device_name: 'Ava’s desktop' } },
      ]),
    );
    // Each family's alert carries its own device's id (the side it reads from).
    const ids = (await env.sys.query(`SELECT organization_id, device_id FROM family_alerts WHERE kind = 'device_reenrolled' AND data->>'device_name' IN ('Ava’s desktop', 'Family PC 2')`)).rows;
    expect(ids.find((r) => r.organization_id === a.orgId)!.device_id).toBe(avaDesktop.id);
    expect(ids.find((r) => r.organization_id === b.orgId)!.device_id).not.toBeNull();
    expect(ids.find((r) => r.organization_id === b.orgId)!.device_id).not.toBe(avaDesktop.id);
    expect(await alertsOf(b.orgId)).toEqual([{ kind: 'device_reenrolled', data: { device_name: 'Family PC 2' } }]);
  });

  it('the definers: rd_computer_rebound is gone; the tombstone read and the move are allow-listed', () => {
    const names = DEFINER_ALLOWLIST.map((d) => d.name);
    expect(names).not.toContain('rd_computer_rebound');
    expect(names).toEqual(expect.arrayContaining(['rd_computer_tombstoned', 'rd_computer_moved']));
  });
});
