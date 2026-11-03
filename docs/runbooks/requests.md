# Runbook: children's requests

Alarms (OK-151; CCb-11, RC-9):

| Alarm | Metric | Severity |
|---|---|---|
| `request-to-notification-p95` | `request_to_notification_seconds` p95 > 10 s for 15 min | Sev-2 |
| `request-to-answer-p95` | `request_to_answer_seconds{channel}` p95 > 2 h over a day (product signal) | Sev-3 |
| `device-requests-stale-share` | `device_requests_total{result="stale"}` > 5 % of asks in 15 min | Sev-2 |
| `requests-expired-unanswered` | `requests_expired_unanswered_total` > 500 a day (product signal) | Sev-3 |

`device_requests_total{result}` results: `created`, `replayed` (D2), `stale` (D3), `open`,
`limit`, `disabled`, `protected`, `error`.

## Check

- Notification latency: the job queue (`jobs_oldest_pending_seconds`), the database.
- Stale share: the device and the server disagree on the child's local date. A time zone edit
  (CCb-7: it waits for the old zone's midnight), device clocks (`clock_skew_seconds`), or an
  agent replaying an old queue.
- Unanswered: a product signal, read with the push reach (`push-reach.md`).

## Never

Read a request's note or target to diagnose: they are child data (FR-6), never in logs or metrics.
