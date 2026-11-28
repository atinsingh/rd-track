# ADR-0006: Visibility by age band is enforced server-side, at ingestion, at read and in the database

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, product owner

## Context
The owner's decision (brief, PRD §5.9): under-13 (under-14 in Québec) parents see sites with time, YouTube titles and time per app; teen parents see **time by category only**, on every surface (FR-5): Today, a child's day, Activity, alerts (FR-37 v1.2: teen limit alerts name the category, never the app or a time), requests, the weekly summary, emails, push, exports and the iOS parent view. The child sees the same items (FR-45). The tier is evaluated at ingestion time whatever the event date, and stored under-13 detail is deleted at the switch (FR-16). Teen blocked attempts are a count only (FR-44). Today's code returns app names for teens (`childToday` in `family/service.ts`), which shows how easily a UI-level rule slips.

## Decision drivers
- Zero teen detail stored or served (NFR-2, G-5) — a privacy safeguard, not a UI preference.
- One rule, many surfaces and many clients (web, three child apps, emails).
- Parent/child parity (FR-45).
- Testability at the API boundary.

## Options considered
1. **UI hides detail for teens.** Pros: trivial. Cons: the API still serves and stores detail; every client must repeat the rule; fails NFR-2.
2. **API shapes responses by tier; ingestion still stores detail.** Pros: one place for reads. Cons: detail exists in the database, in backups and in exports; a new endpoint can forget.
3. **Enforce at three layers: client sends less, API drops at ingestion and shapes at read through one module with typed DTO unions, database refuses detail rows for a category-tier child.**

## Decision
Option 3.
- **`visibility` module** owns `tierAt(child, instant)` (teen age from `teenAge(region)`, `ageOn`, and pending downgrades that keep a teen a teen until they apply, FR-4) and the matrix.
- **Ingestion:** `usage.v1` discards apps, sites, videos and blocked targets for the category tier before any SQL.
- **Reads:** every surface has a builder returning a discriminated union `{tier:'detail', …} | {tier:'category', …}`; the category variant's TypeScript type has no app, site, title or blocked-target fields, so they cannot be serialised by mistake. Category-tier builders query only `usage_category_days`, `screen_time_days` and `blocked_attempts` counts. Parent and device endpoints call the same builders (FR-45).
- **Alerts:** a category-tier `limit_reached` row stores `{rule_kind, category}`, resolved on the server from a rule reference (the device never sends the app, v1.1), and no minutes (FR-37 v1.2). Every alert read goes through `shapeAlert` (v1.1 amendment).
- **Database:** a trigger on the detail tables raises `teen_detail_forbidden` for a category-tier child (and `protected_resource`, ADR-0012).
- **Facts, not strings:** rule summaries and "What my parent can see" are structured facts rendered by each client in its reader's language and age register.
- **Tests:** API contract tests per surface (no forbidden keys for a seeded teen), DOM tests on every E1 page, a weekly production query (NFR-2).

## Consequences
- Positive: no UI bug can expose teen detail; emails and push are out of scope by construction; parity is structural.
- Negative: more DTO types; the teen-switch deletion still needs its daily job (≤ 24 h lag tolerated by NFR-2, ingestion already compliant from the switch moment).
- Follow-ups: weekly summary (FR-41) and exports (FR-51) must use the builders; iOS parent mode (FR-72) applies the same tier on device.

## Links
FR-4, FR-5, FR-16, FR-31, FR-32, FR-37, FR-41, FR-43, FR-44, FR-45, FR-72, NFR-2, G-5; ADR-0007, ADR-0011, ADR-0012; architecture §6.5.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Stored artefacts are shaped at read time (R1-2):** alerts, in-app notifications, the weekly summary and exports are rendered through `visibility.shapeAlert`, `shapeNotification`, `shapeSummary` and `shapeExport` with `tierAt(child, now)`, never from stored text and never trusting the tier at write. Family notifications store references and template keys, not rendered text. The weekly summary is never stored. FR-51 exports are built from the per-surface builders (`exports/family.ts`); `tableCsv` refuses family tables; the child's own FR-51b download excludes what the tier forbids.
- **Teen switch purges stored detail (R1-2, FR-16):** in one transaction per child: detail tables deleted, blocked targets folded into counts, detail-tier alert `data` rewritten to the category form or deleted. Reads are already correct from the boundary, so the job's ≤ 24 h lag exposes nothing.
- **One tier implementation (R1-18):** `child_profiles.category_tier_from` (first day of the teen month in the child's timezone, maintained on create/edit and by `profile.apply_pending`) is read by `tierAt`, the trigger and `ChildDTO.teen`. The UTC-month flip and the four separate implementations are removed.
- **Email (R1-1):** family emails are template-only (ADR-0009), so the matrix holds for email by construction.
- **Privacy query (R1-2):** the weekly NFR-2 query also checks alert `data` keys, family notification text and an export sample for category-tier children.
