# Runbook: privacy invariants (Sev-1)

Alarms (OK-151; architecture §9: any → Sev-1):

| Alarm | Metric | Severity |
|---|---|---|
| `db-trigger-violations` | `db_trigger_violations_total{reason}` > 0 | Sev-1 |
| `email-refused` | `email_refused_total{template}` > 0 | Sev-1 |

## What it means

- `db_trigger_violations_total`: the database refused a detail row for a teen
  (`teen_detail_forbidden`) or a help-line row (`protected_resource`). The row was dropped, but the
  API's own filter let it through: an API bug (R1-21).
- `email_refused_total`: the family email guard refused an email to a family member that was not
  built from a registered template (OK-159): something tried to email free text.

## Do

1. Page the on-call engineer; open an incident (NFR-26 register if any child data left the system).
2. Find the release that introduced it (deploy times against the first datapoint).
3. Roll back. The guards held, so nothing was stored or sent; confirm with the weekly
   `privacy_check_violations` job.

## Never

Copy a refused row or email into a ticket: the error carries the code only (RC-10), keep it so.
