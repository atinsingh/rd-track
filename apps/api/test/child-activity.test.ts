import pg from 'pg';
import { activityDTO } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-136: activity, detail and category variants (FR-43, FR-44, FR-46, FR-47, FR-5; ADR-0006,
 * ADR-0007; architecture §5.2). `GET /v1/family/children/:id/activity?range=today|7d`: Maya's
 * sites, apps and (flag on) YouTube titles; Sam's categories, total against budget and a blocked
 * count, with no app, site, video or target key. Each read logs an `activity` view (OK-132).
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
      { name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  maya = await connectChildDevice(env, fam, MAYA(), { name: 'MacBook', os: 'macos' });
  sam = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop', os: 'windows' });
  await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [MAYA()]);
  // Titles are stored and shown where the child's flag and the jurisdiction's are both on (LQ-2, CR2c-3).
  const owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = 'CA'`);
  await upload(maya, [
    { local_date: '2026-10-26', total_minutes: 500, categories: [{ category: 'games', minutes: 500 }], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 500 }] },
    {
      local_date: '2026-10-30',
      total_minutes: 60,
      categories: [{ category: 'games', minutes: 60 }],
      apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 60 }],
      sites: [{ domain: 'youtube.com', category: 'video', minutes: 20, visits: 1 }],
    },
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
      sites: [
        { domain: 'youtube.com', category: 'video', minutes: 30, visits: 4 },
        { domain: 'khanacademy.org', category: 'school', minutes: 25, visits: 2 },
        { domain: 'kidshelpphone.ca', category: 'other', minutes: 10, visits: 1 },
      ],
      videos: [{ title: 'How to build a redstone door', category: 'video', minutes: 14, started_at: '2026-11-02T15:00:00Z' }],
      blocked: [{ kind: 'site', target: 'roblox.com', count: 2 }],
    },
  ]);
  await upload(sam, [
    { local_date: '2026-10-31', total_minutes: 30, categories: [{ category: 'games', minutes: 30 }] },
    {
      local_date: '2026-11-02',
      total_minutes: 95,
      categories: [
        { category: 'games', minutes: 60 },
        { category: 'communication', minutes: 35 },
      ],
      apps: [{ app_id: 'com.discord', name: 'Discord', category: 'communication', minutes: 35 }],
      blocked: [{ kind: 'site', count: 2 }],
    },
  ]);
  // The region's flag stays on for the reads below (CR2c-3: the read checks both flags).
  // Defence in depth (FR-77): a protected visit that is somehow stored (the trigger refuses it).
  await owner.query('ALTER TABLE activity_sites DISABLE TRIGGER family_detail_guard');
  await owner.query(`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, '2026-11-02', 'kidshelpphone.ca', 'other', 12, 1)`, [
    fam.orgId,
    MAYA(),
    maya.id,
  ]);
  await owner.query('ALTER TABLE activity_sites ENABLE TRIGGER family_detail_guard');
  await owner.end();
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = NOW;
  await env.sys.query(`DELETE FROM view_log`);
});

const activity = (childId: string, q = '') => ana.get(`/v1/family/children/${childId}/activity${q}`);

describe('OK-136 AC1 an under-13’s activity', () => {
  it('sites, apps and titles, sorted by minutes; the blocked site with its attempts; devices; footer facts', async () => {
    const r = await activity(MAYA(), '?range=today');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const a = activityDTO.parse(r.body);
    if (a.tier !== 'detail') throw new Error('detail expected');
    expect(a).toMatchObject({ child_id: MAYA(), range: 'today', from: '2026-11-02', to: '2026-11-02', total: 155 });
    expect(a.sites).toEqual([
      { domain: 'youtube.com', category: 'video', minutes: 30, visits: 4, blocked: false, attempts: 0 },
      { domain: 'khanacademy.org', category: 'school', minutes: 25, visits: 2, blocked: false, attempts: 0 },
      { domain: 'roblox.com', category: 'games', minutes: null, visits: 0, blocked: true, attempts: 2 },
    ]);
    expect(a.apps.map((x) => [x.name, x.category, x.minutes])).toEqual([
      ['Minecraft', 'games', 70],
      ['Chrome', 'browsing', 45],
      ['Khan Academy', 'school', 40],
    ]);
    expect(a.videos).toEqual([{ title: 'How to build a redstone door', category: 'video', minutes: 14 }]);
    expect(a.devices.map((d) => d.name)).toEqual(['MacBook']);
    expect(a.footer_facts).toEqual(['messages_never_shown']);
  });

  it('no videos key when the child’s YouTube titles flag is off', async () => {
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = false WHERE user_id = $1`, [MAYA()]);
    const r = await activity(MAYA());
    expect(r.body).not.toHaveProperty('videos');
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [MAYA()]);
  });

  it('an iPhone adds its coverage note (FR-46)', async () => {
    await env.sys.query(`UPDATE devices SET os = 'ios' WHERE id = $1`, [maya.id]);
    expect((await activity(MAYA())).body.footer_facts).toEqual(['messages_never_shown', 'ios_totals_only']);
    await env.sys.query(`UPDATE devices SET os = 'macos' WHERE id = $1`, [maya.id]);
  });
});

describe('OK-136 AC2 a teen’s activity', () => {
  it('badge, teen age, total against budget, categories with percentages, a blocked count; no app, site, video or target key', async () => {
    const r = await activity(SAM(), '?range=today');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(activityDTO.parse(r.body)).toEqual({
      tier: 'category',
      child_id: SAM(),
      range: 'today',
      from: '2026-11-02',
      to: '2026-11-02',
      badge: { age: 15 },
      teen_age: 13,
      total: 95,
      budget: { minutes: 120, bonus_minutes: 0 },
      categories: [
        { category: 'games', minutes: 60, pct: 63 },
        { category: 'communication', minutes: 35, pct: 37 },
      ],
      blocked_count: 2,
      footer_facts: ['messages_never_shown'],
    });
    for (const k of ['sites', 'apps', 'videos', 'blocked', 'target']) expect(JSON.stringify(r.body)).not.toContain(`"${k}"`);
    expect(JSON.stringify(r.body)).not.toMatch(/discord/i);
  });
});

describe('OK-136 AC3 seven days in the child’s timezone', () => {
  it('sums the last 7 local dates (27 Oct – 2 Nov), not the 8th', async () => {
    const m = activityDTO.parse((await activity(MAYA(), '?range=7d')).body);
    expect(m).toMatchObject({ range: '7d', from: '2026-10-27', to: '2026-11-02', total: 215 });
    if (m.tier !== 'detail') throw new Error('detail expected');
    expect(m.apps[0]).toMatchObject({ name: 'Minecraft', minutes: 130 });
    expect(m.sites[0]).toMatchObject({ domain: 'youtube.com', minutes: 50, visits: 5 });
    const s = (await activity(SAM(), '?range=7d')).body;
    expect(s).toMatchObject({
      total: 125,
      budget: { minutes: 1140, bonus_minutes: 0 },
      categories: [
        { category: 'games', minutes: 90, pct: 72 },
        { category: 'communication', minutes: 35, pct: 28 },
      ],
    });
  });
});

describe('OK-136 AC4 protected resources never appear', () => {
  it('a protected visit, uploaded or stored, has 0 occurrences', async () => {
    for (const q of ['?range=today', '?range=7d']) expect(JSON.stringify((await activity(MAYA(), q)).body)).not.toMatch(/kidshelpphone/);
  });
});

describe('OK-136 AC5 the view is logged', () => {
  it('an `activity` row for the parent', async () => {
    await activity(MAYA());
    expect((await env.sys.query(`SELECT viewer_id, surface FROM view_log WHERE child_id = $1`, [MAYA()])).rows).toEqual([{ viewer_id: fam.parents[0]!.id, surface: 'activity' }]);
  });
});

describe('OK-136 AC6 refusals', () => {
  it('an invalid range is 400; another family’s child is 404; nothing is logged', async () => {
    for (const q of ['?range=week', '?range=', '?range=today&x=1']) {
      const r = await activity(MAYA(), q);
      expect(r.status, q).toBe(400);
      expect(r.body.error.code).toBe('validation_failed');
    }
    expect((await activity(other.children[0]!.id)).status).toBe(404);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM view_log`)).rows[0].n).toBe(0);
  });
});

/**
 * Batch 2b gate, code review 1 CR1c-8 (mutant M3 survived): the read side's protected-list filter
 * on blocked targets is the backstop for a row the guards (045) and ingestion would refuse today,
 * but that exists anyway (a resource added to the list later, a jurisdiction change): planted with
 * the guards off, a blocked attempt at a protected site or app never reaches the activity.
 */
describe('CR1c-8 a protected blocked target is left out of the activity', () => {
  it('a blocked try at 988.ca (protected in CA) and at a protected app: neither in Maya’s activity', async () => {
    const owner = new pg.Client({ connectionString: TEST_DB });
    await owner.connect();
    try {
      await owner.query(`INSERT INTO protected_resources (jurisdiction, app_id, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'ca.kidshelpphone.app', 'KHP', 'JJE', 'crisis', now()) ON CONFLICT DO NOTHING`);
      await owner.query('ALTER TABLE blocked_attempts DISABLE TRIGGER USER');
      await owner.query(
        `INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES
         ($1, $2, $3, '2026-11-02', 'site', '988.ca', 3), ($1, $2, $3, '2026-11-02', 'app', 'ca.kidshelpphone.app', 1)`,
        [fam.orgId, MAYA(), maya.id],
      );
      await owner.query('ALTER TABLE blocked_attempts ENABLE TRIGGER USER');
      const r = await activity(MAYA(), '?range=today');
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toMatch(/988\.ca|kidshelpphone\.app/);
      // The unprotected block is still there.
      expect(JSON.stringify(r.body)).toContain('roblox.com');
    } finally {
      await owner.query(`DELETE FROM blocked_attempts WHERE target IN ('988.ca', 'ca.kidshelpphone.app')`);
      await owner.end();
    }
  });
});
