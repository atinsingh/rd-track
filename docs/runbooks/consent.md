# Runbook: consent-gate refusals

Alarm (OK-151; FR-79): `consent-gate-refusals` — `consent_gate_refusals_total` above 200 in
15 minutes. Severity: Sev-3.

## What it means

Calls from families without verified consent were refused with 403 `consent_required`. A few are
normal (a family mid-signup). A spike means a consent provider outage (Stripe), a wave of
revocations (refunds, disputes), or an agent release that calls a gated route before consent.

## Check

1. Stripe status and the consent webhook's errors.
2. `consent_records` status counts (aggregate only, `/platform`).
3. Which route (ALB access logs by path; never the body).
