# Runbook: system jobs (request expiry, held changes, time zones, the privacy check)

Alarms (OK-151; CCb-11):

| Alarm | Metric | Severity |
|---|---|---|
| `requests-expire-failures` | `requests_expire_failures_total` > 0 | Sev-2 |
| `requests-expire-duration` | `requests_expire_duration_seconds` max > 30 s for 15 min | Sev-2 |
| `jobs-failures-apply-pending` | `jobs_family_failures_total{kind="profile.apply_pending"}` > 0 | Sev-2 |
| `jobs-failures-timezone` | `jobs_family_failures_total{kind="family.timezone_change"}` > 0 | Sev-2 |
| `privacy-check-age` | `privacy_check_age_seconds` > 8 days (see privacy-invariants.md) | Sev-1 |

## What it means

The `requests.expire` system job (every minute) failed, or takes too long. Unanswered asks then
stay open past the child's midnight on the server (the device and Today already show them as
expired, so no child is blocked).

## Check

1. The worker's log line `job failed` (`kind`, `attempt`, `error`: no tenant content).
2. `worker-not-running` alarm; `jobs_oldest_pending_seconds`.
3. Database locks on `time_requests` (a long transaction).

The job is idempotent: once fixed, the next run expires what is due.

## Held changes and time zones (Batch 2b gate, CCc-10)

`profile.apply_pending` and `family.timezone_change` (every 5 minutes each) work family by family
with **per-family isolation**: a family that throws (a trigger refusal, a lock timeout) rolls back
alone, is counted in `jobs_family_failures_total{kind}` and logged as
`{"msg":"job.family_failed","job":…,"organization_id":…,"code":…}` — the internal organization id
and the error code, never a message or child data — and every other family is done. The next run
retries it.

What a stall means for a family:

- `profile.apply_pending`: a held downgrade (FR-4, E14) is not applied when its 7 days are up. The
  child stays in the more private tier past the date the parents were shown ("Sam stays a teen
  past the date"): the safe side, but the parents' screen is wrong until it applies.
- `family.timezone_change`: a child's new time zone is not applied at the old zone's midnight; the
  old zone keeps deciding the child's day (bonuses, requests, the device's midnight) until it does.

Check: the log line's `organization_id` and `code`; then, under a support grant, that family's
`pending_profile_changes` (applied_at null, effective_at past) or `child_profiles.timezone_pending`.
Both jobs are idempotent: once fixed, the next run applies what is due.

## The weekly privacy check

`privacy.weekly_check` (every 7 days, Sev-1 on what it finds) also pages when it has **not run**:
`privacy_check_age_seconds` above 8 days or missing — see [privacy-invariants.md](privacy-invariants.md).
