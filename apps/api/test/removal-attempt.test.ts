import pg from 'pg';
import { alertList, requestList } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { metrics } from '../src/lib/metrics';
import { alertsWriter } from '../src/modules/alerts';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, TEST_DB, type Client, type TestEnv } from './helpers';

/**
 * OK-163b: removal protection, the attempt alert and the `removal` request (PRD FR-7, FR-38 case
 * (d), FR-87, FR-28, FR-34; ADR-0016; architecture §16.1; code counsel v1.2 CC-6, CC-8, CC-9,
 * CC-11; Batch 2 CCb-5). A stored `removal_attempt` is an alert at once, counted on the open
 * alert within 24 h; a teen's names no app or setting. "Ask a parent" is a `removal` request,
 * exempt from the FR-28 switch and the one-open rule. A silence after an approval (or a shown
 * code) is informational.
 */

// 26 Oct 2026, 13:00Z = 09:00 in Toronto.
const START = Date.parse('2026-10-26T13:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let marc: Client;
let bea: Client;
let maya: EnrolledDevice;
let mayaPc: EnrolledDevice;
let sam: EnrolledDevice;
let bo: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv({ removalProtectionDefault: 'on' });
  a = await makeFamily(env.deps, {
    name: 'The Alpha family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      // Under 13 (detail tier).
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      // 13 (category tier).
      { name: 'Sam', birthYear: 2013, birthMonth: 1 },
    ],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  maya = await enrollDevice(env.deps, a.children[0]!, undefined, { name: 'Maya’s MacBook' });
  mayaPc = await enrollDevice(env.deps, a.children[0]!, undefined, { name: 'Maya’s PC', os: 'windows' });
  sam = await enrollDevice(env.deps, a.children[1]!, undefined, { name: 'Sam’s laptop' });
  bo = await enrollDevice(env.deps, b.children[0]!, undefined, { name: 'Bo’s laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM family_alerts`);
  await env.sys.query(`DELETE FROM time_requests`);
  await env.sys.query(`DELETE FROM device_removal_events`);
  await env.sys.query(`DELETE FROM device_removal_approvals`);
  await env.sys.query(`DELETE FROM notifications`);
  await env.sys.query(`DELETE FROM jobs WHERE kind = 'notification.email'`);
  // A fresh sign-in for each test: step-up is 5 minutes (OK-163a AC5).
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
  bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
});

const MAYA = () => a.children[0]!.id;
const SAM = () => a.children[1]!.id;

async function dev(d: EnrolledDevice, method: 'GET' | 'POST', url: string, payload?: unknown) {
  const r = await deviceInject(env, d, { method, url, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
const attempt = (kind: string, extra: Record<string, unknown> = {}) => ({ type: 'removal_attempt', kind, at: env.clock.iso(-10_000), ...extra });
const events = (d: EnrolledDevice, ...list: object[]) => dev(d, 'POST', '/v1/device/events', { events: list });
const alertRows = async (deviceId: string) =>
  // Same-instant alerts (a frozen clock): an administrator's removal after the attempts.
  (await env.sys.query(`SELECT id, kind, data, tier_at_write, created_at, closed_at FROM family_alerts WHERE device_id = $1 ORDER BY created_at, data ? 'admin_removal', id`, [deviceId])).rows;
const notices = async (alertId: string) => (await env.sys.query(`SELECT user_id, title, body, email_template FROM notifications WHERE ref_type = 'family_alert' AND ref_id = $1 ORDER BY user_id`, [alertId])).rows;
const ask = (d: EnrolledDevice, body: object) => dev(d, 'POST', '/v1/device/requests', { schema: 'device-request.v1', ...body });

/** Listens on child_inbox; `heard` collects the payloads. */
async function listen() {
  const c = new pg.Client({ connectionString: TEST_DB });
  await c.connect();
  const heard: string[] = [];
  c.on('notification', (n) => heard.push(n.payload ?? ''));
  await c.query('LISTEN child_inbox');
  return { heard, settle: () => new Promise((r) => setTimeout(r, 150)), end: () => c.end() };
}

describe('OK-163b AC1 a removal attempt is a parent alert at once (FR-38 case (d))', () => {
  it('Maya (under 13): one alert inline naming the kind, count 1; both parents told; her devices woken; case d timed', async () => {
    const inbox = await listen();
    const latency = metrics.histogram('tamper_alert_latency_seconds', { case: 'd' }).count;
    const started = Date.now();
    const r = await events(maya, attempt('uninstall'));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Inline: written by the request itself (≤ 5 s in test).
    expect(Date.now() - started).toBeLessThan(5_000);
    const rows = await alertRows(maya.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'removal_attempt', tier_at_write: 'detail', closed_at: null });
    expect(rows[0].data).toEqual({ attempt: 'uninstall', count: 1, last_at: env.clock.iso(-10_000) });
    // The parents: one bell notice each, catalogue keys only, emailed only if still unread (tamper).
    const n = await notices(rows[0].id);
    expect(n.map((x: { user_id: string }) => x.user_id).sort()).toEqual([a.parents[0]!.id, a.parents[1]!.id].sort());
    expect(JSON.stringify(n)).not.toMatch(/Maya|uninstall|MacBook/);
    expect(metrics.histogram('tamper_alert_latency_seconds', { case: 'd' }).count).toBe(latency + 1);
    await inbox.settle();
    expect(inbox.heard).toContain(MAYA());
    await inbox.end();
    // In Requests and alerts, and on the child's devices (FR-45: the same item).
    const list = alertList.parse((await ana.get(`/v1/family/alerts?child=${MAYA()}`)).body);
    expect(list.items[0]).toMatchObject({ tier: 'detail', kind: 'removal_attempt', device_id: maya.id, device_name: 'Maya’s MacBook', attempt: 'uninstall', count: 1 });
    const mine = await dev(mayaPc, 'GET', '/v1/device/alerts');
    expect(mine.body.items[0]).toEqual(list.items[0]);
  });

  it('a second attempt from the same device within 24 h is counted on the open alert: no second alert, no second notice (not silent)', async () => {
    await events(maya, attempt('uninstall'));
    const [first] = await alertRows(maya.id);
    const written = metrics.get('alerts_written_total', { kind: 'removal_attempt' });
    env.clock.advance(3 * 3_600_000);
    const inbox = await listen();
    await events(maya, attempt('stop_service'));
    env.clock.advance(20 * 3_600_000);
    await events(maya, attempt('extension'));
    const rows = await alertRows(maya.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].data).toMatchObject({ attempt: 'uninstall', count: 3, last_at: env.clock.iso(-10_000) });
    expect(await notices(first.id)).toHaveLength(2);
    expect(metrics.get('alerts_written_total', { kind: 'removal_attempt' })).toBe(written);
    // Counted, so the child's "your parent can see that you tried" stays true: the devices are woken.
    await inbox.settle();
    expect(inbox.heard).toContain(MAYA());
    await inbox.end();
    // 24 h after the alert: a new one.
    env.clock.advance(1 * 3_600_000 + 1000);
    await events(maya, attempt('uninstall'));
    expect(await alertRows(maya.id)).toHaveLength(2);
  });

  it('two attempts in one batch: one alert counting two; another device of the child has its own alert', async () => {
    await events(maya, attempt('uninstall'), attempt('vpn'));
    await events(mayaPc, attempt('stop_service'));
    expect((await alertRows(maya.id)).map((r: { data: { count: number } }) => r.data.count)).toEqual([2]);
    expect(await alertRows(mayaPc.id)).toHaveLength(1);
  });

  it('admin_uninstall: "removed by an administrator", its own alert, never counted with the blocked attempts', async () => {
    await events(mayaPc, attempt('uninstall'));
    await events(mayaPc, attempt('admin_uninstall'));
    const rows = await alertRows(mayaPc.id);
    expect(rows).toHaveLength(2);
    expect(rows[1].data).toEqual({ attempt: 'admin_uninstall', count: 1, last_at: env.clock.iso(-10_000), admin_removal: true });
    const items = (await ana.get(`/v1/family/alerts?child=${MAYA()}`)).body.items;
    expect(items.find((i: { admin_removal?: boolean }) => i.admin_removal)).toMatchObject({ attempt: 'admin_uninstall', count: 1 });
  });

  it('Sam (a teen): the alert names no app or setting, stored or read; an admin removal is still said', async () => {
    await events(sam, attempt('vpn'));
    await events(sam, attempt('permission'));
    await events(sam, attempt('admin_uninstall'));
    const rows = await alertRows(sam.id);
    expect(rows.map((r: { tier_at_write: string }) => r.tier_at_write)).toEqual(['category', 'category']);
    expect(rows[0].data).toEqual({ count: 2, last_at: env.clock.iso(-10_000) });
    expect(rows[1].data).toEqual({ count: 1, last_at: env.clock.iso(-10_000), admin_removal: true });
    const list = alertList.parse((await ana.get(`/v1/family/alerts?child=${SAM()}`)).body);
    for (const item of list.items) {
      expect(item.tier).toBe('category');
      expect(item).not.toHaveProperty('attempt');
    }
    expect(JSON.stringify(list)).not.toMatch(/vpn|permission|admin_uninstall/);
    const bell = (await ana.get('/v1/me/notifications')).body;
    expect(JSON.stringify(bell)).not.toMatch(/vpn|permission/);
  });

  it('shaped with the tier now: a detail alert read after the child became a teen names no setting', async () => {
    const fam = await makeFamily(env.deps, { parents: ['Ida'], consent: 'verified', children: [{ name: 'Lou', birthYear: 2014, birthMonth: 5 }] });
    const lou = await enrollDevice(env.deps, fam.children[0]!);
    await events(lou, attempt('vpn'));
    expect((await alertRows(lou.id))[0]).toMatchObject({ tier_at_write: 'detail', data: { attempt: 'vpn' } });
    // A correction that makes Lou older applies at once (more private, OK-142a AC5).
    const ida = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await ida.req('PATCH', `/v1/family/children/${fam.children[0]!.id}`, { birth_year: 2012 })).status).toBe(200);
    const item = (await dev(lou, 'GET', '/v1/device/alerts')).body.items[0];
    expect(item).toMatchObject({ tier: 'category', kind: 'removal_attempt', count: 1 });
    expect(item).not.toHaveProperty('attempt');
  });

  it('the bell names the event by its key: an attempt, or an administrator’s removal', async () => {
    await events(maya, attempt('uninstall'));
    await events(mayaPc, attempt('admin_uninstall'));
    const items = (await ana.get('/v1/me/notifications')).body.items as { shaped?: { message_key: string } }[];
    const keys = items.map((i) => i.shaped?.message_key).filter(Boolean).sort();
    expect(keys).toEqual(['notify.alert.removal_attempt', 'notify.alert.removal_attempt.admin_uninstall']);
  });

  it('two families: Bea sees nothing of the Alphas’; Bo’s attempt is Bea’s alone', async () => {
    await events(maya, attempt('uninstall'));
    await events(bo, attempt('uninstall'));
    expect((await bea.get('/v1/family/alerts')).body.items.map((i: { device_id: string }) => i.device_id)).toEqual([bo.id]);
    expect((await ana.get('/v1/family/alerts')).body.items.map((i: { device_id: string }) => i.device_id)).toEqual([maya.id]);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE organization_id = $1`, [b.orgId])).rows[0].n).toBe(1);
  });
});

describe('CC-6 device events are tolerant and idempotent', () => {
  it('a result per event; a resend with the same event_id is a duplicate: stored once, counted once', async () => {
    const id = '0d4f7e2a-6f3c-4c1e-9a3b-6b9f0e1d2c3a';
    const first = await events(maya, attempt('uninstall', { event_id: id }));
    expect(first.body).toEqual({ accepted: 1, results: [{ result: 'accepted', event_id: id }] });
    const again = await events(maya, attempt('uninstall', { event_id: id }), attempt('vpn'));
    expect(again.body).toEqual({ accepted: 1, results: [{ result: 'duplicate', event_id: id }, { result: 'accepted' }] });
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_events WHERE device_id = $1`, [maya.id])).rows[0].n).toBe(2);
    expect((await alertRows(maya.id))[0].data.count).toBe(2);
    // The same event id from another device is its own event.
    expect((await events(mayaPc, attempt('uninstall', { event_id: id }))).body.results).toEqual([{ result: 'accepted', event_id: id }]);
  });

  it('a kind this server doesn’t know is stored and alerted as other, never refusing the batch', async () => {
    const r = await events(maya, attempt('profile_removed'), attempt('uninstall'));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.accepted).toBe(2);
    const kinds = (await env.sys.query(`SELECT kind FROM device_removal_events WHERE device_id = $1 ORDER BY id`, [maya.id])).rows.map((x: { kind: string }) => x.kind);
    expect(kinds).toEqual(['other', 'uninstall']);
    expect((await alertRows(maya.id))[0].data).toMatchObject({ attempt: 'other', count: 2 });
  });

  it('CC-11: device_events_total{kind, result} counts each event', async () => {
    const before = { a: metrics.get('device_events_total', { kind: 'removal_attempt', result: 'accepted' }), d: metrics.get('device_events_total', { kind: 'removal_attempt', result: 'duplicate' }) };
    const id = '1e5a8f3b-7a4d-4d2f-8b4c-7c0a1f2e3d4b';
    await events(maya, attempt('uninstall', { event_id: id }));
    await events(maya, attempt('uninstall', { event_id: id }));
    expect(metrics.get('device_events_total', { kind: 'removal_attempt', result: 'accepted' })).toBe(before.a + 1);
    expect(metrics.get('device_events_total', { kind: 'removal_attempt', result: 'duplicate' })).toBe(before.d + 1);
  });
});

describe('OK-163b AC2 the removal request (FR-87, FR-28, FR-34; CCb-5)', () => {
  const removal = (note?: string) => ({ kind: 'removal', ...(note ? { note } : {}) });

  it('is accepted (201) when asking is off, and beside an open time request; it lasts 24 h', async () => {
    const doc = (await ana.get(`/v1/family/children/${MAYA()}/rules`)).body;
    expect((await ana.put(`/v1/family/children/${MAYA()}/rules`, { rules: { allow_requests: false }, version: doc.version })).status).toBe(200);
    try {
      expect((await ask(maya, { kind: 'more_time', minutes: 15 })).status).toBe(403);
      const r = await ask(maya, removal('For the exam software'));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ kind: 'removal', status: 'open' });
      expect(Date.parse(r.body.expires_at) - Date.parse(r.body.created_at)).toBe(DAY);
    } finally {
      const now = (await ana.get(`/v1/family/children/${MAYA()}/rules`)).body;
      await ana.put(`/v1/family/children/${MAYA()}/rules`, { rules: { allow_requests: true }, version: now.version });
    }
    await env.sys.query(`DELETE FROM time_requests`);
    expect((await ask(maya, { kind: 'more_time', minutes: 15 })).status).toBe(201);
    expect((await ask(maya, removal())).status).toBe(201);
  });

  it('a second open removal request from the same device → 409; the child’s other device may ask', async () => {
    expect((await ask(maya, removal())).status).toBe(201);
    const again = await ask(maya, removal('please'));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('request_open');
    expect((await ask(mayaPc, removal())).status).toBe(201);
    // The database refuses a second open one too (the unique partial index).
    await expect(
      env.sys.query(
        `INSERT INTO time_requests (organization_id, child_id, device_id, kind, status, local_date, created_at, expires_at) VALUES ($1, $2, $3, 'removal', 'open', '2026-10-26', now(), now() + interval '1 day')`,
        [a.orgId, MAYA(), maya.id],
      ),
    ).rejects.toThrow(/time_requests_one_open_removal/);
  });

  it('counts toward the 10 a day but is never refused by the cap', async () => {
    for (let i = 0; i < 10; i++) {
      await env.sys.query(
        `INSERT INTO time_requests (organization_id, child_id, device_id, kind, minutes, status, local_date, created_at, expires_at) VALUES ($1, $2, $3, 'more_time', 15, 'expired', '2026-10-26', now(), now() + interval '30 minutes')`,
        [a.orgId, MAYA(), maya.id],
      );
    }
    expect((await ask(maya, removal())).status).toBe(201);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM time_requests WHERE child_id = $1 AND local_date = '2026-10-26'`, [MAYA()])).rows[0].n).toBe(11);
    expect((await ask(maya, { kind: 'more_time', minutes: 15 })).status).toBe(429);
  });

  it('the parents get it with its own email (removal_request), no child data; it names the device in Requests', async () => {
    const r = await ask(sam, removal('Exam software'));
    const rows = (await env.sys.query(`SELECT user_id, title, body, email_template, ref_type FROM notifications WHERE ref_id = $1`, [r.body.id])).rows;
    expect(rows).toHaveLength(2);
    for (const n of rows) expect(n).toMatchObject({ email_template: 'removal_request', ref_type: 'time_request' });
    expect(JSON.stringify(rows)).not.toMatch(/Sam|Exam/);
    const list = requestList.parse((await ana.get('/v1/family/requests?status=open')).body);
    expect(list.items[0]).toMatchObject({ id: r.body.id, kind: 'removal', note: 'Exam software', device_id: sam.id, device_name: 'Sam’s laptop' });
    // The bell: "Sam asked to remove Openkin" (a key; the note never).
    const bell = (await ana.get('/v1/me/notifications')).body.items.find((i: { shaped?: { message_key: string } }) => i.shaped?.message_key === 'notify.request.removal');
    expect(bell).toBeDefined();
    expect(JSON.stringify(bell)).not.toMatch(/Exam/);
  });

  it('“Not now” answers it (the outcome); “Allow” is the approval route, not an answer (422)', async () => {
    const r = await ask(maya, removal());
    expect((await ana.post(`/v1/family/requests/${r.body.id}/answer`, { decision: 'approve' })).status).toBe(422);
    const no = await ana.post(`/v1/family/requests/${r.body.id}/answer`, { decision: 'not_now' });
    expect(no.status, JSON.stringify(no.body)).toBe(200);
    expect(no.body).toMatchObject({ kind: 'removal', status: 'not_now' });
    const outcome = (await env.sys.query(`SELECT data FROM family_alerts WHERE kind = 'request_outcome' AND data->>'request_id' = $1`, [r.body.id])).rows;
    expect(outcome[0].data).toMatchObject({ request_kind: 'removal', decision: 'not_now' });
    // Then the device may ask again.
    expect((await ask(maya, removal())).status).toBe(201);
  });

  it('CC-9: Allow with {request_id} approves the removal and closes the request atomically; the co-parent is told', async () => {
    const r = await ask(maya, removal());
    const ok = await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: r.body.id });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const row = (await env.sys.query(`SELECT status, answered_by FROM time_requests WHERE id = $1`, [r.body.id])).rows[0];
    expect(row).toEqual({ status: 'approved', answered_by: a.parents[0]!.id });
    const approval = (await env.sys.query(`SELECT request_id FROM device_removal_approvals WHERE device_id = $1 AND via = 'app'`, [maya.id])).rows[0];
    expect(approval.request_id).toBe(r.body.id);
    const audit = (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = 'family.removal_approved' AND target_id = $1`, [maya.id])).rows;
    expect(audit[0].metadata).toMatchObject({ request_id: r.body.id });
    // The device reads its answer; the co-parent (not Ana) gets removal_approved, with no child data.
    expect((await dev(maya, 'GET', `/v1/device/requests/${r.body.id}`)).body).toMatchObject({ status: 'approved' });
    const co = (await env.sys.query(`SELECT user_id, email_template, title FROM notifications WHERE email_template = 'removal_approved'`)).rows;
    expect(co).toEqual([{ user_id: a.parents[1]!.id, email_template: 'removal_approved', title: expect.stringMatching(/^notify\.family\./) }]);
    // A second Allow for the same request: it is no longer open.
    expect((await marc.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: r.body.id })).status).toBe(409);
  });

  it('CC-9: the code route with {request_id} closes it too', async () => {
    const r = await ask(mayaPc, removal());
    const code = await ana.post(`/v1/family/devices/${mayaPc.id}/removal-code`, { request_id: r.body.id });
    expect(code.status, JSON.stringify(code.body)).toBe(200);
    expect((await env.sys.query(`SELECT status FROM time_requests WHERE id = $1`, [r.body.id])).rows[0].status).toBe('approved');
  });

  it('a request_id of another device, another kind or another family is refused, and nothing is approved', async () => {
    const other = await ask(mayaPc, removal());
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: other.body.id })).status).toBe(409);
    const time = await ask(maya, { kind: 'more_time', minutes: 15 });
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: time.body.id })).status).toBe(409);
    const theirs = await ask(bo, removal());
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: theirs.body.id })).status).toBe(404);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`, { request_id: 'nope' })).status).toBe(400);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM device_removal_approvals WHERE device_id = $1`, [maya.id])).rows[0].n).toBe(0);
    // Bea can't see or answer the Alphas’ removal request.
    expect((await bea.get('/v1/family/requests')).body.items.map((i: { id: string }) => i.id)).toEqual([theirs.body.id]);
    expect((await bea.post(`/v1/family/requests/${other.body.id}/answer`, { decision: 'not_now' })).status).toBe(404);
  });

  it('CC-11: removal_approvals_total and removal_code_views_total count', async () => {
    const ap = metrics.get('removal_approvals_total');
    const cv = metrics.get('removal_code_views_total');
    await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`);
    await ana.post(`/v1/family/devices/${maya.id}/removal-code`);
    expect(metrics.get('removal_approvals_total')).toBe(ap + 1);
    expect(metrics.get('removal_code_views_total')).toBe(cv + 1);
    // removal_started_total{via, result} and step_up_required_total{route}: no ids in labels.
    const denied = metrics.get('removal_started_total', { via: 'code', result: 'denied' });
    expect((await dev(mayaPc, 'POST', '/v1/device/removal-started', { via: 'code', counter: 1, code: '00000000' })).status).toBe(409);
    expect(metrics.get('removal_started_total', { via: 'code', result: 'denied' })).toBe(denied + 1);
    const stale = metrics.get('step_up_required_total', { route: 'removal_approval' });
    env.clock.advance(6 * 60_000);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`)).status).toBe(403);
    expect(metrics.get('step_up_required_total', { route: 'removal_approval' })).toBe(stale + 1);
  });
});

describe('OK-163b AC3 a silence after an approval is informational (and after a shown code, CC-8)', () => {
  const silent = (d: EnrolledDevice, childId: string) =>
    withScope(a.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.deviceSilent(env.deps, tx, { organizationId: a.orgId, childId, deviceId: d.id, at: env.clock.now() })));
  const emailJobs = async (alertId: string) =>
    (await env.sys.query(`SELECT count(*)::int AS n FROM jobs j JOIN notifications n ON n.id = (j.payload->>'notification_id')::uuid WHERE j.kind = 'notification.email' AND n.ref_id = $1`, [alertId])).rows[0].n;

  it('an approval and no removal-started: one alert, "stopped checking in after you allowed its removal", informational, never emailed', async () => {
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`)).status).toBe(201);
    env.clock.advance(31 * 60_000);
    expect(await silent(maya, MAYA())).toBe(true);
    const rows = await alertRows(maya.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'device_silent', data: { after: 'removal_approval' } });
    const item = (await ana.get(`/v1/family/alerts?child=${MAYA()}`)).body.items[0];
    expect(item).toMatchObject({ kind: 'device_silent', after: 'removal_approval', informational: true });
    expect(await notices(rows[0].id)).toHaveLength(2);
    expect(await emailJobs(rows[0].id)).toBe(0);
    // Still one per 24 h.
    expect(await silent(maya, MAYA())).toBe(false);
    const bell = (await ana.get('/v1/me/notifications')).body.items.map((i: { shaped?: { message_key: string } }) => i.shaped?.message_key);
    expect(bell).toContain('notify.alert.device_silent.after_removal_approval');
  });

  it('a shown parent code, unused: "after you showed a parent code"', async () => {
    expect((await ana.post(`/v1/family/devices/${mayaPc.id}/removal-code`)).status).toBe(200);
    env.clock.advance(40 * 60_000);
    await silent(mayaPc, MAYA());
    expect((await alertRows(mayaPc.id))[0].data).toEqual({ after: 'removal_code' });
  });

  it('no approval (or one used, or more than 24 h old): the usual alarm, emailed if unread', async () => {
    await silent(sam, SAM());
    const [plain] = await alertRows(sam.id);
    expect(plain.data).toEqual({});
    expect(await emailJobs(plain.id)).toBe(2);
    await env.sys.query(`DELETE FROM family_alerts`);
    expect((await ana.post(`/v1/family/devices/${sam.id}/removal-approvals`)).status).toBe(201);
    env.clock.advance(DAY + 60_000);
    await silent(sam, SAM());
    expect((await alertRows(sam.id))[0].data).toEqual({});
  });
});

describe('OK-163b retention: removal events are kept 90 days, like their alerts', () => {
  it('runRetention deletes events received more than 90 days ago, per family', async () => {
    const { FAMILY_RETENTION, runRetention } = await import('../src/modules/retention/service');
    expect(FAMILY_RETENTION).toContainEqual({ table: 'device_removal_events', days: 90, where: 'received_at < $2' });
    const ago = (d: number) => new Date(START - d * DAY).toISOString();
    for (const [d, days] of [[maya, 89], [maya, 91], [bo, 91]] as const) {
      await env.sys.query(`INSERT INTO device_removal_events (organization_id, device_id, kind, at, received_at) VALUES ($1, $2, 'uninstall', $3, $3)`, [d.orgId, d.id, ago(days)]);
    }
    await runRetention(env.deps);
    const left = (await env.sys.query(`SELECT device_id FROM device_removal_events ORDER BY device_id`)).rows.map((r: { device_id: string }) => r.device_id);
    expect(left).toEqual([maya.id]);
  });
});
