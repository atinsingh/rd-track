import pg from 'pg';
import { alertList, type AlertDTO } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { metrics } from '../src/lib/metrics';
import { alertsWriter } from '../src/modules/alerts';
import { runRequestExpiry } from '../src/modules/requests';
import { connectChildDevice, makeFamily, nextSeq, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, TEST_DB, type Client, type TestEnv } from './helpers';

/**
 * OK-133: the alerts module (FR-37, FR-5, FR-38 (b), ADR-0006, ADR-0011; architecture §3.3
 * `alerts`, §4.3 `family_alerts`, §5.2 `GET /v1/family/alerts`, §5.4 step 9, §6.7). One writer
 * stores structured, tier-appropriate `data` (a teen's app limit is resolved from the rule of
 * its revision to `{rule_kind, category}`, never an app); every read is built by
 * `visibility.shapeAlert` with the child's tier NOW. Code counsel Batch 2, CCb-4: requests that
 * expire on either path, and answers, write the `request_outcome` alert and wake the devices.
 */

// 26 Oct 2026, 13:00Z = 09:00 in Toronto (EDT).
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let marc: Client;
let bea: Client;
let maya: EnrolledDevice;
let sam: EnrolledDevice;
let zoe: EnrolledDevice;
let bo: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, {
    name: 'The Alpha family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      // Under-13 (detail tier).
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      // 13 in CA (category tier).
      { name: 'Sam', birthYear: 2013, birthMonth: 1 },
      // Turns 13 in November 2026: detail on 26 Oct, category from 1 Nov.
      { name: 'Zoe', birthYear: 2013, birthMonth: 11 },
    ],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
  bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  sam = await connectChildDevice(env, a, a.children[1]!.id, { name: 'Sam laptop' });
  zoe = await connectChildDevice(env, a, a.children[2]!.id, { name: 'Zoe laptop' });
  bo = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM family_alerts`);
  await env.sys.query(`DELETE FROM time_requests`);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
});

const MAYA = () => a.children[0]!.id;
const SAM = () => a.children[1]!.id;
const ZOE = () => a.children[2]!.id;

async function device(d: EnrolledDevice, method: 'GET' | 'POST', url: string, body?: unknown) {
  const res = await env.app.inject({
    method,
    url,
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...signedHeaders(env, d, method, url, body) },
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

/** A usage day with only limit events (the rest of `usage.v1` is OK-116a's). */
const usage = (events: object[], date = '2026-10-26') => ({
  schema: 'usage.v1',
  seq: nextSeq(),
  sent_at: env.clock.iso(),
  days: [{ local_date: date, total_minutes: 95, categories: [{ category: 'games', minutes: 90 }], limit_events: events }],
});

/** Sets a child's app limits and returns the family's revision that carries them. */
async function setAppLimits(who: Client, childId: string, appLimits: { app: string; minutes: number }[]): Promise<number> {
  const cur = await who.get(`/v1/family/children/${childId}/rules`);
  expect(cur.status, JSON.stringify(cur.body)).toBe(200);
  const r = await who.put(`/v1/family/children/${childId}/rules`, { rules: { ...cur.body.document, app_limits: appLimits }, version: cur.body.version });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.revision as number;
}

const alertsOf = async (who: Client, query = '') => {
  const r = await who.get(`/v1/family/alerts${query}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return alertList.parse(r.body);
};
const rows = async (childId: string) =>
  (await env.sys.query(`SELECT kind, data, tier_at_write, dedupe_key, closed_at, closed_reason, device_id FROM family_alerts WHERE child_id = $1 ORDER BY created_at, id`, [childId])).rows;

async function beat(d: EnrolledDevice, extension_state: object, extra: object = {}) {
  env.clock.advance(61_000);
  const body = { schema: 'heartbeat.v1', client_version: '0.4.0', trigger: 'state_change', applied_policy_revision: null, revision_floor: null, extension_state, account_type: 'standard', ...extra };
  const r = await device(d, 'POST', '/v1/device/heartbeat', body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
const chrome = (state: 'installed_enabled' | 'installed_disabled' | 'missing') => ({ chrome: { state, alive: state === 'installed_enabled' } });

/** Listens on child_inbox; `heard` collects the payloads. */
async function listen() {
  const c = new pg.Client({ connectionString: TEST_DB });
  await c.connect();
  const heard: string[] = [];
  c.on('notification', (n) => heard.push(n.payload ?? ''));
  await c.query('LISTEN child_inbox');
  return { heard, settle: () => new Promise((r) => setTimeout(r, 150)), end: () => c.end() };
}

const ask = async (d: EnrolledDevice, body: object) => {
  const r = await device(d, 'POST', '/v1/device/requests', { schema: 'device-request.v1', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
};

describe('OK-133 AC2 a teen’s app limit is resolved from its revision to a category, never an app', () => {
  it('writes {rule_kind, category} for Sam from the rule at revision N (not the rules now) and reads it in category form', async () => {
    const rev = await setAppLimits(ana, SAM(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    // The rules change after the device applied revision N: the event still means Minecraft.
    await setAppLimits(ana, SAM(), [{ app: 'com.discord', minutes: 30 }]);
    const up = await device(sam, 'POST', '/v1/device/usage', usage([{ rule: 'app_limit', rule_index: 0, revision: rev, at: '2026-10-26T12:30:00Z' }]));
    expect(up.status, JSON.stringify(up.body)).toBe(200);

    expect(await rows(SAM())).toEqual([
      expect.objectContaining({ kind: 'limit_reached', tier_at_write: 'category', data: { rule_kind: 'app_limit', category: 'games' }, closed_at: null }),
    ]);
    const list = await alertsOf(ana, `?child=${SAM()}`);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toEqual({
      tier: 'category',
      id: expect.any(String),
      kind: 'limit_reached',
      child_id: SAM(),
      device_id: sam.id,
      device_name: 'Sam laptop',
      created_at: '2026-10-26T13:00:00.000Z',
      rule_kind: 'app_limit',
      category: 'games',
    });
    // "Sam reached a Games limit": no app and no time anywhere.
    expect(JSON.stringify(list)).not.toMatch(/minecraft|discord|"minutes"/i);
  });

  it('a teen’s limit event naming an app is refused (FR-6), and nothing is written', async () => {
    const rev = await setAppLimits(ana, SAM(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    const up = await device(sam, 'POST', '/v1/device/usage', usage([{ rule: 'app_limit', rule_index: 0, revision: rev, at: '2026-10-26T12:30:00Z', app_id: 'com.mojang.minecraft' }]));
    expect(up.status).toBe(400);
    expect(await rows(SAM())).toEqual([]);
  });
});

describe('OK-133 AC3 an under-13’s app limit names the app and its limit', () => {
  it('writes {rule_kind, app, minutes} for Maya and reads it in detail form', async () => {
    const rev = await setAppLimits(ana, MAYA(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    const up = await device(maya, 'POST', '/v1/device/usage', usage([{ rule: 'app_limit', rule_index: 0, revision: rev, at: '2026-10-26T12:30:00Z' }]));
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(await rows(MAYA())).toEqual([
      expect.objectContaining({ kind: 'limit_reached', tier_at_write: 'detail', data: { rule_kind: 'app_limit', app: 'com.mojang.minecraft', minutes: 90, category: 'games' } }),
    ]);
    const [item] = (await alertsOf(marc, `?child=${MAYA()}`)).items;
    // "Maya reached her Minecraft limit (1 h 30)".
    expect(item).toMatchObject({ tier: 'detail', kind: 'limit_reached', rule_kind: 'app_limit', app: 'com.mojang.minecraft', minutes: 90 });
  });

  it('the same limit on the same local day is one alert; the daily budget is its own', async () => {
    const rev = await setAppLimits(ana, MAYA(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    const ev = { rule: 'app_limit', rule_index: 0, revision: rev, at: '2026-10-26T12:30:00Z' };
    expect((await device(maya, 'POST', '/v1/device/usage', usage([ev]))).status).toBe(200);
    env.clock.advance(60_000);
    expect((await device(maya, 'POST', '/v1/device/usage', usage([ev, { rule: 'daily_budget', revision: rev, at: '2026-10-26T12:50:00Z' }]))).status).toBe(200);
    const r = await rows(MAYA());
    expect(r.map((x) => x.data.rule_kind)).toEqual(['app_limit', 'daily_budget']);
    expect(r[1]!.data).toEqual({ rule_kind: 'daily_budget', minutes: 120 });
  });

  it('a rule index the revision does not have writes nothing and is counted', async () => {
    const rev = await setAppLimits(ana, MAYA(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    const before = metrics.get('limit_events_unresolved_total', { reason: 'rule_index' });
    expect((await device(maya, 'POST', '/v1/device/usage', usage([{ rule: 'app_limit', rule_index: 7, revision: rev, at: '2026-10-26T12:30:00Z' }]))).status).toBe(200);
    expect(await rows(MAYA())).toEqual([]);
    expect(metrics.get('limit_events_unresolved_total', { reason: 'rule_index' })).toBe(before + 1);
  });
});

describe('OK-133 AC4 every read is shaped with the tier now (across the teen boundary)', () => {
  it('a detail alert stored before Zoe’s switch reads in category form after it', async () => {
    const rev = await setAppLimits(ana, ZOE(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    expect((await device(zoe, 'POST', '/v1/device/usage', usage([{ rule: 'app_limit', rule_index: 0, revision: rev, at: '2026-10-26T12:30:00Z' }]))).status).toBe(200);
    expect((await rows(ZOE()))[0]).toMatchObject({ tier_at_write: 'detail', data: { app: 'com.mojang.minecraft' } });
    const before = (await alertsOf(ana, `?child=${ZOE()}`)).items[0]!;
    expect(before).toMatchObject({ tier: 'detail', app: 'com.mojang.minecraft', minutes: 90 });

    // 2 Nov: Zoe is 13 (CA). The stored row is unchanged; the read is not.
    env.clock.t = Date.parse('2026-11-02T13:00:00Z');
    const after = (await alertsOf(ana, `?child=${ZOE()}`)).items[0]!;
    expect(after).toEqual({ tier: 'category', id: before.id, kind: 'limit_reached', child_id: ZOE(), device_id: zoe.id, device_name: 'Zoe laptop', created_at: before.created_at, rule_kind: 'app_limit', category: 'games' });
    expect(JSON.stringify(after)).not.toMatch(/minecraft|minutes/i);
  });

  it('the database refuses a category-tier row holding app, domain, browser or minutes (the writer’s backstop)', async () => {
    for (const data of [{ app: 'com.mojang.minecraft' }, { domain: 'roblox.com' }, { browser: 'chrome' }, { minutes: 3 }]) {
      await expect(
        env.sys.query(
          `INSERT INTO family_alerts (organization_id, child_id, kind, data, tier_at_write, dedupe_key) VALUES ($1, $2, 'limit_reached', $3, 'category', $4)`,
          [a.orgId, SAM(), JSON.stringify(data), `probe:${Object.keys(data)[0]}`],
        ),
        JSON.stringify(data),
      ).rejects.toThrow(/family_alerts_category_data/);
    }
  });

  it('the list is newest first, 20 a page, with a `before` cursor (OK-135 AC4)', async () => {
    await withScope(a.orgId, () =>
      withTx(env.deps.pool, async (tx) => {
        for (let i = 0; i < 23; i++) {
          await alertsWriter.write(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), kind: 'clock_changed', data: { skew_s: i }, dedupeKey: `probe:${i}`, at: new Date(START + i * 1000) });
        }
      }),
    );
    const first = await alertsOf(ana);
    expect(first.items).toHaveLength(20);
    expect(first.items.map((x) => (x as { skew_s?: number }).skew_s)).toEqual([...Array(20)].map((_, i) => 22 - i));
    expect(first.next_before).toBe(first.items[19]!.id);
    const second = await alertsOf(ana, `?before=${first.next_before}`);
    expect(second.items.map((x) => (x as { skew_s?: number }).skew_s)).toEqual([2, 1, 0]);
    expect(second.next_before).toBeUndefined();
  });

  it('400 on a bad query; another family’s child or cursor matches nothing (two-family isolation)', async () => {
    await withScope(b.orgId, () =>
      withTx(env.deps.pool, (tx) => alertsWriter.write(env.deps, tx, { organizationId: b.orgId, childId: b.children[0]!.id, kind: 'admin_account', data: {}, dedupeKey: 'probe:bo', at: new Date(START) })),
    );
    const boAlert = (await alertsOf(bea)).items[0]!;
    expect(boAlert).toMatchObject({ kind: 'admin_account', child_id: b.children[0]!.id });
    expect((await ana.get('/v1/family/alerts?child=maya')).status).toBe(400);
    expect((await ana.get('/v1/family/alerts?limit=500')).status).toBe(400);
    expect((await alertsOf(ana)).items).toEqual([]);
    expect((await alertsOf(ana, `?child=${b.children[0]!.id}`)).items).toEqual([]);
    expect((await alertsOf(ana, `?before=${boAlert.id}`)).items).toEqual([]);
    // And Bea sees none of the Alphas'.
    await withScope(a.orgId, () =>
      withTx(env.deps.pool, (tx) => alertsWriter.write(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), kind: 'admin_account', data: {}, dedupeKey: 'probe:maya', at: new Date(START) })),
    );
    expect((await alertsOf(bea)).items.map((x) => x.child_id)).toEqual([b.children[0]!.id]);
  });

  it('a device credential cannot read the parents’ list', async () => {
    expect((await device(maya, 'GET', '/v1/family/alerts')).status).toBe(401);
  });
});

describe('OK-133 AC5 dedupe, and "Back online" closes a silence', () => {
  it('a second alert with the same dedupe key is not written', async () => {
    await withScope(a.orgId, () =>
      withTx(env.deps.pool, async (tx) => {
        const one = { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, kind: 'admin_account' as const, data: {}, dedupeKey: `admin_account:${maya.id}`, at: new Date(START) };
        expect(await alertsWriter.write(env.deps, tx, one)).toBe(true);
        expect(await alertsWriter.write(env.deps, tx, { ...one, at: new Date(START + 60_000) })).toBe(false);
      }),
    );
    expect(await rows(MAYA())).toHaveLength(1);
  });

  it('a heartbeat after device_silent closes it as device_back at the heartbeat’s time', async () => {
    await withScope(a.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.deviceSilent(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, at: new Date(START) })));
    // A second sweep while it is still silent: still one alert (FR-38: suppressed within 24 h).
    await withScope(a.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.deviceSilent(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, at: new Date(START + 600_000) })));
    expect(await rows(MAYA())).toEqual([expect.objectContaining({ kind: 'device_silent', closed_at: null })]);
    env.clock.t = Date.parse('2026-10-26T18:04:00Z');
    await beat(maya, chrome('installed_enabled'));
    const [r] = await rows(MAYA());
    expect(r).toMatchObject({ kind: 'device_silent', closed_reason: 'device_back' });
    // "Back online at 2:05 pm" (Toronto).
    expect(new Date(r!.closed_at).toISOString()).toBe('2026-10-26T18:05:01.000Z');
    const [item] = (await alertsOf(ana, `?child=${MAYA()}`)).items;
    expect(item).toMatchObject({ kind: 'device_silent', closed_at: '2026-10-26T18:05:01.000Z', closed_reason: 'device_back' });
  });
});

describe('OK-151 / CCb-11 the alerts writer records its metrics (recordAlertWritten)', () => {
  it('alerts_written_total{kind} counts a written alert, not a deduplicated one', async () => {
    const before = metrics.get('alerts_written_total', { kind: 'admin_account' });
    await withScope(a.orgId, () =>
      withTx(env.deps.pool, async (tx) => {
        const one = { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, kind: 'admin_account' as const, data: {}, dedupeKey: `admin_account:m:${maya.id}`, at: new Date(START) };
        await alertsWriter.write(env.deps, tx, one);
        await alertsWriter.write(env.deps, tx, one);
      }),
    );
    expect(metrics.get('alerts_written_total', { kind: 'admin_account' })).toBe(before + 1);
    expect(metrics.get('family_alerts_written_total', { kind: 'admin_account' })).toBe(0);
  });

  it('a silence (FR-38 (a)) observes tamper_alert_latency_seconds{case=a}, from the event to the stored alert', async () => {
    const before = metrics.histogram('tamper_alert_latency_seconds', { case: 'a' });
    env.clock.t = START + 90_000;
    await withScope(a.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.deviceSilent(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, at: new Date(START) })));
    const after = metrics.histogram('tamper_alert_latency_seconds', { case: 'a' });
    expect(after.count).toBe(before.count + 1);
    expect(after.last).toBe(90);
  });

  it('an extension turned off (FR-38 (b)) observes case b', async () => {
    const b = metrics.histogram('tamper_alert_latency_seconds', { case: 'b' }).count;
    await beat(maya, chrome('installed_enabled'));
    await beat(maya, chrome('missing'));
    expect(metrics.histogram('tamper_alert_latency_seconds', { case: 'b' }).count).toBe(b + 1);
  });
});

describe('OK-133 AC6 extension_off is written inline by the heartbeat (FR-38 (b)), dedupe 24 h', () => {
  it('Maya: chrome missing → one alert naming Chrome; back on closes it; off again within 24 h reopens it; after 24 h a new one', async () => {
    await beat(maya, chrome('installed_enabled'));
    expect(await rows(MAYA())).toEqual([]);
    const l = await listen();
    try {
      await beat(maya, chrome('missing'));
      await l.settle();
      expect(l.heard).toContain(MAYA());
    } finally {
      await l.end();
    }
    expect(await rows(MAYA())).toEqual([expect.objectContaining({ kind: 'extension_off', tier_at_write: 'detail', data: { browser: 'chrome', state: 'missing' }, device_id: maya.id, closed_at: null })]);
    const [item] = (await alertsOf(ana, `?child=${MAYA()}`)).items;
    expect(item).toMatchObject({ tier: 'detail', kind: 'extension_off', browser: 'chrome', state: 'missing', device_name: 'Maya laptop' });

    await beat(maya, chrome('installed_enabled'));
    expect(await rows(MAYA())).toEqual([expect.objectContaining({ kind: 'extension_off', closed_reason: 'extension_back' })]);
    await beat(maya, chrome('installed_disabled'));
    expect(await rows(MAYA())).toEqual([expect.objectContaining({ kind: 'extension_off', closed_at: null, closed_reason: null })]);

    env.clock.advance(25 * 3_600_000);
    await beat(maya, chrome('installed_enabled'));
    await beat(maya, chrome('missing'));
    expect((await rows(MAYA())).map((r) => [r.kind, r.closed_reason])).toEqual([
      ['extension_off', 'extension_back'],
      ['extension_off', null],
    ]);
  });

  it('Sam: the alert names no browser (category tier)', async () => {
    await beat(sam, chrome('installed_enabled'));
    await beat(sam, chrome('installed_disabled'));
    expect(await rows(SAM())).toEqual([expect.objectContaining({ kind: 'extension_off', tier_at_write: 'category', data: {} })]);
    const list = await alertsOf(ana, `?child=${SAM()}`);
    expect(list.items[0]).toMatchObject({ tier: 'category', kind: 'extension_off', device_name: 'Sam laptop' });
    expect(JSON.stringify(list)).not.toMatch(/chrome|edge|browser|installed/i);
  });

  it('the uninstall page and the heartbeat share the dedupe: one alert per device', async () => {
    await beat(bo, chrome('installed_enabled'));
    await beat(bo, chrome('missing'));
    await withScope(b.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.extensionOff(env.deps, tx, { organizationId: b.orgId, childId: b.children[0]!.id, deviceId: bo.id, at: env.clock.now() })));
    expect((await rows(b.children[0]!.id)).map((r) => r.kind)).toEqual(['extension_off']);
    // Family A sees none of it.
    expect((await alertsOf(ana)).items).toEqual([]);
  });
});

describe('OK-133 / CCb-4 request outcomes: one expiry path, and answers', () => {
  it('the expiry job writes "Not answered" (request:<id>:outcome) and wakes the child’s devices', async () => {
    const id = await ask(maya, { kind: 'more_time', minutes: 15, note: 'One more level' });
    env.clock.t = Date.parse('2026-10-27T04:01:00Z');
    const l = await listen();
    try {
      expect(await runRequestExpiry(env.deps)).toBe(1);
      await l.settle();
      expect(l.heard).toContain(MAYA());
    } finally {
      await l.end();
    }
    expect(await rows(MAYA())).toEqual([
      expect.objectContaining({ kind: 'request_outcome', dedupe_key: `request:${id}:outcome`, data: { request_id: id, request_kind: 'more_time', decision: 'expired' } }),
    ]);
    const [item] = (await alertsOf(ana)).items;
    expect(item).toMatchObject({ kind: 'request_outcome', request_id: id, decision: 'expired' });
    expect(JSON.stringify(item)).not.toMatch(/level/i);
  });

  it('a request expired by the next ask (the silent path) writes the same outcome and wakes the devices', async () => {
    const first = await ask(maya, { kind: 'more_time', minutes: 15 });
    env.clock.t = Date.parse('2026-10-27T13:00:00Z');
    const l = await listen();
    try {
      await ask(maya, { kind: 'more_time', minutes: 30 });
      await l.settle();
      expect(l.heard).toContain(MAYA());
    } finally {
      await l.end();
    }
    expect((await rows(MAYA())).map((r) => r.dedupe_key)).toEqual([`request:${first}:outcome`]);
    // The job finds nothing left to do, and writes nothing twice.
    expect(await runRequestExpiry(env.deps)).toBe(0);
    expect(await rows(MAYA())).toHaveLength(1);
  });

  it('an answer writes the outcome for the other parent: "Ana gave Maya +15 min" (never the note or the target)', async () => {
    const id = await ask(maya, { kind: 'more_time', minutes: 15, note: 'One more level' });
    const r = await ana.post(`/v1/family/requests/${id}/answer`, { decision: 'approve', minutes: 15, note: 'Then dinner' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await rows(MAYA())).toEqual([
      expect.objectContaining({ kind: 'request_outcome', dedupe_key: `request:${id}:outcome`, data: { request_id: id, request_kind: 'more_time', decision: 'approve', minutes: 15, by: a.parents[0]!.id } }),
    ]);
    const [item] = (await alertsOf(marc)).items;
    expect(item).toMatchObject({ tier: 'detail', kind: 'request_outcome', request_id: id, decision: 'approve', minutes: 15, by_name: 'Ana' });
    expect(JSON.stringify(item)).not.toMatch(/level|dinner/i);
  });

  it('a teen’s answered unblock: decision and reference only, no target, no minutes', async () => {
    const id = await ask(sam, { kind: 'unblock_site', target: 'roblox.com', note: 'For a school project' });
    expect((await marc.post(`/v1/family/requests/${id}/answer`, { decision: 'not_now' })).status).toBe(200);
    expect((await rows(SAM()))[0]).toMatchObject({ tier_at_write: 'category', data: { request_id: id, request_kind: 'unblock_site', decision: 'not_now', by: a.parents[1]!.id } });
    const list = await alertsOf(ana, `?child=${SAM()}`);
    expect(list.items[0]).toMatchObject({ tier: 'category', kind: 'request_outcome', decision: 'not_now', by_name: 'Marc' });
    expect(JSON.stringify(list)).not.toMatch(/roblox|school/i);
  });

  it('one family failing does not stop the others (per-family try/catch, requests_expire_failures_total)', async () => {
    await ask(maya, { kind: 'more_time', minutes: 15 });
    await ask(bo, { kind: 'more_time', minutes: 15 });
    env.clock.t = Date.parse('2026-10-27T13:00:00Z');
    const real = alertsWriter.requestOutcome;
    const spy = vi.spyOn(alertsWriter, 'requestOutcome').mockImplementation(async (deps, q, o) => {
      if (o.organizationId === a.orgId) throw new Error('boom');
      return real(deps, q, o);
    });
    const before = metrics.get('requests_expire_failures_total');
    try {
      expect(await runRequestExpiry(env.deps)).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(metrics.get('requests_expire_failures_total')).toBe(before + 1);
    expect((await rows(b.children[0]!.id)).map((r) => r.kind)).toEqual(['request_outcome']);
    // The failed family rolled back: its request is still open, and the next run expires it.
    expect(await rows(MAYA())).toEqual([]);
    expect(await runRequestExpiry(env.deps)).toBe(1);
    expect((await rows(MAYA())).map((r) => r.kind)).toEqual(['request_outcome']);
  });
});

describe('OK-133 the alerts list logs who looked (OK-132)', () => {
  it('a parent reading alerts that name a child writes an `alerts` view for that child', async () => {
    await withScope(a.orgId, () =>
      withTx(env.deps.pool, (tx) => alertsWriter.write(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), kind: 'admin_account', data: {}, dedupeKey: 'probe:view', at: new Date(START) })),
    );
    await env.sys.query(`DELETE FROM view_log`);
    await alertsOf(ana);
    const v = (await env.sys.query(`SELECT child_id, viewer_id, surface FROM view_log`)).rows;
    expect(v).toEqual([{ child_id: MAYA(), viewer_id: a.parents[0]!.id, surface: 'alerts' }]);
  });
});

// Unused-type guard: the DTO type is the zod contract's.
export type _A = AlertDTO;
