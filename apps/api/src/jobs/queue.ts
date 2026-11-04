import type { Pool, Queryable } from '../db/pool';
import { one } from '../db/pool';
import { withSystemScope } from '../db/tenant-scope';

/**
 * Postgres-backed job queue (ADR-0002). `enqueue` takes the caller's transaction
 * so a job exists if and only if the work that produced it committed.
 */

export type JobKind =
  | 'ingest.process'
  | 'screenshot.verify'
  | 'screenshot.delete'
  | 'export.generate'
  | 'retention.run'
  | 'seats.snapshot'
  | 'notification.email'
  | 'billing.lifecycle'
  | 'rules.run'
  | 'webhook.deliver'
  | 'time_off.accrue'
  | 'payroll.generate'
  | 'budgets.check'
  | 'data_export.generate'
  | 'organizations.purge'
  | 'audit.purge'
  | 'family.teen_switch'
  | 'requests.expire'
  | 'family.timezone_change'
  | 'ops.gauges'
  | 'person.erase'
  | 'profile.apply_pending'
  | 'family.device_reenrolled'
  | 'family.device_move_held'
  | 'privacy.weekly_check';

export interface Job {
  id: number;
  organization_id: string | null;
  kind: JobKind;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export async function enqueue(
  q: Queryable,
  kind: JobKind,
  payload: Record<string, unknown>,
  opts: { organizationId?: string | null; runAt?: Date; maxAttempts?: number } = {},
): Promise<number> {
  const r = await one<{ id: number }>(
    q,
    `INSERT INTO jobs (organization_id, kind, payload, run_at, max_attempts)
     VALUES ($1, $2, $3, COALESCE($4, now()), $5) RETURNING id`,
    [opts.organizationId ?? null, kind, payload, opts.runAt?.toISOString() ?? null, opts.maxAttempts ?? 8],
  );
  return r!.id;
}

/** Claims the oldest ready job. Concurrent workers never claim the same job. */
export async function claim(pool: Pool, workerId: string): Promise<Job | null> {
  // The queue itself spans every family (the worker's rd_system role); each job then runs in
  // its own organization's scope, or is a registered system job (OK-101b).
  return withSystemScope('jobs.queue', () => one<Job>(
    pool,
    `UPDATE jobs SET status = 'running', locked_at = now(), locked_by = $1, attempts = attempts + 1
     WHERE id = (
       SELECT id FROM jobs WHERE status = 'queued' AND run_at <= now()
       ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, organization_id, kind, payload, attempts, max_attempts`,
    [workerId],
  ));
}

export async function complete(pool: Pool, id: number): Promise<void> {
  await withSystemScope('jobs.queue', () => pool.query(`UPDATE jobs SET status = 'done', completed_at = now(), locked_at = NULL WHERE id = $1`, [id]));
}

/** Retries with exponential backoff (2^attempts s, ≤ 1 h); parks as failed after max_attempts. */
export async function fail(pool: Pool, job: Job, error: string): Promise<void> {
  const delaySec = Math.min(3600, 2 ** job.attempts);
  await withSystemScope('jobs.queue', () =>
    pool.query(
      `UPDATE jobs SET
         status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
         run_at = now() + make_interval(secs => $2),
         last_error = $3, locked_at = NULL
       WHERE id = $1`,
      [job.id, delaySec, error.slice(0, 2000)],
    ),
  );
}

/** Jobs stuck in `running` (crashed worker) go back to the queue. */
export async function requeueStale(pool: Pool, olderThanSec = 600): Promise<number> {
  const r = await withSystemScope('jobs.queue', () =>
    pool.query(
      `UPDATE jobs SET status = 'queued', locked_at = NULL
       WHERE status = 'running' AND locked_at < now() - make_interval(secs => $1)`,
      [olderThanSec],
    ),
  );
  return r.rowCount ?? 0;
}
