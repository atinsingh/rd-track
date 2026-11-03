# Runbook: usage ingestion

Alarms (OK-151; FR-42, NFR-2):

| Alarm | Metric | Severity |
|---|---|---|
| `ingest-days-rejected` | `ingest_days_total{result="date_window"}` > 10 % of days in 30 min | Sev-3 |
| `ingest-dropped-tier` | `ingest_dropped_total{reason="tier"}` > 1000 items an hour | Sev-3 |

`ingest_days_total{result}`: `accepted`, `date_window`, `stale_snapshot`.
`ingest_dropped_total{reason}`: `tier` (detail sent for a teen, dropped), `protected` (a help line).

## Check

- Days outside the window: device clocks (`clock_skew_seconds`) or an agent flushing an old queue.
- Tier drops: an agent sends app, site or title detail for a category-tier child. Nothing is
  stored (the API filter and the database guard), but the agent is wrong: find the agent version
  from `devices_behind_24h` dimensions and the release notes.

A database guard raise is different and pages: see `privacy-invariants.md`.
