# Runbook: retention

Alarms (OK-151; NFR-3; architecture §4.4, §9 "none in 26 h → Sev-2"):

| Alarm | Metric | Severity |
|---|---|---|
| `retention-rows-deleted` | `retention_rows_deleted_total{table}`: no datapoint for 26 h | Sev-2 |
| `retention-last-success` | `retention_last_success_timestamp`: no successful run for 26 h | Sev-2 |

## What it means

The hourly `retention.run` job has not completed for 26 hours: data is kept past its period
(usage 30 days, requests and alerts 90 days, NFR-3).

## Do

1. `worker-not-running`; the worker log line `job failed` with `kind: retention.run`.
2. Run it by hand from the worker task (`retention.run` is idempotent).
3. If it was down for more than 24 h past a deadline, record it in the retention log (NFR-3 lag ≤ 24 h).
