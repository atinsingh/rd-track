import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { E1_METRICS, runOpsGauges } from '../src/lib/ops-metrics';
import { metrics } from '../src/lib/metrics';
import { runApplyPending } from '../src/modules/family/downgrade';
import { runTimezoneChanges } from '../src/modules/family/timezone';
import { runPrivacyCheck } from '../src/modules/privacy/weekly-check';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * Batch 2b gate, code counsel CCc-10 (in this lane's area):
 * - `profile.apply_pending` and `family.timezone_change` work family by family with per-family
 *   isolation: one family that throws (a trigger refusal, a lock timeout) is counted
 *   (`jobs_family_failures_total{kind}`) and logged with its organization id and error code, and
 *   every other family is still done;
 * - the Sev-1 privacy check alarms when it has not run: the job records its last success
 *   (`privacy_check_last_success_timestamp`), `ops.gauges` turns it into an age every 5 minutes
 *   (`privacy_check_age_seconds`), alarmed at Sev-1 above 8 days with missing data breaching.
 */
const REPO = resolve(__dirname, '../../..');
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let owner: pg.Client;
let a: FamilyFixture;
let b: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Sam', birthYear: 2011, birthMonth: 3 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2011, birthMonth: 3 }] });
});
afterAll(async () => {
  await owner.end();
  await env.close();
});
afterEach(async () => {
  await owner.query(`DROP TRIGGER IF EXISTS test_poison ON child_profiles`);
  await owner.query(`DROP FUNCTION IF EXISTS test_poison()`);
});

/** Makes every update of one family's child profiles throw (a poison family). */
async function poison(orgId: string) {
  await owner.query(`CREATE FUNCTION test_poison() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id = '${orgId}' THEN RAISE EXCEPTION 'poisoned' USING ERRCODE = 'P0042'; END IF; RETURN NEW; END $$`);
  await owner.query(`CREATE TRIGGER test_poison BEFORE UPDATE ON child_profiles FOR EACH ROW EXECUTE FUNCTION test_poison()`);
}
async function captureLogs<T>(fn: () => Promise<T>): Promise<{ out: T; lines: string[] }> {
  const lines: string[] = [];
  const orig = console.log;
  const origErr = console.error;
  console.log = (...x: unknown[]) => void lines.push(x.map(String).join(' '));
  console.error = (...x: unknown[]) => void lines.push(x.map(String).join(' '));
  try {
    return { out: await fn(), lines };
  } finally {
    console.log = orig;
    console.error = origErr;
  }
}

describe('CCc-10 one bad family does not stall the others', () => {
  it('profile.apply_pending: the poisoned family is counted and logged by id; the other family’s change applies', async () => {
    for (const f of [a, b]) {
      await owner.query(
        `INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_by, requested_at, delivered_at, effective_at) VALUES ($1, $2, '{"birth_year": 2014}', $3, $4, $4, $5)`,
        [f.orgId, f.children[0]!.id, f.parents[0]!.id, new Date(NOW - 10 * DAY).toISOString(), new Date(NOW - 3 * DAY).toISOString()],
      );
    }
    // The poisoned family is whichever runs first (ids are ordered), so the other is after it.
    const first = [a, b].sort((x, y) => (x.orgId < y.orgId ? -1 : 1))[0]!;
    const second = first === a ? b : a;
    await poison(first.orgId);
    const before = metrics.get('jobs_family_failures_total', { kind: 'profile.apply_pending' });
    const { out, lines } = await captureLogs(() => runApplyPending(env.worker));
    expect(out).toBe(1);
    expect(metrics.get('jobs_family_failures_total', { kind: 'profile.apply_pending' })).toBe(before + 1);
    expect((await owner.query(`SELECT birth_year FROM child_profiles WHERE user_id = $1`, [second.children[0]!.id])).rows[0].birth_year).toBe(2014);
    expect((await owner.query(`SELECT applied_at FROM pending_profile_changes WHERE child_id = $1`, [first.children[0]!.id])).rows[0].applied_at).toBeNull();
    const log = lines.find((l) => l.includes('job.family_failed'));
    expect(log).toBeDefined();
    expect(JSON.parse(log!)).toMatchObject({ msg: 'job.family_failed', job: 'profile.apply_pending', organization_id: first.orgId, code: 'P0042' });
    expect(log).not.toMatch(/Sam|Bo\b|poisoned/);
  });

  it('family.timezone_change: the same', async () => {
    for (const f of [a, b]) {
      await owner.query(`UPDATE child_profiles SET timezone_pending = 'Europe/Paris', timezone_effective_at = $2 WHERE user_id = $1`, [f.children[0]!.id, new Date(NOW - 60_000).toISOString()]);
    }
    const first = [a, b].sort((x, y) => (x.orgId < y.orgId ? -1 : 1))[0]!;
    const second = first === a ? b : a;
    await poison(first.orgId);
    const before = metrics.get('jobs_family_failures_total', { kind: 'family.timezone_change' });
    const { lines } = await captureLogs(() => runTimezoneChanges(env.deps));
    expect(metrics.get('jobs_family_failures_total', { kind: 'family.timezone_change' })).toBe(before + 1);
    expect((await owner.query(`SELECT timezone FROM users WHERE id = $1`, [second.children[0]!.id])).rows[0].timezone).toBe('Europe/Paris');
    expect(lines.some((l) => l.includes('"job":"family.timezone_change"') && l.includes(first.orgId))).toBe(true);
  });

  it('jobs_family_failures_total is an E1 metric with its alarm and runbook', () => {
    expect(E1_METRICS.map((m) => m.name)).toContain('jobs_family_failures_total');
    const tf = readFileSync(resolve(REPO, 'infra/terraform/modules/monitoring/app-metrics.tf'), 'utf8');
    for (const kind of ['profile.apply_pending', 'family.timezone_change']) {
      const line = tf.split('\n').find((l) => /metric\s*=\s*"jobs_family_failures_total"/.test(l) && l.includes(`dim_value = "${kind}"`));
      expect(line, kind).toBeDefined();
      expect(line).toMatch(/runbook\s*=\s*"jobs\.md"/);
    }
    const runbook = readFileSync(resolve(REPO, 'docs/runbooks/jobs.md'), 'utf8');
    for (const s of ['profile.apply_pending', 'family.timezone_change', 'privacy.weekly_check', 'jobs_family_failures_total']) expect(runbook).toContain(s);
  });
});

describe('CCc-10 the Sev-1 privacy check alarms when it has not run', () => {
  it('a run records its last success; ops.gauges reports the age from the last completed run', async () => {
    await runPrivacyCheck(env.deps);
    expect(metrics.gaugeValue('privacy_check_last_success_timestamp')).toBe(NOW / 1000);
    // The queue's record of the last completed run, 3 days ago.
    await owner.query(`INSERT INTO jobs (kind, payload, status, completed_at) VALUES ('privacy.weekly_check', '{}', 'done', $1)`, [new Date(NOW - 3 * DAY).toISOString()]);
    await runOpsGauges(env.deps);
    expect(metrics.gaugeValue('privacy_check_age_seconds')).toBe(3 * 86_400);
  });

  it('never run: the age is reported as very large (breaching)', async () => {
    await owner.query(`DELETE FROM jobs WHERE kind = 'privacy.weekly_check'`);
    await runOpsGauges(env.deps);
    expect(metrics.gaugeValue('privacy_check_age_seconds')).toBeGreaterThan(8 * 86_400);
  });

  it('the alarm: Sev-1 above 8 days, missing data breaching, runbook privacy-invariants.md', () => {
    // The alarm is on the age (a weekly gauge can't be alarmed for 8 days of silence); the timestamp is the dashboard's.
    expect(E1_METRICS.map((m) => m.name)).toContain('privacy_check_age_seconds');
    const tf = readFileSync(resolve(REPO, 'infra/terraform/modules/monitoring/app-metrics.tf'), 'utf8');
    const line = tf.split('\n').find((l) => /metric\s*=\s*"privacy_check_age_seconds"/.test(l));
    expect(line).toBeDefined();
    expect(line).toMatch(/severity\s*=\s*"sev1"/);
    expect(line).toMatch(/comparison\s*=\s*"GreaterThanThreshold", threshold = 691200/);
    expect(line).toMatch(/missing\s*=\s*"breaching"/);
    expect(line).toMatch(/runbook\s*=\s*"privacy-invariants\.md"/);
    expect(existsSync(resolve(REPO, 'docs/runbooks/privacy-invariants.md'))).toBe(true);
    expect(readFileSync(resolve(REPO, 'docs/runbooks/privacy-invariants.md'), 'utf8')).toContain('privacy_check_age_seconds');
  });
});
