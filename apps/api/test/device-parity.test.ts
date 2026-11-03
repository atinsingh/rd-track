import { activityDTO, alertList, childDayDTO, heartbeatV1Response } from '@openkin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-139: child parity, device mirrors for every surface (FR-45, FR-2, NFR-26; ADR-0006). The
 * child's device reads `GET /v1/device/activity`, `/day`, `/alerts`, `/requests`, `/views` and
 * `/transparency`; each deep-equals the parents' DTO for that child and the same date or range
 * (minus viewer metadata: a device read logs no view). The credential's own child only. Also
 * CCb-19 (the device whose ask lost the race reads the open request) and CCb-6 (`used_elsewhere`
 * on the heartbeat answer).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z'); // Monday 2 Nov, 15:00 in Toronto
let env: TestEnv;
let fam: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let maya: EnrolledDevice;
let sam: EnrolledDevice;
let samDesk: EnrolledDevice;
let bo: EnrolledDevice;
let seq = 1;

const MAYA = () => fam.children[0]!.id;
const SAM = () => fam.children[1]!.id;

async function upload(d: EnrolledDevice, days: unknown[]) {
  const body = { schema: 'usage.v1', seq: seq++, sent_at: env.clock.iso(), days };
  const res = await deviceInject(env, d, { method: 'POST', url: '/v1/device/usage', payload: body });
  expect(res.statusCode, res.body).toBe(200);
}
async function ask(d: EnrolledDevice, body: Record<string, unknown>) {
  const payload = { schema: 'device-request.v1', ...body };
  return deviceInject(env, d, { method: 'POST', url: '/v1/device/requests', payload });
}
async function dev(d: EnrolledDevice, url: string) {
  const r = await deviceInject(env, d, { method: 'GET', url });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
const viewRows = async () => (await env.sys.query<{ n: number }>(`SELECT count(*)::int AS n FROM view_log`)).rows[0]!.n;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  maya = await connectChildDevice(env, fam, MAYA(), { name: 'MacBook', os: 'macos', fingerprint: 'a1'.repeat(32) });
  sam = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop', os: 'windows', fingerprint: 'b2'.repeat(32) });
  samDesk = await connectChildDevice(env, fam, SAM(), { name: 'Sam desktop', os: 'windows', fingerprint: 'c3'.repeat(32) });
  bo = await connectChildDevice(env, other, other.children[0]!.id, { name: 'Bo laptop' });
  await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [MAYA()]);
  await upload(maya, [
    { local_date: '2026-11-01', total_minutes: 60, categories: [{ category: 'games', minutes: 60 }], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 60 }] },
    {
      local_date: '2026-11-02',
      total_minutes: 155,
      categories: [
        { category: 'games', minutes: 70 },
        { category: 'school', minutes: 40 },
        { category: 'browsing', minutes: 45 },
      ],
      apps: [
        { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70 },
        { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 40 },
        { app_id: 'com.google.chrome', name: 'Chrome', category: 'browsing', minutes: 45 },
      ],
      sites: [{ domain: 'youtube.com', category: 'video', minutes: 30, visits: 4 }],
      videos: [{ title: 'How to build a redstone door', category: 'video', minutes: 14, started_at: '2026-11-02T15:00:00Z' }],
      blocked: [{ kind: 'site', target: 'roblox.com', count: 2 }],
    },
  ]);
  await upload(sam, [
    {
      local_date: '2026-11-02',
      total_minutes: 95,
      categories: [
        { category: 'games', minutes: 60 },
        { category: 'communication', minutes: 35 },
      ],
      blocked: [{ kind: 'site', count: 2 }],
    },
  ]);
  // A request each, answered or open, so that alerts and requests have items on both sides.
  const m = await ask(maya, { kind: 'more_time', minutes: 15 });
  expect(m.statusCode, m.body).toBe(201);
  expect((await ana.post(`/v1/family/requests/${JSON.parse(m.body).id}/answer`, { decision: 'approve', minutes: 30 })).status).toBe(200);
  const s = await ask(sam, { kind: 'more_time', minutes: 30 });
  expect(s.statusCode, s.body).toBe(201);
  expect((await ana.post(`/v1/family/requests/${JSON.parse(s.body).id}/answer`, { decision: 'not_now' })).status).toBe(200);
  expect((await ask(sam, { kind: 'unblock_site', target: 'reddit.com', note: 'For school' })).statusCode).toBe(201);
  // A parent looked at each child's day, so that "who looked" has items.
  expect((await ana.get(`/v1/family/children/${MAYA()}/day`)).status).toBe(200);
  expect((await ana.get(`/v1/family/children/${SAM()}/day`)).status).toBe(200);
});
afterAll(() => env.close());

const children = () => [
  { name: 'Maya', id: MAYA(), device: maya, tier: 'detail' },
  { name: 'Sam', id: SAM(), device: sam, tier: 'category' },
];

describe('OK-139 AC1 each device mirror deep-equals the parents’ DTO for the same child and date', () => {
  it('activity, today and 7 days', async () => {
    for (const c of children()) {
      for (const range of ['today', '7d']) {
        const parent = await ana.get(`/v1/family/children/${c.id}/activity?range=${range}`);
        const device = await dev(c.device, `/v1/device/activity?range=${range}`);
        expect(device.status, `${c.name} ${range}: ${JSON.stringify(device.body)}`).toBe(200);
        expect(activityDTO.parse(device.body).tier).toBe(c.tier);
        expect(device.body, `${c.name} ${range}`).toEqual(parent.body);
      }
    }
    // The range defaults to today, as the parents'.
    expect((await dev(maya, '/v1/device/activity')).body).toEqual((await ana.get(`/v1/family/children/${MAYA()}/activity`)).body);
  });

  it('the day, today and an earlier date', async () => {
    for (const c of children()) {
      for (const q of ['', '?date=2026-11-01']) {
        const parent = await ana.get(`/v1/family/children/${c.id}/day${q}`);
        const device = await dev(c.device, `/v1/device/day${q}`);
        expect(device.status, `${c.name} ${q}: ${JSON.stringify(device.body)}`).toBe(200);
        expect(childDayDTO.parse(device.body).tier).toBe(c.tier);
        expect(device.body, `${c.name} ${q}`).toEqual(parent.body);
      }
    }
  });

  it('alerts', async () => {
    for (const c of children()) {
      const parent = await ana.get(`/v1/family/alerts?child=${c.id}`);
      const device = await dev(c.device, '/v1/device/alerts');
      expect(device.status, JSON.stringify(device.body)).toBe(200);
      expect(alertList.parse(device.body).items.length, c.name).toBeGreaterThan(0);
      expect(device.body, c.name).toEqual(parent.body);
    }
  });

  it('requests, who looked and what the parents can see', async () => {
    for (const c of children()) {
      expect((await dev(c.device, '/v1/device/requests')).body.items, c.name).toEqual((await ana.get(`/v1/family/requests?child=${c.id}`)).body.items);
      const views = await ana.get(`/v1/family/children/${c.id}/views`);
      expect(views.body.items.length, c.name).toBeGreaterThan(0);
      expect((await dev(c.device, '/v1/device/views')).body, c.name).toEqual(views.body);
      expect((await dev(c.device, '/v1/device/transparency')).body, c.name).toEqual((await ana.get(`/v1/family/children/${c.id}/transparency`)).body);
    }
  });

  it('a teen’s mirrors carry no app, site, title or target of his (the parents’ category tier)', async () => {
    for (const url of ['/v1/device/activity?range=7d', '/v1/device/day', '/v1/device/alerts']) {
      const json = JSON.stringify((await dev(sam, url)).body);
      for (const word of ['discord', 'reddit', 'roblox', '"apps"', '"sites"', '"videos"']) expect(json, `${url} ${word}`).not.toContain(word);
    }
  });

  it('a device read is no parent’s view: nothing is logged in “who looked”', async () => {
    const before = await viewRows();
    for (const url of ['/v1/device/activity', '/v1/device/day', '/v1/device/alerts', '/v1/device/views']) expect((await dev(maya, url)).status).toBe(200);
    expect(await viewRows()).toBe(before);
  });
});

describe('OK-139 AC2 the credential’s own child only', () => {
  it('no child id is addressable: a child query is 400, another child’s request or alert cursor 404', async () => {
    const r = await dev(maya, `/v1/device/alerts?child=${SAM()}`);
    expect(r.status).toBe(400);
    const samAlert = (await ana.get(`/v1/family/alerts?child=${SAM()}`)).body.items[0].id as string;
    expect((await dev(maya, `/v1/device/alerts?before=${samAlert}`)).status).toBe(404);
    const samRequest = (await ana.get(`/v1/family/requests?child=${SAM()}`)).body.items[0].id as string;
    expect((await dev(maya, `/v1/device/requests/${samRequest}`)).status).toBe(404);
    for (const url of ['/v1/device/activity', '/v1/device/day']) {
      expect((await dev(maya, `${url}?child=${SAM()}`)).status, url).toBe(400);
    }
  });

  it('bad dates and ranges are refused as the parents’ are', async () => {
    expect((await dev(maya, '/v1/device/day?date=2026-11-03')).status).toBe(400);
    expect((await dev(maya, '/v1/device/day?date=yesterday')).status).toBe(400);
    expect((await dev(maya, '/v1/device/activity?range=week')).status).toBe(400);
  });

  it('another family’s device reads its own child only', async () => {
    const a = await dev(bo, '/v1/device/activity');
    expect(a.status).toBe(200);
    expect(a.body.child_id).toBe(other.children[0]!.id);
    expect((await dev(bo, '/v1/device/alerts')).body.items).toEqual([]);
    const day = await dev(bo, '/v1/device/day');
    expect(day.body).toMatchObject({ child_id: other.children[0]!.id, screen_time: 0 });
  });

  it('a parent’s session is no device credential (401)', async () => {
    for (const url of ['/v1/device/activity', '/v1/device/day', '/v1/device/alerts']) expect((await ana.get(url)).status, url).toBe(401);
  });
});

describe('OK-139 AC4 no consent', () => {
  it('is 403 consent_required on every mirror', async () => {
    const noConsent = await makeFamily(env.deps, { children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const kim = await enrollDevice(env.deps, noConsent.children[0]!);
    for (const url of ['/v1/device/activity', '/v1/device/day', '/v1/device/alerts', '/v1/device/requests', '/v1/device/views', '/v1/device/transparency']) {
      const r = await deviceInject(env, kim, { method: 'GET', url });
      expect(r.statusCode, url).toBe(403);
      expect(JSON.parse(r.body).error.code, url).toBe('consent_required');
    }
  });
});

describe('OK-139 CCb-19 the device whose ask lost the race', () => {
  it('reads the open request its sibling device made', async () => {
    await env.sys.query(`DELETE FROM time_requests WHERE child_id = $1 AND status = 'open'`, [SAM()]);
    const first = await ask(sam, { kind: 'more_time', minutes: 15 });
    expect(first.statusCode, first.body).toBe(201);
    const lost = await ask(samDesk, { kind: 'more_time', minutes: 30 });
    expect(lost.statusCode, lost.body).toBe(409);
    expect(JSON.parse(lost.body).error.code).toBe('request_open');
    const items = (await dev(samDesk, '/v1/device/requests')).body.items as { id: string; status: string }[];
    expect(items).toContainEqual(expect.objectContaining({ id: JSON.parse(first.body).id, status: 'open' }));
  });
});

describe('OK-139 CCb-6 time used on the other devices today', () => {
  const beat = async (d: EnrolledDevice) => {
    const body = { schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: null, revision_floor: null, extension_state: {}, account_type: 'standard' };
    const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: body });
    expect(r.statusCode, r.body).toBe(200);
    return heartbeatV1Response.parse(JSON.parse(r.body));
  };

  it('the heartbeat answer carries `used_elsewhere`: the other devices’ minutes, local today', async () => {
    env.clock.advance(120_000);
    // Sam's laptop uploaded 95 minutes today; his desktop nothing.
    expect((await beat(samDesk)).used_elsewhere).toEqual({ local_date: '2026-11-02', minutes: 95, as_of: expect.any(String) });
    expect((await beat(sam)).used_elsewhere).toEqual({ local_date: '2026-11-02', minutes: 0, as_of: null });
    // Maya has one computer: nothing elsewhere.
    expect((await beat(maya)).used_elsewhere).toEqual({ local_date: '2026-11-02', minutes: 0, as_of: null });
  });
});
