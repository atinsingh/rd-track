import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { metrics } from '../src/lib/metrics';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture, nextSeq } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-116b: ingestion filtering (FR-5, FR-77, NFR-2, ADR-0006, ADR-0012). Nothing about a teen's
 * apps, sites or videos — and nothing about anyone's help-line visits — is ever stored. The tier
 * is evaluated at ingestion time; the filter runs before any SQL, and the database guard
 * (OK-105b) catches what it would miss, one row at a time.
 */

let env: TestEnv;
let owner: pg.Client;
let f: FamilyFixture;
let sam: EnrolledDevice;
let maya: EnrolledDevice;
let samId: string;
let mayaId: string;

const DETAIL = ['usage_app_days', 'activity_sites', 'video_views'];

afterAll(async () => {
  await owner.end();
  await env.close();
});
beforeAll(async () => {
  env = await testEnv();
  // 3 Nov 2026, 09:00 in Toronto. Sam (born Nov 2013, CA) became a teen on 1 Nov.
  env.clock.t = new Date('2026-11-03T14:00:00Z').getTime();
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  // Titles on, so that only the tier and the protected list can drop them.
  await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = 'CA'`);
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2013, birthMonth: 11, jurisdiction: 'CA' },
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
    ],
  });
  // Ingestion reads the child's own flag (OK-140; wave C finding).
  await owner.query(`UPDATE child_profiles SET youtube_titles = true WHERE organization_id = $1`, [f.orgId]);
  samId = f.children[0]!.id;
  mayaId = f.children[1]!.id;
  sam = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Sam’s laptop', os: 'windows' });
  maya = await enrollDevice(env.deps, f.children[1]!, undefined, { name: 'Maya’s MacBook', os: 'macos' });
});

async function post(d: EnrolledDevice, days: object[]) {
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/usage', payload: { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days } });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, raw: r.body };
}

async function count(table: string, childId: string, where = 'true'): Promise<number> {
  return (await env.sys.query(`SELECT count(*)::int AS n FROM ${table} WHERE child_id = $1 AND ${where}`, [childId])).rows[0].n;
}

const detailDay = (local_date: string, extra: object = {}) => ({
  local_date,
  total_minutes: 120,
  categories: [{ category: 'games', minutes: 80 }, { category: 'social', minutes: 40 }],
  apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 80 }],
  sites: [{ domain: 'roblox.com', category: 'games', minutes: 20, visits: 3 }],
  videos: [{ title: 'Speedrun any%', category: 'video', minutes: 10, started_at: '2026-11-02T20:00:00Z' }],
  blocked: [
    { kind: 'site', target: 'casino.example', count: 2 },
    { kind: 'site', target: 'adult.example', count: 1 },
    { kind: 'app', target: 'com.tiktok', count: 1 },
  ],
  ...extra,
});

describe('OK-116b AC1 a teen (category tier)', () => {
  it('stores only totals, categories and blocked counts with target *, also for days before the switch', async () => {
    const violations = metrics.get('db_trigger_violations_total', { reason: 'teen_detail_forbidden' });
    // 30 Oct is before Sam's switch on 1 Nov: the tier is the one at ingestion, not the day's.
    const r = await post(sam, [detailDay('2026-10-30'), detailDay('2026-11-02')]);
    expect(r.status, r.raw).toBe(200);
    expect(r.body.stored).toEqual({ categories: 4, apps: 0, sites: 0, videos: 0, blocked: 4 });
    for (const t of DETAIL) expect(await count(t, samId), t).toBe(0);
    expect(await count('blocked_attempts', samId, `target <> '*'`)).toBe(0);
    const blocked = (await env.sys.query(`SELECT local_date, kind, target, count FROM blocked_attempts WHERE child_id = $1 ORDER BY local_date, kind`, [samId])).rows;
    expect(blocked).toEqual([
      { local_date: '2026-10-30', kind: 'app', target: '*', count: 1 },
      { local_date: '2026-10-30', kind: 'site', target: '*', count: 3 },
      { local_date: '2026-11-02', kind: 'app', target: '*', count: 1 },
      { local_date: '2026-11-02', kind: 'site', target: '*', count: 3 },
    ]);
    expect(await count('screen_time_days', samId)).toBe(2);
    expect(await count('usage_category_days', samId)).toBe(4);
    // Filtered before any SQL: the database guard never had to refuse anything.
    expect(metrics.get('db_trigger_violations_total', { reason: 'teen_detail_forbidden' })).toBe(violations);
    expect(r.raw).not.toMatch(/minecraft|roblox|Speedrun|casino|tiktok/i);
  });
});

describe('OK-116b AC2 a teen’s limit events', () => {
  for (const [label, event] of [
    ['an app_id', { rule: 'app_limit', rule_index: 0, revision: 3, at: '2026-11-03T13:00:00Z', app_id: 'com.mojang.minecraft' }],
    ['a domain', { rule: 'site_limit', rule_index: 0, revision: 3, at: '2026-11-03T13:00:00Z', domain: 'roblox.com' }],
  ] as const) {
    it(`refuses ${label} with 400 forbidden_field and stores nothing`, async () => {
      const before = await count('screen_time_days', samId, `local_date = '2026-11-03'`);
      const r = await post(sam, [{ local_date: '2026-11-03', total_minutes: 30, categories: [], limit_events: [event] }]);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('forbidden_field');
      expect(r.raw).not.toMatch(/minecraft|roblox/);
      expect(await count('screen_time_days', samId, `local_date = '2026-11-03'`)).toBe(before);
    });
  }

  it('accepts the same event from an under-13 child', async () => {
    const r = await post(maya, [{ local_date: '2026-11-03', total_minutes: 30, categories: [], limit_events: [{ rule: 'app_limit', rule_index: 0, revision: 3, at: '2026-11-03T13:00:00Z', app_id: 'com.mojang.minecraft' }] }]);
    expect(r.status, r.raw).toBe(200);
  });
});

describe('OK-116b AC3 protected resources, for any child', () => {
  it('drops a help line, a sexual-health site and an LGBTQ+ youth site (and their subdomains); 0 rows mention them', async () => {
    const dropped = metrics.get('ingest_dropped_total', { reason: 'protected' });
    const r = await post(maya, [
      detailDay('2026-11-01', {
        sites: [
          { domain: 'kidshelpphone.ca', minutes: 12, visits: 1 },
          { domain: 'chat.kidshelpphone.ca', minutes: 3, visits: 1 },
          { domain: 'sexandu.ca', minutes: 4, visits: 1 },
          { domain: 'youthline.ca', minutes: 2, visits: 1 },
          { domain: 'telejeunes.com', minutes: 2, visits: 1 },
          { domain: 'roblox.com', minutes: 20, visits: 3 },
        ],
        blocked: [
          { kind: 'site', target: 'kidshelpphone.ca', count: 1 },
          { kind: 'site', target: 'casino.example', count: 2 },
        ],
      }),
    ]);
    expect(r.status, r.raw).toBe(200);
    expect(r.body.stored.sites).toBe(1);
    expect(r.body.stored.blocked).toBe(1);
    expect(r.raw).not.toMatch(/kidshelpphone|sexandu|youthline|telejeunes/);
    for (const [table, col] of [['activity_sites', 'domain'], ['blocked_attempts', 'target']] as const) {
      expect(await count(table, mayaId, `${col} ~ '(kidshelpphone|sexandu|youthline|telejeunes)'`), table).toBe(0);
    }
    expect(metrics.get('ingest_dropped_total', { reason: 'protected' }) - dropped).toBe(6);
  });

  it('drops them for a teen’s blocked counts too (a blocked help-line visit is not even counted)', async () => {
    const r = await post(sam, [{ local_date: '2026-11-01', total_minutes: 10, categories: [], blocked: [{ kind: 'site', target: 'kidshelpphone.ca', count: 4 }, { kind: 'site', target: 'casino.example', count: 1 }] }]);
    expect(r.status).toBe(200);
    expect((await env.sys.query(`SELECT count FROM blocked_attempts WHERE child_id = $1 AND local_date = '2026-11-01'`, [samId])).rows).toEqual([{ count: 1 }]);
  });
});

describe('CR1-1 / CR2-1 near-miss forms of a protected target', () => {
  const mentions = async () => {
    let n = 0;
    for (const [table, col] of [['activity_sites', 'domain'], ['blocked_attempts', 'target']] as const) n += await count(table, mayaId, `${col} ILIKE '%kidshelpphone%' OR ${col} ILIKE '%jcoute%'`);
    return n;
  };

  for (const target of ['kidshelpphone.ca/chat', 'https://kidshelpphone.ca', 'https://kidshelpphone.ca/chat?x=1', 'kidshelpphone.ca:443']) {
    it(`refuses a blocked target ${target} with 400 forbidden_field (a URL is never collected), 0 rows`, async () => {
      const before = await count('screen_time_days', mayaId, `local_date = '2026-10-28'`);
      const r = await post(maya, [{ local_date: '2026-10-28', total_minutes: 10, categories: [], blocked: [{ kind: 'site', target, count: 1 }] }]);
      expect(r.status, r.raw).toBe(400);
      expect(r.body.error.code).toBe('forbidden_field');
      expect(r.body.error.details).toEqual([{ path: 'days.0.blocked.0.target', message: expect.any(String) }]);
      expect(r.raw).not.toMatch(/kidshelpphone/);
      expect(await count('screen_time_days', mayaId, `local_date = '2026-10-28'`)).toBe(before);
      expect(await mentions()).toBe(0);
    });
  }

  it('drops KidsHelpPhone.ca. (capitals, trailing dot) as a site and as a blocked target', async () => {
    const r = await post(maya, [
      {
        local_date: '2026-10-28',
        total_minutes: 10,
        categories: [],
        sites: [{ domain: 'KidsHelpPhone.ca.', minutes: 3, visits: 1 }, { domain: 'Chat.KidsHelpPhone.CA', minutes: 3, visits: 1 }],
        blocked: [{ kind: 'site', target: 'KidsHelpPhone.ca.', count: 1 }],
      },
    ]);
    expect(r.status, r.raw).toBe(200);
    expect(r.body.stored).toMatchObject({ sites: 0, blocked: 0 });
    expect(await mentions()).toBe(0);
  });

  it('an IDN entry on the protected list matches its U-label; a look-alike is a different domain, stored as punycode', async () => {
    await owner.query(`INSERT INTO protected_resources (jurisdiction, domain, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'xn--jeunessejcoute-jkb.ca', 'KHP (IDN)', 'JJE (IDN)', 'crisis', '2026-10-15')`);
    try {
      const r = await post(maya, [
        {
          local_date: '2026-10-27',
          total_minutes: 10,
          categories: [],
          // Cyrillic "о" in the second: not Kids Help Phone, so it is an ordinary site.
          sites: [{ domain: 'JeunesseJécoute.ca', minutes: 3, visits: 1 }, { domain: 'kidshelpphоne.ca', minutes: 1, visits: 1 }],
          blocked: [{ kind: 'site', target: 'jeunessejécoute.ca', count: 1 }],
        },
      ]);
      expect(r.status, r.raw).toBe(200);
      expect(r.body.stored).toMatchObject({ sites: 1, blocked: 0 });
      expect((await env.sys.query(`SELECT domain FROM activity_sites WHERE child_id = $1 AND local_date = '2026-10-27'`, [mayaId])).rows).toEqual([{ domain: 'xn--kidshelpphne-egk.ca' }]);
      expect(await mentions()).toBe(0);
    } finally {
      await owner.query(`DELETE FROM protected_resources WHERE domain = 'xn--jeunessejcoute-jkb.ca'`);
    }
  });

  it('a protected app is dropped whatever its case, and counted as a protected drop, not a trigger violation (CR1-5)', async () => {
    await owner.query(`INSERT INTO protected_resources (jurisdiction, app_id, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'com.example.help', 'Help app', 'Appli aide', 'crisis', '2026-10-15')`);
    try {
      const violations = metrics.get('db_trigger_violations_total', { reason: 'protected_resource' });
      const r = await post(maya, [{ local_date: '2026-10-27', total_minutes: 10, categories: [], apps: [{ app_id: 'Com.Example.Help', name: 'Help', minutes: 3 }], blocked: [{ kind: 'app', target: 'COM.EXAMPLE.HELP', count: 1 }] }]);
      expect(r.status, r.raw).toBe(200);
      expect(r.body.stored).toMatchObject({ apps: 0, blocked: 0 });
      expect(metrics.get('db_trigger_violations_total', { reason: 'protected_resource' })).toBe(violations);
    } finally {
      await owner.query(`DELETE FROM protected_resources WHERE app_id = 'com.example.help'`);
    }
  });
});

// Wave C finding: the child's own flag (stored at creation from the jurisdiction's, OK-140), the one the reads use.
describe('OK-116b AC4 video titles follow the child’s flag', () => {
  it('drops videos when titles are off for the child, stores them when on', async () => {
    await owner.query(`UPDATE child_profiles SET youtube_titles = false WHERE user_id = $1`, [mayaId]);
    try {
      const off = await post(maya, [detailDay('2026-10-31')]);
      expect(off.body.stored.videos).toBe(0);
      expect(await count('video_views', mayaId, `local_date = '2026-10-31'`)).toBe(0);
    } finally {
      await owner.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [mayaId]);
    }
    const on = await post(maya, [detailDay('2026-10-31')]);
    expect(on.body.stored.videos).toBe(1);
    const title = (await env.sys.query(`SELECT title FROM video_views WHERE child_id = $1 AND local_date = '2026-10-31'`, [mayaId])).rows[0].title;
    expect(title.length).toBeLessThanOrEqual(200);
    // Counsel F5: a long title is cut to 200 characters, not refused (it used to be 400).
    const tooLong = await post(maya, [detailDay('2026-10-31', { videos: [{ title: 'x'.repeat(201), category: 'video', minutes: 1, started_at: '2026-10-31T20:00:00Z' }] })]);
    expect(tooLong.status).toBe(200);
    expect((await env.sys.query(`SELECT length(title) AS n FROM video_views WHERE child_id = $1 AND local_date = '2026-10-31'`, [mayaId])).rows).toEqual([{ n: 200 }]);
  });
});

describe('OK-116b AC5 a database guard raise on one row', () => {
  it('drops that row only (savepoint), stores the rest, and counts db_trigger_violations_total{reason}', async () => {
    // Stand-in for a filter bug: a test-only trigger raises the guard's code for one domain.
    await owner.query(`
      CREATE FUNCTION test_guard_raise() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.domain = 'raise.example' THEN RAISE EXCEPTION 'protected_resource'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER test_guard_raise BEFORE INSERT ON activity_sites FOR EACH ROW EXECUTE FUNCTION test_guard_raise();`);
    try {
      const before = metrics.get('db_trigger_violations_total', { reason: 'protected_resource' });
      const r = await post(maya, [
        detailDay('2026-10-29', {
          sites: [
            { domain: 'roblox.com', minutes: 20, visits: 3 },
            { domain: 'raise.example', minutes: 1, visits: 1 },
            { domain: 'khanacademy.org', minutes: 30, visits: 2 },
          ],
        }),
      ]);
      expect(r.status, r.raw).toBe(200);
      expect(r.body.stored.sites).toBe(2);
      const domains = (await env.sys.query(`SELECT domain FROM activity_sites WHERE child_id = $1 AND local_date = '2026-10-29' ORDER BY domain`, [mayaId])).rows.map((x) => x.domain);
      expect(domains).toEqual(['khanacademy.org', 'roblox.com']);
      expect(await count('usage_app_days', mayaId, `local_date = '2026-10-29'`)).toBe(1);
      expect(metrics.get('db_trigger_violations_total', { reason: 'protected_resource' }) - before).toBe(1);
    } finally {
      await owner.query(`DROP TRIGGER test_guard_raise ON activity_sites; DROP FUNCTION test_guard_raise();`);
    }
  });
});
