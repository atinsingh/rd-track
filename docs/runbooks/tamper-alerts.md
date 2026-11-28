# Runbook: tamper alerts

Alarms (OK-151; NFR-12; the alerts writer is OK-133):

| Alarm | Metric | Severity |
|---|---|---|
| `tamper-alert-latency-p95` | `tamper_alert_latency_seconds{case="b"}` p95 > 300 s for an hour | Sev-2 |
| `alerts-written` | `alerts_written_total{kind}` above 5000 in an hour | Sev-3 |

Both are recorded by `recordAlertWritten(kind, {latencySeconds, tamperCase})`
(`apps/api/src/lib/ops-metrics.ts`), which the family alerts writer calls for every alert it
stores. Kinds and cases are bounded sets; never an id.

## Check

- Latency: the heartbeat path (case b is written inline by the heartbeat handler, §6.7), then the
  notification worker.
- Volume: false alerts (`tamper_false_alerts_total` once the feedback exists); a release of the
  agent that reports extension state wrongly (dimensions of `devices_behind_24h` for versions).
