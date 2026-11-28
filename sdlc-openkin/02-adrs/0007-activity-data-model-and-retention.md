# ADR-0007: Activity as daily aggregates per device, split by tier, partitioned for retention

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead

## Context
The parent views need today and 7 days of: screen time against a shared budget (FR-22), apps with minutes (under-13), categories (all), sites with minutes or "visited" (under-13; Android without minutes, Q-15), YouTube titles (under-13, flagged), blocked attempts (FR-43, FR-44). Retention is 30 days for usage (FR-8, NFR-3). Track's model (`work_sessions`, `activity_buckets` per minute with keyboard/mouse counts, `app_usage` per event) is session-based and collects more than families need. iOS sends only totals and thresholds (FR-70). Offline devices upload late (FR-56) and replays must be harmless (FR-42). API p95 ≤ 300 ms at 10k families (NFR-10).

## Decision drivers
- Data minimisation (NFR-1, FR-6): store the least that renders the screens.
- Idempotent, replay-safe ingestion from many client types.
- Fast reads by `(child, local_date)`; cheap deletion.
- Tier separation that the database can police (ADR-0006).

## Options considered
1. **Reuse Track `app_usage` events.** Pros: exists. Cons: per-event rows, tied to work sessions, carries `domain` on any app row and sits next to input counts; heavy to aggregate; no tier separation.
2. **Raw event stream + nightly rollups.** Pros: flexible. Cons: stores more than needed; teen detail would exist until rolled up.
3. **Daily snapshot aggregates per device and local date, in separate tables per detail kind, replace-on-upload.**

## Decision
Option 3. Tables `screen_time_days`, `usage_category_days` (all tiers) and `usage_app_days`, `activity_sites`, `video_views`, `blocked_attempts` (detail; teen rows only as counts), keyed by `(child_id, device_id, local_date, key)`, with `local_date` in the child's timezone (FR-13). Clients upload whole-day snapshots (`usage.v1`); the server replaces that device's rows for the day, so replays are idempotent. Shared budget = sum over devices + `daily_bonuses`. ~~Tables are range-partitioned weekly by `local_date`~~ (deferred in v1.1, see amendments); retention deletes day-rows past 30 days nightly by the leading `(organization_id, child_id, local_date)` index. Track's tables are not used for family orgs, and Track ingestion returns 403 for them.

## Consequences
- Positive: small rows; reads hit one index; deletion is cheap; no per-minute timeline stored (the hourly timeline FR-32b, a Should, needs an `hourly_minutes smallint[24]` column on `screen_time_days` and `usage_category_days` — added if FR-32b is built).
- Negative: no intra-day event history (intended); the 5-minute upload cadence bounds freshness on Today.
- Follow-ups: partition maintenance job; index review with the 10k-family seed (NFR-10).

## Links
FR-8, FR-22, FR-32b, FR-42, FR-43, FR-44, FR-46, FR-56, FR-70, NFR-1, NFR-3, NFR-10; ADR-0006; architecture §4.3, §5.4.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **`blocked_attempts` keyed by device (R1-6):** PK `(child_id, device_id, local_date, kind, target)`, summed across devices at read; replay test with two devices.
- **Partitioning deferred (REC-3, R2-12):** at beta volume partitions buy nothing, and the worker role cannot create or drop them. Trigger: any usage table > 5 M rows or the start of R2. When introduced: the `migrate` task (owner role) pre-creates ≥ 8 weeks on each deploy, a weekly `partition.maintain` task runs as the owner, a `DEFAULT` partition alarms on rows, and `partitions_ahead_weeks` alerts at < 2.
- **Tenancy (R2-4, ADR-0013):** every activity table carries `organization_id`, FORCE RLS and composite FKs to `child_profiles` and `devices`.
- **Re-enrolment fold (counsel §2):** when FR-78 replaces a device in the same family, `devices.replaced_by` links them and today's budget takes `max()` over the old and new device for that date, so the shared budget is not double-counted.
- **Limit events (R1-3):** per-app limit crossings arrive as `limit_events` by rule reference; budget thresholds are computed on the server.
