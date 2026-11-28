import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/crypto';
import { PERF_DEVICE_KEY, generateFamilies, perfIds, perfParentEmail } from './perf/generate-families';
import { connectChildDevice, deviceInject, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, TEST_DB, type Client, type TestEnv } from './helpers';

/**
 * OK-153: the performance budget (NFR-10, NFR-11). **Opt-in**: it runs only with
 * `PERF_FAMILIES=<n>` (CI: 1000 on every merge to `main`; locally or in staging: 10000), so the
 * normal suites stay fast. It generates `n` families (2.2 children, 2 devices each, 30 days of
 * usage: `test/perf/generate-families.ts`), then:
 * - AC1: the API p95 of Today, a child's day, activity and rules ≤ 300 ms, from sampled
 *   families' parents, 8 requests in flight (the staging run is k6, `infra/perf/k6/`);
 * - AC3: over 50 runs, rule save → the device's heartbeat at that revision p95 ≤ 60 s, and a
 *   device request → the parent's notification p95 ≤ 10 s (the slice-1 harness's server path, a
 *   simulated device: long-poll wake, signed fetch, heartbeat).
 * - CCb-12, the write load: `PERF_AGENTS` (default 400) generated devices, each a heartbeat, a
 *   usage upload and a held sync per simulated minute, 16 in flight; p95 of each write.
 * The numbers are printed (one JSON line each) and recorded in 04-implementation-notes.md.
 */
const FAMILIES = Number(process.env.PERF_FAMILIES ?? 0);
const SAMPLED = Number(process.env.PERF_SAMPLED_FAMILIES ?? 40);
const ROUNDS = Number(process.env.PERF_ROUNDS ?? 3);
const RUNS = Number(process.env.PERF_PROPAGATION_RUNS ?? 50);
const IN_FLIGHT = 8;
const AGENTS = Number(process.env.PERF_AGENTS ?? 400);
const BUDGET_MS = 300;
const PASSWORD = 'perf-password-123';

const p = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
};
const summary = (xs: number[]) => ({ n: xs.length, p50: Math.round(p(xs, 0.5) * 10) / 10, p95: Math.round(p(xs, 0.95) * 10) / 10, max: Math.round(Math.max(...xs) * 10) / 10 });

/** Runs `tasks` with at most `n` in flight. */
async function pool<T>(tasks: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]!();
      }
    }),
  );
  return out;
}

describe.skipIf(!FAMILIES)(`OK-153 the performance budget with ${FAMILIES} families (opt-in: PERF_FAMILIES)`, () => {
  let env: TestEnv;
  const parents = new Map<number, Client>();
  const sampled: number[] = [];

  beforeAll(async () => {
    // A short sync hold: the write-load scenario waits for each held sync to end.
    env = await testEnv({ syncHoldMs: 200 });
    const gen = await generateFamilies({ databaseUrl: TEST_DB, families: FAMILIES, today: env.clock.iso().slice(0, 10), passwordHash: await hashPassword(PASSWORD), log: (l) => console.log(l) });
    console.log(JSON.stringify({ perf: 'generated', ...gen }));
    // Spread over the whole range, so the families read are not all in one batch.
    for (let k = 0; k < Math.min(SAMPLED, FAMILIES); k++) sampled.push(Math.floor((k * FAMILIES) / Math.min(SAMPLED, FAMILIES)));
    for (const i of sampled) parents.set(i, await login(env.app, perfParentEmail(i), PASSWORD));
    // The clock moves in AC3: keep the sampled parents signed in.
    await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  }, 3_600_000);
  afterAll(() => env?.close());

  it('AC1: p95 ≤ 300 ms for Today, a child’s day, activity and rules', async () => {
    const routes = {
      today: (_i: number) => '/v1/family/today',
      day: (i: number) => `/v1/family/children/${perfIds.child(i, 0)}/day`,
      activity: (i: number) => `/v1/family/children/${perfIds.child(i, 1)}/activity?range=7d`,
      rules: (i: number) => `/v1/family/children/${perfIds.child(i, 0)}/rules`,
    };
    // One warm-up read per route (plans and the pool's connections), not counted.
    for (const url of Object.values(routes)) expect((await parents.get(sampled[0]!)!.get(url(sampled[0]!))).status).toBe(200);
    const results: Record<string, ReturnType<typeof summary>> = {};
    for (const [name, url] of Object.entries(routes)) {
      const tasks = Array.from({ length: ROUNDS }, () => sampled.map((i) => async () => {
        const t = performance.now();
        const r = await parents.get(i)!.get(url(i));
        const ms = performance.now() - t;
        expect(r.status, `${name} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
        return ms;
      })).flat();
      results[name] = summary(await pool(tasks, IN_FLIGHT));
    }
    console.log(JSON.stringify({ perf: 'reads', families: FAMILIES, in_flight: IN_FLIGHT, ms: results }));
    for (const [name, r] of Object.entries(results)) expect(r.p95, `${name} p95`).toBeLessThanOrEqual(BUDGET_MS);
  }, 600_000);

  it('AC3: rule save → applied p95 ≤ 60 s and request → parent notification p95 ≤ 10 s, over 50 runs', async () => {
    const i = sampled[0]!;
    const fam = { orgId: perfIds.org(i), name: `Perf family ${i}`, parents: [{ id: '', email: perfParentEmail(i), displayName: 'Ana', password: PASSWORD }], children: [] } as unknown as FamilyFixture;
    const ana = parents.get(i)!;
    const child = perfIds.child(i, 0);
    const device: EnrolledDevice = await connectChildDevice(env, fam, child, { name: 'Perf laptop' });
    const call = async (method: 'GET' | 'POST', url: string, body?: unknown) => {
      const r = await deviceInject(env, device, { method, url, payload: body });
      return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
    };
    const propagation: number[] = [];
    const notification: number[] = [];
    let revision = (await ana.get(`/v1/family/children/${child}/rules`)).body.revision as number;
    for (let run = 0; run < RUNS; run++) {
      // The device holds its long-poll at the revision it has; the parent saves.
      const sync = call('GET', `/v1/device/sync?revision=${revision}`);
      const doc = (await ana.get(`/v1/family/children/${child}/rules`)).body;
      const t0 = performance.now();
      const saved = await ana.put(`/v1/family/children/${child}/rules`, { rules: { daily_budget: { mon: 60 + run, tue: 60, wed: 60, thu: 60, fri: 60, sat: 90, sun: 90 } }, version: doc.version });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const woke = await sync;
      expect(woke.status).toBe(200);
      revision = woke.body.policy_revision;
      expect((await call('GET', '/v1/device/family-rules')).status).toBe(200);
      env.clock.advance(31_000);
      const hb = await call('POST', '/v1/device/heartbeat', { schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: revision, revision_floor: revision, extension_state: {}, account_type: 'standard' });
      expect(hb.status, JSON.stringify(hb.body)).toBe(200);
      propagation.push(performance.now() - t0);

      // A request → the parent's bell shows it.
      const t1 = performance.now();
      const ask = await call('POST', '/v1/device/requests', { schema: 'device-request.v1', kind: 'more_time', minutes: 15 });
      expect(ask.status, JSON.stringify(ask.body)).toBe(201);
      const bell = await ana.get('/v1/me/notifications');
      expect(bell.body.items.some((n: { shaped?: { link: string } }) => n.shaped?.link === `/family/requests?request=${ask.body.id}`)).toBe(true);
      notification.push(performance.now() - t1);
      // Answer it so the next run may ask again (one open request per child), then clear it:
      // 50 runs in one frozen day would pass the 10 a day.
      expect((await ana.post(`/v1/family/requests/${ask.body.id}/answer`, { decision: 'not_now' })).status).toBe(200);
      await env.sys.query(`DELETE FROM time_requests WHERE id = $1`, [ask.body.id]);
      env.clock.advance(31_000);
    }
    const out = { propagation: summary(propagation), notification: summary(notification) };
    console.log(JSON.stringify({ perf: 'propagation', families: FAMILIES, runs: RUNS, ms: out }));
    expect(out.propagation.p95).toBeLessThanOrEqual(60_000);
    expect(out.notification.p95).toBeLessThanOrEqual(10_000);
  }, 600_000);

  it('CCb-12: the write load of the agents (heartbeat, usage, held sync), p95 per write', async () => {
    const agents = Array.from({ length: Math.min(AGENTS, FAMILIES * 4) }, (_, n) => {
      const i = Math.floor((n * FAMILIES) / Math.min(AGENTS, FAMILIES * 4)) % FAMILIES;
      const k = n % 2;
      const d = Math.floor(n / 2) % 2;
      return { credential: perfIds.credential(i, k, d), deviceKey: PERF_DEVICE_KEY };
    });
    const times: Record<'heartbeat' | 'usage' | 'sync', number[]> = { heartbeat: [], usage: [], sync: [] };
    const timed = async (what: keyof typeof times, f: () => Promise<{ statusCode: number; body: string }>, ok: number[]) => {
      const t = performance.now();
      const r = await f();
      times[what].push(performance.now() - t);
      expect(ok, `${what} ${r.statusCode} ${r.body.slice(0, 200)}`).toContain(r.statusCode);
    };
    let seq = 1;
    for (let minute = 0; minute < 3; minute++) {
      env.clock.advance(61_000);
      const today = env.clock.iso().slice(0, 10);
      await pool(
        agents.map((a) => async () => {
          await timed('heartbeat', () => deviceInject(env, a, { method: 'POST', url: '/v1/device/heartbeat', payload: { schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: null, revision_floor: null, extension_state: {}, account_type: 'standard' } }), [200]);
          const usage = { schema: 'usage.v1', minor: 0, seq: seq++, sent_at: env.clock.iso(), days: [{ local_date: today, total_minutes: 40 + minute, categories: [{ category: 'games', minutes: 40 + minute }] }] };
          await timed('usage', () => deviceInject(env, a, { method: 'POST', url: '/v1/device/usage', payload: usage }), [200]);
          await timed('sync', () => deviceInject(env, a, { method: 'GET', url: '/v1/device/sync?revision=1000000' }), [200, 304]);
        }),
        16,
      );
    }
    const out = { heartbeat: summary(times.heartbeat), usage: summary(times.usage), sync_held_200ms: summary(times.sync) };
    console.log(JSON.stringify({ perf: 'writes', families: FAMILIES, agents: agents.length, in_flight: 16, ms: out }));
    expect(out.heartbeat.p95).toBeLessThanOrEqual(BUDGET_MS);
    expect(out.usage.p95).toBeLessThanOrEqual(BUDGET_MS);
  }, 900_000);
});
