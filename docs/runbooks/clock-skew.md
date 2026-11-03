# Runbook: clocks

Alarms (OK-151; CC-1, CCb-11):

| Alarm | Metric | Severity |
|---|---|---|
| `signer-clock-skew` | `signer_clock_skew_total{route}` > 0 | Sev-1 |
| `app-db-clock-skew` | `app_db_clock_skew_seconds` > 30 s | Sev-2 |
| `clock-skew-p95` | `clock_skew_seconds` p95 > 300 s over an hour (device clocks) | Sev-3 |

## What it means

- The signer refused to sign (503 `signer_clock_skew`) because an API task's clock is more than
  60 s from the database's (CC-1). Devices retry; nothing is signed with a wrong time.
- `app_db_clock_skew_seconds` > 30 s: the ±300 s signature window shrinks for that task.
- Device clock skew: the D1 retry (the server's `Date`) handles it; many skewed devices mean a
  platform time-sync problem.

## Do

Replace the task with the skewed clock (ECS: stop it; a new one starts). Check the NTP source of
the database host (RDS: AWS-managed).
