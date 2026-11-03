import { randomUUID } from 'node:crypto';
import { CLOCK_SKEW_STORED_MAX_S } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { testEnv, type TestEnv } from './helpers';

/**
 * Batch 2 review fixes on the device write path:
 * - CR2b-5: per-device limits on `POST /v1/device/requests` (10 a minute) and on the request
 *   reads (30 a minute, OK-139), in the Postgres bucket; a refused ask still costs its token, and
 *   a usage upload that fails late no longer gives its token back.
 * - D4 (CR2b-5, CR1b-3): the server picks the heartbeat bucket from what changed, whatever
 *   `trigger` says; `clock_skew_s` is clamped to ±365 days, never refused.
 * - D2, D3 (CR1b-6): `client_request_id` de-duplicates a replayed ask for 7 days; a `more_time`
 *   from an earlier local day is 422 `request_stale`.
 */
// 26 Oct 2026, 13:00Z = 09:00 in Toronto (EDT).
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let fam: FamilyFixture;
let maya: EnrolledDevice;
let leo: EnrolledDevice;

beforeAll(async () => {
  // The production limits (architecture §5.3, OK-139).
  env = await testEnv({
    deviceRateLimits: { heartbeatPerMinute: 2, stateChangeHeartbeatsPerMinute: 10, usagePerMinute: 1, requestsPerMinute: 10, requestReadsPerMinute: 30 },
  });
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Leo', birthYear: 2016, birthMonth: 1 },
    ],
  });
  maya = await connectChildDevice(env, fam, fam.children[0]!.id, { name: 'Maya laptop' });
  leo = await connectChildDevice(env, fam, fam.children[1]!.id, { name: 'Leo laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  // A fresh minute for every bucket, and no open request.
  env.clock.t = Math.max(env.clock.t + 120_000, START);
  await env.sys.query(`DELETE FROM time_requests`);
});

const moreTime = (extra: Record<string, unknown> = {}) => ({ schema: 'device-request.v1', kind: 'more_time', minutes: 15, ...extra });
const ask = async (d: EnrolledDevice, body: unknown) => {
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/requests', payload: body });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
const read = async (d: EnrolledDevice, url = '/v1/device/requests') => (await deviceInject(env, d, { method: 'GET', url })).statusCode;
const beat = async (d: EnrolledDevice, body: Record<string, unknown>) => (await deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: body })).statusCode;
const rows = async (sql: string, args: unknown[]) => (await env.sys.query(sql, args)).rows;
/** Heartbeats until the stored state is `hb()`, then a fresh minute: both buckets full. */
const settle = async (d: EnrolledDevice) => {
  await beat(d, hb());
  env.clock.advance(120_000);
};
const hb = (extra: Record<string, unknown> = {}) => ({
  schema: 'heartbeat.v1',
  client_version: '0.4.0',
  trigger: 'interval',
  applied_policy_revision: 3,
  revision_floor: 3,
  extension_state: { chrome: { state: 'installed_enabled', alive: true } },
  account_type: 'standard',
  protection: { state: 'on' },
  ...extra,
});

describe('CR2b-5 per-device limits on the request routes', () => {
  it('asks: 10 a minute per device, refused ones included; the 11th is 429 and another device has its own bucket', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await ask(maya, moreTime())).status);
    // The first is created; the next nine are refused (one open request, FR-34) and still count.
    expect(codes.slice(0, 10)).toEqual([201, 409, 409, 409, 409, 409, 409, 409, 409, 409]);
    expect(codes[10]).toBe(429);
    expect((await ask(leo, moreTime())).status).toBe(201);
    env.clock.advance(60_000);
    expect((await ask(maya, moreTime())).status).toBe(409);
  });

  it('reads: 30 a minute per device across the list and one request; the 31st is 429', async () => {
    const id = (await ask(maya, moreTime())).body.id as string;
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) codes.push(await read(maya, i % 2 ? `/v1/device/requests/${id}` : '/v1/device/requests'));
    expect(codes.every((c) => c === 200)).toBe(true);
    expect(await read(maya)).toBe(429);
    expect(await read(leo)).toBe(200);
  });
});

describe('CR2b-5 a usage upload that fails late keeps its token spent', () => {
  it('a refused upload (every day outside the window) then a good one in the same minute: 429', async () => {
    const usage = (local_date: string) =>
      deviceInject(env, leo, { method: 'POST', url: '/v1/device/usage', payload: { schema: 'usage.v1', seq: Date.now(), sent_at: env.clock.iso(), days: [{ local_date, total_minutes: 5 }] } });
    const late = await usage('2026-01-01');
    expect(late.statusCode, late.body).toBe(400);
    expect(JSON.parse(late.body).error.code).toBe('date_window');
    expect((await usage('2026-10-26')).statusCode).toBe(429);
  });
});

describe('D4 the server picks the heartbeat bucket', () => {
  it('a heartbeat that says state_change but changes nothing counts as an interval heartbeat', async () => {
    await settle(maya);
    expect(await beat(maya, hb())).toBe(200);
    expect(await beat(maya, hb())).toBe(200);
    // The interval bucket (2 a minute) is empty; a claimed state change with nothing changed is refused.
    expect(await beat(maya, hb({ trigger: 'state_change' }))).toBe(429);
  });

  it.each([
    ['the applied revision', { applied_policy_revision: 4, revision_floor: 4 }],
    ['removal protection', { protection: { state: 'off', reason: 'parent_approved' } }],
    ['the extension state', { extension_state: { chrome: { state: 'installed_disabled', alive: false } } }],
    ['the account type', { account_type: 'admin' }],
  ])('a change of %s is a state change, even when trigger says interval', async (_what, change) => {
    await settle(leo);
    expect(await beat(leo, hb())).toBe(200);
    expect(await beat(leo, hb())).toBe(200);
    expect(await beat(leo, hb())).toBe(429);
    expect(await beat(leo, hb({ ...change, trigger: 'interval' }))).toBe(200);
    // Back to the first state is a change too; the same state again is not.
    expect(await beat(leo, hb())).toBe(200);
    expect(await beat(leo, hb({ trigger: 'state_change' }))).toBe(429);
  });

  it('clock_skew_s far out of range is stored clamped to ±365 days, not refused', async () => {
    expect(await beat(leo, hb({ trigger: 'state_change', account_type: 'standard', clock_skew_s: 1.3e9 }))).toBe(200);
    expect((await rows('SELECT clock_skew_s, clock_skew_detected FROM devices WHERE id = $1', [leo.id]))[0]).toEqual({ clock_skew_s: CLOCK_SKEW_STORED_MAX_S, clock_skew_detected: true });
    env.clock.advance(120_000);
    expect(await beat(leo, hb({ clock_skew_s: -1e12 }))).toBe(200);
    expect((await rows('SELECT clock_skew_s FROM devices WHERE id = $1', [leo.id]))[0]).toEqual({ clock_skew_s: -CLOCK_SKEW_STORED_MAX_S });
  });
});

describe('D2 a replayed ask with the same client_request_id', () => {
  it('answers the original 201, same request id, and stores and notifies nothing new', async () => {
    const cid = randomUUID();
    const first = await ask(maya, moreTime({ minor: 1, client_request_id: cid }));
    expect(first.status).toBe(201);
    const notified = (await rows(`SELECT count(*)::int AS n FROM notifications WHERE organization_id = $1`, [fam.orgId]))[0].n;
    env.clock.advance(90_000);
    const again = await ask(maya, moreTime({ minor: 1, client_request_id: cid }));
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect((await rows(`SELECT count(*)::int AS n FROM time_requests WHERE child_id = $1`, [fam.children[0]!.id]))[0].n).toBe(1);
    expect((await rows(`SELECT count(*)::int AS n FROM notifications WHERE organization_id = $1`, [fam.orgId]))[0].n).toBe(notified);
  });

  it('still answers the original once the request was answered (a lost 201, replayed later)', async () => {
    const cid = randomUUID();
    const first = await ask(maya, moreTime({ minor: 1, client_request_id: cid }));
    await env.sys.query(`UPDATE time_requests SET status = 'not_now', answered_at = now() WHERE id = $1`, [first.body.id]);
    const again = await ask(maya, moreTime({ minor: 1, client_request_id: cid }));
    expect(again).toEqual(first);
  });

  it('is per device: the same id from another device is another request', async () => {
    const cid = randomUUID();
    const a = await ask(maya, moreTime({ minor: 1, client_request_id: cid }));
    const b = await ask(leo, moreTime({ minor: 1, client_request_id: cid }));
    expect(b.status).toBe(201);
    expect(b.body.id).not.toBe(a.body.id);
  });

  it('lasts 7 days: after that the same id is a new ask', async () => {
    const cid = randomUUID();
    const first = await ask(leo, unblock('scratch.mit.edu', cid));
    env.clock.advance(7 * 86_400_000 + 1_000);
    const later = await ask(leo, unblock('scratch.mit.edu', cid));
    expect(later.status).toBe(201);
    expect(later.body.id).not.toBe(first.body.id);
  });
});

describe('D3 a time request from an earlier local day', () => {
  it('is 422 request_stale and stores nothing; today’s local date is accepted, and so is none', async () => {
    // 09:00 in Toronto on 29 Oct: the child's yesterday is the 28th.
    env.clock.t = START + 3 * 86_400_000;
    const today = '2026-10-29';
    const stale = await ask(maya, moreTime({ minor: 1, local_date: '2026-10-28' }));
    expect(stale.status).toBe(422);
    expect(stale.body.error.code).toBe('request_stale');
    expect((await rows(`SELECT count(*)::int AS n FROM time_requests`, []))[0].n).toBe(0);
    expect((await ask(maya, moreTime({ minor: 1, local_date: today }))).status).toBe(201);
    await env.sys.query(`DELETE FROM time_requests`);
    expect((await ask(maya, moreTime())).status).toBe(201);
  });

  it('uses the child’s local date, not UTC: 22:30 in Toronto is already the next day in UTC', async () => {
    // 29 Oct 02:30Z = 28 Oct 22:30 in Toronto (EDT): the child's today is still the 28th.
    env.clock.t = Date.parse('2026-10-29T02:30:00Z');
    expect((await ask(maya, moreTime({ minor: 1, local_date: '2026-10-28' }))).status).toBe(201);
  });

  it('an unblock request is not time-bound: an earlier local date is accepted', async () => {
    env.clock.t = START + 4 * 86_400_000;
    expect((await ask(leo, { schema: 'device-request.v1', minor: 1, kind: 'unblock_site', target: 'khanacademy.org', local_date: '2026-10-26' })).status).toBe(201);
  });
});

describe('CCb-3 a body declares the minor its fields need (strict per minor)', () => {
  it('client_request_id or local_date with minor 0, or none, is 400 at minor and stores nothing; minor 2 is unsupported_minor', async () => {
    env.clock.t = START + 5 * 86_400_000;
    const n = async () => (await rows(`SELECT count(*)::int AS n FROM time_requests`, []))[0].n as number;
    const before = await n();
    for (const extra of [{ client_request_id: randomUUID() }, { minor: 0, local_date: '2026-10-31' }]) {
      const r = await ask(maya, moreTime(extra));
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(r.body.error.code).toBe('validation_failed');
      expect(JSON.stringify(r.body.error.details)).toContain('minor');
    }
    expect(await n()).toBe(before);
    const higher = await ask(maya, moreTime({ minor: 2, client_request_id: randomUUID() }));
    expect(higher.status).toBe(400);
    expect(higher.body.error).toMatchObject({ code: 'unsupported_minor', details: { max_minor: 1 } });
  });
});

function unblock(target: string, client_request_id: string) {
  return { schema: 'device-request.v1', minor: 1, kind: 'unblock_site', target, client_request_id };
}
