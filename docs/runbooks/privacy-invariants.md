# Runbook: privacy invariants (Sev-1)

Alarms (OK-151; architecture §9: any → Sev-1):

| Alarm | Metric | Severity |
|---|---|---|
| `db-trigger-violations` | `db_trigger_violations_total{reason}` > 0 | Sev-1 |
| `email-refused` | `email_refused_total{template}` > 0 | Sev-1 |
| `privacy-check-violations` | `privacy_check_violations` > 0 (the weekly job, OK-152) | Sev-1 |
| `privacy-check-age` | `privacy_check_age_seconds` > 8 days, or not reported (CCc-10) | Sev-1 |

## What it means

- `db_trigger_violations_total`: the database refused a detail row for a teen
  (`teen_detail_forbidden`) or a help-line row (`protected_resource`). The row was dropped, but the
  API's own filter let it through: an API bug (R1-21).
- `email_refused_total`: the family email guard refused an email to a family member that was not
  built from a registered template (OK-159): something tried to email free text.
- `privacy_check_violations`: the weekly `privacy.weekly_check` job counted rows that must never
  be stored — detail for a category-tier child, alert data naming an app, domain, minutes or
  browser for one, a family notification with text instead of catalogue keys, or a protected
  row for any child. Unlike the two above, these rows **are** stored: the job's log line gives the
  four counts (never ids); find the rows with the job's queries under a support grant, delete
  them, and record the incident (NFR-26).
- `privacy_check_age_seconds` (Batch 2b gate, CCc-10): how long since `privacy.weekly_check` last
  completed, from the queue's record (`jobs`), reported by `ops.gauges` every 5 minutes; the job
  also sets `privacy_check_last_success_timestamp` (unix s) for the dashboard. Above 8 days — or
  not reported at all (missing data breaches) — nothing is checking the invariants: the job throws,
  times out, is parked as `failed`, or the worker or `ops.gauges` doesn't run. See
  [jobs.md](jobs.md); run the check by hand (queue an org-less `privacy.weekly_check` job) once fixed.

## Do

1. Page the on-call engineer; open an incident (NFR-26 register if any child data left the system).
2. Find the release that introduced it (deploy times against the first datapoint).
3. Roll back. The guards held, so nothing was stored or sent; confirm with the weekly
   `privacy_check_violations` job.

## Never

Copy a refused row or email into a ticket: the error carries the code only (RC-10), keep it so.
