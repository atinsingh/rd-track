import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx, type Queryable } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { takeDeviceToken } from '../src/modules/devices/limits';
import { FOLDED_SQL } from '../src/modules/visibility';
import { LAST_SEEN_WRITE_MS } from '../src/modules/devices/heartbeat';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { testEnv, type TestEnv } from './helpers';

/**
 * OK-153, code counsel Batch 2 CCb-12: at 10k families the steady writes, not the Today read, are
 * the load. The hot housekeeping tables are UNLOGGED with room for HOT updates, a token is taken
 * in one statement, `devices.last_seen_at` is written at most every 5 minutes unless the state
 * changed, and the folded usage subqueries keep the child and date predicates pushed down
 * (CR2b-14, closed here by a plan test).
 */
let env: TestEnv;
let fam: FamilyFixture;
let laptop: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  laptop = await connectChildDevice(env, fam, fam.children[0]!.id, { name: 'Maya laptop' });
});
afterAll(() => env.close());

describe('CCb-12 the hot tables', () => {
  it('device_rate_buckets and device_leases are UNLOGGED with fillfactor 50 (disposable after a crash; HOT updates)', async () => {
    const rows = (await env.sys.query(`SELECT relname, relpersistence, reloptions FROM pg_class WHERE relname IN ('device_rate_buckets', 'device_leases') ORDER BY relname`)).rows;
    expect(rows).toEqual([
      { relname: 'device_leases', relpersistence: 'u', reloptions: ['fillfactor=50'] },
      { relname: 'device_rate_buckets', relpersistence: 'u', reloptions: ['fillfactor=50'] },
    ]);
  });

  it('a token is taken in one statement; the refill and the 429 are unchanged', async () => {
    const device = { kind: 'device' as const, deviceId: laptop.id, organizationId: fam.orgId, userId: fam.children[0]!.id } as Parameters<typeof takeDeviceToken>[1];
    await withScope(fam.orgId, () =>
      withTx(env.deps.pool, async (tx) => {
        let statements = 0;
        const counted: Queryable = { query: (text: string, values?: unknown[]) => (statements++, tx.query(text, values)) } as Queryable;
        const t0 = new Date('2026-10-26T13:00:00Z');
        await takeDeviceToken(counted, device, 'usage', 2, t0);
        expect(statements).toBe(1);
        await takeDeviceToken(counted, device, 'usage', 2, t0);
        expect(statements).toBe(2);
        // Empty: a third in the same instant is 429, and stores nothing.
        await expect(takeDeviceToken(counted, device, 'usage', 2, t0)).rejects.toMatchObject({ code: 'rate_limited' });
        // Half a minute refills one token (2 a minute).
        await takeDeviceToken(counted, device, 'usage', 2, new Date(t0.getTime() + 30_000));
        await expect(takeDeviceToken(counted, device, 'usage', 2, new Date(t0.getTime() + 30_000))).rejects.toMatchObject({ code: 'rate_limited' });
        const b = (await tx.query(`SELECT tokens FROM device_rate_buckets WHERE device_id = $1 AND bucket = 'usage'`, [laptop.id])).rows[0];
        expect(Number(b.tokens)).toBeCloseTo(0, 6);
        await tx.query(`DELETE FROM device_rate_buckets WHERE device_id = $1`, [laptop.id]);
      }),
    );
  });
});

describe('CCb-12 last_seen_at at most every 5 minutes unless the state changed', () => {
  const beat = async (extension: Record<string, unknown> = {}) => {
    const body = { schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: null, revision_floor: null, extension_state: extension, account_type: 'standard' };
    const r = await deviceInject(env, laptop, { method: 'POST', url: '/v1/device/heartbeat', payload: body });
    expect(r.statusCode, r.body).toBe(200);
  };
  const seen = async () => new Date((await env.sys.query(`SELECT last_seen_at FROM devices WHERE id = $1`, [laptop.id])).rows[0].last_seen_at).getTime();

  it('an unchanged heartbeat within 5 minutes leaves the row alone; after 5 minutes, or on a change, it is written', async () => {
    expect(LAST_SEEN_WRITE_MS).toBe(5 * 60_000);
    env.clock.advance(10 * 60_000);
    await beat();
    const first = env.clock.t;
    expect(await seen()).toBe(first);
    env.clock.advance(61_000);
    await beat();
    expect(await seen()).toBe(first);
    env.clock.advance(61_000);
    await beat({ chrome: { state: 'installed_enabled', alive: true } });
    expect(await seen(), 'a state change is written at once').toBe(env.clock.t);
    const changed = env.clock.t;
    env.clock.advance(4 * 60_000);
    await beat({ chrome: { state: 'installed_enabled', alive: true } });
    expect(await seen()).toBe(changed);
    env.clock.advance(61_000 + 1000);
    await beat({ chrome: { state: 'installed_enabled', alive: true } });
    expect(await seen(), 'more than 5 minutes later').toBe(env.clock.t);
  });

  it('the parents still see the device online (10 minutes) between writes', async () => {
    env.clock.advance(4 * 60_000);
    const { login } = await import('./helpers');
    const ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    const item = (await ana.get('/v1/family/devices')).body.items.find((i: { id: string }) => i.id === laptop.id);
    expect(item.online).toBe(true);
  });
});

describe('CR2b-14 the folded usage subqueries keep their predicates pushed down (plan test)', () => {
  for (const [name, sql] of Object.entries(FOLDED_SQL)) {
    it(`${name}: the child and the date reach the table's index`, async () => {
      const plan = await withScope(fam.orgId, () =>
        withTx(env.deps.pool, async (tx) => {
          // With sequential scans priced out, only a pushed-down predicate can use an index.
          await tx.query('SET LOCAL enable_seqscan = off');
          const r = await tx.query(`EXPLAIN (FORMAT JSON) SELECT * FROM (${sql}) s WHERE child_id = $1 AND local_date BETWEEN $2 AND $3`, [fam.children[0]!.id, '2026-10-20', '2026-10-26']);
          return JSON.stringify(r.rows[0]['QUERY PLAN']);
        }),
      );
      expect(plan).toMatch(/"Node Type":"(Index|Index Only|Bitmap Index) Scan"/);
      expect(plan).toMatch(/"Index Cond":"[^"]*child_id/);
      expect(plan).not.toMatch(/"Node Type":"Seq Scan","Parallel Aware":false,"Async Capable":false,"Relation Name":"(screen_time_days|usage_category_days|usage_app_days)"/);
    });
  }
});
