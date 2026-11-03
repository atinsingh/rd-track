import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '../src/db/tenant-scope';
import { metrics } from '../src/lib/metrics';
import { tableCsv } from '../src/modules/lifecycle/tables';
import { childForTier, recordTriggerViolation, shapeActivity } from '../src/modules/visibility';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-105b (ADR-0006, ADR-0012, RC-10): the database itself refuses a teen's apps, sites,
 * titles and blocked targets, and anyone's help-line visits, so a bug in the server still
 * cannot store them.
 */
let env: TestEnv;
let fam: FamilyFixture;
let sam: EnrolledDevice;
let maya: EnrolledDevice;
let owner: pg.Client;
const DAY = '2026-11-01';

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
    ],
  });
  maya = await enrollDevice(env.deps, { id: fam.children[0]!.id });
  sam = await enrollDevice(env.deps, { id: fam.children[1]!.id });
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await env.close();
});

/** Writes as the API does: rd_app, in the family's scope. */
const write = (sql: string, args: unknown[]) => withScope(fam.orgId, () => env.deps.pool.query(sql, args));
const ARGS = (d: EnrolledDevice) => [d.orgId, d.childId, d.id, DAY];
const INSERTS: Record<string, (d: EnrolledDevice, target?: string) => [string, unknown[]]> = {
  usage_app_days: (d, t = 'com.mojang.minecraft') => [
    `INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, $4, $5, 'Minecraft', 'games', 70)`,
    [...ARGS(d), t],
  ],
  activity_sites: (d, t = 'roblox.com') => [`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, visits) VALUES ($1, $2, $3, $4, $5, 'games', 2)`, [...ARGS(d), t]],
  video_views: (d) => [
    `INSERT INTO video_views (organization_id, child_id, device_id, local_date, title, category, minutes, started_at) VALUES ($1, $2, $3, $4, 'Redstone door', 'video', 14, now())`,
    ARGS(d),
  ],
  blocked_attempts: (d, t = 'roblox.com') => [`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, 'site', $5, 2)`, [...ARGS(d), t]],
};
const rows = async (table: string, childId: string) => (await env.sys.query(`SELECT count(*)::int AS n FROM ${table} WHERE child_id = $1`, [childId])).rows[0].n;

async function refusal(p: Promise<unknown>): Promise<{ code?: string; message: string; detail?: string; hint?: string }> {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string; message: string; detail?: string; hint?: string };
    return { code: err.code, message: err.message, detail: err.detail, hint: err.hint };
  }
  throw new Error('expected the database to refuse the write');
}

describe('OK-105b AC1 teen detail is refused by the database', () => {
  it('refuses Sam’s apps, sites, video titles and blocked targets: teen_detail_forbidden, 0 rows', async () => {
    for (const [table, mk] of Object.entries(INSERTS)) {
      const [sql, args] = mk(sam);
      const e = await refusal(write(sql, args));
      expect(e.message, table).toBe('teen_detail_forbidden');
      expect(await rows(table, sam.childId), table).toBe(0);
    }
  });

  it('accepts Sam’s blocked count (target *) and Maya’s detail', async () => {
    await write(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, 'site', '*', 3)`, ARGS(sam));
    for (const [table, mk] of Object.entries(INSERTS)) {
      const [sql, args] = mk(maya);
      await write(sql, args);
      expect(await rows(table, maya.childId), table).toBe(1);
    }
  });

  it('refuses an update too (a row written while the trigger was off)', async () => {
    await owner.query('ALTER TABLE activity_sites DISABLE TRIGGER family_detail_guard');
    await owner.query(`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, visits) VALUES ($1, $2, $3, $4, 'example.com', 'other', 1)`, ARGS(sam));
    await owner.query('ALTER TABLE activity_sites ENABLE TRIGGER family_detail_guard');
    const e = await refusal(write(`UPDATE activity_sites SET visits = 5 WHERE child_id = $1`, [sam.childId]));
    expect(e.message).toBe('teen_detail_forbidden');
    await owner.query('DELETE FROM activity_sites WHERE child_id = $1', [sam.childId]);
  });
});

describe('OK-105b AC2 protected resources are refused for any age', () => {
  it('refuses a help-line site, its subdomains, and a blocked attempt on it, for Maya', async () => {
    for (const domain of ['kidshelpphone.ca', 'chat.kidshelpphone.ca', 'interligne.co']) {
      const e = await refusal(write(...INSERTS.activity_sites!(maya, domain)));
      expect(e.message, domain).toBe('protected_resource');
    }
    const e = await refusal(write(...INSERTS.blocked_attempts!(maya, 'kidshelpphone.ca')));
    expect(e.message).toBe('protected_resource');
    const stored = await env.sys.query(`SELECT domain FROM activity_sites WHERE child_id = $1`, [maya.childId]);
    expect(stored.rows.map((r) => r.domain)).toEqual(['roblox.com']);
  });
});

describe('CR1-1 / CR2-1 the database matches near-miss forms and stores hosts only', () => {
  const NEAR_MISSES = ['kidshelpphone.ca/chat', 'KidsHelpPhone.ca.', 'kidshelpphone.ca:443', 'https://kidshelpphone.ca', 'HTTPS://Chat.KidsHelpPhone.ca./x?y#z'];
  it('refuses a help line written as a URL, with a port, a trailing dot or in capitals: protected_resource, 0 rows', async () => {
    for (const t of NEAR_MISSES) {
      expect((await refusal(write(...INSERTS.blocked_attempts!(maya, t)))).message, t).toBe('protected_resource');
      expect((await refusal(write(...INSERTS.activity_sites!(maya, t)))).message, t).toBe('protected_resource');
    }
    const n = await env.sys.query(`SELECT count(*)::int AS n FROM blocked_attempts WHERE child_id = $1 AND target ILIKE '%kidshelpphone%'`, [maya.childId]);
    expect(n.rows[0].n).toBe(0);
  });

  it('a protected app matches whatever its case', async () => {
    await owner.query(`INSERT INTO protected_resources (jurisdiction, app_id, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'com.example.help', 'Help app', 'Appli aide', 'crisis', '2026-10-15')`);
    try {
      expect((await refusal(write(...INSERTS.usage_app_days!(maya, 'Com.Example.Help')))).message).toBe('protected_resource');
    } finally {
      await owner.query(`DELETE FROM protected_resources WHERE app_id = 'com.example.help'`);
    }
  });

  it('a URL, a port, upper case or a trailing dot is never stored for an ordinary site either (CHECK)', async () => {
    for (const t of ['https://roblox.com/games/1', 'roblox.com:443', 'Roblox.com', 'roblox.com.']) {
      expect((await refusal(write(...INSERTS.blocked_attempts!(maya, t)))).code, t).toBe('23514');
      expect((await refusal(write(...INSERTS.activity_sites!(maya, t)))).code, t).toBe('23514');
    }
    expect((await refusal(write(...INSERTS.usage_app_days!(maya, 'https://x.com/app')))).code).toBe('23514');
  });
});

describe('OK-105b AC3 the raise carries the code only (RC-10)', () => {
  it('MESSAGE is exactly the code; no domain, app, child id or other value in MESSAGE, DETAIL or HINT', async () => {
    for (const [d, target, expected] of [
      [sam, 'roblox.com', 'teen_detail_forbidden'],
      [maya, 'kidshelpphone.ca', 'protected_resource'],
    ] as const) {
      const e = await refusal(write(...INSERTS.activity_sites!(d, target)));
      expect(e).toEqual({ code: 'P0001', message: expected, detail: undefined, hint: undefined });
      expect(JSON.stringify(e)).not.toContain(target);
      expect(JSON.stringify(e)).not.toContain(d.childId);
    }
  });

  it('a caught raise counts db_trigger_violations_total{reason}; other errors are not trigger violations', async () => {
    const before = metrics.get('db_trigger_violations_total', { reason: 'protected_resource' });
    const err = await write(...INSERTS.activity_sites!(maya, 'kidshelpphone.ca')).catch((x: unknown) => x);
    expect(recordTriggerViolation(err)).toBe('protected_resource');
    expect(metrics.get('db_trigger_violations_total', { reason: 'protected_resource' })).toBe(before + 1);
    expect(recordTriggerViolation(new Error('connection reset'))).toBeNull();
  });
});

describe('OK-105b AC4 defence in depth at read', () => {
  it('a detail-tier builder omits a protected domain or target that is somehow stored', async () => {
    await owner.query('ALTER TABLE activity_sites DISABLE TRIGGER family_detail_guard');
    await owner.query('ALTER TABLE blocked_attempts DISABLE TRIGGER family_detail_guard');
    await owner.query(`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, visits) VALUES ($1, $2, $3, $4, 'kidshelpphone.ca', 'other', 1)`, ARGS(maya));
    await owner.query(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, 'site', 'www.988.ca', 1)`, ARGS(maya));
    await owner.query('ALTER TABLE activity_sites ENABLE TRIGGER family_detail_guard');
    await owner.query('ALTER TABLE blocked_attempts ENABLE TRIGGER family_detail_guard');
    const child = await withScope(fam.orgId, () => childForTier(env.deps.pool, maya.childId));
    // OK-130: sites and blocked targets are the activity's (a day lists apps); `now` is DAY.
    const day = await withScope(fam.orgId, () => shapeActivity(env.deps.pool, child, 'today', new Date(`${DAY}T17:00:00Z`)));
    expect(day.tier).toBe('detail');
    if (day.tier !== 'detail') return;
    expect(day.sites.map((s) => s.domain)).toEqual(['roblox.com']);
    expect(day.sites.filter((s) => s.blocked).map((s) => s.domain)).toEqual(['roblox.com']);
    expect(JSON.stringify(day)).not.toMatch(/kidshelpphone|988/);
  });
});

describe('OK-105b AC5 family tables are never exported raw', () => {
  it('tableCsv refuses a family table: family_table_export_refused', async () => {
    for (const t of ['usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts', 'screen_time_days', 'usage_category_days', 'child_profiles', 'family_rules']) {
      await expect(withScope(fam.orgId, () => tableCsv(env.deps.pool, t, 'organization_id = $1', [fam.orgId])), t).rejects.toThrow(/family_table_export_refused/);
    }
  });

  it('refuses any table with a child_id, including one added later; still exports Track tables', async () => {
    await owner.query(`CREATE TABLE later_family_table (organization_id uuid NOT NULL, child_id uuid NOT NULL)`);
    try {
      await expect(withScope(fam.orgId, () => tableCsv(env.deps.pool, 'later_family_table', 'organization_id = $1', [fam.orgId]))).rejects.toThrow(/family_table_export_refused/);
    } finally {
      await owner.query('DROP TABLE later_family_table');
    }
    const teams = await withScope(fam.orgId, () => tableCsv(env.deps.pool, 'teams', 'organization_id = $1', [fam.orgId]));
    expect(teams.rows).toBe(0);
  });
});
