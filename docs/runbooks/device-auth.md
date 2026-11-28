# Runbook: device auth refusals (401 storm)

Alarm (OK-151; CCb-11): `device-auth-storm` — `device_auth_refused_total{code="unknown_token"}` plus
`{code="bad_signature"}` above 500 in 10 minutes. Severity: Sev-1.

Codes: `missing`, `unknown_token`, `revoked`, `key_required`, `bad_signature`, `time_skew`.
Each refused call also writes one log line `device call refused` with `code`, `device_id` (an
internal id) and the request id — never the body, the credential or the signature.

## What it means

Agents retry forever on a bare 401 (correct: a 401 never releases anything), so a bad deploy or a
database restore (CCb-13) shows here before parents write in:
- `unknown_token` storm: credentials the database doesn't know (a restore to before enrolments,
  a wrong database).
- `bad_signature`: a signature-base change in a release, or a proxy rewriting paths.
- `time_skew`: device clocks (see `clock-skew.md`).

## Do

1. Correlate with the last deploy or restore. Roll back a release that changed the signature.
2. After a restore: replay the `erasure_ledger`, and plan the revision epoch (CCb-13).
3. Never turn off signature checks to stop the storm.
