import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withTx } from '../src/db/pool';
import { withSystemScope } from '../src/db/tenant-scope';
import { isSystemJob } from '../src/jobs/system-jobs';
import { emfDocuments, metrics } from '../src/lib/metrics';
import { purgeOrganization } from '../src/modules/lifecycle/service';
import { FAMILY_RETENTION, runRetention } from '../src/modules/retention/service';
import { KEEP_LIST } from '../src/db/family-table-lint';
import { connectChildDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-148: retention for the new family tables (FR-8, NFR-3, ADR-0007; architecture §4.4). The
 * `retention.run` system job deletes, per family in `withScope(org)`: usage, sites, titles,
 * categories, blocked attempts and bonuses older than 30 days; requests (with notes), alerts,
 * notifications, `view_log` and finished pending changes older than 90 days; superseded limit
 * history after 8 days; tombstones after 90 days; keep-list rows only 3 years after the account
 * closed. `rd_audit_purge()` deletes audit rows older than a year and logs its own row.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let owner: pg.Client;
let a: FamilyFixture;
let b: FamilyFixture;
let maya: EnrolledDevice;
let bo: EnrolledDevice;
const dateAgo = (n: number) => new Date(NOW - n * DAY).toISOString().slice(0, 10);
const ago = (n: number) => new Date(NOW - n * DAY).toISOString();
// rd_audit_purge() uses the database's own now(), not the test clock, so its probe rows are
// dated from the wall clock (a fixed NOW made the 335-day row cross a year as real time passed).
const WALL = Date.now();
const wallAgo = (n: number) => new Date(WALL - n * DAY).toISOString();

/** Rows at N−1 and N+1 days for a family's child: the first stays, the second goes. */
async function seed(orgId: string, child: string, dev: string, detail: boolean) {
  const q = (sql: string, args: unknown[] = []) => env.sys.query(sql, [orgId, child, dev, ...args]);
  for (const [d, keep] of [
    [dateAgo(29), 'keep'],
    [dateAgo(31), 'old'],
  ] as const) {
    await q(`INSERT INTO screen_time_days (organization_id, child_id, device_id, local_date, minutes) VALUES ($1, $2, $3, $4, 90)`, [d]);
    await q(`INSERT INTO usage_category_days (organization_id, child_id, device_id, local_date, category, minutes) VALUES ($1, $2, $3, $4, 'games', 40)`, [d]);
    await q(`INSERT INTO blocked_attempts (organization_id, child_id, device_id, local_date, kind, target, count) VALUES ($1, $2, $3, $4, 'site', '*', 2)`, [d]);
    await q(`INSERT INTO daily_bonuses (organization_id, child_id, local_date, minutes, source, updated_at) VALUES ($1, $2, $4, 15, 'request', now()) RETURNING $3::uuid`, [d]);
    if (detail) {
      await q(`INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, $4, 'com.mojang.minecraft', 'Minecraft', 'games', 40)`, [d]);
      await q(`INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, $4, 'coolmath.example', 'games', 10, 3)`, [d]);
      await q(`INSERT INTO video_views (organization_id, child_id, device_id, local_date, title, category, minutes, started_at) VALUES ($1, $2, $3, $4, 'Redstone door ${keep}', 'video', 14, now())`, [d]);
    }
  }
  for (const [n, keep] of [
    [89, 'keep'],
    [91, 'old'],
  ] as const) {
    await q(
      `INSERT INTO time_requests (organization_id, child_id, device_id, kind, minutes, note, status, local_date, created_at, expires_at) VALUES ($1, $2, $3, 'more_time', 15, 'please let me finish', 'expired', $4::date, $5, $5::timestamptz + interval '1 hour')`,
      [dateAgo(n), ago(n)],
    );
    await q(`INSERT INTO family_alerts (organization_id, child_id, device_id, kind, tier_at_write, dedupe_key, created_at) VALUES ($1, $2, $3, 'extension_off', 'detail', $4, $5)`, [`r-${child}-${keep}`, ago(n)]);
    await q(`INSERT INTO view_log (organization_id, child_id, surface, first_at) VALUES ($1, $2, 'day', $4) RETURNING $3::uuid`, [ago(n)]);
    await q(
      `INSERT INTO notifications (organization_id, user_id, kind, category, title, body, link, email_template, ref_type, ref_id, created_at)
       SELECT $1, (SELECT id FROM users WHERE organization_id = $1 AND org_role = 'org_admin' LIMIT 1), 'request', 'approvals', 'notify.family.new_request.title', 'notify.family.new_request.body', '/family', 'new_request', 'child', $2::uuid, $4
       WHERE $3::uuid IS NOT NULL`,
      [ago(n)],
    );
    await q(`INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_at, cancelled_at) VALUES ($1, $2, '{"birth_year": 2014}', $4, $4) RETURNING $3::uuid`, [ago(n)]);
  }
  // Limit history: superseded revisions go after 8 days; the latest stays whatever its age.
  for (const [rev, n] of [
    [1, 10],
    [2, 9],
    [3, 1],
  ] as const) {
    await q(`INSERT INTO rules_limit_history (organization_id, child_id, revision, app_limits, daily_budget, created_at) VALUES ($1, $2, $4, '[]', '{}', $5) RETURNING $3::uuid`, [rev, ago(n)]);
  }
}

const count = async (table: string, where: string, args: unknown[]) => (await env.sys.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, args)).rows[0].n as number;
const gauge = (name: string) =>
  emfDocuments({ namespace: 'Openkin/API', at: env.clock.now() })
    .filter((d) => name in d)
    .map((d) => d[name]);

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  a = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [{ name: 'Maya', birthYear: 2016, birthMonth: 5 }],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  bo = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
  await seed(a.orgId, maya.childId, maya.id, true);
  await seed(b.orgId, bo.childId, bo.id, true);
  // A child with one old limit-history row: it is the latest, so it stays.
  await env.sys.query(`DELETE FROM rules_limit_history WHERE child_id = $1 AND revision < 3`, [bo.childId]);
  await env.sys.query(`UPDATE rules_limit_history SET created_at = $2 WHERE child_id = $1`, [bo.childId, ago(20)]);
  // Tombstones (global, rd_system only).
  for (const n of [89, 91]) await owner.query(`INSERT INTO child_tombstones (install_fingerprint_hmac, tier, deleted_at) VALUES ($1, 'category', $2)`, [String(n).repeat(32).slice(0, 64), ago(n)]);
  // Audit rows 11 and 13 months old.
  for (const n of [335, 395]) await env.sys.query(`INSERT INTO audit_logs (organization_id, actor_type, action, result, created_at) VALUES ($1, 'system', 'retention.probe', 'success', $2)`, [a.orgId, wallAgo(n)]);
  // Which scope each family delete ran in: a probe on view_log.
  await owner.query(`CREATE TABLE retention_probe (scope text, organization_id uuid)`);
  await owner.query(`GRANT INSERT, SELECT ON retention_probe TO rd_app, rd_system`);
  await owner.query(`CREATE FUNCTION retention_probe() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN INSERT INTO retention_probe VALUES (current_setting('rd.org_id', true), OLD.organization_id); RETURN OLD; END $$`);
  await owner.query(`CREATE TRIGGER retention_probe BEFORE DELETE ON view_log FOR EACH ROW EXECUTE FUNCTION retention_probe()`);
});
afterAll(async () => {
  await owner.end();
  await env.close();
});

describe('OK-148 AC3, AC4 a failure, then a rerun', () => {
  it('a family whose delete fails is left as it was; the others are done; the job fails and has no success time', async () => {
    await owner.query(`CREATE FUNCTION retention_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF OLD.organization_id = '${b.orgId}' THEN RAISE EXCEPTION 'probe failure'; END IF; RETURN OLD; END $$`);
    await owner.query(`CREATE TRIGGER retention_fail BEFORE DELETE ON family_alerts FOR EACH ROW EXECUTE FUNCTION retention_fail()`);
    metrics.gauge('retention_last_success_timestamp', 0);
    await expect(runRetention(env.deps)).rejects.toThrow(/retention failed for 1 family/);
    expect(await count('screen_time_days', 'child_id = $1 AND local_date = $2', [maya.childId, dateAgo(31)])).toBe(0);
    // One transaction per family: none of Bo's rows went.
    expect(await count('screen_time_days', 'child_id = $1 AND local_date = $2', [bo.childId, dateAgo(31)])).toBe(1);
    expect(await count('family_alerts', 'child_id = $1', [bo.childId])).toBe(2);
    expect(gauge('retention_last_success_timestamp')).toEqual([0]);
    await owner.query(`DROP TRIGGER retention_fail ON family_alerts`);
  });

  it('the rerun finishes the failed family and records its success', async () => {
    const before = metrics.get('retention_rows_deleted_total', { table: 'screen_time_days' });
    await runRetention(env.deps);
    expect(await count('screen_time_days', 'child_id = $1 AND local_date = $2', [bo.childId, dateAgo(31)])).toBe(0);
    expect(metrics.get('retention_rows_deleted_total', { table: 'screen_time_days' })).toBe(before + 1);
    expect(gauge('retention_last_success_timestamp')).toEqual([NOW / 1000]);
  });

  it('a third run deletes nothing more', async () => {
    const counts = await runRetention(env.deps);
    for (const t of FAMILY_RETENTION.map((r) => r.table)) expect(counts[t], t).toBe(0);
  });

  it('it is the system job `retention.run`, and every family delete ran in that family’s own scope', async () => {
    expect(isSystemJob('retention.run')).toBe(true);
    const probes = (await owner.query(`SELECT DISTINCT scope, organization_id FROM retention_probe`)).rows;
    expect(probes.length).toBeGreaterThan(0);
    for (const p of probes) expect(p.scope).toBe(p.organization_id);
  });
});

describe('OK-148 AC1 each table, at N−1 and N+1 days', () => {
  it('30 days: usage, sites, titles, categories, blocked attempts and bonuses', async () => {
    for (const t of ['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts', 'daily_bonuses']) {
      for (const child of [maya.childId, bo.childId]) {
        expect(await count(t, 'child_id = $1 AND local_date = $2', [child, dateAgo(29)]), `${t} kept`).toBe(1);
        expect(await count(t, 'child_id = $1 AND local_date = $2', [child, dateAgo(31)]), `${t} deleted`).toBe(0);
      }
    }
  });

  it('90 days: requests with their notes, alerts, notifications, view_log, finished pending changes', async () => {
    const tables: [string, string][] = [
      ['time_requests', 'created_at'],
      ['family_alerts', 'created_at'],
      ['view_log', 'first_at'],
      ['pending_profile_changes', 'cancelled_at'],
    ];
    for (const [t, col] of tables) {
      for (const child of [maya.childId, bo.childId]) {
        expect(await count(t, `child_id = $1 AND ${col} = $2`, [child, ago(89)]), `${t} kept`).toBe(1);
        expect(await count(t, `child_id = $1 AND ${col} < $2`, [child, ago(90)]), `${t} deleted`).toBe(0);
      }
    }
    for (const org of [a.orgId, b.orgId]) {
      expect(await count('notifications', 'organization_id = $1 AND created_at = $2', [org, ago(89)])).toBe(1);
      expect(await count('notifications', 'organization_id = $1 AND created_at < $2', [org, ago(90)])).toBe(0);
    }
  });

  it('limit history: superseded revisions after 8 days; a child’s latest stays', async () => {
    expect((await env.sys.query(`SELECT revision FROM rules_limit_history WHERE child_id = $1 ORDER BY revision`, [maya.childId])).rows.map((r) => Number(r.revision))).toEqual([3]);
    expect(await count('rules_limit_history', 'child_id = $1', [bo.childId])).toBe(1);
  });

  it('tombstones after 90 days', async () => {
    expect((await owner.query(`SELECT deleted_at FROM child_tombstones ORDER BY deleted_at`)).rows.map((r) => new Date(r.deleted_at).toISOString())).toEqual([ago(89)]);
  });

  it('no log line names a domain, a title or a note; the audit row holds counts only', async () => {
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' '))));
    await env.sys.query(
      `INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, $4, 'zephyrine.example', 'games', 1, 1)`,
      [a.orgId, maya.childId, maya.id, dateAgo(40)],
    );
    await runRetention(env.deps);
    for (const s of spies) s.mockRestore();
    expect(lines.join('\n')).not.toMatch(/zephyrine|coolmath|Redstone|please let me/);
    const row = (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = 'retention.run' ORDER BY id DESC LIMIT 1`)).rows[0].metadata;
    for (const v of Object.values(row)) expect(typeof v === 'number' || typeof v === 'string').toBe(true);
    expect(JSON.stringify(row)).not.toMatch(/zephyrine|coolmath|Redstone|please/);
  });
});

describe('OK-148 AC2 the audit log after a year', () => {
  it('rd_audit_purge() deletes rows older than a year and logs its own row', async () => {
    await env.sys.query('SELECT rd_audit_purge()');
    const probes = (await env.sys.query(`SELECT created_at FROM audit_logs WHERE action = 'retention.probe'`)).rows;
    expect(probes.map((r) => new Date(r.created_at).toISOString())).toEqual([wallAgo(335)]);
    const purged = (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = 'audit.purged' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(purged.metadata.rows).toBeGreaterThanOrEqual(1);
  });
});

describe('OK-148 AC5 the keep-list', () => {
  it('kept after a child’s erasure; deleted only 3 years after the account closed', async () => {
    const make = async (name: string) => {
      const f = await makeFamily(env.deps, { name, parents: ['Kim'], consent: 'verified', children: [{ name: 'Kit', birthYear: 2015, birthMonth: 4 }] });
      const d = await connectChildDevice(env, f, f.children[0]!.id, { name: 'Kit laptop' });
      await env.sys.query(`INSERT INTO child_acknowledgements (organization_id, child_id, device_id, kind, version, acknowledged_at) VALUES ($1, $2, $3, 'downgrade', '2026-10', now())`, [
        f.orgId,
        f.children[0]!.id,
        d.id,
      ]);
      // The child is removed (OK-144a): the keep-list rows stay.
      const kim = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
      expect((await kim.req('DELETE', `/v1/family/children/${f.children[0]!.id}`, { confirm_name: 'Kit' })).status).toBe(204);
      return f;
    };
    const keepCount = async (orgId: string) => {
      let n = 0;
      for (const t of KEEP_LIST) n += await count(t, 'organization_id = $1', [orgId]);
      return n;
    };
    const closedLongAgo = await make('The Gone family');
    const closedRecently = await make('The Recent family');
    const open = await make('The Open family');
    await runRetention(env.deps);
    const kept = [await keepCount(closedLongAgo.orgId), await keepCount(closedRecently.orgId), await keepCount(open.orgId)];
    for (const n of kept) expect(n).toBeGreaterThanOrEqual(3); // consent, device attestation, acknowledgement
    // Account closure (organizations.purge): 3 years and a day ago, and two years ago.
    for (const [f, at] of [
      [closedLongAgo, NOW - (3 * 365 + 2) * DAY],
      [closedRecently, NOW - 2 * 365 * DAY],
    ] as const) {
      env.clock.t = at;
      await withSystemScope('organizations.purge', () => withTx(env.deps.pool, (tx) => purgeOrganization(env.deps, tx, f.orgId)));
    }
    env.clock.t = NOW;
    expect(await keepCount(closedLongAgo.orgId)).toBe(kept[0]);
    await runRetention(env.deps);
    expect(await keepCount(closedLongAgo.orgId)).toBe(0);
    expect(await keepCount(closedRecently.orgId)).toBe(kept[1]);
    expect(await keepCount(open.orgId)).toBe(kept[2]);
  });
});
