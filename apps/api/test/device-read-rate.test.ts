import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { testEnv, type TestEnv } from './helpers';

/**
 * OK-139 AC3 (architecture §5.3; S2-14; NFR-26): the device mirrors share one budget of 30 reads
 * a minute per credential (then 429), and a credential that reads more than 10 times a minute
 * for 5 consecutive minutes gets exactly one `data_access_log` row (`reason: 'device_read_rate'`)
 * for that 5-minute window. Frozen clock; production limits.
 */
const START = Date.parse('2026-11-02T20:00:00Z');
let env: TestEnv;
let fam: FamilyFixture;
let maya: EnrolledDevice;
let leo: EnrolledDevice;

const MIRRORS = ['/v1/device/activity', '/v1/device/day', '/v1/device/alerts', '/v1/device/requests', '/v1/device/views', '/v1/device/transparency'];

beforeAll(async () => {
  env = await testEnv({ deviceRateLimits: { heartbeatPerMinute: 2, stateChangeHeartbeatsPerMinute: 10, usagePerMinute: 10_000, requestsPerMinute: 10_000, requestReadsPerMinute: 30 } });
  env.clock.t = START;
  fam = await makeFamily(env.deps, {
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2016, birthMonth: 5 },
      { name: 'Leo', birthYear: 2017, birthMonth: 9 },
    ],
  });
  maya = await connectChildDevice(env, fam, fam.children[0]!.id, { name: 'MacBook', fingerprint: 'd4'.repeat(32) });
  leo = await connectChildDevice(env, fam, fam.children[1]!.id, { name: 'Leo laptop', fingerprint: 'e5'.repeat(32) });
});
afterAll(() => env.close());
beforeEach(async () => {
  await env.sys.query(`DELETE FROM device_rate_buckets`);
  await env.sys.query(`DELETE FROM device_read_minutes`);
  await env.sys.query(`DELETE FROM data_access_log`);
});

async function read(d: EnrolledDevice, n: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await deviceInject(env, d, { method: 'GET', url: MIRRORS[i % MIRRORS.length]! })).statusCode);
  return out;
}
const logged = async () =>
  (
    await env.sys.query<{ actor_type: string; actor_id: string; organization_id: string; child_id: string; reason: string; surface: string; window_start: Date }>(
      `SELECT actor_type, actor_id, organization_id, child_id, reason, surface, window_start FROM data_access_log ORDER BY id`,
    )
  ).rows;

describe('OK-139 AC3 30 reads a minute per credential, across the mirrors', () => {
  it('the 31st read in a minute is 429 rate_limited; a minute later reads work again', async () => {
    env.clock.t = START;
    const codes = await read(maya, 31);
    expect(codes.slice(0, 30).every((c) => c === 200), JSON.stringify(codes)).toBe(true);
    expect(codes[30]).toBe(429);
    const r = await deviceInject(env, maya, { method: 'GET', url: '/v1/device/activity' });
    expect(JSON.parse(r.body).error.code).toBe('rate_limited');
    // Another credential has its own budget.
    expect(await read(leo, 1)).toEqual([200]);
    env.clock.advance(60_000);
    expect(await read(maya, 1)).toEqual([200]);
  });
});

describe('OK-139 AC3 sustained reads are logged once per 5-minute window (S2-14)', () => {
  it('11 reads a minute for 5 consecutive minutes: exactly one row, ids only, for that window', async () => {
    env.clock.t = START;
    for (let m = 0; m < 4; m++) {
      expect((await read(maya, 11)).every((c) => c === 200)).toBe(true);
      expect(await logged(), `minute ${m}`).toEqual([]);
      env.clock.advance(60_000);
    }
    expect((await read(maya, 10)).every((c) => c === 200)).toBe(true);
    expect(await logged(), 'ten in the fifth minute is not more than ten').toEqual([]);
    expect(await read(maya, 1)).toEqual([200]);
    const rows = await logged();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_type: 'device', actor_id: maya.id, organization_id: fam.orgId, child_id: fam.children[0]!.id, reason: 'device_read_rate', surface: 'device_reads' });
    expect(new Date(rows[0]!.window_start).toISOString()).toBe(new Date(START).toISOString());
    // More reads in the same minute, and a sixth sustained minute (its window overlaps): still one row.
    await read(maya, 5);
    env.clock.advance(60_000);
    await read(maya, 11);
    expect(await logged()).toHaveLength(1);
  });

  it('a further 5 sustained minutes after the window is a second row', async () => {
    env.clock.t = START + 3_600_000;
    for (let m = 0; m < 10; m++) {
      await read(maya, 11);
      env.clock.advance(60_000);
    }
    const rows = await logged();
    expect(rows).toHaveLength(2);
    expect(new Date(rows[1]!.window_start).getTime() - new Date(rows[0]!.window_start).getTime()).toBe(5 * 60_000);
  });

  it('10 reads a minute, or a gap of one quiet minute, is never logged', async () => {
    env.clock.t = START + 7_200_000;
    for (let m = 0; m < 6; m++) {
      await read(maya, 10);
      env.clock.advance(60_000);
    }
    for (let m = 0; m < 6; m++) {
      if (m !== 2) await read(maya, 11);
      env.clock.advance(60_000);
    }
    expect(await logged()).toEqual([]);
  });

  it('the app role cannot read the log (it writes only through the definer)', async () => {
    const r = await env.deps.pool.query(`SELECT has_table_privilege('rd_app', 'data_access_log', 'SELECT') AS s, has_table_privilege('rd_app', 'data_access_log', 'INSERT') AS i`);
    expect(r.rows[0]).toEqual({ s: false, i: false });
  });
});
