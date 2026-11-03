# Runbook: system jobs (request expiry)

Alarms (OK-151; CCb-11):

| Alarm | Metric | Severity |
|---|---|---|
| `requests-expire-failures` | `requests_expire_failures_total` > 0 | Sev-2 |
| `requests-expire-duration` | `requests_expire_duration_seconds` max > 30 s for 15 min | Sev-2 |

## What it means

The `requests.expire` system job (every minute) failed, or takes too long. Unanswered asks then
stay open past the child's midnight on the server (the device and Today already show them as
expired, so no child is blocked).

## Check

1. The worker's log line `job failed` (`kind`, `attempt`, `error`: no tenant content).
2. `worker-not-running` alarm; `jobs_oldest_pending_seconds`.
3. Database locks on `time_requests` (a long transaction).

The job is idempotent: once fixed, the next run expires what is due.
