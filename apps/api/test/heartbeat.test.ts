import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { heartbeatV1Response } from '@rd/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { metrics } from '../src/lib/metrics';
import { alertsWriter } from '../src/modules/alerts';
import { deviceInject, connectChildDevice, enrollDevice, makeFamily, nextSeq, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, TEST_APP_DB, TEST_SYSTEM_DB, type Client, type TestEnv } from './helpers';

/**
 * OK-156: `POST /v1/device/heartbeat` with `heartbeat.v1` from a family device (architecture
 * §5.3, FR-29, FR-57, FR-82, RC14-3), and the per-credential limits in one Postgres bucket
 * shared by every API task (AC6, carried from OK-113 AC6 / CR1-17). The bodies come from the
 * shared fixture rd-agent-core reads.
 */
const FIXTURE = resolve(__dirname, '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/heartbeat.v1.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  valid: { name: string; body: Record<string, unknown> }[];
  invalid: { name: string; path: string; body: Record<string, unknown> }[];
};
const full = fixture.valid[0]!.body;

let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let maya: EnrolledDevice;
let leo: EnrolledDevice;
let bo: EnrolledDevice;

beforeAll(async () => {
  // The production limits (architecture §5.3): heartbeat 2/min, usage 1/min, sync 1 concurrent.
  env = await testEnv({ syncHoldMs: 600, deviceRateLimits: { heartbeatPerMinute: 2, stateChangeHeartbeatsPerMinute: 10, usagePerMinute: 1, requestsPerMinute: 10, requestReadsPerMinute: 30 } });
  a = await makeFamily(env.deps, {
    name: 'The Alpha family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Leo', birthYear: 2017, birthMonth: 9 },
    ],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2013, birthMonth: 2 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  // Through the real link and enrolment: the calls are signed (OK-111).
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  leo = await connectChildDevice(env, a, a.children[1]!.id, { name: 'Leo laptop' });
  bo = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
});
afterAll(() => env.close());

type App = TestEnv['app'];
async function beat(d: EnrolledDevice, body: unknown, app: App = env.app) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/device/heartbeat',
    payload: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...signedHeaders(env, d, 'POST', '/v1/device/heartbeat', body) },
  });
  return { status: res.statusCode, raw: res.body, body: res.body ? JSON.parse(res.body) : null };
}
/** A fresh minute for the device's interval bucket (2 per minute). */
const nextMinute = () => env.clock.advance(61_000);
const device = async (id: string) =>
  (
    await env.sys.query(
      `SELECT last_seen_at, agent_version, applied_policy_revision, revision_floor, account_type, extension_state, going_offline_at, protection_state, protection_reason
       FROM devices WHERE id = $1`,
      [id],
    )
  ).rows[0]!;
const revision = async () => (await ana.get('/v1/family/rules')).body.revision as number;

describe('OK-156 AC1 a heartbeat from an enrolled device', () => {
  it('sets last_seen_at to the server time, records the receipt and answers {policy_revision, server_time, min_client_version}', async () => {
    nextMinute();
    const rev = await revision();
    const res = await beat(maya, { ...full, applied_policy_revision: rev, revision_floor: rev });
    expect(res.status, res.raw).toBe(200);
    const body = heartbeatV1Response.parse(res.body);
    expect(body.policy_revision).toBe(rev);
    expect(body.server_time).toBe(env.clock.iso());
    expect(body.min_client_version).toBe('0.0.0');
    expect(typeof body.category_map_version).toBe('number');
    // Nothing of Track's answer (licence, dashboard) reaches a child's device; CCb-6 (OK-139) adds
    // `used_elsewhere`, OK-1001 the current `signed_lists` versions.
    expect(Object.keys(res.body).sort()).toEqual(['category_map_version', 'min_client_version', 'policy_revision', 'server_time', 'signed_lists', 'used_elsewhere']);
    expect(body.signed_lists).toEqual({});
    const d = await device(maya.id);
    expect(new Date(d.last_seen_at).toISOString()).toBe(env.clock.iso());
    expect(d.agent_version).toBe('0.4.0');
    expect(d.applied_policy_revision).toBe(rev);
    expect(d.revision_floor).toBe(rev);
    expect(d.extension_state).toEqual({ chrome: { state: 'installed_enabled', alive: true }, edge: { state: 'missing', alive: false } });
    // CCb-1: no desktop agent holds protection until FAMILY_PROTECTION_MIN_VERSIONS names its
    // version (OK-220, OK-221): its `on` is stored as unsupported.
    expect(d.protection_state).toBe('unsupported');
    expect(d.protection_reason).toBe('agent_version');
    const receipt = await env.sys.query(`SELECT revision, applied_at FROM policy_receipts WHERE device_id = $1 AND revision = $2`, [maya.id, rev]);
    expect(receipt.rows).toHaveLength(1);
    expect(new Date(receipt.rows[0]!.applied_at).toISOString()).toBe(env.clock.iso());
  });

  it('accepts every valid body of the shared fixture', async () => {
    for (const v of fixture.valid) {
      nextMinute();
      const res = await beat(leo, v.body);
      expect(res.status, `${v.name}: ${res.raw}`).toBe(200);
    }
  });

  it('records a reported clock skew (OK-115b sends clock_skew_s only when over 5 min), and clears it when absent', async () => {
    nextMinute();
    expect((await beat(leo, { ...full, clock_skew_s: -421.5 })).status).toBe(200);
    let d = (await env.sys.query(`SELECT clock_offset_ms, clock_skew_detected FROM devices WHERE id = $1`, [leo.id])).rows[0]!;
    expect(d).toEqual({ clock_offset_ms: -421500, clock_skew_detected: true });
    nextMinute();
    expect((await beat(leo, full)).status).toBe(200);
    d = (await env.sys.query(`SELECT clock_offset_ms, clock_skew_detected FROM devices WHERE id = $1`, [leo.id])).rows[0]!;
    expect(d).toEqual({ clock_offset_ms: 0, clock_skew_detected: false });
  });

  it('records going offline, and clears it on the next heartbeat', async () => {
    nextMinute();
    expect((await beat(leo, { ...full, trigger: 'state_change', going_offline: true })).status).toBe(200);
    expect(new Date((await device(leo.id)).going_offline_at).toISOString()).toBe(env.clock.iso());
    nextMinute();
    expect((await beat(leo, full)).status).toBe(200);
    expect((await device(leo.id)).going_offline_at).toBeNull();
  });
});

describe('OK-156 AC2 rules_propagation_seconds', () => {
  it('is observed once per save: by the first heartbeat that has applied the saved revision', async () => {
    nextMinute();
    const before = await ana.get('/v1/family/rules');
    const put = await ana.put('/v1/family/rules', { rules: { daily_budget: { mon: 90 } }, version: before.body.version });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const saved = put.body.revision as number;
    const count = () => metrics.histogram('rules_propagation_seconds').count;
    const c0 = count();
    env.clock.advance(4_000);
    // A device still on the old revision: no observation.
    expect((await beat(maya, { ...full, applied_policy_revision: saved - 1, revision_floor: saved - 1 })).status).toBe(200);
    expect(count()).toBe(c0);
    env.clock.advance(3_000);
    expect((await beat(maya, { ...full, applied_policy_revision: saved, revision_floor: saved })).status).toBe(200);
    expect(count()).toBe(c0 + 1);
    expect(metrics.histogram('rules_propagation_seconds').last).toBe(7);
    // Another device, and the same device again: still once for this save.
    expect((await beat(leo, { ...full, applied_policy_revision: saved, revision_floor: saved })).status).toBe(200);
    nextMinute();
    expect((await beat(maya, { ...full, applied_policy_revision: saved, revision_floor: saved })).status).toBe(200);
    expect(count()).toBe(c0 + 1);
  });
});

describe('OK-156 AC3 refusals', () => {
  it('answers 400 validation_failed for every invalid body of the fixture, naming paths only', async () => {
    const d0 = await device(maya.id);
    for (const v of fixture.invalid) {
      nextMinute();
      const res = await beat(maya, v.body);
      expect(res.status, v.name).toBe(400);
      expect(res.body.error.code, v.name).toBe('validation_failed');
      expect(res.body.error.details.map((x: { path: string }) => x.path), v.name).toContain(v.path);
      // Paths, never values.
      for (const value of ['Settings > Apps', 'root', 'latest', 'manual']) {
        if (JSON.stringify(v.body).includes(`"${value}"`)) expect(res.raw, v.name).not.toContain(value);
      }
    }
    // Nothing was stored.
    expect(await device(maya.id)).toEqual(d0);
  });

  it('answers 400 unsupported_minor for a minor above the server’s', async () => {
    nextMinute();
    // Minor 1 is CCc-1's `capabilities`: one above the server's is refused.
    const res = await beat(maya, { ...full, minor: 2 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('unsupported_minor');
  });

  it('refuses a family without consent with 403 consent_required, storing nothing', async () => {
    const c = await makeFamily(env.deps, { children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const kim = await enrollDevice(env.deps, c.children[0]!);
    const before = await device(kim.id);
    const res = await deviceInject(env, kim, { method: 'POST', url: '/v1/device/heartbeat', payload: full });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('consent_required');
    expect(await device(kim.id)).toEqual(before);
  });

  it('allows 2 interval heartbeats per minute per credential; the 3rd is 429 rate_limited and stores nothing', async () => {
    // The stored state is `full` (D4: the next ones change nothing), and a fresh minute.
    await beat(maya, full);
    nextMinute();
    expect((await beat(maya, full)).status).toBe(200);
    env.clock.advance(1_000);
    expect((await beat(maya, full)).status).toBe(200);
    env.clock.advance(1_000);
    const seen = (await device(maya.id)).last_seen_at;
    const third = await beat(maya, full);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('rate_limited');
    expect((await device(maya.id)).last_seen_at).toEqual(seen);
    // Another credential has its own bucket.
    expect((await beat(leo, full)).status).toBe(200);
    // A state change is reported at once, outside the interval limit (FR-57, arch §6.7)…
    expect((await beat(maya, { ...full, trigger: 'state_change', account_type: 'admin' })).status).toBe(200);
    // …but only a real one (D4): `trigger` alone does not make it so.
    expect((await beat(maya, { ...full, trigger: 'state_change', account_type: 'admin' })).status).toBe(429);
    // The bucket refills: a minute later, two more.
    env.clock.advance(60_000);
    expect((await beat(maya, full)).status).toBe(200);
    expect((await beat(maya, full)).status).toBe(200);
  });

  it('bounds state-change heartbeats too (10 per minute), so the exemption can’t be a flood', async () => {
    await beat(leo, full);
    nextMinute();
    const codes: number[] = [];
    // Each one a real change (D4): the account type flips every time.
    for (let i = 0; i < 11; i++) codes.push((await beat(leo, { ...full, trigger: 'state_change', account_type: i % 2 ? 'standard' : 'admin' })).status);
    expect(codes.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('OK-156 AC4 account type', () => {
  it('stores account_type admin (read by OK-129 and OK-145), and standard after a change', async () => {
    nextMinute();
    expect((await beat(maya, { ...full, account_type: 'admin' })).status).toBe(200);
    expect((await device(maya.id)).account_type).toBe('admin');
    nextMinute();
    expect((await beat(maya, { ...full, account_type: 'standard' })).status).toBe(200);
    expect((await device(maya.id)).account_type).toBe('standard');
  });
});

describe('OK-156 AC5 extension state changes call the alerts writer hook', () => {
  it('calls it with the old and new state when the state changes, and not otherwise', async () => {
    nextMinute();
    expect((await beat(leo, full)).status).toBe(200);
    const spy = vi.spyOn(alertsWriter, 'extensionStateChanged');
    try {
      nextMinute();
      expect((await beat(leo, full)).status).toBe(200);
      expect(spy).not.toHaveBeenCalled();
      const off = { ...full, trigger: 'state_change', extension_state: { chrome: { state: 'installed_disabled', alive: false }, edge: { state: 'missing', alive: false } } };
      expect((await beat(leo, off)).status).toBe(200);
      expect(spy).toHaveBeenCalledTimes(1);
      const [, , ev] = spy.mock.calls[0]!;
      expect(ev).toMatchObject({
        deviceId: leo.id,
        childId: a.children[1]!.id,
        organizationId: a.orgId,
        before: { chrome: { state: 'installed_enabled', alive: true }, edge: { state: 'missing', alive: false } },
        after: { chrome: { state: 'installed_disabled', alive: false }, edge: { state: 'missing', alive: false } },
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('OK-156 AC6 the per-credential limits hold across API tasks (one Postgres bucket)', () => {

  it('heartbeat 2 per minute: one on each task, then the 3rd on either is 429', async () => {
    const t2 = await secondTask();
    try {
      nextMinute();
      expect((await beat(maya, full, env.app)).status).toBe(200);
      expect((await beat(maya, full, t2.app)).status).toBe(200);
      expect((await beat(maya, full, env.app)).status).toBe(429);
      expect((await beat(maya, full, t2.app)).status).toBe(429);
    } finally {
      await t2.close();
    }
  });

  it('usage 1 per minute across tasks', async () => {
    const t2 = await secondTask();
    try {
      nextMinute();
      const usage = () => ({ schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days: [{ local_date: env.clock.iso().slice(0, 10), total_minutes: 10, categories: [] }] });
      const post = (app: App, body: unknown) =>
        app.inject({ method: 'POST', url: '/v1/device/usage', payload: JSON.stringify(body), headers: { 'content-type': 'application/json', ...signedHeaders(env, maya, 'POST', '/v1/device/usage', body) } });
      const first = await post(env.app, usage());
      expect(first.statusCode, first.body).toBe(200);
      const second = await post(t2.app, usage());
      expect(second.statusCode).toBe(429);
      expect(JSON.parse(second.body).error.code).toBe('rate_limited');
      nextMinute();
      expect((await post(t2.app, usage())).statusCode).toBe(200);
    } finally {
      await t2.close();
    }
  });

  it('sync 1 concurrent across tasks: a held sync on one task makes the other answer 429', async () => {
    const t2 = await secondTask();
    try {
      const rev = await revision();
      const sync = (app: App) => app.inject({ method: 'GET', url: `/v1/device/sync?revision=${rev}`, headers: signedHeaders(env, maya, 'GET', `/v1/device/sync?revision=${rev}`) });
      const first = sync(env.app);
      await new Promise((r) => setTimeout(r, 150));
      const second = await sync(t2.app);
      expect(second.statusCode).toBe(429);
      expect(JSON.parse(second.body).error.code).toBe('rate_limited');
      expect((await first).statusCode).toBe(304);
      // Released when the hold ended: the other task may hold it now.
      expect((await sync(t2.app)).statusCode).toBe(304);
    } finally {
      await t2.close();
    }
  });
});

describe('OK-156 two-family isolation', () => {
  it('a heartbeat from family A changes nothing of family B', async () => {
    const digest = async (orgId: string) =>
      (
        await env.sys.query(
          `SELECT md5(string_agg(d::text, '|' ORDER BY d::text)) AS devices,
                  (SELECT md5(coalesce(string_agg(p::text, '|' ORDER BY p::text), '')) FROM policy_receipts p WHERE p.organization_id = $1) AS receipts,
                  (SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM device_rate_buckets r WHERE r.organization_id = $1) AS buckets
           FROM devices d WHERE d.organization_id = $1`,
          [orgId],
        )
      ).rows[0];
    nextMinute();
    expect((await beat(bo, full)).status).toBe(200);
    const before = await digest(b.orgId);
    nextMinute();
    expect((await beat(maya, { ...full, account_type: 'admin', going_offline: true })).status).toBe(200);
    expect(await digest(b.orgId)).toEqual(before);
    // And B's device was not touched by A's values.
    expect((await device(bo.id)).account_type).toBe('standard');
  });
});

/**
 * A second API task: a fresh copy of every module (no in-process state shared: the sync set,
 * the change bus, the tenant scope) with its own pool, on the same database.
 */
async function secondTask(): Promise<{ app: App; close: () => Promise<void> }> {
  vi.resetModules();
  const { buildApp } = await import('../src/app');
  const { createPool } = await import('../src/db/pool');
  const pool = createPool({ app: TEST_APP_DB, system: TEST_SYSTEM_DB });
  const app = await buildApp({ ...env.deps, pool, platformPool: pool }, { logger: false });
  return {
    app,
    close: async () => {
      await app.close();
      await pool.end();
    },
  };
}
