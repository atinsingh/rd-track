/**
 * Every reason the system scope '*' may be entered for (OK-101b, ADR-0014), who owns it, and the
 * source files allowed to name it (relative to `src/`). `withSystemScope` refuses any other
 * reason, and the lint test (`test/definers-system-jobs.test.ts`) fails CI when a call site is
 * not listed here. Reviewed when it changes.
 */
export interface SystemScopeReason {
  owner: string;
  files: readonly string[];
  /** A registered system job (org-less job kind the worker may run). */
  job?: true;
}

export const SYSTEM_SCOPE_REASONS: Readonly<Record<string, SystemScopeReason>> = {
  // ── The worker's queue itself ──
  'jobs.queue': { owner: 'ADR-0014 (job queue)', files: ['jobs/queue.ts'] },
  'jobs.schedule': { owner: 'ADR-0014 (job queue)', files: ['jobs/runner.ts'] },
  // ── System jobs (SYSTEM_JOBS): select org ids here, then work per family in withScope(org) ──
  'retention.run': { owner: 'OK-148 (retention for family tables)', files: ['modules/retention/service.ts'], job: true },
  'billing.lifecycle': { owner: 'E3 billing (OK-3xx)', files: ['modules/billing/service.ts'], job: true },
  'seats.snapshot': { owner: 'Track (removed by OK-404 Track trim)', files: [], job: true },
  'time_off.accrue': { owner: 'Track (removed by OK-404 Track trim)', files: ['modules/scheduling/time-off.ts'], job: true },
  'rules.run': { owner: 'Track (removed by OK-404 Track trim)', files: [], job: true },
  'budgets.check': { owner: 'ADR-0019 (Track: project budget alerts and stop-at-budget)', files: ['modules/money/budgets.ts'], job: true },
  'api_tokens.remind': { owner: 'ADR-0019 (Track: a token’s owner is told a week before it expires)', files: ['modules/api-tokens/service.ts'], job: true },
  'timesheets.rules': { owner: 'ADR-0019 (Track: timesheet reminders, overdue notices, reviewer digests)', files: ['modules/engine/work.ts'], job: true },
  'devices.health': { owner: 'ADR-0019 (Track: a computer quiet for a few working days nudges its owner)', files: ['modules/engine/work.ts'], job: true },
  'consent.reminders': { owner: 'ADR-0019 (Track: an unanswered monitoring agreement is reported to managers)', files: ['modules/consent/service.ts'], job: true },
  'organizations.purge': { owner: 'E3 account closure', files: ['jobs/runner.ts'], job: true },
  'audit.purge': { owner: 'NFR-9 (rd_audit_purge, 1-year audit retention)', files: [], job: true },
  'family.incident_containment': { owner: 'NFR-26 incident containment, arch §6.6/§8.4 (OK-163a service; the operator path is E4)', files: ['modules/family/removal.ts'] },
  'family.teen_switch': { owner: 'CR1-4 / counsel F1 (revision bump when a child reaches the category tier)', files: ['modules/family/revision.ts'], job: true },
  'ops.gauges': { owner: 'OK-151 (fleet gauges for E1 alarms: counts only, no family data)', files: ['lib/ops-metrics.ts'], job: true },
  'family.timezone_change': { owner: 'OK-140 / CCb-7 (a time zone edit applies at the next local midnight of the old zone)', files: ['modules/family/timezone.ts'], job: true },
  'privacy.weekly_check': { owner: 'OK-152 (weekly privacy check: counts of what must never be stored, across families)', files: ['modules/privacy/weekly-check.ts'], job: true },
  'profile.apply_pending': { owner: 'OK-142b (a held downgrade applies 7 days after the teen’s device showed it)', files: ['modules/family/downgrade.ts'], job: true },
  'requests.expire': { owner: 'OK-123 (FR-36: an unanswered request expires at local midnight or +30 min)', files: ['modules/requests/index.ts'], job: true },
  // ── Legacy Track paths in the API process, until their stories rebuild them ──
  'legacy.platform_console': { owner: 'E3/E4 operator console on withGrantScope (OK-404)', files: ['modules/platform/routes.ts'] },
  'legacy.deployment_key': { owner: 'Track MDM (removed by OK-404 Track trim)', files: ['modules/branding/service.ts'] },
  // ── Development and tests ──
  'seed.dev': { owner: 'OK-119 seed', files: ['seed.ts', 'seed/families.ts'] },
  'test.fixture': { owner: 'OK-101a fixture factory (refused in production)', files: [] },
};

/** Files that pass a computed reason, each checked at run time against the registry. */
export const COMPUTED_REASON_FILES: readonly string[] = [
  'db/tenant-scope.ts', // the definition
  'jobs/runner.ts', // org-less jobs run under their own kind, refused unless registered as a job
  'jobs/system-jobs.ts', // forEachOrganization(reason, …): its callers are linted instead
];
