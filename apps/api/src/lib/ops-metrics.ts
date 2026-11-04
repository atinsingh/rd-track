import type { Deps } from '../context';
import { many, one } from '../db/pool';
import { withSystemScope } from '../db/tenant-scope';
import { metrics } from './metrics';

/**
 * The E1 metrics (OK-151 AC4; architecture §9; code counsel Batch 2 CCb-11, RC-9): one registry
 * of name, kind and labels. Every entry is emitted as EMF and has a Terraform alarm with a
 * severity and a runbook (`infra/terraform/modules/monitoring/app-metrics.tf`,
 * `docs/runbooks/`); the observability test holds the three together. Labels are bounded sets
 * (a result, a reason, a platform), never an id, a name or a domain.
 */
/** The CloudWatch namespace of the API's and the worker's metrics (Terraform `app_metrics_namespace`). */
export const METRICS_NAMESPACE = 'Openkin/API';

export interface MetricSpec {
  name: string;
  kind: 'counter' | 'histogram' | 'gauge';
  labels: readonly string[];
  /** Where it is recorded. */
  source: string;
}

export const E1_METRICS: readonly MetricSpec[] = [
  // Propagation (NFR-11)
  { name: 'rules_propagation_seconds', kind: 'histogram', labels: [], source: 'devices/heartbeat.ts (first heartbeat at a saved revision)' },
  { name: 'answer_to_device_seconds', kind: 'histogram', labels: [], source: 'requests (the device reads an answered request)' },
  { name: 'devices_behind_24h', kind: 'gauge', labels: ['platform', 'agent_version'], source: 'ops.gauges job' },
  // Requests (FR-34–FR-36, RC-9)
  { name: 'request_to_notification_seconds', kind: 'histogram', labels: [], source: 'requests.createDeviceRequest' },
  { name: 'request_to_answer_seconds', kind: 'histogram', labels: ['channel'], source: 'requests.answerRequest' },
  { name: 'device_requests_total', kind: 'counter', labels: ['result'], source: 'POST /v1/device/requests' },
  { name: 'requests_expired_unanswered_total', kind: 'counter', labels: [], source: 'requests.expire job' },
  { name: 'requests_expire_failures_total', kind: 'counter', labels: [], source: 'requests.expire job' },
  { name: 'requests_expire_duration_seconds', kind: 'histogram', labels: [], source: 'requests.expire job' },
  { name: 'parent_push_enabled_share', kind: 'gauge', labels: ['platform'], source: 'ops.gauges job (0 until web push ships)' },
  // Ingestion and privacy invariants (FR-42, NFR-2, FR-39)
  { name: 'ingest_days_total', kind: 'counter', labels: ['result'], source: 'usage.ingestUsage' },
  { name: 'ingest_dropped_total', kind: 'counter', labels: ['reason'], source: 'usage (tier and protected filters)' },
  { name: 'db_trigger_violations_total', kind: 'counter', labels: ['reason'], source: 'visibility.recordTriggerViolation' },
  { name: 'email_refused_total', kind: 'counter', labels: ['template'], source: 'email/family-guard.ts, engine/notify.ts' },
  { name: 'privacy_check_violations', kind: 'gauge', labels: [], source: 'privacy.weekly_check job (OK-152)' },
  // CCc-10: a check that never runs must page too (a gauge set once a week stays green when missing).
  { name: 'privacy_check_age_seconds', kind: 'gauge', labels: [], source: 'ops.gauges job (now − the last completed privacy.weekly_check)' },
  // Consent (FR-79)
  { name: 'consent_gate_refusals_total', kind: 'counter', labels: [], source: 'consent.assertConsent' },
  // Retention (NFR-3)
  { name: 'retention_rows_deleted_total', kind: 'counter', labels: ['table'], source: 'retention.run job' },
  { name: 'retention_last_success_timestamp', kind: 'gauge', labels: [], source: 'retention.run job (unix seconds)' },
  // System jobs (CCc-10): a family a job could not finish (isolated; the others are done).
  { name: 'jobs_family_failures_total', kind: 'counter', labels: ['kind'], source: 'jobs/system-jobs.ts (forEachOrganization with isolate)' },
  // Device auth and clocks (CCb-11)
  { name: 'device_auth_refused_total', kind: 'counter', labels: ['code'], source: 'app.ts device auth and signature' },
  { name: 'clock_skew_seconds', kind: 'histogram', labels: [], source: 'devices/heartbeat.ts (|clock_skew_s|)' },
  { name: 'app_db_clock_skew_seconds', kind: 'gauge', labels: [], source: 'family/clock.ts signingNow (|app − DB|)' },
  { name: 'signer_clock_skew_total', kind: 'counter', labels: ['route'], source: 'family/clock.ts (refused signatures)' },
  // Tamper alerts (NFR-12): recorded through `recordAlertWritten` by the alerts writer (OK-133).
  { name: 'alerts_written_total', kind: 'counter', labels: ['kind'], source: 'recordAlertWritten (alerts writer hook)' },
  { name: 'tamper_alert_latency_seconds', kind: 'histogram', labels: ['case'], source: 'recordAlertWritten (alerts writer hook)' },
];

/** The results a device ask can have (CCb-11): counted on `device_requests_total{result}`. */
export const DEVICE_REQUEST_RESULTS = ['created', 'replayed', 'stale', 'open', 'limit', 'disabled', 'protected', 'error'] as const;
/** The refusal codes of a device call (CCb-11): `device_auth_refused_total{code}`. */
export const DEVICE_AUTH_REFUSALS = ['missing', 'unknown_token', 'revoked', 'key_required', 'bad_signature', 'time_skew'] as const;
export type DeviceAuthRefusal = (typeof DEVICE_AUTH_REFUSALS)[number];

/** The counters' known label values exist from the start, flushed as 0 (an alarm sees data). */
export function declareE1Metrics(): void {
  for (const r of DEVICE_REQUEST_RESULTS) metrics.declare('device_requests_total', { result: r });
  for (const c of DEVICE_AUTH_REFUSALS) metrics.declare('device_auth_refused_total', { code: c });
  for (const r of ['teen_detail_forbidden', 'protected_resource']) metrics.declare('db_trigger_violations_total', { reason: r });
  for (const r of ['tier', 'protected']) metrics.declare('ingest_dropped_total', { reason: r });
  for (const r of ['accepted', 'date_window', 'stale_snapshot']) metrics.declare('ingest_days_total', { result: r });
  for (const r of ['family_rules', 'removal_approval', 'removal_code', 'removal_started']) metrics.declare('signer_clock_skew_total', { route: r });
  for (const t of ['none', 'unregistered']) metrics.declare('email_refused_total', { template: t });
  metrics.declare('consent_gate_refusals_total');
  metrics.declare('requests_expired_unanswered_total');
  metrics.declare('requests_expire_failures_total');
  for (const k of ISOLATED_JOBS) metrics.declare('jobs_family_failures_total', { kind: k });
}

/** The system jobs that isolate a failing family (CCc-10): `jobs_family_failures_total{kind}`. */
export const ISOLATED_JOBS = ['profile.apply_pending', 'family.timezone_change'] as const;

/** Reported when the privacy check has never completed (far past the 8-day alarm). */
const NEVER_S = 1e9;

/** The error code of a refused ask → its `result` label. */
export function deviceRequestResult(code: string | undefined): (typeof DEVICE_REQUEST_RESULTS)[number] {
  switch (code) {
    case 'request_stale':
      return 'stale';
    case 'request_open':
      return 'open';
    case 'rate_limited':
      return 'limit';
    case 'requests_disabled':
      return 'disabled';
    case 'protected_resource':
      return 'protected';
    default:
      return 'error';
  }
}

/**
 * The hook the family alerts writer calls for every alert it stores (OK-133, server lane 1):
 * `alerts_written_total{kind}` and, for a tamper case, `tamper_alert_latency_seconds{case}`
 * (from the event to the stored alert). Kinds and cases are bounded sets, never an id.
 */
export function recordAlertWritten(kind: string, opts: { latencySeconds?: number; tamperCase?: 'a' | 'b' | 'c' | 'd' } = {}): void {
  if (!/^[a-z_]{1,40}$/.test(kind)) return;
  metrics.inc('alerts_written_total', { kind });
  if (opts.tamperCase && opts.latencySeconds !== undefined) metrics.observe('tamper_alert_latency_seconds', Math.max(0, opts.latencySeconds), { case: opts.tamperCase });
}

/** A device whose applied revision trails its family's for longer than this counts as behind (CCb-11). */
export const BEHIND_AFTER_MS = 24 * 3600_000;
/** A device seen within this window is heartbeating. */
const HEARTBEATING_MS = 10 * 60_000;

/**
 * System job `ops.gauges` (every 5 minutes; OK-151): the fleet gauges, as counts only.
 * - `devices_behind_24h{platform, agent_version}`: devices heartbeating whose last applied
 *   revision is below their family's, saved more than 24 h ago;
 * - `parent_push_enabled_share{platform}`: the share of parents with push on (web push ships
 *   later, E3/R2: 0 until then; the platform set grows with it).
 */
export async function runOpsGauges(deps: Pick<Deps, 'pool' | 'now'>): Promise<void> {
  const now = deps.now();
  const rows = await withSystemScope('ops.gauges', () =>
    many<{ os: string; agent_version: string | null; behind: number }>(
      deps.pool,
      `SELECT d.os, d.agent_version,
              count(*) FILTER (WHERE coalesce((SELECT max(r.revision) FROM policy_receipts r WHERE r.device_id = d.id), 0) < o.policy_revision
                                 AND s.saved_at < $2::timestamptz)::int AS behind
       FROM devices d JOIN organizations o ON o.id = d.organization_id
       LEFT JOIN policy_revision_saves s ON s.organization_id = o.id
       WHERE o.kind = 'family' AND d.credential_status = 'active' AND d.last_seen_at > $1::timestamptz
       GROUP BY d.os, d.agent_version`,
      [new Date(now.getTime() - HEARTBEATING_MS).toISOString(), new Date(now.getTime() - BEHIND_AFTER_MS).toISOString()],
    ),
  );
  for (const r of rows) metrics.gauge('devices_behind_24h', r.behind, { platform: r.os, agent_version: versionLabel(r.agent_version) });
  // The fleet total (the alarm's series), 0 when no device heartbeats at all.
  metrics.gauge('devices_behind_24h', rows.reduce((n, r) => n + r.behind, 0));
  metrics.gauge('parent_push_enabled_share', 0, { platform: 'web' });
  // CCc-10: how long since the weekly privacy check last completed (the queue's record).
  const last = await withSystemScope('ops.gauges', () =>
    one<{ at: Date | null }>(deps.pool, `SELECT max(completed_at) AS at FROM jobs WHERE kind = 'privacy.weekly_check' AND status = 'done'`),
  );
  metrics.gauge('privacy_check_age_seconds', last?.at ? Math.max(0, (now.getTime() - new Date(last.at).getTime()) / 1000) : NEVER_S);
}

/** An agent version as a label: `MAJOR.MINOR.PATCH` only (anything else is `other`). */
function versionLabel(v: string | null): string {
  return v && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v : 'other';
}
