import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routeTable } from '../src/app';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-116a: the ingestion contract `usage.v1` (FR-42, FR-6, FR-70, architecture §5.4). One strict
 * shape for every client; a snapshot of whole local days per device (replayed = replaced);
 * nothing Clearkin must never collect can be sent at all.
 */

let env: TestEnv;
let f: FamilyFixture;
let maya: EnrolledDevice;
let owner: pg.Client;

const USAGE_TABLES = ['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts'];

afterAll(async () => {
  await owner.end();
  await env.close();
});
beforeAll(async () => {
  env = await testEnv();
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  // 26 Oct 2026, 09:00 in Toronto.
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana'],
    consent: 'verified',
    children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' }],
  });
  maya = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s MacBook', os: 'macos' });
});

async function post(d: EnrolledDevice, body: unknown) {
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/usage', payload: body as object });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}

/** Rows of a usage table for the child, in a stable order (by date, then the row's key). */
async function rows(table: string, childId = f.children[0]!.id, date?: string) {
  const order = { usage_category_days: 'category', usage_app_days: 'app_id', activity_sites: 'domain', video_views: 'title', blocked_attempts: 'kind, target' }[table] ?? 'device_id';
  return (
    await env.sys.query(`SELECT * FROM ${table} WHERE child_id = $1 ${date ? 'AND local_date = $2' : ''} ORDER BY local_date, ${order}, device_id`, date ? [childId, date] : [childId])
  ).rows;
}

/**
 * Video titles are on for `fn` (LQ-2 keeps them off by default). Ingestion reads the child's own
 * flag, stored at creation from the jurisdiction's (OK-140; wave C finding): both are set here.
 */
async function withTitles<T>(fn: () => Promise<T>): Promise<T> {
  await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = 'CA'`);
  await owner.query(`UPDATE child_profiles SET youtube_titles = true WHERE organization_id = $1`, [f.orgId]);
  try {
    return await fn();
  } finally {
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = NULL WHERE code = 'CA'`);
    await owner.query(`UPDATE child_profiles SET youtube_titles = false WHERE organization_id = $1`, [f.orgId]);
  }
}

async function countAll(childId = f.children[0]!.id): Promise<number> {
  let n = 0;
  for (const t of USAGE_TABLES) n += (await env.sys.query(`SELECT count(*)::int AS n FROM ${t} WHERE child_id = $1`, [childId])).rows[0].n;
  return n;
}

const day = (local_date: string, extra: object = {}) => ({
  local_date,
  total_minutes: 155,
  categories: [
    { category: 'games', minutes: 70 },
    { category: 'school', minutes: 40 },
  ],
  apps: [
    { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70 },
    { app_id: 'com.google.chrome', name: 'Chrome', minutes: 45 },
    { app_id: 'org.example.unknown', name: 'Some app', minutes: 5 },
  ],
  sites: [
    { domain: 'roblox.com', category: 'games', minutes: null, visits: 2 },
    { domain: 'khanacademy.org', minutes: 30, visits: 4 },
  ],
  videos: [{ title: 'How to build a redstone door', category: 'video', minutes: 14, started_at: '2026-10-26T12:30:00Z' }],
  blocked: [{ kind: 'site', target: 'casino.example', count: 2 }],
  limit_events: [{ rule: 'app_limit', rule_index: 0, revision: 3, at: '2026-10-26T12:40:00Z', app_id: 'com.mojang.minecraft' }],
  ...extra,
});

let seq = 0;
/** A body with the next per-device sequence number (counsel F4: every upload carries one). */
const body = (...days: object[]) => ({ schema: 'usage.v1', seq: ++seq, sent_at: '2026-10-26T13:00:00Z', days });

describe('OK-116a AC1 a valid body for Maya (detail tier)', () => {
  it('upserts the day per child, device and date, and answers {accepted_days, stored, server_time}', async () => {
    const r = await withTitles(() => post(maya, body(day('2026-10-26'))));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({
      accepted_days: 1,
      rejected_days: [],
      rejected_items: [],
      stored: { categories: 2, apps: 3, sites: 2, videos: 1, blocked: 1 },
      server_time: '2026-10-26T13:00:00.000Z',
    });
    expect(await rows('screen_time_days')).toEqual([expect.objectContaining({ device_id: maya.id, local_date: '2026-10-26', minutes: 155, organization_id: f.orgId })]);
    expect((await rows('usage_category_days')).map((x) => [x.category, x.minutes])).toEqual([
      ['games', 70],
      ['school', 40],
    ]);
    expect((await rows('usage_app_days')).map((x) => [x.app_id, x.category, x.minutes])).toEqual([
      ['com.google.chrome', 'browsing', 45],
      ['com.mojang.minecraft', 'games', 70],
      ['org.example.unknown', 'other', 5],
    ]);
    expect((await rows('activity_sites')).map((x) => [x.domain, x.category, x.minutes, x.visits])).toEqual([
      ['khanacademy.org', 'school', 30, 4],
      ['roblox.com', 'games', null, 2],
    ]);
    expect((await rows('video_views')).map((x) => x.title)).toEqual(['How to build a redstone door']);
    expect((await rows('blocked_attempts')).map((x) => [x.kind, x.target, x.count])).toEqual([['site', 'casino.example', 2]]);
  });
});

describe('OK-116a AC2 idempotent snapshot', () => {
  it('a replay leaves the row counts unchanged and replaces the values', async () => {
    const before = await countAll();
    expect((await withTitles(() => post(maya, body(day('2026-10-26'))))).status).toBe(200);
    expect(await countAll()).toBe(before);
    const changed = day('2026-10-26', { total_minutes: 170, apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 85 }] });
    expect((await post(maya, body(changed))).status).toBe(200);
    expect((await rows('screen_time_days'))[0].minutes).toBe(170);
    expect((await rows('usage_app_days')).map((x) => [x.app_id, x.minutes])).toEqual([['com.mojang.minecraft', 85]]);
  });

  it('keeps each device’s rows apart (a second device is its own snapshot)', async () => {
    const second = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Maya’s iPad', os: 'macos' });
    expect((await post(second, body(day('2026-10-26', { total_minutes: 20 })))).status).toBe(200);
    expect((await rows('screen_time_days')).map((x) => x.minutes).sort()).toEqual([170, 20]);
  });
});

describe('OK-116a AC3 never-collected fields', () => {
  const forbidden: [string, object, string][] = [
    ['a url at the top', { ...body(day('2026-10-25')), url: 'https://example.com/secret?q=1' }, 'url'],
    ['content in a day', body(day('2026-10-25', { content: 'hello' })), 'days.0.content'],
    ['a message in an app', body(day('2026-10-25', { apps: [{ app_id: 'a.b', name: 'A', minutes: 1, message: 'hi there' }] })), 'days.0.apps.0.message'],
    ['keystrokes in a site', body(day('2026-10-25', { sites: [{ domain: 'a.com', minutes: 1, visits: 1, keystrokes: 412 }] })), 'days.0.sites.0.keystrokes'],
    ['an unknown key', body(day('2026-10-25', { window_title: 'Bank — Chrome' })), 'days.0.window_title'],
    ['a domain with a path', body(day('2026-10-25', { sites: [{ domain: 'example.com/private/page', minutes: 1, visits: 1 }] })), 'days.0.sites.0.domain'],
    ['a domain with a query', body(day('2026-10-25', { sites: [{ domain: 'example.com?q=secret', minutes: 1, visits: 1 }] })), 'days.0.sites.0.domain'],
    ['a domain with a fragment', body(day('2026-10-25', { sites: [{ domain: 'example.com#frag', minutes: 1, visits: 1 }] })), 'days.0.sites.0.domain'],
  ];
  for (const [label, payload, path] of forbidden) {
    it(`refuses ${label}: 400 forbidden_field, paths only, 0 rows`, async () => {
      const before = await countAll();
      const r = await post(maya, payload);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('forbidden_field');
      expect(r.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
      const { request_id: _id, ...shown } = r.body.error;
      expect(JSON.stringify(shown)).not.toMatch(/secret|hello|hi there|412|Bank|private\/page|#frag/);
      expect(await countAll()).toBe(before);
    });
  }

  it('NFR-1: every device endpoint that takes a body refuses the forbidden set (0 acceptances)', async () => {
    const routes = routeTable(env.app).filter((r) => r.auth === 'device' && r.method === 'POST' && (r.audience === 'family' || r.audience === 'shared'));
    expect(routes.map((r) => r.url)).toEqual(expect.arrayContaining(['/v1/device/usage', '/v1/device/heartbeat']));
    const payload = { url: 'https://example.com/a?b', content: 'x', message: 'x', keystrokes: 1, schema: 'usage.v1', sent_at: '2026-10-26T13:00:00Z', days: [] };
    for (const r of routes) {
      const before = await countAll();
      const res = await deviceInject(env, maya, { method: 'POST', url: r.url, payload });
      expect(res.statusCode, `${r.url} ${res.body}`).toBe(400);
      if (r.url === '/v1/device/usage') expect(JSON.parse(res.body).error.code).toBe('forbidden_field');
      expect(await countAll()).toBe(before);
    }
  });
});

describe('OK-116a AC4 date windows', () => {
  it('rejects a day more than 8 days old, a day after the child’s local today and a start too far ahead; keeps the others', async () => {
    const r = await post(
      maya,
      body(
        day('2026-10-17', { apps: [], sites: [], videos: [], blocked: [] }), // 9 days before 26 Oct
        day('2026-10-18', { apps: [], sites: [], videos: [], blocked: [] }), // 8 days: accepted
        day('2026-10-27', { apps: [], sites: [], videos: [], blocked: [] }), // tomorrow in Toronto
        day('2026-10-24', { apps: [], sites: [], blocked: [], videos: [{ title: 'x', category: 'video', minutes: 1, started_at: '2026-10-26T13:11:00Z' }] }),
        day('2026-10-23', { apps: [], sites: [], videos: [], blocked: [] }),
      ),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // CR1-16: a video starting too far ahead drops that video, not the day.
    expect(r.body.accepted_days).toBe(3);
    expect(r.body.rejected_days).toEqual([
      { local_date: '2026-10-17', code: 'date_window' },
      { local_date: '2026-10-27', code: 'date_window' },
    ]);
    expect(r.body.rejected_items).toEqual([{ path: 'days.3.videos.0', code: 'future_start' }]);
    const dates = (await rows('screen_time_days')).map((x) => x.local_date);
    expect(dates).toContain('2026-10-18');
    expect(dates).toContain('2026-10-23');
    expect(dates).not.toContain('2026-10-17');
    expect(dates).not.toContain('2026-10-27');
    expect(dates).toContain('2026-10-24');
    expect(await rows('video_views', f.children[0]!.id, '2026-10-24')).toEqual([]);
  });

  it('answers 400 when every day is out of the window', async () => {
    const r = await post(maya, body(day('2026-09-01')));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('date_window');
  });

  it('tolerates 10 minutes across the child’s midnight', async () => {
    const t = env.clock.t;
    env.clock.t = new Date('2026-10-27T03:55:00Z').getTime(); // 23:55 on 26 Oct in Toronto
    try {
      const r = await post(maya, body(day('2026-10-27', { apps: [], sites: [], videos: [], blocked: [] })));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.accepted_days).toBe(1);
    } finally {
      env.clock.t = t;
    }
  });
});

describe('OK-116a AC5 categories', () => {
  it('fills a missing category from category_map, else other (tested in AC1: Chrome → browsing, an unknown app → other)', async () => {
    const r = await post(maya, body(day('2026-10-22', { apps: [{ app_id: 'com.roblox.client', name: 'Roblox', minutes: 10 }], sites: [{ domain: 'unknown-site.example', minutes: 3, visits: 1 }], videos: [], blocked: [] })));
    expect(r.status).toBe(200);
    expect((await rows('usage_app_days', f.children[0]!.id, '2026-10-22')).map((x) => x.category)).toEqual(['games']);
    expect((await rows('activity_sites', f.children[0]!.id, '2026-10-22')).map((x) => x.category)).toEqual(['other']);
  });
});

describe('OK-116a AC6 FR-70 totals only (the iOS shape)', () => {
  it('accepts total_minutes, categories and threshold events with no apps or sites, stored as totals', async () => {
    const r = await post(maya, body({ local_date: '2026-10-21', total_minutes: 95, categories: [{ category: 'social', minutes: 60 }], threshold_events: [{ event: 'budget_75', at: '2026-10-21T20:00:00Z' }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.stored).toEqual({ categories: 1, apps: 0, sites: 0, videos: 0, blocked: 0 });
    expect((await rows('screen_time_days', f.children[0]!.id, '2026-10-21'))[0].minutes).toBe(95);
    expect(await rows('usage_app_days', f.children[0]!.id, '2026-10-21')).toEqual([]);
  });
});

describe('OK-116a AC7 consent', () => {
  it('refuses a family without verified consent: 403 consent_required, nothing stored', async () => {
    const g = await makeFamily(env.deps, { children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const d = await enrollDevice(env.deps, g.children[0]!);
    const r = await post(d, body(day('2026-10-26')));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('consent_required');
    expect(await countAll(g.children[0]!.id)).toBe(0);
  });
});

describe('counsel F4 ordering and concurrency (seq)', () => {
  it('seq is required', async () => {
    const { seq: _s, ...noSeq } = body(day('2026-10-22'));
    const r = await post(maya, noSeq);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('validation_failed');
  });

  it('a stale batch (lower seq) never overwrites a newer day: 200, stale_snapshot, values kept', async () => {
    const newer = { ...body(day('2026-10-22', { total_minutes: 200 })), seq: 1000 };
    const older = { ...body(day('2026-10-22', { total_minutes: 100 })), seq: 999 };
    expect((await post(maya, newer)).status).toBe(200);
    const r = await post(maya, older);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.rejected_days).toEqual([{ local_date: '2026-10-22', code: 'stale_snapshot' }]);
    expect((await rows('screen_time_days', f.children[0]!.id, '2026-10-22')).map((x) => [x.minutes, Number(x.seq)])).toEqual([[200, 1000]]);
    // An exact retry (same seq) is stale too: idempotent.
    expect((await post(maya, newer)).body.rejected_days).toEqual([{ local_date: '2026-10-22', code: 'stale_snapshot' }]);
  });

  it('concurrent uploads for one device serialise: never a 500, the higher seq wins', async () => {
    const a = { ...body(day('2026-10-21', { total_minutes: 30 })), seq: 2000 };
    const b = { ...body(day('2026-10-21', { total_minutes: 60 })), seq: 2001 };
    const c = { ...body(day('2026-10-21', { total_minutes: 60 })), seq: 2001 };
    const rs = await Promise.all([post(maya, a), post(maya, b), post(maya, c)]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await rows('screen_time_days', f.children[0]!.id, '2026-10-21')).map((x) => x.minutes)).toEqual([60]);
  });
});

describe('counsel F5 per-item tolerance, bounds and minor versions', () => {
  it('drops an invalid item and reports its path; keeps the rest; clamps minutes to 1,440', async () => {
    const r = await post(
      maya,
      body(
        day('2026-10-20', {
          total_minutes: 1500,
          apps: [
            { app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 2000 },
            { app_id: 'com.bad', name: '', minutes: 5 },
          ],
          sites: [{ domain: 'not_a_domain', minutes: 1, visits: 1 }, { domain: 'roblox.com', minutes: 1, visits: 1 }],
        }),
      ),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.rejected_items).toEqual([
      { path: 'days.0.apps.1', code: 'invalid_item' },
      { path: 'days.0.sites.0', code: 'invalid_item' },
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/not_a_domain|com\.bad/);
    expect((await rows('screen_time_days', f.children[0]!.id, '2026-10-20'))[0].minutes).toBe(1440);
    expect((await rows('usage_app_days', f.children[0]!.id, '2026-10-20')).map((x) => [x.app_id, x.minutes])).toEqual([['com.mojang.minecraft', 1440]]);
    expect((await rows('activity_sites', f.children[0]!.id, '2026-10-20')).map((x) => x.domain)).toEqual(['roblox.com']);
  });

  it('a title is NFC, stripped of control and bidi characters and cut to 200 characters', async () => {
    const title = `Cafe\u0301 \u202Eevil\u202C \u0007${'é'.repeat(300)}`;
    const r = await withTitles(() => post(maya, body(day('2026-10-19', { videos: [{ title, category: 'video', minutes: 1, started_at: '2026-10-19T20:00:00Z' }] }))));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const stored = (await rows('video_views', f.children[0]!.id, '2026-10-19'))[0].title as string;
    expect([...stored].length).toBe(200);
    expect(stored.startsWith('Café evil ')).toBe(true);
    expect(stored).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/);
  });

  it('bounds the cost: more than 5,000 items in one request, or a body over 1 MiB, is 413 (split by day)', async () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      day(`2026-10-${String(10 + i).padStart(2, '0')}`, { apps: Array.from({ length: 300 }, (_, j) => ({ app_id: `com.app${j}`, name: 'A', minutes: 1 })), sites: Array.from({ length: 300 }, (_, j) => ({ domain: `s${j}.example`, minutes: 1, visits: 1 })) }),
    );
    const r = await post(maya, body(...many));
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('payload_too_large');
    const big = await post(maya, body(day('2026-10-18', { apps: [{ app_id: 'com.x', name: 'x'.repeat(200), minutes: 1 }] }), { pad: 'x'.repeat(1_100_000) }));
    expect(big.status).toBe(413);
  });

  it('a higher minor version than the server knows is 400 unsupported_minor; a known one is accepted', async () => {
    const r = await post(maya, { ...body(day('2026-10-18')), minor: 99 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('unsupported_minor');
    expect((await post(maya, { ...body(day('2026-10-18')), minor: 0 })).status).toBe(200);
  });
});
