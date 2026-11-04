import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Queryable } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { FORBIDDEN_CATEGORY_FIELDS, USAGE_TABLES, childForTier, lintUsageTableUse, shapeActivity, shapeDay, shapeToday, tierAt } from '../src/modules/visibility';
import { enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';
import { enableSeedTitleRegions } from '../src/seed/families';

/**
 * OK-105a: the visibility module is the only place that decides what a parent of a teen may see.
 * Sam (15, CA) is in the category tier; Maya (12, CA-QC) and Leo (9, CA) in the detail tier.
 */

const TZ = 'America/Toronto';
// Instants at local noon on a given local date in Toronto (EST/EDT handled by the date choice).
const at = (localDate: string) => new Date(`${localDate}T16:00:00Z`);

describe('OK-105a AC1 tierAt', () => {
  const sam = { category_tier_from: '2024-08-01', timezone: TZ, pending_downgrade: null };
  const maya = { category_tier_from: '2028-05-01', timezone: TZ, pending_downgrade: null };
  const leo = { category_tier_from: '2030-09-01', timezone: TZ, pending_downgrade: null };

  it('is category from the first local day of the teen month, detail before it — Sam, Maya and Leo at T−1, T, T+1', () => {
    expect([tierAt(sam, at('2024-07-31')), tierAt(sam, at('2024-08-01')), tierAt(sam, at('2024-08-02'))]).toEqual(['detail', 'category', 'category']);
    expect([tierAt(maya, at('2028-04-30')), tierAt(maya, at('2028-05-01')), tierAt(maya, at('2028-05-02'))]).toEqual(['detail', 'category', 'category']);
    expect([tierAt(leo, at('2030-08-31')), tierAt(leo, at('2030-09-01')), tierAt(leo, at('2030-09-02'))]).toEqual(['detail', 'category', 'category']);
    // Sam today (2 Nov 2026) and Maya, Leo today.
    const today = new Date('2026-11-02T17:00:00Z');
    expect([tierAt(sam, today), tierAt(maya, today), tierAt(leo, today)]).toEqual(['category', 'detail', 'detail']);
  });

  it('compares in the child’s timezone: the switch is at local midnight', () => {
    expect(tierAt(maya, new Date('2028-05-01T03:59:00Z'))).toBe('detail'); // 23:59 on 30 Apr in Toronto
    expect(tierAt(maya, new Date('2028-05-01T04:00:00Z'))).toBe('category'); // 00:00 on 1 May
  });

  it('a pending downgrade keeps a teen in the category tier until it applies (stubbed pending row)', () => {
    // A parent changed Sam's birth year: the stored boundary moved to 2027, but the change waits 7 days (OK-142a).
    const downgraded = { category_tier_from: '2027-08-01', timezone: TZ, pending_downgrade: { effective_at: '2026-11-09T17:00:00Z' } };
    expect(tierAt(downgraded, new Date('2026-11-02T17:00:00Z'))).toBe('category');
    expect(tierAt(downgraded, new Date('2026-11-09T16:59:59Z'))).toBe('category');
    expect(tierAt({ ...downgraded, pending_downgrade: null }, new Date('2026-11-09T17:00:00Z'))).toBe('detail');
  });
});

let env: TestEnv;
let fam: FamilyFixture;
const kid = (n: string) => fam.children.find((c) => c.displayName === n)!;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = new Date('2026-11-02T17:00:00Z').getTime();
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana', 'Marc'],
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC', timezone: TZ },
      { name: 'Leo', birthYear: 2017, birthMonth: 9, jurisdiction: 'CA', timezone: TZ },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA', timezone: TZ },
    ],
  });
  const day = '2026-11-02';
  for (const name of ['Maya', 'Sam']) {
    const c = kid(name);
    const d = await enrollDevice(env.deps, { id: c.id });
    const args = [fam.orgId, c.id, d.id, day];
    await env.sys.query(`INSERT INTO screen_time_days (organization_id, child_id, device_id, local_date, minutes) VALUES ($1, $2, $3, $4, 155)`, args);
    await env.sys.query(
      `INSERT INTO usage_category_days (organization_id, child_id, device_id, local_date, category, minutes) VALUES ($1, $2, $3, $4, 'games', 70), ($1, $2, $3, $4, 'video', 45)`,
      args,
    );
    if (name === 'Maya') {
      await env.sys.query(
        `INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, $4, 'com.mojang.minecraft', 'Minecraft', 'games', 70)`,
        args,
      );
      await env.sys.query(`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, $4, 'roblox.com', 'games', NULL, 2)`, args);
      await env.sys.query(
        `INSERT INTO video_views (organization_id, child_id, device_id, local_date, title, category, minutes, started_at) VALUES ($1, $2, $3, $4, 'How to build a redstone door', 'video', 14, '2026-11-02T15:00:00Z')`,
        args,
      );
      await env.sys.query(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, 'site', 'roblox.com', 2)`, args);
    } else {
      await env.sys.query(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, 'site', '*', 3)`, args);
    }
  }
});
afterAll(() => env.close());

/** A Queryable that records the SQL text it runs. */
function recording(q: Queryable): { q: Queryable; sql: string[] } {
  const sql: string[] = [];
  return { sql, q: { query: (text: string, values?: unknown[]) => (sql.push(text), q.query(text, values)) } as Queryable };
}
const tablesIn = (sql: string[]) => [...new Set(sql.flatMap((s) => [...s.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi)].map((m) => m[1]!.toLowerCase())))].sort();

function deepKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => deepKeys(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (out.add(k), deepKeys(x, out));
  return out;
}

describe('OK-105a AC3 category-tier builders read only counts', () => {
  it('for Sam, today, the day and activity read only screen_time_days, usage_category_days and blocked_attempts', async () => {
    const sam = await withScope(fam.orgId, () => childForTier(env.deps.pool, kid('Sam').id));
    const now = env.deps.now();
    expect(tierAt(sam, now)).toBe('category');
    const rec = recording(env.deps.pool);
    const out = await withScope(fam.orgId, async () => [
      await shapeToday(rec.q, sam, now),
      await shapeDay(rec.q, sam, '2026-11-02', now),
      await shapeActivity(rec.q, sam, 'today', now),
    ]);
    // OK-110a: screen time folds a reinstalled computer's rows, which reads `devices` (its id and
    // fingerprint HMAC only; no usage content). OK-136: the activity reads the child's profile (age,
    // teen age) and the bonuses (the budget). Still no app, site, video or title table.
    expect(tablesIn(rec.sql)).toEqual(['blocked_attempts', 'child_profiles', 'daily_bonuses', 'devices', 'screen_time_days', 'usage_category_days']);
    for (const dto of out) {
      expect(dto.tier).toBe('category');
      const keys = deepKeys(dto);
      for (const f of FORBIDDEN_CATEGORY_FIELDS) expect(keys.has(f), `${f} in ${JSON.stringify(dto)}`).toBe(false);
      expect(JSON.stringify(dto)).not.toMatch(/Minecraft|roblox|redstone/);
    }
    expect(out[0]).toMatchObject({ tier: 'category', used_minutes: 155, categories: [{ category: 'games', minutes: 70 }, { category: 'video', minutes: 45 }] });
    expect(out[1]).toMatchObject({ tier: 'category', screen_time: 155 });
    expect(out[2]).toMatchObject({ tier: 'category', total: 155, blocked_count: 3 });
  });

  it('for Maya, the detail builders return apps, sites, titles and blocked targets', async () => {
    const maya = await withScope(fam.orgId, () => childForTier(env.deps.pool, kid('Maya').id));
    const now = env.deps.now();
    // OK-136: titles are read only where the child's own flag is on (LQ-2), and her region's (CR2c-3: CA-QC).
    await enableSeedTitleRegions(TEST_DB);
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [maya.child_id]);
    const [today, day, activity] = await withScope(fam.orgId, async () => [
      await shapeToday(env.deps.pool, maya, now),
      await shapeDay(env.deps.pool, maya, '2026-11-02', now),
      await shapeActivity(env.deps.pool, maya, 'today', now),
    ]);
    expect(today).toMatchObject({ tier: 'detail', used_minutes: 155, top_apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 70 }] });
    // OK-130: the day lists apps; sites, titles and blocked targets are the activity's.
    expect(day).toMatchObject({ tier: 'detail', apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 70 }] });
    expect(activity).toMatchObject({
      tier: 'detail',
      sites: [{ domain: 'roblox.com', visits: 2, blocked: true, attempts: 2 }],
      videos: [{ title: 'How to build a redstone door', minutes: 14 }],
    });
  });

  it('AC4: one builder per surface, with no reader parameter: a parent and the child’s device get the same output', async () => {
    const sam = await withScope(fam.orgId, () => childForTier(env.deps.pool, kid('Sam').id));
    const now = env.deps.now();
    const a = await withScope(fam.orgId, () => shapeActivity(env.deps.pool, sam, 'today', now));
    const b = await withScope(fam.orgId, () => shapeActivity(env.deps.pool, sam, 'today', now));
    expect(a).toEqual(b);
    expect(shapeActivity.length).toBe(4); // (q, child, range, now): who reads is not an input
  });
});

describe('OK-105a lint: usage tables are read only by visibility and usage', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
    });
  }

  it('passes on the source tree', () => {
    const root = join(__dirname, '../src');
    expect(sources(root).flatMap((f) => lintUsageTableUse(f.slice(root.length + 1), readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('fails SQL on a usage table from any other module', () => {
    expect(USAGE_TABLES).toEqual(['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts']);
    expect(lintUsageTableUse('modules/family/service.ts', 'await q.query(`SELECT app_name FROM usage_app_days WHERE child_id = $1`)')).toEqual([
      'modules/family/service.ts:1: usage_app_days is read outside the visibility and usage modules',
    ]);
    expect(lintUsageTableUse('modules/visibility/index.ts', 'SELECT 1 FROM usage_app_days')).toEqual([]);
    expect(lintUsageTableUse('modules/usage/service.ts', 'INSERT INTO usage_app_days')).toEqual([]);
  });
});

describe('CR2-12 alerts and notifications drop protected apps and domains (detail tier)', () => {
  const shield = [{ domain: 'kidshelpphone.ca', app_id: 'com.example.help' }];
  it('shapeAlert omits a protected domain or app, whatever its form', async () => {
    const { shapeAlert } = await import('../src/modules/visibility');
    const row = { id: 'a', kind: 'limit', child_id: 'c', created_at: '2026-11-01T00:00:00Z', data: { domain: 'KidsHelpPhone.ca.', app: 'Com.Example.Help', minutes: 3 } };
    const a = shapeAlert(row, 'detail', shield);
    expect(a).toMatchObject({ tier: 'detail', minutes: 3 });
    expect(JSON.stringify(a)).not.toMatch(/kidshelpphone|example\.help/i);
    const ok = shapeAlert({ ...row, data: { domain: 'roblox.com', app: 'com.roblox' } }, 'detail', shield);
    expect(ok).toMatchObject({ domain: 'roblox.com', app: 'com.roblox' });
  });
  it('shapeNotification omits a protected app', async () => {
    const { shapeNotification } = await import('../src/modules/visibility');
    const row = { id: 'n', kind: 'limit', child_id: 'c', created_at: '2026-11-01T00:00:00Z', read_at: null, message_key: 'k', link: null, ref: { app: 'COM.EXAMPLE.HELP', minutes: 2 } };
    const n = shapeNotification(row, 'detail', shield);
    expect(JSON.stringify(n)).not.toMatch(/example\.help/i);
  });
});
