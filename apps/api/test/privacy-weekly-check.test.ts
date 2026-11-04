import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_JOBS } from '../src/jobs/system-jobs';
import { SYSTEM_SCOPE_REASONS } from '../src/db/system-scope-registry';
import { E1_METRICS } from '../src/lib/ops-metrics';
import { metrics } from '../src/lib/metrics';
import { runPrivacyCheck } from '../src/modules/privacy/weekly-check';
import { makeFamily, enrollDevice, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-152: the weekly privacy check (NFR-2, G-5, FR-5, FR-77; ADR-0006). The system job
 * `privacy.weekly_check` counts, across every family under `withSystemScope`: detail rows of
 * category-tier children (detail newer than 24 h tolerated only for a child who switched in the
 * last 24 h), alert data with `app`/`domain`/`minutes`/`browser` for a category-tier child,
 * family notifications whose title or body is text rather than a catalogue key, and protected
 * rows for any child. It emits `privacy_check_violations`, alarmed at Sev-1.
 */
const REPO = resolve(__dirname, '../../..');
const NOW = Date.parse('2026-11-02T20:00:00Z'); // Monday 2 Nov, 15:00 in Toronto
let env: TestEnv;
let owner: pg.Client;
let a: FamilyFixture;
let b: FamilyFixture;
let samDev: EnrolledDevice;
let mayaDev: EnrolledDevice;
let boDev: EnrolledDevice;
let zoeDev: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  a = await makeFamily(env.deps, {
    name: 'The Alpha family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2011, birthMonth: 3 },
      { name: 'Maya', birthYear: 2016, birthMonth: 5 },
    ],
  });
  // Zoe turns 13 on 1 Nov (her boundary in Toronto): at NOW she switched about 39 hours ago.
  b = await makeFamily(env.deps, {
    name: 'The Beta family',
    parents: ['Ben'],
    consent: 'verified',
    children: [
      { name: 'Bo', birthYear: 2010, birthMonth: 1 },
      { name: 'Zoe', birthYear: 2013, birthMonth: 11 },
    ],
  });
  samDev = await enrollDevice(env.deps, a.children[0]!);
  mayaDev = await enrollDevice(env.deps, a.children[1]!);
  boDev = await enrollDevice(env.deps, b.children[0]!);
  zoeDev = await enrollDevice(env.deps, b.children[1]!);
});
afterAll(async () => {
  await owner.end();
  await env.close();
});
beforeEach(async () => {
  env.clock.t = NOW;
  for (const t of ['usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts', 'family_alerts', 'notifications']) await owner.query(`DELETE FROM ${t}`);
});

/** Writes a row as a buggy writer would: the database guards are off for the insert. */
async function plant(table: string, sql: string, args: unknown[]) {
  await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
  try {
    await owner.query(sql, args);
  } finally {
    await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
  }
}
const appRow = (orgId: string, childId: string, deviceId: string, date: string) =>
  plant('usage_app_days', `INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, $4, 'com.discord', 'Discord', 'communication', 20)`, [
    orgId,
    childId,
    deviceId,
    date,
  ]);

describe('OK-152 AC1 what it counts', () => {
  it('a clean database: 0 violations, and the gauge says so', async () => {
    const r = await runPrivacyCheck(env.deps);
    expect(r).toEqual({ violations: 0, detail_rows: 0, alert_keys: 0, notification_text: 0, protected_rows: 0 });
    expect(metrics.gaugeValue('privacy_check_violations')).toBe(0);
  });

  it('detail rows of a teen, in either family; an under-13’s detail is no violation', async () => {
    await appRow(a.orgId, a.children[0]!.id, samDev.id, '2026-11-01');
    await appRow(b.orgId, b.children[0]!.id, boDev.id, '2026-10-30');
    await appRow(a.orgId, a.children[1]!.id, mayaDev.id, '2026-11-01');
    const r = await runPrivacyCheck(env.deps);
    expect(r).toMatchObject({ violations: 2, detail_rows: 2 });
    expect(metrics.gaugeValue('privacy_check_violations')).toBe(2);
  });

  it('detail newer than 24 h is tolerated for a child who switched in the last 24 h, and only for them', async () => {
    // Zoe's boundary is 1 Nov: at 1 Nov 03:00 in Toronto (07:00Z) she switched 3 hours ago.
    env.clock.t = Date.parse('2026-11-01T07:00:00Z');
    await appRow(b.orgId, b.children[1]!.id, zoeDev.id, '2026-11-01');
    expect((await runPrivacyCheck(env.deps)).detail_rows).toBe(0);
    // Two days later it is a violation.
    env.clock.t = Date.parse('2026-11-03T07:00:00Z');
    expect((await runPrivacyCheck(env.deps)).detail_rows).toBe(1);
  });

  it('alert data naming an app, a domain, minutes or a browser for a category-tier child (written after the switch)', async () => {
    await owner.query(
      `INSERT INTO family_alerts (organization_id, child_id, kind, data, tier_at_write, dedupe_key, created_at) VALUES
       ($1, $2, 'limit_reached', '{"rule_kind":"app_limit","app":"com.discord","minutes":60}', 'detail', 'k1', $4),
       ($1, $2, 'limit_reached', '{"rule_kind":"app_limit","category":"games"}', 'category', 'k2:app_limit:games', $4),
       ($1, $3, 'extension_off', '{"browser":"edge"}', 'detail', 'k3', $4)`,
      [a.orgId, a.children[0]!.id, a.children[1]!.id, new Date(NOW - 3_600_000).toISOString()],
    );
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 1, alert_keys: 1 });
  });

  it('family notifications with text instead of catalogue keys', async () => {
    // The database refuses such a row (family_notification_text): planted with the guard off.
    await plant(
      'notifications',
      `INSERT INTO notifications (organization_id, user_id, kind, category, title, body, in_app) VALUES
       ($1, $2, 'family.alert', 'devices', 'notify.family.needs_attention.title', 'notify.family.needs_attention.body', true),
       ($3, $4, 'family.alert', 'devices', 'Sam reached his Discord limit', 'notify.family.needs_attention.body', true)`,
      [a.orgId, a.parents[0]!.id, b.orgId, b.parents[0]!.id],
    );
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 1, notification_text: 1 });
  });

  it('protected rows for any child (an under-13 too)', async () => {
    await plant(
      'activity_sites',
      `INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, '2026-11-01', 'kidshelpphone.ca', 'other', 5, 1)`,
      [a.orgId, a.children[1]!.id, mayaDev.id],
    );
    const r = await runPrivacyCheck(env.deps);
    expect(r).toMatchObject({ violations: 1, protected_rows: 1 });
  });

  it('logs counts only: no id, name, domain or app', async () => {
    await appRow(a.orgId, a.children[0]!.id, samDev.id, '2026-11-01');
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...x: unknown[]) => void lines.push(x.map(String).join(' '));
    try {
      await runPrivacyCheck(env.deps);
    } finally {
      console.log = orig;
    }
    const all = lines.join('\n');
    for (const leak of [a.orgId, a.children[0]!.id, 'com.discord', 'Discord', 'Sam', 'Alpha']) expect(all).not.toContain(leak);
  });
});

describe('OK-152 AC2 a registered system job in the system scope', () => {
  it('is privacy.weekly_check, allowed only in its module', () => {
    expect(SYSTEM_JOBS['privacy.weekly_check']).toBeDefined();
    expect(SYSTEM_SCOPE_REASONS['privacy.weekly_check']!.files).toEqual(['modules/privacy/weekly-check.ts']);
  });

  it('runs from the queue as an org-less job, and is scheduled weekly', async () => {
    await appRow(a.orgId, a.children[0]!.id, samDev.id, '2026-11-01');
    await env.sys.query(`INSERT INTO jobs (kind, payload) VALUES ('privacy.weekly_check', '{}')`);
    await env.drain();
    expect(metrics.gaugeValue('privacy_check_violations')).toBe(1);
    const src = readFileSync(resolve(REPO, 'apps/api/src/jobs/runner.ts'), 'utf8');
    expect(src).toMatch(/\['privacy\.weekly_check', 7 \* 24 \* 3600_000\]/);
  });
});

describe('OK-152 AC3 the Sev-1 alarm', () => {
  it('privacy_check_violations is an E1 metric with a Terraform alarm at Sev-1 above 0, and its runbook names it', () => {
    expect(E1_METRICS.map((m) => m.name)).toContain('privacy_check_violations');
    const tf = readFileSync(resolve(REPO, 'infra/terraform/modules/monitoring/app-metrics.tf'), 'utf8');
    const line = tf.split('\n').find((l) => /metric\s*=\s*"privacy_check_violations"/.test(l));
    expect(line).toBeDefined();
    expect(line).toMatch(/severity\s*=\s*"sev1"/);
    expect(line).toMatch(/comparison\s*=\s*"GreaterThanThreshold", threshold = 0/);
    expect(line).toMatch(/runbook\s*=\s*"privacy-invariants\.md"/);
    expect(existsSync(resolve(REPO, 'docs/runbooks/privacy-invariants.md'))).toBe(true);
    expect(readFileSync(resolve(REPO, 'docs/runbooks/privacy-invariants.md'), 'utf8')).toContain('privacy_check_violations');
  });
});

/**
 * Batch 2b gate, code review 1 CR1c-2 (reproduced): a protected resource is protected for the
 * child's own jurisdiction chain (`jurisdiction_chain`), the rule ingestion and the database
 * guards (039, 045) use; the check counts it the same way, so a French child who opens a
 * Canadian help line raises no Sev-1.
 */
describe('CR1c-2 protected rows are counted in the child’s own jurisdiction chain', () => {
  let c: FamilyFixture;
  let louDev: EnrolledDevice;
  beforeAll(async () => {
    c = await makeFamily(env.deps, { name: 'The Gamma family', parents: ['Cy'], consent: 'verified', children: [{ name: 'Lou', birthYear: 2016, birthMonth: 4, jurisdiction: 'FR' }] });
    louDev = await enrollDevice(env.deps, c.children[0]!);
    await owner.query(
      `INSERT INTO protected_resources (jurisdiction, domain, name_en, name_fr, kind, reviewed_at) VALUES ('FR', 'filsantejeunes.example', 'Fil Santé Jeunes', 'Fil Santé Jeunes', 'crisis', now())
       ON CONFLICT DO NOTHING`,
    );
  });
  afterAll(() => owner.query(`DELETE FROM protected_resources WHERE domain = 'filsantejeunes.example'`));
  const site = (domain: string) =>
    plant(
      'activity_sites',
      `INSERT INTO activity_sites (organization_id, child_id, device_id, local_date, domain, category, minutes, visits) VALUES ($1, $2, $3, '2026-11-01', $4, 'other', 5, 1)`,
      [c.orgId, c.children[0]!.id, louDev.id, domain],
    );

  it('a French child on a Canadian help line: stored legitimately for FR, no violation', async () => {
    await site('kidshelpphone.ca');
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 0, protected_rows: 0 });
  });

  it('a French child on a French protected resource: a violation', async () => {
    await site('filsantejeunes.example');
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 1, protected_rows: 1 });
  });
});

/**
 * Batch 2b gate, code review 1 CR1c-5 (mutants P3, P4 survived): the check's two rules no test
 * pinned — a child held in the category tier by an open pending downgrade (OK-142a, the
 * tombstone hold of OK-110b) counts from the day the hold began; and an alert naming a browser
 * written soon after a switch counts (the alert-key window starts at the switch).
 */
describe('CR1c-5 the pending-downgrade hold and the alert-key window right after a switch', () => {
  afterAll(() => owner.query(`DELETE FROM pending_profile_changes`));

  it('Maya (under 13 by age) held by an open change requested 3 days ago: her detail row since then is a violation', async () => {
    await owner.query(`DELETE FROM pending_profile_changes`);
    await owner.query(
      `INSERT INTO pending_profile_changes (organization_id, child_id, changes, requested_by, requested_at) VALUES ($1, $2, '{"birth_year": 2016}', $3, $4)`,
      [a.orgId, a.children[1]!.id, a.parents[0]!.id, new Date(NOW - 3 * 86_400_000).toISOString()],
    );
    await appRow(a.orgId, a.children[1]!.id, mayaDev.id, '2026-11-01');
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 1, detail_rows: 1 });
    // Without the hold the same row is an under-13's detail: no violation.
    await owner.query(`UPDATE pending_profile_changes SET cancelled_at = now()`);
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 0 });
  });

  it('Zoe switched 39 h ago; an extension alert naming the browser 30 h ago (after the switch) is a violation', async () => {
    await owner.query(
      `INSERT INTO family_alerts (organization_id, child_id, kind, data, tier_at_write, dedupe_key, created_at) VALUES ($1, $2, 'extension_off', '{"browser":"chrome"}', 'detail', 'zoe-ext', $3)`,
      [b.orgId, b.children[1]!.id, new Date(NOW - 30 * 3_600_000).toISOString()],
    );
    expect(await runPrivacyCheck(env.deps)).toMatchObject({ violations: 1, alert_keys: 1 });
  });
});
