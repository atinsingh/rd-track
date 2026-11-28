import { ALERT_KINDS } from '@rd/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSeedCoverage, enableSeedTitleRegions, seedFamilies, type SeededFamilies } from '../src/seed/families';
import { login, testEnv, type TestEnv, TEST_DB } from './helpers';

/**
 * OK-147: seed data v2, every state for every screen (FR-48, FR-77, FR-82, FR-81, FR-5).
 * Additive to OK-119's Morenos and Lees: requests in every state, alerts of every R1 kind for
 * Maya, Leo and Sam, a computer on an admin account with an extension missing and last seen 2 h
 * ago, a pending downgrade for Sam, YouTube titles for Maya (dev only), who-looked rows, and a
 * family in each consent state. The seed asserts its own coverage and privacy at the end.
 */
let env: TestEnv;
let seeded: SeededFamilies;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  // CR2c-3: titles show where Maya's region's flag is on too (the owner sets it, as seed.ts does).
  await enableSeedTitleRegions(TEST_DB);
  seeded = await seedFamilies(env.deps, env.app);
});

const q = (sql: string, args: unknown[] = []) => env.sys.query(sql, args).then((r) => r.rows);

describe('OK-147 AC1 the states, through the real endpoints', () => {
  it('requests: open, approved and not-now (more time and unblock), and one expired', async () => {
    const m = seeded.morenos;
    const rows = await q(`SELECT u.display_name AS child, t.kind, t.status FROM time_requests t JOIN users u ON u.id = t.child_id WHERE t.organization_id = $1 ORDER BY t.created_at`, [m.orgId]);
    expect(rows).toEqual(
      expect.arrayContaining([
        { child: 'Sam', kind: 'unblock_site', status: 'approved' },
        { child: 'Maya', kind: 'more_time', status: 'not_now' },
        { child: 'Maya', kind: 'more_time', status: 'open' },
        { child: 'Sam', kind: 'more_time', status: 'expired' },
      ]),
    );
    const ana = await login(env.app, m.parents.ana.email, m.parents.ana.password);
    const list = (await ana.get('/v1/family/requests')).body.items as { status: string }[];
    expect(new Set(list.map((r) => r.status))).toEqual(new Set(['open', 'approved', 'not_now', 'expired']));
  });

  it('alerts of every R1 kind for Maya, Leo and Sam, a teen limit in category form', async () => {
    const m = seeded.morenos;
    for (const child of ['maya', 'leo', 'sam']) {
      const kinds = (await q(`SELECT DISTINCT kind FROM family_alerts WHERE child_id = $1`, [m.children[child]])).map((r) => r.kind).sort();
      // OK-163b: `removal_attempt` (a Batch 2b kind) is not seeded; the e2e alert lists count the seed as it was.
      const r1 = ALERT_KINDS.filter((k) => k !== 'removal_attempt');
      const expected = child === 'leo' ? r1.filter((k) => k !== 'request_outcome') : r1;
      expect(kinds, child).toEqual([...expected].sort());
    }
    const samLimit = await q(`SELECT data, tier_at_write FROM family_alerts WHERE child_id = $1 AND kind = 'limit_reached'`, [m.children.sam]);
    expect(samLimit).toEqual([{ data: { rule_kind: 'app_limit', category: 'communication' }, tier_at_write: 'category' }]);
  });

  it('a computer on an admin account, an extension missing, last seen 2 h ago', async () => {
    const d = (await q(`SELECT name, account_type, extension_state, last_seen_at FROM devices WHERE id = $1`, [seeded.others.okafors!.devices.kemi!.id]))[0];
    expect(d).toMatchObject({ name: 'Kemi’s family PC', account_type: 'admin', extension_state: { chrome: { state: 'installed_enabled', alive: true }, edge: { state: 'missing', alive: false } } });
    const ago = env.deps.now().getTime() - new Date(d.last_seen_at).getTime();
    expect(ago).toBeGreaterThan(110 * 60_000);
    expect(ago).toBeLessThan(130 * 60_000);
  });

  it('a pending downgrade for Sam (still a teen); YouTube titles for Maya only; who-looked rows', async () => {
    const m = seeded.morenos;
    expect(await q(`SELECT changes FROM pending_profile_changes WHERE child_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [m.children.sam])).toEqual([{ changes: { birth_year: 2014 } }]);
    const ana = await login(env.app, m.parents.ana.email, m.parents.ana.password);
    expect((await ana.get(`/v1/family/children/${m.children.sam}`)).body).toMatchObject({ teen: true, birth_year: 2011 });
    expect((await q(`SELECT count(*)::int AS n FROM video_views WHERE child_id = $1`, [m.children.maya]))[0].n).toBeGreaterThan(0);
    expect((await q(`SELECT youtube_titles FROM child_profiles WHERE user_id = $1`, [m.children.maya]))[0].youtube_titles).toBe(true);
    const views = await q(`SELECT DISTINCT u.display_name AS viewer, v.surface FROM view_log v JOIN users u ON u.id = v.viewer_id WHERE v.organization_id = $1 ORDER BY 1, 2`, [m.orgId]);
    expect(views.length).toBeGreaterThan(1);
  });
});

describe('OK-147 AC2 every page has data; no teen detail, no protected row', () => {
  it('the coverage check passes on the seed and fails when a state is missing', async () => {
    await expect(assertSeedCoverage(env.deps, seeded)).resolves.toBeUndefined();
    await env.sys.query(`UPDATE time_requests SET status = 'open' WHERE status = 'expired'`);
    await expect(assertSeedCoverage(env.deps, seeded)).rejects.toThrow(/expired/);
    await env.sys.query(`UPDATE time_requests SET status = 'expired' WHERE kind = 'more_time' AND child_id = $1`, [seeded.morenos.children.sam]);
  });
});

describe('OK-147 AC3 a family in each consent state', () => {
  it('none, pending, rejected and verified, each with a child to connect', async () => {
    const states: Record<string, string | null> = {};
    for (const [key, f] of Object.entries({ ...seeded.others, morenos: seeded.morenos })) {
      states[key] = (await q(`SELECT status FROM family_consent_records WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1`, [f.orgId]))[0]?.status ?? null;
      expect(Object.keys(f.children).length, key).toBeGreaterThan(0);
    }
    expect(Object.values(states).sort((a, b) => String(a).localeCompare(String(b)))).toEqual(expect.arrayContaining([null, 'pending', 'rejected', 'verified']));
    const garcias = seeded.others.garcias!;
    const parent = await login(env.app, 'luz@garcias.example', process.env.DEMO_PASSWORD ?? 'openkin-demo-2026');
    expect((await parent.get('/v1/family')).status).toBe(200);
    expect(garcias.orgId).toBeTruthy();
  });
});

describe('OK-147 idempotent', () => {
  it('a second run adds nothing', async () => {
    const count = async () => (await q(`SELECT (SELECT count(*) FROM time_requests) + (SELECT count(*) FROM family_alerts) + (SELECT count(*) FROM pending_profile_changes) + (SELECT count(*) FROM organizations) AS n`))[0].n;
    const before = await count();
    await seedFamilies(env.deps, env.app);
    expect(await count()).toBe(before);
  });
});
