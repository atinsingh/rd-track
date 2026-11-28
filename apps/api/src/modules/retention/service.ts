import { withScope, withSystemScope } from '../../db/tenant-scope';
import { KEEP_LIST } from '../../db/family-table-lint';
import type { Deps } from '../../context';
import { many, withTx } from '../../db/pool';
import { audit } from '../audit/service';
import { metrics } from '../../lib/metrics';
import { resolveFor } from '../policy/service';
import { deleteScreenshot } from '../screenshots/service';

/**
 * AUD-03: scheduled deletion — screenshots first, then activity/app metadata under
 * each employee's resolved retention, then operational data. Legal holds win.
 */
const LOCATION_DAYS = 30;

/** A system job (OK-101b registry): it enters the system scope itself, whoever calls it. */
export async function runRetention(deps: Deps): Promise<Record<string, number>> {
  return withSystemScope('retention.run', () => retention(deps));
}

async function retention(deps: Deps): Promise<Record<string, number>> {
  const { pool } = deps;
  const now = deps.now();
  const counts = { screenshots: 0, abandoned_uploads: 0, activity_buckets: 0, app_usage: 0, data_gaps: 0, session_locations: 0, ingest_events: 0, exports: 0 };

  // 1. Expired screenshots without a legal hold.
  for (;;) {
    const due = await many<{ id: string }>(
      pool,
      `SELECT s.id FROM screenshots s
       WHERE s.deleted_at IS NULL AND s.retention_after < $1
         AND NOT EXISTS (SELECT 1 FROM legal_holds h WHERE h.user_id = s.user_id AND h.released_at IS NULL
                         AND s.captured_at BETWEEN h.from_at AND h.to_at)
       LIMIT 200`,
      [now.toISOString()],
    );
    if (due.length === 0) break;
    for (const s of due) if (await deleteScreenshot(deps, pool, s.id, 'retention_expired')) counts.screenshots++;
  }

  // Upload intents that were never completed: remove any partial object.
  const abandoned = await many<{ id: string }>(
    pool,
    `SELECT id FROM screenshots WHERE status = 'pending' AND deleted_at IS NULL AND intent_expires_at < $1`,
    [new Date(now.getTime() - 3600_000).toISOString()],
  );
  for (const s of abandoned) if (await deleteScreenshot(deps, pool, s.id, 'upload_abandoned')) counts.abandoned_uploads++;

  // 2. Activity and app metadata per employee.
  const users = await many<{ id: string; organization_id: string }>(pool, 'SELECT id, organization_id FROM users');
  for (const u of users) {
    const { settings } = await resolveFor(deps, pool, u.organization_id, u.id);
    const activityCutoff = new Date(now.getTime() - settings.retention.activity_days * 86_400_000).toISOString();
    const appCutoff = new Date(now.getTime() - settings.retention.app_usage_days * 86_400_000).toISOString();
    const notHeld = (col: string) =>
      `NOT EXISTS (SELECT 1 FROM legal_holds h WHERE h.user_id = $1 AND h.released_at IS NULL AND ${col} BETWEEN h.from_at AND h.to_at)`;
    counts.activity_buckets +=
      (await pool.query(`DELETE FROM activity_buckets WHERE user_id = $1 AND bucket_start < $2 AND ${notHeld('bucket_start')}`, [u.id, activityCutoff]))
        .rowCount ?? 0;
    counts.data_gaps +=
      (await pool.query(`DELETE FROM data_gaps WHERE user_id = $1 AND gap_end < $2 AND ${notHeld('gap_start')}`, [u.id, activityCutoff])).rowCount ?? 0;
    counts.app_usage +=
      (await pool.query(`DELETE FROM app_usage WHERE user_id = $1 AND started_at < $2 AND ${notHeld('started_at')}`, [u.id, appCutoff])).rowCount ?? 0;
  }

  // Work location (IP and city) is kept 30 days at most, the same window the usual city is counted over.
  counts.session_locations =
    (await pool.query(
      `UPDATE work_sessions s SET ip = NULL, city = NULL, region = NULL, country_code = NULL
       WHERE (s.ip IS NOT NULL OR s.city IS NOT NULL) AND s.started_at < $1
         AND NOT EXISTS (SELECT 1 FROM legal_holds h WHERE h.user_id = s.user_id AND h.released_at IS NULL
                         AND s.started_at BETWEEN h.from_at AND h.to_at)`,
      [new Date(now.getTime() - LOCATION_DAYS * 86_400_000).toISOString()],
    )).rowCount ?? 0;

  // 3. Raw envelopes are operational, not records.
  counts.ingest_events =
    (await pool.query(`DELETE FROM ingest_events WHERE processed_at < $1`, [new Date(now.getTime() - 14 * 86_400_000).toISOString()]))
      .rowCount ?? 0;

  // 4. Expired export files.
  const exports = await many<{ id: string; object_key: string }>(
    pool,
    `SELECT id, object_key FROM export_jobs WHERE status = 'ready' AND expires_at < $1 AND object_key IS NOT NULL`,
    [now.toISOString()],
  );
  for (const e of exports) {
    await deps.store.delete(e.object_key);
    await pool.query(`UPDATE export_jobs SET status = 'expired', object_key = NULL WHERE id = $1`, [e.id]);
    counts.exports++;
  }

  // 5. The family tables (OK-148), one transaction per family in its own scope.
  const family = await familyRetention(deps, now);
  const all: Record<string, number> = { ...counts, ...family.counts };

  // Counts only: never a domain, a title or a note (NFR-4).
  await audit(pool, { organizationId: null, actor: { kind: 'system' }, action: 'retention.run', metadata: { ...all, failed_families: family.failed } });
  // OK-151 (arch §9, NFR-3): rows deleted per table, and when the job last succeeded (unix s).
  for (const [table, n] of Object.entries(all)) metrics.inc('retention_rows_deleted_total', { table }, n);
  // A family that failed is retried by the next run (every delete is by age, so a rerun is
  // idempotent); the job fails so the queue retries it, and only a full run counts as success.
  if (family.failed) throw new Error(`retention failed for ${family.failed} family(ies); the next run retries them`);
  metrics.gauge('retention_last_success_timestamp', now.getTime() / 1000);
  return all;
}

// ───────── the family tables (OK-148; FR-8, NFR-3, ADR-0007; architecture §4.4) ─────────

const DAY_MS = 86_400_000;

/**
 * What `retention.run` deletes in each family, by age (architecture §4.4). `local_date` rows go
 * when their date is more than `days` before today (UTC; the job's lag is ≤ 24 h); the others
 * when their timestamp is more than `days` old.
 */
export const FAMILY_RETENTION: readonly { table: string; days: number; where: string }[] = [
  // Usage, sites, titles, categories, blocked attempts and bonuses: 30 days (FR-8).
  ...['screen_time_days', 'usage_category_days', 'usage_app_days', 'activity_sites', 'video_views', 'blocked_attempts', 'daily_bonuses'].map((table) => ({
    table,
    days: 30,
    where: 'local_date < $2::date',
  })),
  // Requests (with their notes), alerts, notifications and who looked: 90 days (FR-8, FR-37, FR-47).
  { table: 'time_requests', days: 90, where: 'created_at < $2' },
  { table: 'family_alerts', days: 90, where: 'created_at < $2' },
  { table: 'notifications', days: 90, where: 'created_at < $2' },
  { table: 'view_log', days: 90, where: 'first_at < $2' },
  // Removal attempts (OK-163b): as long as the alerts they raised.
  { table: 'device_removal_events', days: 90, where: 'received_at < $2' },
  // A downgrade 90 days after it was applied or withdrawn (an open one is never deleted).
  { table: 'pending_profile_changes', days: 90, where: 'coalesce(applied_at, cancelled_at) < $2' },
  // Limits by revision (OK-133): a superseded revision after 8 days (the signed document's life); each child's latest stays.
  {
    table: 'rules_limit_history',
    days: 8,
    where: `created_at < $2 AND revision < (SELECT max(h.revision) FROM rules_limit_history h WHERE h.organization_id = rules_limit_history.organization_id AND h.child_id = rules_limit_history.child_id)`,
  },
  // Device read counters (OK-139): the read path keeps 10 minutes; what a quiet device leaves, after a day.
  { table: 'device_read_minutes', days: 1, where: 'minute < $2' },
];

/**
 * CR2c-4, CCc-15 (Batch 2b gate): a family device `ended` or `released` keeps its row (`devices`
 * is an inherited Track table whose delete cascades into Track data, OK-404) but, once its 7-day
 * lifecycle delivery is over (arch §6.6), loses what ties the computer to the child: the
 * fingerprint HMAC, the device public key and the leaving proof. The 90-day tombstone is its own
 * row (`child_tombstones`). An erased child's rows are already named "Erased device"; a child
 * still in the family keeps the family's own name for its old device.
 */
export const DEVICE_SCRUB_DAYS = 7;

/** Removal tombstones (FR-4, R2-9): 90 days. */
const TOMBSTONE_DAYS = 90;
/** The keep-list (OK-161): kept after a child's erasure, deleted 3 years after the account closed. */
const KEEP_LIST_YEARS = 3;

/**
 * The family part of `retention.run` (OK-148 AC3): the ids of the families with rows to delete
 * are selected in the system scope (`familiesToRetain`, CCc-8), then each family's deletes run in one transaction in `withScope(org)` (OK-101b). A
 * family that fails is rolled back alone and counted; the others are done. Then, in the system
 * scope, the global tombstones and the keep-list rows of accounts closed more than 3 years ago.
 */
/** A table's cutoff: a date for `local_date` rows, else an instant. */
const cutoffOf = (r: (typeof FAMILY_RETENTION)[number], now: Date) =>
  r.where.startsWith('local_date') ? new Date(now.getTime() - r.days * DAY_MS).toISOString().slice(0, 10) : new Date(now.getTime() - r.days * DAY_MS).toISOString();

/**
 * The families with at least one row past a cutoff (CCc-8): one `EXISTS` per table, in the
 * system scope, so the hourly run opens a transaction only where there is something to delete.
 */
export async function familiesToRetain(deps: Pick<Deps, 'pool'>, now: Date): Promise<string[]> {
  const args: unknown[] = [];
  const exists = FAMILY_RETENTION.map((r) => {
    const n = args.push(cutoffOf(r, now));
    return `EXISTS (SELECT 1 FROM ${r.table} WHERE ${r.table}.organization_id = o.id AND ${r.where.replaceAll('$2', `$${n}`)})`;
  });
  // CR2c-4 (lane 1): a family with an ended device still holding its keys is visited too.
  const scrub = args.push(new Date(now.getTime() - DEVICE_SCRUB_DAYS * DAY_MS).toISOString());
  exists.push(
    `EXISTS (SELECT 1 FROM devices d WHERE d.organization_id = o.id AND d.lifecycle_state IN ('ended', 'released') AND d.lifecycle_at < $${scrub}
       AND (d.install_fingerprint_hmac IS NOT NULL OR d.device_public_key IS NOT NULL OR d.leaving_link_request_id IS NOT NULL))`,
  );
  const rows = await withSystemScope('retention.run', () =>
    many<{ id: string }>(deps.pool, `SELECT o.id FROM organizations o WHERE o.kind = 'family' AND (${exists.join(' OR ')}) ORDER BY o.id`, args),
  );
  return rows.map((r) => r.id);
}

async function familyRetention(deps: Deps, now: Date): Promise<{ counts: Record<string, number>; failed: number }> {
  const counts: Record<string, number> = Object.fromEntries([...FAMILY_RETENTION.map((r) => [r.table, 0]), ['devices.scrubbed', 0], ['child_tombstones', 0], ...KEEP_LIST.map((t) => [t, 0])]);
  const families = await familiesToRetain(deps, now);
  let failed = 0;
  for (const id of families) {
    try {
      const deleted = await withScope(id, () =>
        withTx(deps.pool, async (tx) => {
          const out: Record<string, number> = {};
          for (const r of FAMILY_RETENTION) {
            out[r.table] = (await tx.query(`DELETE FROM ${r.table} WHERE organization_id = $1 AND ${r.where}`, [id, cutoffOf(r, now)])).rowCount ?? 0;
          }
          out['devices.scrubbed'] =
            (
              await tx.query(
                `UPDATE devices SET install_fingerprint_hmac = NULL, device_public_key = NULL, leaving_link_request_id = NULL, leaving_at = NULL, move_held_at = NULL
                 WHERE organization_id = $1 AND lifecycle_state IN ('ended', 'released') AND lifecycle_at < $2
                   AND (install_fingerprint_hmac IS NOT NULL OR device_public_key IS NOT NULL OR leaving_link_request_id IS NOT NULL)`,
                [id, new Date(now.getTime() - DEVICE_SCRUB_DAYS * DAY_MS).toISOString()],
              )
            ).rowCount ?? 0;
          return out;
        }),
      );
      for (const [t, n] of Object.entries(deleted)) counts[t]! += n;
    } catch {
      // No id, table content or message in the log: the family is retried by the next run.
      failed++;
    }
  }
  await withSystemScope('retention.run', async () => {
    counts.child_tombstones = (await deps.pool.query(`DELETE FROM child_tombstones WHERE deleted_at < $1`, [new Date(now.getTime() - TOMBSTONE_DAYS * DAY_MS).toISOString()])).rowCount ?? 0;
    // Only for an account that no longer exists and whose deletion certificate is old enough.
    const closedBefore = new Date(now.getTime() - KEEP_LIST_YEARS * 365 * DAY_MS).toISOString();
    for (const t of KEEP_LIST) {
      counts[t] =
        (
          await deps.pool.query(
            `DELETE FROM ${t} k WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = k.organization_id)
               AND EXISTS (SELECT 1 FROM deletion_certificates c WHERE c.organization_id = k.organization_id AND c.deleted_at < $1)`,
            [closedBefore],
          )
        ).rowCount ?? 0;
    }
  });
  return { counts, failed };
}
