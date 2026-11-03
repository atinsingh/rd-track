import { childDayDTO } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-130: a child's day (FR-32, FR-5, FR-47; architecture §5.2). `GET /v1/family/children/:id/day`
 * returns the `ChildDayDTO` union: an under-13's apps with their rule note and time, a teen's
 * categories and rules with no app at all; each read logs a `day` view (OK-132).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z'); // Monday 2 Nov, 15:00 in Toronto
let env: TestEnv;
let fam: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let maya: EnrolledDevice;
let sam: EnrolledDevice;
let seq = 1;

const MAYA = () => fam.children[0]!.id;
const SAM = () => fam.children[1]!.id;

async function upload(d: EnrolledDevice, days: unknown[]) {
  const body = { schema: 'usage.v1', seq: seq++, sent_at: env.clock.iso(), days };
  const res = await deviceInject(env, d, { method: 'POST', url: '/v1/device/usage', payload: body });
  expect(res.statusCode, res.body).toBe(200);
}

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  maya = await connectChildDevice(env, fam, MAYA(), { name: 'MacBook', os: 'macos' });
  sam = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop', os: 'windows' });
  await env.sys.query(`UPDATE devices SET last_seen_at = $2 WHERE id = $1`, [maya.id, '2026-11-02T19:58:00Z']);
  for (const [child, rules] of [
    [MAYA(), { app_limits: [{ app: 'com.mojang.minecraft', minutes: 90 }], always_allowed_apps: ['org.khanacademy.app'] }],
    [SAM(), { app_limits: [{ app: 'com.discord', minutes: 60 }], blocked_apps: ['com.roblox.client'], always_allowed_apps: ['org.khanacademy.app'] }],
  ] as const) {
    const put = await ana.put(`/v1/family/children/${child}/rules`, { rules, version: 0 });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
  }
  await upload(maya, [
    { local_date: '2026-11-01', total_minutes: 30, categories: [{ category: 'games', minutes: 30 }], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 30 }] },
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
      apps: [{ app_id: 'com.discord', name: 'Discord', category: 'communication', minutes: 35 }],
    },
  ]);
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = NOW;
  await env.sys.query(`DELETE FROM view_log`);
});

const day = (childId: string, q = '') => ana.get(`/v1/family/children/${childId}/day${q}`);

describe('OK-130 AC1, AC2 an under-13’s day', () => {
  it('“Minecraft — Limit 1 h 30 a day — 1 h 10” and “Khan Academy — Always allowed — 40 min”, as facts', async () => {
    const r = await day(MAYA());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = childDayDTO.parse(r.body);
    expect(d).toMatchObject({ tier: 'detail', child_id: MAYA(), date: '2026-11-02', screen_time: 155, budget: { weekday: 'mon', minutes: 120, bonus_minutes: 0 } });
    if (d.tier !== 'detail') throw new Error('detail expected');
    expect(d.apps).toEqual([
      { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70, rule_note: { kind: 'limit', minutes: 90 } },
      { app_id: 'com.google.chrome', name: 'Chrome', category: 'browsing', minutes: 45, rule_note: null },
      { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 40, rule_note: { kind: 'always_allowed' } },
    ]);
    expect(d.devices).toEqual([{ device_id: maya.id, name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-11-02T19:58:00.000Z' }]);
  });

  it('an earlier date reads that day, with that weekday’s budget', async () => {
    const d = (await day(MAYA(), '?date=2026-11-01')).body;
    expect(d).toMatchObject({ date: '2026-11-01', screen_time: 30, budget: { weekday: 'sun', minutes: 240, bonus_minutes: 0 } });
  });
});

describe('OK-130 AC3 a teen’s day', () => {
  it('categories and the rules without per-app minutes; no `apps` key and no app string', async () => {
    const r = await day(SAM());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = childDayDTO.parse(r.body);
    expect(d).toMatchObject({
      tier: 'category',
      screen_time: 95,
      categories: [
        { category: 'games', minutes: 60 },
        { category: 'communication', minutes: 35 },
      ],
      rules: { limits: [{ rule_kind: 'app_limit', category: 'communication' }], blocked_count: 1, always_allowed_count: 1 },
    });
    expect(r.body).not.toHaveProperty('apps');
    expect(JSON.stringify(r.body)).not.toMatch(/discord|roblox|khan|minecraft|"minutes":60/i);
  });
});

describe('OK-130 AC4, AC6 refusals', () => {
  it('another family’s child is 404', async () => {
    expect((await day(other.children[0]!.id)).status).toBe(404);
    expect((await day('not-a-uuid')).status).toBe(404);
  });

  it('a malformed date, a date after the child’s local today, or older than 30 days is 400', async () => {
    for (const q of ['?date=2026-13-01', '?date=yesterday', '?date=2026-11-03', '?date=2026-10-02', '?when=today']) {
      const r = await day(MAYA(), q);
      expect(r.status, q).toBe(400);
      expect(r.body.error.code, q).toBe('validation_failed');
    }
    expect((await day(MAYA(), '?date=2026-10-03')).status).toBe(200);
  });

  it('no date is the child’s local today (22:30 in Toronto is still 2 Nov)', async () => {
    env.clock.t = Date.parse('2026-11-03T03:30:00Z');
    expect((await day(MAYA())).body.date).toBe('2026-11-02');
    expect((await day(MAYA(), '?date=2026-11-03')).status).toBe(400);
  });
});

describe('OK-130 AC5 the view is logged', () => {
  it('a `day` row for the parent, once per 10 minutes', async () => {
    await day(MAYA());
    await day(MAYA());
    const rows = (await env.sys.query(`SELECT viewer_id, surface FROM view_log WHERE child_id = $1`, [MAYA()])).rows;
    expect(rows).toEqual([{ viewer_id: fam.parents[0]!.id, surface: 'day' }]);
    // A refused read is not a view.
    await day(SAM(), '?date=bad');
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM view_log WHERE child_id = $1`, [SAM()])).rows[0].n).toBe(0);
  });
});
