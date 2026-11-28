import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { metrics } from '../src/lib/metrics';
import { MORENO_USAGE, assertSeedPrivacy, enableSeedTitleRegions, seedFamilies, type SeededFamilies } from '../src/seed/families';
import { login, testEnv, type TestEnv, TEST_DB } from './helpers';

/**
 * OK-119: seed data v1 — the Moreno family (and a smaller second family), with 7 days of usage
 * posted through `POST /v1/device/usage`, under the same privacy rules as production.
 */

let env: TestEnv;
let seeded: SeededFamilies;
let droppedBefore: number;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  droppedBefore = metrics.get('ingest_dropped_total', { reason: 'protected' }) + metrics.get('ingest_dropped_total', { reason: 'tier' });
  // CR2c-3: titles show where Maya's region's flag is on too (the owner sets it, as seed.ts does).
  await enableSeedTitleRegions(TEST_DB);
  seeded = await seedFamilies(env.deps, env.app);
});

const q = (sql: string, args: unknown[] = []) => env.sys.query(sql, args).then((r) => r.rows);
const USAGE = ['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts'];

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of [...USAGE, 'organizations', 'users', 'child_profiles', 'devices', 'family_consent_records', 'family_rules']) out[t] = (await q(`SELECT count(*)::int AS n FROM ${t}`))[0].n;
  return out;
}

describe('OK-119 AC1 the Moreno family', () => {
  it('has Ana and Marc, Maya (12, CA-QC, French), Leo (9, CA) and Sam (15, CA, teen), a seeded consent and two computers', async () => {
    const m = seeded.morenos;
    expect((await q(`SELECT name, kind FROM organizations WHERE id = $1`, [m.orgId]))[0]).toEqual({ name: 'The Morenos', kind: 'family' });
    expect((await q(`SELECT display_name FROM users WHERE organization_id = $1 AND org_role = 'org_admin' ORDER BY display_name`, [m.orgId])).map((r) => r.display_name)).toEqual([
      'Ana Moreno',
      'Marc Moreno',
    ]);
    const ana = await login(env.app, m.parents.ana.email, m.parents.ana.password);
    const kids = (await ana.get('/v1/family/children')).body.items as { display_name: string; age: number; jurisdiction: string; teen: boolean }[];
    expect(kids.map((k) => [k.display_name, k.age, k.jurisdiction, k.teen]).sort()).toEqual([
      ['Leo', 9, 'CA', false],
      ['Maya', 12, 'CA-QC', false],
      ['Sam', 15, 'CA', true],
    ]);
    // CR1b-9 (OK-114 AC1): in the order they were added, Maya, Leo, Sam, wherever they are listed.
    expect(kids.map((k) => k.display_name)).toEqual(['Maya', 'Leo', 'Sam']);
    expect((await ana.get('/v1/family')).body.children.map((c: { display_name: string }) => c.display_name)).toEqual(['Maya', 'Leo', 'Sam']);
    expect((await ana.get('/v1/family/today')).body.children.map((c: { display_name: string }) => c.display_name)).toEqual(['Maya', 'Leo', 'Sam']);
    expect((await q(`SELECT locale FROM users WHERE id = $1`, [m.children.maya]))[0].locale).toBe('fr-CA');
    expect(await q(`SELECT method, status FROM family_consent_records WHERE organization_id = $1`, [m.orgId])).toEqual([{ method: 'seeded', status: 'verified' }]);
    const devices = await q(`SELECT u.display_name AS child, d.name, d.os FROM devices d JOIN users u ON u.id = d.user_id WHERE d.organization_id = $1 ORDER BY u.display_name`, [m.orgId]);
    expect(devices).toEqual([
      { child: 'Maya', name: 'Maya’s MacBook', os: 'macos' },
      { child: 'Sam', name: 'Sam’s Windows laptop', os: 'windows' },
    ]);
  });

  // OK-164: the Removal protection screen shows a parent code for each seeded computer, so
  // each has a removal secret (OK-163a `issueRemovalSecret`) and the configured default.
  it('each seeded computer has a removal secret (version 1) and protection at the configured default', async () => {
    const rows = await q(`SELECT removal_secret_enc IS NOT NULL AS secret, removal_secret_version AS v, removal_protection AS p FROM devices WHERE organization_id = ANY($1)`, [
      [seeded.morenos.orgId, seeded.lees.orgId],
    ]);
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toEqual({ secret: true, v: 1, p: env.deps.config.removalProtectionDefault });
  });

  it('posted 7 days of usage for each computer through the ingestion route', async () => {
    for (const child of [seeded.morenos.children.maya, seeded.morenos.children.sam]) {
      expect((await q(`SELECT count(DISTINCT local_date)::int AS n FROM screen_time_days WHERE child_id = $1`, [child]))[0].n).toBe(7);
    }
    // The route filtered what the seed posted (raw SQL would have hit the database guard instead).
    const dropped = metrics.get('ingest_dropped_total', { reason: 'protected' }) + metrics.get('ingest_dropped_total', { reason: 'tier' });
    expect(dropped).toBeGreaterThan(droppedBefore);
    expect((await q(`SELECT count(*)::int AS n FROM usage_app_days WHERE child_id = $1`, [seeded.morenos.children.maya]))[0].n).toBeGreaterThan(0);
  });
});

describe('OK-119 AC2 privacy holds through the seed', () => {
  it('posts Sam’s apps, a kidshelpphone.ca visit and a sexual-health site visit for Maya…', () => {
    expect(MORENO_USAGE.sam.some((d) => (d.apps?.length ?? 0) > 0)).toBe(true);
    const mayaSites = MORENO_USAGE.maya.flatMap((d) => (d.sites ?? []).map((s) => s.domain));
    expect(mayaSites).toContain('kidshelpphone.ca');
    expect(mayaSites).toContain('sexandu.ca');
  });

  it('…and stores 0 detail rows for Sam and 0 protected rows', async () => {
    for (const t of ['usage_app_days', 'activity_sites', 'video_views']) expect((await q(`SELECT count(*)::int AS n FROM ${t} WHERE child_id = $1`, [seeded.morenos.children.sam]))[0].n, t).toBe(0);
    expect((await q(`SELECT count(*)::int AS n FROM blocked_attempts WHERE child_id = $1 AND target <> '*'`, [seeded.morenos.children.sam]))[0].n).toBe(0);
    expect((await q(`SELECT count(*)::int AS n FROM activity_sites WHERE domain ~ '(kidshelpphone|sexandu|youthline|thetrevorproject)'`))[0].n).toBe(0);
    expect((await q(`SELECT count(*)::int AS n FROM blocked_attempts WHERE target ~ '(kidshelpphone|sexandu)'`))[0].n).toBe(0);
  });

  it('CR1-11: the end-of-seed check covers both families and protected app ids', async () => {
    const pg = (await import('pg')).default;
    const c = new pg.Client({ connectionString: (await import('./helpers')).TEST_DB });
    await c.connect();
    const lees = seeded.lees;
    const ada = Object.values(lees.children)[0]!;
    const dev = (await q(`SELECT id FROM devices WHERE user_id = $1`, [ada]))[0].id;
    try {
      await c.query(`INSERT INTO protected_resources (jurisdiction, app_id, name_en, name_fr, kind, reviewed_at) VALUES ('ZZ', 'org.example.helpline', 'Help', 'Aide', 'crisis', '2026-10-15')`);
      for (const t of ['usage_app_days', 'blocked_attempts']) await c.query(`ALTER TABLE ${t} DISABLE TRIGGER family_detail_guard`);
      await c.query(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, '2026-10-20', 'app', 'org.example.helpline', 1)`, [lees.orgId, ada, dev]);
      await expect(assertSeedPrivacy(env.deps, seeded)).rejects.toThrow(/protected/);
      await c.query(`DELETE FROM blocked_attempts WHERE target = 'org.example.helpline'`);
      await c.query(`INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, '2026-10-20', 'org.example.helpline', 'Help', 'other', 1)`, [lees.orgId, ada, dev]);
      await expect(assertSeedPrivacy(env.deps, seeded)).rejects.toThrow(/protected/);
    } finally {
      await c.query(`DELETE FROM usage_app_days WHERE app_id = 'org.example.helpline'`);
      await c.query(`DELETE FROM blocked_attempts WHERE target = 'org.example.helpline'`);
      for (const t of ['usage_app_days', 'blocked_attempts']) await c.query(`ALTER TABLE ${t} ENABLE TRIGGER family_detail_guard`);
      await c.query(`DELETE FROM protected_resources WHERE app_id = 'org.example.helpline'`);
      await c.end();
    }
  });

  it('the seed’s own end-of-seed assertions fail on a planted detail row for Sam', async () => {
    await expect(assertSeedPrivacy(env.deps, seeded)).resolves.toBeUndefined();
    const owner = (await import('pg')).default;
    const c = new owner.Client({ connectionString: (await import('./helpers')).TEST_DB });
    await c.connect();
    try {
      await c.query('ALTER TABLE usage_app_days DISABLE TRIGGER family_detail_guard');
      const dev = (await q(`SELECT id FROM devices WHERE user_id = $1`, [seeded.morenos.children.sam]))[0].id;
      await c.query(`INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, '2026-10-20', 'planted', 'Planted', 'games', 1)`, [
        seeded.morenos.orgId,
        seeded.morenos.children.sam,
        dev,
      ]);
      await expect(assertSeedPrivacy(env.deps, seeded)).rejects.toThrow(/Sam/);
    } finally {
      await c.query(`DELETE FROM usage_app_days WHERE app_id = 'planted'`);
      await c.query('ALTER TABLE usage_app_days ENABLE TRIGGER family_detail_guard');
      await c.end();
    }
  });
});

describe('OK-119 AC3 a second, smaller family', () => {
  it('exists with its own child, computer and usage, and is invisible to the Morenos', async () => {
    const lees = seeded.lees;
    expect((await q(`SELECT name FROM organizations WHERE id = $1`, [lees.orgId]))[0].name).toBe('The Lees');
    expect((await q(`SELECT count(*)::int AS n FROM screen_time_days WHERE organization_id = $1`, [lees.orgId]))[0].n).toBeGreaterThan(0);
    const ana = await login(env.app, seeded.morenos.parents.ana.email, seeded.morenos.parents.ana.password);
    expect((await ana.get(`/v1/family/children/${lees.children.ada}`)).status).toBe(404);
  });
});

describe('OK-119 AC4 idempotent', () => {
  it('a second run leaves the same row counts', async () => {
    const before = await counts();
    const again = await seedFamilies(env.deps, env.app);
    expect(await counts()).toEqual(before);
    expect(again.morenos.orgId).toBe(seeded.morenos.orgId);
    expect(again.morenos.children).toEqual(seeded.morenos.children);
    // The removal secret is issued once, not rotated by a second run.
    const versions = await q(`SELECT removal_secret_version AS v FROM devices WHERE organization_id = $1`, [seeded.morenos.orgId]);
    expect(versions.map((r: { v: number }) => r.v)).toEqual([1, 1]);
  });
});
