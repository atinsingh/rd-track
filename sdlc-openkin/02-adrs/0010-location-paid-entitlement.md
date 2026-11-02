# ADR-0010: Location as a paid, configuration-driven entitlement with latest-position-only storage

- **Status:** accepted (v1.1, unchanged except the note below)
- **Date:** 2026-11-02
- **Deciders:** Product owner, engineering lead

## Context
The owner fixed one pricing rule: location, places and place alerts are paid only (brief, FR-49, FR-65); v1.2 extends this to SOS location (FR-74: without the plan SOS notifies without location). Everything else in pricing is provisional until the R1 price test (Q-4, REC-9), so entitlements must change without a deploy. Location is the most sensitive data class (P4): the parent sees the latest position only, never a trail (FR-65); points are deleted within 7 days (FR-8); on lapse location stops at once and points are deleted (FR-80); teens get two-way sharing; every view is logged (FR-47).

## Decision drivers
- Server-side enforcement (402) independent of the UI.
- Pricing changes as configuration (FR-49, NFR-25).
- Make a trail impossible, not merely hidden.

## Options considered
1. **Entitlements table read at request time + `location_latest` single row per child (overwrite).** Pros: config-driven; no history exists to leak or subpoena. Cons: no "last seen path" feature ever (intended).
2. **Plan checks in code + `location_points` time series filtered to the latest.** Pros: flexible. Cons: a trail exists in the DB for 7 days; pricing needs deploys.
3. **Stripe product metadata as the entitlement source.** Pros: single source. Cons: Stripe outage blocks reads; ties child-data authorisation to a US processor call.

## Decision
Option 1. `plan_entitlements(plan, entitlement, value)`; `entitlements.assertEntitled(org, 'location')` on every location and places endpoint and on SOS location → 402 `entitlement_required`. `location_latest` (and `parent_location_latest` for teen two-way) hold one row per person, overwritten on each update and deleted 7 days after its timestamp, at once when sharing is turned off, and at once on lapse (`billing.lifecycle` job). Geofences are evaluated on device (OS geofencing); only arrive/leave events reach the server as alerts. Map tiles are self-hosted or from a Canadian no-logging provider; positions never go to a third-party geocoder.

## Consequences
- Positive: no trail by construction; price tests flip rows; consistent 402 for every client.
- Negative: on-device geofencing quality varies by OEM; no retrospective "where was she at 3 pm".
- Follow-ups: PIA update before R2 (NFR-18b); tile hosting decision (§7.2); D-6 research.

## Links
FR-8, FR-47, FR-49, FR-65–FR-67, FR-73, FR-74 (v1.2), FR-80, NFR-18; architecture §4.3, §5.2.

## Note (v1.1, 2026-11-02)

`parent_location_latest` (teen two-way sharing) is deleted 24 h after its timestamp, not 7 days (R1-17, ADR-0002 amendment). P4 columns (`location_latest`, `places`) are envelope-encrypted with a per-family data key when R2 location ships (R2-21).
