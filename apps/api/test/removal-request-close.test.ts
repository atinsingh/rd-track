import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate: the third path to a closed request — "Review, then Allow" (CC-9) — closes it
 * like the other two (an answer, an expiry).
 * - CR1c-4 / CR2c-7: closing a `removal` request by an approval or a code view (`{request_id}`)
 *   marks both parents' removal-request bell notices read, as `answerRequest` and
 *   `expireRequests` do; and a second code view for the same request is not a dead end: it shows
 *   the code again (FR-87: the code view is idempotent), with no second outcome.
 */
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let ana: Client;
let marc: Client;
let maya: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv({ removalProtectionDefault: 'on' });
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  maya = await enrollDevice(env.deps, a.children[0]!, undefined, { name: 'Maya’s MacBook' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM family_alerts`);
  await env.sys.query(`DELETE FROM time_requests`);
  await env.sys.query(`DELETE FROM device_removal_approvals`);
  await env.sys.query(`DELETE FROM notifications`);
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
});

async function askRemoval(d: EnrolledDevice): Promise<string> {
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/requests', payload: { schema: 'device-request.v1', kind: 'removal' } });
  expect(r.statusCode, r.body).toBe(201);
  return JSON.parse(r.body).id as string;
}
const unreadRequestNotices = async (id: string) =>
  (await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE ref_type = 'time_request' AND ref_id = $1 AND read_at IS NULL`, [id])).rows[0].n;
const outcomes = async (id: string) => (await env.sys.query(`SELECT count(*)::int AS n FROM family_alerts WHERE kind = 'request_outcome' AND data->>'request_id' = $1`, [id])).rows[0].n;

describe('CR1c-4 / CR2c-7 an approval or a code view that closes a removal request resolves its bell notices', () => {
  it('Allow {request_id}: no parent has an unread removal-request notice left', async () => {
    const id = await askRemoval(maya);
    expect(await unreadRequestNotices(id)).toBe(2);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: id })).status).toBe(201);
    expect(await unreadRequestNotices(id)).toBe(0);
  });

  it('the code view {request_id}: the same', async () => {
    const id = await askRemoval(maya);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-code`, { request_id: id })).status).toBe(200);
    expect(await unreadRequestNotices(id)).toBe(0);
  });

  it('a second code view for the same request shows the code again (200), with one outcome and the request still approved', async () => {
    const id = await askRemoval(maya);
    const first = await ana.post(`/v1/family/devices/${maya.id}/removal-code`, { request_id: id });
    expect(first.status).toBe(200);
    env.clock.advance(30_000);
    const again = await marc.post(`/v1/family/devices/${maya.id}/removal-code`, { request_id: id });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.code).toBe(first.body.code);
    expect(await outcomes(id)).toBe(1);
    const row = (await env.sys.query(`SELECT status, answered_by FROM time_requests WHERE id = $1`, [id])).rows[0];
    expect(row).toEqual({ status: 'approved', answered_by: a.parents[0]!.id });
    // Each view is audited with the request it was for.
    const audits = (await env.sys.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'family.removal_code_viewed' AND target_id = $1 AND metadata->>'request_id' = $2`, [maya.id, id])).rows[0].n;
    expect(audits).toBe(2);
  });

  it('a code view for a request a parent said "Not now" to is still refused (409): nothing was approved for it', async () => {
    const id = await askRemoval(maya);
    expect((await marc.post(`/v1/family/requests/${id}/answer`, { decision: 'not_now' })).status).toBe(200);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-code`, { request_id: id })).status).toBe(409);
  });
});

/**
 * CCc-6 (code counsel): "Review, then Allow" closes the removal request even when the call
 * carries no `request_id` (an older web build, or Allow from the device's own page): an approval
 * or a code view for a device with an open removal request from that device answers it (there
 * is at most one, index 110). After that the other parent's "Not now" is refused (409
 * `already_answered`), so the child never reads "Not now" during an open removal window.
 */
describe('CCc-6 an approval closes the device’s open removal request; the other parent’s Not now is refused', () => {
  it('Allow without request_id: the request is approved by Ana, its notices resolved; Marc’s Not now is 409 already_answered', async () => {
    const id = await askRemoval(maya);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`)).status).toBe(201);
    expect((await env.sys.query(`SELECT status, answered_by FROM time_requests WHERE id = $1`, [id])).rows[0]).toEqual({ status: 'approved', answered_by: a.parents[0]!.id });
    expect(await unreadRequestNotices(id)).toBe(0);
    expect((await env.sys.query(`SELECT request_id FROM device_removal_approvals WHERE device_id = $1 AND via = 'app'`, [maya.id])).rows[0].request_id).toBe(id);
    const no = await marc.post(`/v1/family/requests/${id}/answer`, { decision: 'not_now' });
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe('already_answered');
    // The device reads the approval.
    const mine = await deviceInject(env, maya, { method: 'GET', url: `/v1/device/requests/${id}` });
    expect(JSON.parse(mine.body)).toMatchObject({ status: 'approved' });
  });

  it('the code view without request_id: the same', async () => {
    const id = await askRemoval(maya);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-code`)).status).toBe(200);
    expect((await env.sys.query(`SELECT status FROM time_requests WHERE id = $1`, [id])).rows[0].status).toBe('approved');
    expect(await outcomes(id)).toBe(1);
  });

  it('with request_id (the web’s Review): the request closes once, with Ana as the answer', async () => {
    const id = await askRemoval(maya);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: id })).status).toBe(201);
    expect(await outcomes(id)).toBe(1);
    expect((await marc.post(`/v1/family/requests/${id}/answer`, { decision: 'not_now' })).status).toBe(409);
  });
});
