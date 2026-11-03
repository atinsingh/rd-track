import type { NotificationDTO } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withScope } from '../src/db/tenant-scope';
import { alertsWriter } from '../src/modules/alerts';
import { sendNotificationEmail } from '../src/modules/engine/notify';
import { connectChildDevice, makeFamily, nextSeq, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-134: the in-app bell, shaped at read (FR-37, FR-39, FR-5, NFR-21; ADR-0006, ADR-0009;
 * architecture §5.6). A family notification row stores catalogue keys and a reference; the bell
 * is rebuilt from that reference by `visibility.shapeNotification` with the child's tier NOW
 * (the child's name in-app; an app or minutes for the detail tier only). New requests and new
 * alerts notify every parent; an answer resolves the parents' `new_request` items and tells the
 * other parents (CCb-4, CCb-15). Alert emails are coalesced: only tamper alerts are emailed, and
 * only when still unread after 10 minutes.
 */

// 26 Oct 2026, 13:00Z = 09:00 in Toronto (EDT).
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let ana: Client;
let marc: Client;
let maya: EnrolledDevice;
let sam: EnrolledDevice;
let zoe: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, {
    name: 'The Bell family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Sam', birthYear: 2013, birthMonth: 1 },
      // Turns 13 in November 2026: detail on 26 Oct, category from 1 Nov.
      { name: 'Zoe', birthYear: 2013, birthMonth: 11 },
      { name: 'Kim', birthYear: 2015, birthMonth: 3 },
    ],
  });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  sam = await connectChildDevice(env, a, a.children[1]!.id, { name: 'Sam laptop' });
  zoe = await connectChildDevice(env, a, a.children[2]!.id, { name: 'Zoe laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM notifications WHERE organization_id = $1`, [a.orgId]);
  await env.sys.query(`DELETE FROM family_alerts WHERE organization_id = $1`, [a.orgId]);
  await env.sys.query(`DELETE FROM time_requests WHERE organization_id = $1`, [a.orgId]);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
});

const MAYA = () => a.children[0]!.id;
const SAM = () => a.children[1]!.id;
const ZOE = () => a.children[2]!.id;
const KIM = () => a.children[3]!.id;

async function device(d: EnrolledDevice, method: 'POST', url: string, body: unknown) {
  const res = await env.app.inject({ method, url, payload: JSON.stringify(body), headers: { 'content-type': 'application/json', ...signedHeaders(env, d, method, url, body) } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
const ask = async (d: EnrolledDevice, body: object) => {
  const r = await device(d, 'POST', '/v1/device/requests', { schema: 'device-request.v1', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
};
async function setAppLimits(who: Client, childId: string, appLimits: { app: string; minutes: number }[]): Promise<number> {
  const cur = await who.get(`/v1/family/children/${childId}/rules`);
  const r = await who.put(`/v1/family/children/${childId}/rules`, { rules: { ...cur.body.document, app_limits: appLimits }, version: cur.body.version });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.revision as number;
}
async function limit(d: EnrolledDevice, revision: number) {
  const body = {
    schema: 'usage.v1',
    seq: nextSeq(),
    sent_at: env.clock.iso(),
    days: [{ local_date: '2026-10-26', total_minutes: 95, categories: [{ category: 'games', minutes: 90 }], limit_events: [{ rule: 'app_limit', rule_index: 0, revision, at: '2026-10-26T12:30:00Z' }] }],
  };
  const r = await device(d, 'POST', '/v1/device/usage', body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
const unread = async (who: Client) => (await who.get('/v1/me/notifications/unread-count')).body.unread as number;
const bell = async (who: Client) => {
  const r = await who.get('/v1/me/notifications');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.items as NotificationDTO[];
};

describe('OK-134 AC1 a new request or alert adds one to each parent’s bell, rebuilt from its reference', () => {
  it('Maya’s request: +1 for Ana and Marc; the item names Maya and her minutes (detail) and opens the request', async () => {
    const before = [await unread(ana), await unread(marc)];
    const id = await ask(maya, { kind: 'more_time', minutes: 15, note: 'One more level' });
    expect([await unread(ana), await unread(marc)]).toEqual([before[0]! + 1, before[1]! + 1]);
    const [item] = await bell(ana);
    expect(item).toMatchObject({ link: `/family/requests?request=${id}`, read_at: null });
    expect(item!.shaped).toEqual({
      tier: 'detail',
      id: item!.id,
      kind: 'family.request_created',
      child_id: MAYA(),
      created_at: item!.created_at,
      read_at: null,
      message_key: 'notify.request.more_time',
      vars: { child_name: 'Maya', minutes: 15 },
      link: `/family/requests?request=${id}`,
    });
    expect(JSON.stringify(item)).not.toContain('One more level');
  });

  it('Sam’s unblock request (a teen): his name only, no site and no note anywhere in the bell', async () => {
    const id = await ask(sam, { kind: 'unblock_site', target: 'reddit.com', note: 'For a school project' });
    const items = await bell(marc);
    expect(items[0]!.shaped).toMatchObject({ tier: 'category', child_id: SAM(), message_key: 'notify.request.unblock_site', vars: { child_name: 'Sam' }, link: `/family/requests?request=${id}` });
    expect(Object.keys(items[0]!.shaped!.vars).sort()).toEqual(['child_name']);
    const json = JSON.stringify(items);
    expect(json).not.toContain('reddit');
    expect(json).not.toContain('school project');
  });

  it('a limit alert: +1 for each parent; Maya’s names the app and minutes, Sam’s the category only', async () => {
    const rm = await setAppLimits(ana, MAYA(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    const rs = await setAppLimits(ana, SAM(), [{ app: 'com.mojang.minecraft', minutes: 60 }]);
    const before = [await unread(ana), await unread(marc)];
    await limit(maya, rm);
    expect([await unread(ana), await unread(marc)]).toEqual([before[0]! + 1, before[1]! + 1]);
    await limit(sam, rs);
    const items = await bell(ana);
    const mayas = items.find((n) => n.shaped?.child_id === MAYA())!;
    const sams = items.find((n) => n.shaped?.child_id === SAM())!;
    const alertId = (await env.sys.query(`SELECT id FROM family_alerts WHERE child_id = $1`, [MAYA()])).rows[0].id;
    expect(mayas.shaped).toMatchObject({ tier: 'detail', kind: 'family.alert', message_key: 'notify.alert.limit_reached.app_limit', vars: { child_name: 'Maya', app: 'com.mojang.minecraft', minutes: 90 } });
    expect(mayas.link).toBe(`/family/requests?alert=${alertId}`);
    expect(sams.shaped).toMatchObject({ tier: 'category', message_key: 'notify.alert.limit_reached.app_limit', vars: { child_name: 'Sam', category: 'games' } });
    expect(JSON.stringify(sams)).not.toMatch(/minecraft|"minutes"/i);
  });

  it('shaped with the tier NOW: Zoe’s detail alert reads in category form after her teen switch', async () => {
    const rev = await setAppLimits(ana, ZOE(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    await limit(zoe, rev);
    const before = (await bell(ana)).find((n) => n.shaped?.child_id === ZOE())!;
    expect(before.shaped).toMatchObject({ tier: 'detail', vars: { child_name: 'Zoe', app: 'com.mojang.minecraft', minutes: 90 } });
    env.clock.t = Date.parse('2026-11-02T13:00:00Z');
    const after = (await bell(ana)).find((n) => n.id === before.id)!;
    expect(after.shaped).toMatchObject({ tier: 'category', vars: { child_name: 'Zoe', category: 'games' } });
    expect(JSON.stringify(after)).not.toMatch(/minecraft|"minutes"/i);
  });
});

describe('OK-134 AC2 the stored rows hold catalogue keys and a reference only', () => {
  it('requests and alerts: title and body are keys; no child name, app, site or note in any column', async () => {
    const rev = await setAppLimits(ana, MAYA(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    await limit(maya, rev);
    await ask(sam, { kind: 'unblock_site', target: 'reddit.com', note: 'For a school project' });
    const rows = (await env.sys.query(`SELECT title, body, link, kind, ref_type, ref_id, email_template FROM notifications WHERE organization_id = $1`, [a.orgId])).rows;
    expect(rows.length).toBe(4);
    for (const r of rows) {
      expect(r.title).toMatch(/^notify\.family\.[a-z_]+\.title$/);
      expect(r.body).toMatch(/^notify\.family\.[a-z_]+\.body$/);
      expect(['time_request', 'family_alert']).toContain(r.ref_type);
      expect(JSON.stringify(r)).not.toMatch(/Maya|Sam|minecraft|reddit|school/i);
    }
  });
});

describe('OK-134 AC3 / CCb-4 an answer resolves the request in every parent’s bell and tells the other parent', () => {
  it('Ana answers: both new_request items are read; Marc gets the outcome; Ana does not', async () => {
    const id = await ask(maya, { kind: 'more_time', minutes: 15 });
    const before = [await unread(ana), await unread(marc)];
    const r = await ana.post(`/v1/family/requests/${id}/answer`, { decision: 'approve', minutes: 15 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Ana: her item is resolved (−1). Marc: his is resolved (−1) and the outcome is new (+1).
    expect([await unread(ana), await unread(marc)]).toEqual([before[0]! - 1, before[1]!]);
    const marcs = await bell(marc);
    const outcome = marcs.find((n) => n.shaped?.message_key.startsWith('notify.alert.request_outcome'))!;
    expect(outcome.shaped).toMatchObject({ tier: 'detail', message_key: 'notify.alert.request_outcome.approve', vars: { child_name: 'Maya', minutes: 15 } });
    expect(outcome.link).toBe(`/family/requests?request=${id}`);
    expect((await bell(ana)).some((n) => n.shaped?.message_key.startsWith('notify.alert.request_outcome'))).toBe(false);
    expect(marcs.find((n) => n.shaped?.message_key === 'notify.request.more_time')!.read_at).not.toBeNull();
  });

  it('marking an item read takes one off the count', async () => {
    await ask(maya, { kind: 'more_time', minutes: 30 });
    const [item] = await bell(ana);
    const n = await unread(ana);
    expect((await ana.post(`/v1/me/notifications/${item!.id}/read`, {})).status).toBe(200);
    expect(await unread(ana)).toBe(n - 1);
  });
});

describe('OK-134 CCb-15 alert emails: tamper alerts only, and only if still unread after 10 minutes', () => {
  const jobs = async () =>
    (await env.sys.query(`SELECT j.run_at, n.id, n.email_template FROM jobs j JOIN notifications n ON n.id = (j.payload->>'notification_id')::uuid WHERE j.kind = 'notification.email' AND n.organization_id = $1`, [a.orgId]))
      .rows as { run_at: Date; id: string; email_template: string }[];

  it('a limit alert is in-app only; an extension-off alert is emailed no sooner than 10 minutes later', async () => {
    await env.sys.query(`DELETE FROM jobs WHERE kind = 'notification.email'`);
    const rev = await setAppLimits(ana, MAYA(), [{ app: 'com.mojang.minecraft', minutes: 90 }]);
    await limit(maya, rev);
    expect(await jobs()).toEqual([]);
    await withScope(a.orgId, () =>
      alertsWriter.extensionOff(env.deps, env.deps.pool, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, at: new Date(env.clock.t), browser: 'chrome', state: 'missing' }),
    );
    const queued = await jobs();
    expect(queued.length).toBe(2);
    for (const j of queued) {
      expect(j.email_template).toBe('needs_attention');
      expect(new Date(j.run_at).getTime() - env.clock.t).toBeGreaterThanOrEqual(10 * 60_000);
    }
  });

  it('read before the email is due: nothing is sent', async () => {
    await withScope(a.orgId, () =>
      alertsWriter.extensionOff(env.deps, env.deps.pool, { organizationId: a.orgId, childId: SAM(), deviceId: sam.id, at: new Date(env.clock.t), state: 'missing' }),
    );
    const [item] = await bell(ana);
    await ana.post(`/v1/me/notifications/${item!.id}/read`, {});
    env.email.sent.length = 0;
    await withScope(a.orgId, () => sendNotificationEmail(env.deps, env.deps.pool, item!.id));
    expect(env.email.sent.length).toBe(0);
  });
});

describe('OK-134 erasure: a removed child’s alert notifications go with them', () => {
  it('Kim’s alert notification is deleted with Kim', async () => {
    await withScope(a.orgId, () =>
      alertsWriter.write(env.deps, env.deps.pool, { organizationId: a.orgId, childId: KIM(), kind: 'admin_account', data: {}, dedupeKey: `admin:${KIM()}`, at: new Date(env.clock.t) }),
    );
    const alert = (await env.sys.query(`SELECT id FROM family_alerts WHERE child_id = $1`, [KIM()])).rows[0].id;
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE ref_id = $1`, [alert])).rows[0].n).toBe(2);
    const r = await ana.req('DELETE', `/v1/family/children/${KIM()}`, { confirm_name: 'Kim' });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE ref_id = $1`, [alert])).rows[0].n).toBe(0);
  });
});
