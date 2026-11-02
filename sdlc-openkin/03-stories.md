# 03 — Openkin epics and user stories

**Version:** v1 · **Status:** first draft for Review 1 (completeness and traceability) and Review 2 (testability and estimability) · **Date:** 2026-11-02
**Inputs:** [01-prd.md](01-prd.md) **v1.3** (§5 FRs, §6 NFRs, §9 release scope) · [02-architecture.md](02-architecture.md) **v1.1** (§3.3 modules, §5 interfaces, §13.2 E1 order) · [02-adrs/](02-adrs/) 0001–0015 · design boards in `docs/design/screens/*.dc.html` · template `.claude/skills/complete-sdlc/references/user-story-template.md`.

---

## 1. Conventions

- **Keys:** `OK-1nn` = Epic 1 (full stories). Other epics are one-line backlog items: `OK-2nn` E2, `OK-3nn` E3, `OK-4nn` E4, `OK-5nn` E5, `OK-6nn` E6, `OK-7nn` E7, `OK-8nn` E8, `OK-9nn` E9. E1 stretch items (PRD Should) are `OK-17n`.
- **Priority:** MoSCoW within the story's release. **Must (SG)** marks a story that delivers a safeguard (PRD §5.1); safeguards are outside MoSCoW in the PRD, so they are never cut.
- **Points:** Fibonacci 1, 2, 3, 5, 8. Nothing above 8: anything larger was split.
- **Slices** follow architecture §13.2: **0** foundations → **1** one child end to end through the existing Rust agent → **2a–2f** wide (Rules complete, a child's day, Requests and alerts, Activity, Add a child, Connect devices) → **X** E1 exit.
- **Personas** (PRD §3): **Ana** and **Marc** (parents), **Maya** (12, `CA-QC`, French, under-13 / detail tier), **Leo** (9, `CA`, under-13), **Sam** (15, `CA`, teen / category tier), the **operator**, and **the engineer** for enabling stories. "Teen" and "under-13" follow PRD conventions (teen age 13, or 14 in `CA-QC`).
- **Measurable criteria:** each Given/When/Then names an HTTP status, an error `code` (architecture §5.1), a row count, a time bound, an exact copy string from the PRD or board, or an automated check (axe, catalogue parity, DOM tier test). Copy in quotes is the EN catalogue string; "EN and FR" means both catalogues have the key and the FR string renders (FR wording is reviewed in the Québec comprehension test, D-9).
- **Traces:** every story traces to at least one FR, NFR or ADR. §7 holds the full matrix.
- **Where the PRD and a board differ, the PRD wins** and the board is annotated (NFR-22). Known cases are noted in each story.

---

## 2. Epics (whole product)

| Epic | Name | Goal | Release | FRs | NFRs / notes |
|---|---|---|---|---|---|
| **E1** | **Parent web app and the API it needs** | A parent can connect a child's computer, set rules that a real agent applies within 60 s, see Today, a child's day, requests, alerts and activity, with the teen/under-13 split enforced on the server and nothing a child shouldn't lose. | R1 | **Core (25):** FR-4, FR-5, FR-6, FR-13, FR-17, FR-21, FR-22, FR-23, FR-25, FR-26, FR-30, FR-31, FR-32, FR-34 (API), FR-35 (API), FR-36, FR-37, FR-42, FR-43, FR-44, FR-45, FR-47, FR-77, FR-78, FR-79 (gate). **Rework with points:** FR-2, FR-14, FR-18, FR-29 (agent client), FR-39 (email guard). **Regression:** FR-3. **Enabler:** FR-48. **Carried:** FR-9 gate wording (N-4). **Stretch (Should):** FR-23b, FR-24, FR-26b, FR-27, FR-28, FR-31b, FR-32b, FR-33, FR-37b, FR-43b, FR-46. | NFR-1–NFR-6, NFR-9, NFR-10, NFR-14–NFR-16, NFR-21–NFR-25; ADR-0001–0009, 0011–0014 |
| **E2** | **Child computer app (Windows/macOS)** | The child's computer shows that Openkin is on and what the parent sees, enforces the rules honestly (online and offline), and reports tampering. | R1 (R1.x for system-wide DNS) | FR-1 and FR-7 (desktop), FR-34/FR-35 (desktop client), FR-35b, FR-38, FR-53, FR-54, FR-54b, FR-55, FR-55b, FR-55c, FR-56, FR-57, FR-81, FR-82, FR-83 | NFR-5 (child), NFR-12, NFR-20 (desktop); exit criterion D-5 bypass bounty |
| **E3** | **Accounts, consent, billing and trust operations** | A parent can sign up as a founding family, prove they are the parent (VPC), pay, invite a second parent, manage notifications and exercise data rights; operators handle misuse and consent forms. | R1 | FR-9, FR-10, FR-11, FR-12, FR-15, FR-16, FR-16b, FR-17b, FR-20, FR-39 (remaining emails), FR-40 (Could), FR-41 (Should in R1), FR-49 (Should in R1), FR-50, FR-51, FR-51b, FR-79 (methods), FR-80 (Should in R1) | NFR-8 (account controls), NFR-17 (flows); D-1, D-2 before billing stories |
| **E4** | **Platform, security and compliance (beta gate)** | Everything that must be true before the first real family that is not a product screen: security baseline, signer, fallback resolver, backups, Track trim, privacy documents, incident register and drill. | R1 (beta gate) | FR-6 (Track trim), FR-8 (ops), FR-26 (fallback resolver, LQ-6), FR-29 (signer service), FR-77 (quarterly list review) | NFR-1 (columns dropped), NFR-3 (backups), NFR-7, NFR-8, NFR-13, NFR-17 and NFR-18 (documents), NFR-26; ADR-0005, ADR-0008, ADR-0015. *Split out of PRD E3, which listed NFR-17/18/26 documents; see §9 O-6.* |
| **E5** | **Android child app** | The same transparent rules on Android phones and tablets, through Google Play's monitoring-tool policy. | R2 | FR-1 and FR-7 (Android), FR-18, FR-19, FR-34, FR-35, FR-46 (Android note), FR-58, FR-59, FR-60, FR-61, FR-62, FR-63 (Won't until LQ-2), FR-64 | NFR-19, NFR-20 (Android); Q-14, Q-15 |
| **E6** | **Location and places (paid)** | Latest-position location with places and arrive/leave alerts, two-way for teens, every view shown to the child. | R2 | FR-65, FR-66, FR-67 (FR-73 on iOS is in E8) | ADR-0010; map-tile decision (§7.2 PRD) |
| **E7** | **Paid GA: plans, entitlements, weekly summary** | Full pricing and tiers decided by the R1 pricing test, enforced from configuration. | R2 | FR-41 (Must at GA), FR-49 (Must at GA), FR-80 (Must at GA), FR-40 (Should in R2) | ADR-0010; G-6 and §9.3 exit criteria |
| **E8** | **iOS child and parent** | Openkin on iPhone and iPad through Apple Screen Time, with a teen-aware native parent view. | R3 | FR-1 and FR-7 (iOS), FR-68, FR-69, FR-70, FR-71, FR-72, FR-73 | Gated on Apple's Family Controls distribution entitlement (RK-1) |
| **E9** | **Later** | Ideas kept with their seams, not scheduled. | Later | FR-74, FR-75, FR-76 (Won't this year), FR-84, FR-85, FR-86 | ADR-0013 target model |

Every PRD FR appears in at least one epic (FR-52 is retired and merged into FR-1). §7.1 checks this.

---

## 3. Epic 1 — overview

### 3.1 Goal and value

**Goal:** the brief's seven parent screens (Today, a child's day, Rules, Requests and alerts, Activity under-13 and teen, Add a child, Connect devices) on a tier-aware, fail-closed API, proven end to end through the existing Rust agent before the screens go wide.

**Value hypothesis served (PRD §1.1):** *a parent can set a budget, routines and web rules on a child's computer, which the child can see and which hold.*

### 3.2 Order (architecture §13.2)

| Slice | Stories | Exit check |
|---|---|---|
| **0 Foundations** | OK-101 – OK-108, OK-155 | Isolation, route × audience, migration-lint, tier-trigger and email-privacy suites green |
| **1 Thin: one child end to end through the Rust agent** (Connect → Rules → Today; ask → answer → +15 min) | OK-109 – OK-126 | OK-126: a rule saved in the web app is applied by a real agent ≤ 60 s and an answer reaches the agent; cross-language contract tests required in CI |
| **2a Rules complete** | OK-127 – OK-129 | Rules board E2E, facts parity |
| **2b A child's day** | OK-130 – OK-132 | ChildDay board E2E (under-13 and teen) |
| **2c Requests and alerts** | OK-133 – OK-135 | Requests board E2E; teen alert DOM test |
| **2d Activity (under-13 and teen)** | OK-136 – OK-139 | Activity and TeenActivity E2E; parent = device DTO parity |
| **2e Add a child** (and the child lifecycle) | OK-140 – OK-144 | AddChild E2E; downgrade and erasure integration tests |
| **2f Connect devices** | OK-145 – OK-146 | ConnectDevices E2E incl. consent states |
| **X E1 exit** | OK-147 – OK-154 (OK-149 and OK-154 are scheduled early) | Seed through ingestion; axe 0 serious/critical; EN/FR parity 100 %; log scrubbing incl. Postgres; privacy query; NFR-24 suites required on `main` |

Rules is in the thin slice only for one child and the daily budget; 2a completes it before the wide screens because a child's day, Activity and Requests all render rule notes.

### 3.3 Shared definition of done (applies to every E1 story; each story adds its own items)

1. **TDD:** the failing tests for each acceptance criterion were written first (red → green → refactor); unit tests for pure logic, integration tests against a real Postgres (no DB mocks), Playwright E2E for screens (`desktop-chromium`, `iPhone 14`, `Pixel 7`), with role/label selectors and per-test seed data (testing guidelines).
2. **CI green:** typecheck, lint, unit, integration, build and E2E (NFR-24).
3. **Privacy:** no new column can hold content, input counts or URLs (NFR-1 deny-list test); any new family table has `organization_id`, FORCE RLS and composite FKs (OK-103 lint); any read of child data goes through `visibility` (OK-105); a cross-family call returns 404 (OK-101 isolation test extended to new endpoints); no child data in logs (OK-151).
4. **i18n:** every new string is a catalogue key in EN and FR (parity check, NFR-16); no sentence concatenation; dates, times and durations formatted per locale.
5. **Accessibility:** axe on the touched pages reports 0 serious or critical violations; full keyboard path; visible focus; targets ≥ 24 px (≥ 44 px for phone primary actions, NFR-21); meters and charts have text equivalents (NFR-15).
6. **Design match:** the per-board checklist (section order, copy, tokens, states) passes against the cited `docs/design/screens/` board, with a Playwright screenshot attached to the review (NFR-22).
7. **Contracts:** wire shapes live in `packages/contracts`; changes are additive within a schema version (architecture §5.1).
8. **Review:** code reviewed by one engineer; ADR or architecture doc updated if a decision changed.

### 3.4 Story index

| Key | Title | Slice | Pri | Pts |
|---|---|---|---|---|
| OK-101 | Fail-closed tenant scope, DB roles and definer allow-list | 0 | Must (SG) | 8 |
| OK-102 | Route audiences allow-list and Track residue guard | 0 | Must (SG) | 5 |
| OK-103 | Family-table migration lint | 0 | Must | 3 |
| OK-104 | Family schema baseline: ISO jurisdictions, tier boundary, child CHECKs | 0 | Must | 5 |
| OK-105 | Visibility module: one tier, typed DTO unions, database guard | 0 | Must (SG) | 8 |
| OK-106 | Protected resources list and refusals | 0 | Must (SG) | 3 |
| OK-107 | Family email templates without child data | 0 | Must (SG) | 5 |
| OK-108 | Consent gate and seeded consent record | 0 | Must | 3 |
| OK-155 | Write path for public (unauthenticated) routes (recheck RC-1) | 0 | Must (SG) | 5 |
| OK-109 | Approve a device link with the attestation | 1 | Must (SG) | 8 |
| OK-110 | One device, one child, one family | 1 | Must (SG) | 5 |
| OK-111 | Enrollment with a device key and a pinned signing-key set | 1 | Must | 5 |
| OK-112 | Rules API: revision check, always-allowed apps, sub-field resolution, grants | 1 | Must | 5 |
| OK-113 | Signed `family-rules.v1` payload and the sync long-poll | 1 | Must | 5 |
| OK-114 | Rules screen (thin): tabs, daily budget, a child override | 1 | Must | 5 |
| OK-115 | Rust agent: verify, fetch and sync family rules | 1 | Must | 8 |
| OK-116 | Ingestion contract `usage.v1` for apps, sites and videos | 1 | Must (SG) | 8 |
| OK-117 | Rust agent: minimal `usage.v1` producer | 1 | Must | 3 |
| OK-118 | Cross-language contract tests (zod ↔ Rust) | 1 | Must | 5 |
| OK-119 | Seed data v1: the Moreno family through ingestion | 1 | Must | 3 |
| OK-120 | Today API: tier-shaped child cards | 1 | Must (SG) | 5 |
| OK-121 | Today screen | 1 | Must | 5 |
| OK-122 | Device requests: more time and unblock a site | 1 | Must | 5 |
| OK-123 | Answer a request: first answer wins, bonus, grants, expiry | 1 | Must | 5 |
| OK-124 | Requests screen: answer a time request | 1 | Must | 3 |
| OK-125 | Rust agent: ask for more time and show the answer | 1 | Must | 5 |
| OK-126 | Slice-1 end-to-end check in CI | 1 | Must | 3 |
| OK-127 | Rules: bedtime and school routines | 2a | Must | 3 |
| OK-128 | Rules: web rules and always-allowed apps and sites | 2a | Must (SG) | 5 |
| OK-129 | Rules summary facts and the child transparency DTO | 2a | Must (SG) | 5 |
| OK-130 | A child's day API | 2b | Must (SG) | 3 |
| OK-131 | A child's day screen (under-13 and teen) | 2b | Must | 5 |
| OK-132 | Who looked: view logging and lists | 2b | Must (SG) | 3 |
| OK-133 | Alerts module: writer, kinds, dedupe, tier-shaped reads | 2c | Must (SG) | 5 |
| OK-134 | In-app notifications (bell) shaped at read | 2c | Must (SG) | 3 |
| OK-135 | Requests and alerts screen: unblock requests and the alerts list | 2c | Must | 5 |
| OK-136 | Activity API: detail and category variants | 2d | Must (SG) | 5 |
| OK-137 | Under-13 activity screen | 2d | Must | 5 |
| OK-138 | Teen activity screen | 2d | Must (SG) | 3 |
| OK-139 | Child parity: device mirrors for every surface | 2d | Must (SG) | 5 |
| OK-140 | Add a child API: language, timezone, ISO jurisdiction, limit | 2e | Must | 3 |
| OK-141 | Add a child screen | 2e | Must | 5 |
| OK-142 | Downgrade protection: pending change, teen acknowledgement, 7-day delay | 2e | Must (SG) | 8 |
| OK-143 | A teen who never acknowledges a downgrade (carried N-5) | 2e | Must (SG) | 2 |
| OK-144 | Remove a child: family erasure branch | 2e | Must | 5 |
| OK-145 | Connect devices screen | 2f | Must | 5 |
| OK-146 | Connect devices: consent states | 2f | Must | 2 |
| OK-147 | Seed data v2: every state for every screen | X | Must | 3 |
| OK-148 | Retention for the new family tables | X | Must (SG) | 3 |
| OK-149 | PWA shell, navigation and offline Today | X (built in sprint 3) | Must | 5 |
| OK-150 | Quality gates on every E1 page: axe, EN/FR parity, DOM tier sweep | X | Must | 3 |
| OK-151 | Log scrubbing (app and Postgres) and E1 metrics | X | Must | 3 |
| OK-152 | Weekly privacy check query | X | Must (SG) | 2 |
| OK-153 | Performance budget with 10k families | X | Must | 3 |
| OK-154 | FR-9 gate wording (carried N-4) | X (done in sprint 1) | Must | 1 |
| | **55 stories** | | | **244** |

---

## 4. Epic 1 stories

### Slice 0 — Foundations

### OK-101: Fail-closed tenant scope, DB roles and definer allow-list
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 8 · **Depends on:** —
- **As** Ana **I want** Openkin's server to see no family's data unless a request is proven to belong to my family **so that** one missing filter can never show my children's data to another family.
- **Traces to:** NFR-6, G-5, FR-5, ADR-0014, ADR-0013
- **Design:** none (API and database).

**Acceptance criteria**
1. Given a request with no `user` or `device` auth, When any query touches a family table, Then 0 rows are returned, because each request starts in `NO_SCOPE` and `rd_org_visible('none')` is false (integration test on every family table).
2. Given the API connects as `rd_app` (or `rd_platform`), When code calls a scope of `'*'`, Then it matches 0 rows; Given the worker connects as `rd_system` inside `withSystemScope(reason, fn)`, Then it matches all rows and increments `system_scope_entries_total{reason}`.
3. Given two seeded families, When Ana's session requests any E1 parent endpoint with a child, device, request or alert id of the other family, Then the response is 404 `not_found` (one isolation test per endpoint, generated from the route table).
4. Given the database, When CI lists `SECURITY DEFINER` functions in `pg_proc`, Then the set equals the allow-list (`rd_auth_device`, `rd_auth_session`, `rd_login_lookup`, `rd_email_exists`, `rd_link_request`, `rd_stripe_org`, the uninstall-nonce lookup, `rd_audit_purge`, plus the public write functions of OK-155); an extra function fails CI. Each definer function is owned by `rd_system` (or a dedicated non-login role covered by the `'*'` rule) and pins `search_path` (recheck RC-6); a CI test asserts owner and `search_path` for every function in the set.
5. Given a job with no `organization_id` that is not in the `SYSTEM_JOBS` registry, When the runner claims it, Then it fails with a logged error and touches no rows; Given a registry job, Then it selects org ids in `withSystemScope` and processes each family in `withScope(org)` (test with two families asserts no cross-family writes).
6. Given a pooled connection that served Ana's request, When the next request on that connection has no auth, Then it sees 0 family rows (scope is set with `set_config(…, true)` inside the transaction).
7. Error state: Given a scope violation is attempted, Then no stack trace or row content appears in the response body (`{"error":{"code":"not_found",…}}` only).

**Notes:** replaces `SYSTEM_SCOPE` in `apps/api/src/app.ts:58–60`, `db/tenant-scope.ts`, `jobs/runner.ts:21`; migration 031 redefines `rd_org_visible`; `db-role.mjs` creates the three roles without `BYPASSRLS` or ownership. Platform `withGrantScope` is used by E3 but its refusal without a grant is tested here. Test hint: generate the per-endpoint isolation tests from Fastify's route list so new routes inherit them.
**Definition of done:** shared DoD; isolation suite required in CI; ADR-0014 follow-ups ticked in the ADR.

### OK-102: Route audiences allow-list and Track residue guard
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101
- **As** Ana **I want** my family's credentials to reach only the routes built for families **so that** workforce features inherited from Track (screenshots, sessions, keystroke counts) can never run on my child's computer.
- **Traces to:** FR-6, NFR-1, NFR-6, RK-9, RK-12, ADR-0014, ADR-0001
- **Design:** none.

**Acceptance criteria**
1. Given a route registered without `config.audience`, When the API starts, Then startup fails with an error naming the route (`onRoute` hook test).
2. Given a family org's user session or device credential, When it calls any route whose audience is not `family` or `shared`, Then the response is 403 `not_available`; a CI test enumerates every route × auth mode × org kind and asserts the status table.
3. Given a family device credential, When it calls `/v1/ingestion/event-batches`, `/v1/sessions*`, `/v1/screenshots/*`, `/v1/device/policy`, `/v1/device/projects`, `/work-limits`, `/schedule-today` or `/update`, Then each returns 403 `not_available` and stores 0 rows.
4. Given any org with `kind = 'family'`, When `policy.resolveFor` runs, Then `screenshots.enabled`, `capture_domains` and `capture_window_titles` are `false` whatever the plan or input (resolver unit test).
5. Given a new child is created, Then `users.tracking_enabled = false` (today `true` at `family/service.ts:126`).
6. Error state: the 403 body carries `code: "not_available"` and a catalogue message key, rendered in the caller's language (EN and FR keys exist).

**Notes:** the agent treats 403 `not_available` on a Track route as "discard the batch and stop Track capture" (OK-115 covers the agent side). Track columns are dropped by the beta gate in E4 (OK-404).
**Definition of done:** shared DoD; the route × audience table is committed as a snapshot and reviewed when it changes.

### OK-103: Family-table migration lint
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-101
- **As** the engineer **I want** CI to refuse a family table without tenant isolation **so that** isolation does not depend on remembering it in each migration.
- **Traces to:** NFR-6, NFR-25, ADR-0013, ADR-0014
- **Design:** none.

**Acceptance criteria**
1. Given a migration that creates a table with a `child_id`, `device_id` or `organization_id` column, When CI runs the lint, Then it fails unless the table has `organization_id NOT NULL`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, the `tenant_isolation` policy using `rd_org_visible(organization_id)`, and the composite FK `(organization_id, child_id) → child_profiles(organization_id, user_id) ON DELETE CASCADE` (and `(organization_id, device_id) → devices(organization_id, id)` where present).
2. Given a table on the global allow-list (`category_map`, `signed_lists`, `protected_resources`, `config_flags`, `jurisdiction_rules`, `plan_entitlements`, `pulse_aggregates`, `misuse_reports`, `incident_register`, `erasure_ledger`, `account_bans`, and, per recheck RC-11, `data_access_log` and `child_tombstones`), Then the lint passes it; `rd_app` has SELECT only on the first six and no grant on the rest; `data_access_log` is readable only by `rd_platform` and `rd_system`, and erasing a child never cascades into it (integration test: erase a child, the child's `data_access_log` rows remain).
3. Given a row inserted with family A's `organization_id` and family B's `child_id`, Then the insert fails with a foreign-key violation (integration test).
4. Given the lint fails, Then its message names the table and the missing item.

**Notes:** runs against the migrated schema (`information_schema` and `pg_policies`), not by parsing SQL.
**Definition of done:** shared DoD; lint is a required CI check.

### OK-104: Family schema baseline: ISO jurisdictions, tier boundary, child CHECKs
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-101, OK-103
- **As** Ana **I want** each child's rules and privacy tier to follow where they live and their age, from one stored date **so that** Maya in Québec gets teen settings at 14 and Leo in Ontario at 13, the same way on every screen.
- **Traces to:** FR-4, FR-13, NFR-1, NFR-25, ADR-0013, ADR-0006
- **Design:** none (data model; consumed by `AddChild.dc.html` in OK-141).

**Acceptance criteria**
1. Given migration 031, Then `child_profiles.jurisdiction` accepts `^[A-Z]{2}(-[A-Z0-9]{1,3})?$` with an FK to `jurisdiction_rules`, and `jurisdiction_rules` is seeded with at least `ZZ`, `EU`, `CA`, `CA-QC`, `US`, `GB`, `FR`, `DE` with `teen_age` 13 except `CA-QC` = 14, and fallback chains `CA-QC → CA`, `FR → EU → ZZ`.
2. Given an unlisted country code (e.g. `NZ`), When rules are resolved, Then the `ZZ` defaults apply (unit test on the fallback chain).
3. Given a child born 2014-05 in `CA-QC` with timezone `America/Toronto`, Then `category_tier_from = 2028-05-01`; in `CA`, `2027-05-01` (unit tests at month boundaries, including December → January and a DST month).
4. Given any `users` row with `org_role = 'child'`, Then a CHECK forbids `password_hash IS NOT NULL` or `tracking_enabled = true`; the migration sets `tracking_enabled = false` for existing children (0 rows violate after migration).
5. Given migration 031, Then children have their own `locale` and `timezone`, and `organizations.data_region` is `'ca'` by default.
6. Error state: Given an insert with jurisdiction `QC` or `ca-qc`, Then it is rejected by the CHECK (400 `validation` at the API, OK-140).

**Notes:** replaces the `region` CHECK enum of migration 030 (seed data only, no real families). `category_tier_from` is the only tier implementation; `tierAt`, the trigger and `ChildDTO.teen` read it (OK-105).
**Definition of done:** shared DoD; migration is expand/contract safe (previous image passes against the new schema in CI).

### OK-105: Visibility module: one tier, typed DTO unions, database guard
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 8 · **Depends on:** OK-104
- **As** Sam (15) **I want** my parents to see only time by category, enforced by the server on every surface, and never anything about help lines or health sites **so that** a bug in one screen cannot show them my apps, sites or a crisis-line visit.
- **Traces to:** FR-5, FR-77, NFR-2, G-5, ADR-0006, ADR-0012
- **Design:** none (consumed by every E1 board).

**Acceptance criteria**
1. Given a child, When `visibility.tierAt(child, instant)` runs, Then it returns `category` when `instant::date ≥ category_tier_from` in the child's timezone, else `detail`; a pending downgrade (OK-142) keeps `category` until it applies (unit tests for Sam, Maya and Leo at T−1 day, T, T+1 day).
2. Given each surface builder (`shapeToday`, `shapeDay`, `shapeActivity`, `shapeAlert`, `shapeNotification`, `shapeSummary`, `shapeExport`), Then it returns a discriminated union `{tier:'detail', …} | {tier:'category', …}` and the `category` variant's TypeScript type has no `apps`, `app`, `sites`, `domain`, `videos`, `title`, `browser` or blocked `target` field (a type-level test fails compilation if one is added).
3. Given a category-tier builder, Then it reads only `screen_time_days`, `usage_category_days` and `blocked_attempts` counts (query-log assertion in the integration test).
4. Given migration 035, When an insert or update on `usage_app_days`, `activity_sites`, `video_views`, or `blocked_attempts` with `target <> '*'` targets a category-tier child, Then the trigger raises `teen_detail_forbidden`; When the domain or app is on the protected list for the child's jurisdiction, Then it raises `protected_resource` (0 rows stored, for any age).
5. Given a detail-tier builder and a protected domain somehow present in a stored row, Then the builder omits it (defence in depth; seeded directly in the test bypassing ingestion with the trigger disabled).
6. Given Sam (teen) and Maya (under-13), Then the same builder output is used by the parent endpoint and the device endpoint (shared function, asserted in OK-139).

**Notes:** the module is the only place that decides what a parent of a teen may see; the web app renders DTOs and never decides (architecture C1). Ingestion filtering (`usage.v1`) is OK-116 and calls this module.
**Definition of done:** shared DoD; a lint rule forbids importing usage tables outside `visibility` and `usage`.

### OK-106: Protected resources list and refusals
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-104, OK-105
- **As** Maya **I want** Kids Help Phone / Jeunesse, J'écoute and health sites to be always open and never reported **so that** I can get help privately whatever my rules are.
- **Traces to:** FR-77, LQ-8, ADR-0012
- **Design:** `Rules.dc.html` (refusal message, protected line); `ChildHome.dc.html` (E2 renders the list).

**Acceptance criteria**
1. Given the seed, Then `protected_resources` holds at least Kids Help Phone / Jeunesse, J'écoute, 988, Trevor Project, Interligne and 811 entries for `CA` and `CA-QC`, each with `name_en`, `name_fr`, `kind` and `reviewed_at`; `rd_app` has SELECT only.
2. Given Ana's session, When she calls `GET /v1/family/protected-resources`, Then she receives the entries for her children's jurisdictions in her language.
3. Given Ana saves a family or child rules document whose `blocked_domains` contains `kidshelpphone.ca` (or a subdomain of a protected domain), Then the response is 422 `protected_resource` and the UI shows "This is a help line. Openkin keeps help lines open for every child." (EN and FR); nothing is saved.
4. Given the API user tries to write `protected_resources`, Then the database refuses (permission denied); writes happen only via `/platform` with two-person approval (E3/E4).

**Notes:** inclusion in signed rules is OK-113; the ingestion drop is OK-116; the summary line is OK-129.
**Definition of done:** shared DoD; the list's source and reviewer (trust-and-safety advisor) recorded in the seed file header.

### OK-107: Family email templates without child data
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101
- **As** Ana **I want** Openkin's emails to tell me only that something needs my attention **so that** nothing about my children sits in my inbox, my email provider or a shared screen.
- **Traces to:** FR-39 (guard), NFR-4, NFR-16, ADR-0009
- **Design:** none (email); copy from PRD P2.

**Acceptance criteria**
1. Given `FAMILY_EMAIL_TEMPLATES = ['new_request','needs_attention','account_security','consent_status']`, When `notify()` is called for a family org without `emailTemplate` and `ref`, Then it throws; with them, it stores the template key and `ref_type`/`ref_id` and generic `title`/`body` keys only (migration 034 CHECK rejects text).
2. Given a queued family email, When `sendNotificationEmail` runs, Then it reads only `email_template` and the recipient (never `title` or `body`), and renders subject and body from `email.family.<template>.{subject,body}`: EN "There's a new request in Openkin" / "Openkin needs your attention", and the FR keys, chosen by the parent's language.
3. Given a family-org notification row without a template, Then no email is sent, the row is marked `email_refused`, and `email_refused_total` increments (alarm wired in OK-151).
4. Given the email, Then the sender name and footer read "Openkin" (no organisation name), and the link goes to `/family/requests` or `/family/alerts` with no child id.
5. Given the test `family-email-privacy.test.ts`, When it runs the seed, triggers every family notification kind and renders every queued email in EN and FR, Then no seeded child name, family name ("Moreno"), note, domain, app, title or category appears in subject, text or HTML.
6. Accessibility: the HTML email has a plain-text alternative, `lang` set to `en` or `fr-CA`, and a link with descriptive text ("Open Openkin"), not "click here".

**Notes:** `notificationEmail()` stays for non-family orgs only. Remaining account emails (signup, reset, consent status) are E3.
**Definition of done:** shared DoD; the privacy test is required in CI.

### OK-108: Consent gate and seeded consent record
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-101
- **As** Ana **I want** no device to connect and no data to leave my child's device until I have proven I am the parent **so that** Openkin collects nothing about a child without verifiable parental consent.
- **Traces to:** FR-79, NFR-17, LQ-1, ADR-0004
- **Design:** `ConnectDevices.dc.html` (consent state rendered in OK-146).

**Acceptance criteria**
1. Given a family with no `consent_records` row in status `verified`, When any route marked **[VPC]** is called (link approval, `/v1/device/usage`, `/v1/device/requests`, `/v1/device/heartbeat` and every other `/v1/device/*` route), Then it returns 403 `consent_required` and stores 0 rows; `consent_gate_refusals_total` increments.
2. Given a `verified` record, Then the same calls proceed (200/201).
3. Given a record in `pending`, `rejected` or `revoked`, Then the gate behaves as "no consent" (403).
4. Given `GET /v1/family`, Then it returns `consent: {status, methods[]}` with `methods` from `jurisdiction_rules.vpc_methods`.
5. Given the `seeded` method, When `NODE_ENV=production` and the counsel flag is off, Then creating a `seeded` record is refused by code (unit test); in dev and staging the seed (OK-119) creates one.
6. Error state: the 403 body has `code: "consent_required"` and a catalogue key that the web app renders as "We couldn't confirm you're Maya's parent. No device can connect until we do" (EN and FR, OK-146).

**Notes:** methods (Stripe card, signed form) are E3 (OK-305, OK-306). Consent records never hold card data.
**Definition of done:** shared DoD; a CI test enumerates every `[VPC]` route and asserts 403 without consent.

### OK-155: Write path for public (unauthenticated) routes
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101, OK-103
- **As** the engineer **I want** one defined, tested way for an unauthenticated route to write a family's rows **so that** enrollment, the extension-uninstall signal, the Stripe webhook and signup can work under fail-closed tenancy without opening a cross-family write.
- **Traces to:** NFR-6, FR-18, FR-38, FR-79, ADR-0014 (amendment), recheck RC-1
- **Design:** none.

**Acceptance criteria**
1. **Rule (ADR-0014 amendment, recorded in the ADR):** a `public` route may write tenant rows only after an allow-listed `SECURITY DEFINER` function has verified a secret (enrolment code hash, uninstall-nonce hash, Stripe signature reference, signup verification token) and returned exactly one `organization_id`; the route then runs its writes inside `withScope(thatOrg)` in the same transaction. A write that needs no org (signup creating a new org) uses a named definer **write** function (`rd_signup_create_org`) on the same CI allow-list. No other public write path exists.
2. Given each public writer in E1 — `POST /v1/devices/enroll` (`devices`), `POST /v1/x/u/:nonce` (`family_alerts` `extension_off`), and the Stripe webhook and signup paths stubbed for E3 — When it is called with a valid secret, Then rows are written only for the org the definer function returned (integration test with two families asserts 0 rows written to the other family).
3. Given an invalid, expired or replayed secret, Then the definer function returns no org, the route returns 404 (`/v1/x/u`) or 410 `link_expired` (enroll), and 0 rows are written in any family.
4. Given a public route that attempts a tenant write without entering a verified scope, Then FORCE RLS `WITH CHECK` refuses it (test proves the fail-closed default) and the route returns 500 with no row content in the body.
5. Given CI, Then a test enumerates every `public`-audience route, marks each as read-only or as a writer, and fails when a writer has no isolation test or uses a function not on the allow-list.

**Notes:** the recheck (RC-1) found that enroll, the uninstall signal, the Stripe webhook and signup all write tenant rows from `NO_SCOPE`. E3 reuses this rule for the webhook and signup (OK-303, OK-305).
**Definition of done:** shared DoD; ADR-0014 gains a "Public writes" section; architecture §5.1 and §8.1 updated to match.

### Slice 1 — Thin: one child end to end through the existing Rust agent

### OK-109: Approve a device link with the attestation
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 8 · **Depends on:** OK-101, OK-108, OK-155
- **As** Ana **I want** to sign in on Maya's computer, check the code, pick Maya and confirm the computer is used by my child under 18 **so that** only my child's device is connected, and there is a record that I said so.
- **Traces to:** FR-18, FR-78, FR-79, NFR-9, ADR-0014, ADR-0004
- **Design:** `/connect` approval page (no board; tokens and voice from `ConnectDevices.dc.html`); copy from PRD P1 step 4.

**Acceptance criteria**
1. Given the agent calls `POST /v1/devices/link-requests {device_name, os, install_fingerprint}`, Then the server stores the request with a hashed secret, the fingerprint HMAC (server pepper), the requester's network prefix and a **10-minute TTL**, and returns `{request_id, user_code, poll_secret, approve_url}` with a signed nonce in `approve_url`.
2. Given Ana opens `approve_url` and signs in, When the page loads `GET /v1/devices/link-requests/:id?n=<nonce>`, Then it shows "Is this code ABCD-EFGH? Only approve if it is on the screen in front of you.", a picker of her children and the statement "This computer is used by my child, <Name>, who is under 18"; Given a wrong or missing nonce, or another family's session, Then 404.
3. Given Ana picks Maya and ticks the statement, When she approves, Then `device_attestations` stores parent, child, device request, `statement_version` and time; `audit_logs` has `device.link_approved`; the other parent receives an in-app notice "New device connected for Maya" (template key, OK-107).
4. Given the approval omits the attestation or `confirmed: false`, Then 422 `attestation_required` and nothing is stored.
5. Given no verified consent, Then 403 `consent_required` and the page shows the consent state copy (OK-146).
6. Given the request is older than 10 minutes, Then approve and token return 410 `link_expired`, and the agent shows "This code expired. Start again on this computer." (E13); no partial binding is stored.
7. Given the approver's network prefix differs from the requester's, Then the page asks for an extra confirmation before the approve button is enabled.
8. Given the agent polls `POST …/:id/token`, Then it receives the enrollment code exactly once.
9. EN and FR: every string on the page renders in the parent's language. Accessibility: the code is announced by screen readers character by character (`aria-label` with spaces); keyboard path Sign in → pick child → tick → Approve; axe 0 serious/critical.
10. Deny: Given Ana taps "This isn't my child's computer", Then `POST …/deny` with the nonce marks it denied and the agent shows that it was refused.

**Notes:** **TTL decision: 10 minutes** (PRD FR-18 and E13; coordinator decision on recheck RC-3). **Architecture follow-up:** §3.3, §4.2, §6.2 and §8.2 S5 say 5 min (R2-8); update them to 10 min, keeping the nonce, network comparison and other-parent notice as the phishing mitigations. Fixes `approveLinkRequest`/`viewLinkRequest`/`denyLinkRequest` in `devices/links.ts`.
**Definition of done:** shared DoD; architecture TTL follow-up raised on the architecture document; Playwright test on the approval page with seeded link requests.

### OK-110: One device, one child, one family
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-109
- **As** Ana **I want** a computer to belong to one child in one family, and both families told if it is re-enrolled **so that** nobody can quietly attach a device that another family (or an abuser) already monitors.
- **Traces to:** FR-18, FR-78, FR-4, RK-15, ADR-0013
- **Design:** `ConnectDevices.dc.html` ("One device belongs to one child").

**Acceptance criteria**
1. Given a device bound to Maya, When Ana approves a link from the same fingerprint for Leo, Then 409 `device_bound` and the page shows "In this version, one computer belongs to one child." (E15, EN and FR).
2. Given a fingerprint active in family A, When family B approves a link for it, Then family A's credential is revoked (its next device call → 401 `device_revoked` after the signed `ended` of OK-144 is delivered or 7 days pass), and both families get a `device_reenrolled` alert whose `data` is `{device_name}` only (no names, emails or ids of the other family; JSON key assertion).
3. Given re-enrolment in the **same** family, Then the old device row gets `replaced_by` and today's budget folds both rows with `max()` per local date (no double count; integration test).
4. Given a category-tier child was removed in the last 90 days and a new child is bound to the same fingerprint, Then the binding is accepted but the new child's tier change follows downgrade protection (OK-142) via `child_tombstones`.
5. Given the fingerprint, Then the API never returns it or its HMAC in any response (contract test).

**Notes:** fingerprint = SHA-256(OS machine id ‖ "openkin-device-v1") on the client, HMAC with a pepper in Secrets Manager on the server.
**Definition of done:** shared DoD.

### OK-111: Enrollment with a device key and a pinned signing-key set
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-109, OK-155
- **As** Ana **I want** Maya's computer to accept rules only when they are signed by Openkin's keys and to prove its own identity on every call **so that** a child with a local proxy can't forge rules or replay another device's credential.
- **Traces to:** FR-18, FR-29, NFR-7, ADR-0008
- **Design:** none.

**Acceptance criteria**
1. Given a valid enrollment code, When the agent calls `POST /v1/devices/enroll {code, os, os_version, device_public_key}`, Then the server creates the device bound to the child and returns `{device_credential, signing_keys: [{key_id, public_key, status: current}, {key_id, public_key, status: next}]}`.
2. Given an enrolled device, When it calls any `/v1/device/*` route without a valid `x-ok-sig` signature (method, path, body hash, timestamp within ±5 min) by its device key, Then 401 `unauthenticated`.
3. Given a reused or expired enrollment code, Then 410 `link_expired`; Given more than the rate limit, Then 429 `rate_limited`.
4. Given `os` is `android` or `ios`, Then the link and enroll schemas accept it (R2/R3 ready).
5. Given a credential is revoked, Then within 60 s (credential cache TTL) every call with it returns 401 (integration test with a frozen clock).

**Notes:** the agent side of the key pair and verification is OK-115; credential rotation and the signer service are beta-gate items in E4.
**Definition of done:** shared DoD; contract in `packages/contracts/src/family-device.ts`.

### OK-112: Rules API: revision check, always-allowed apps, sub-field resolution, grants
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-101, OK-106
- **As** Ana **I want** to save family and per-child rules safely even when Marc edits at the same time **so that** neither of us silently overwrites the other and each child gets exactly the rule we set.
- **Traces to:** FR-21, FR-22, FR-25, FR-29, NFR-9, ADR-0008
- **Design:** `Rules.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/children/:id/rules`, Then the response holds the child document, the resolved rules, `sources` per **sub-field** (`daily_budget.<weekday>`, `web.*`), active `rule_grants` listed separately, and `version`.
2. Given `PUT` with `version: 7` while the stored version is 7, Then it saves, returns `version: 8`, bumps `organizations.policy_revision`, emits `NOTIFY rules_changed '<org>:<revision>'`, and writes `audit_logs` `family.rules_changed` with field names only (no values).
3. Given `PUT` with a stale version, Then 409 `stale_revision` and nothing changes.
4. Given `daily_budget` values outside 0–1440 or a non-integer, Then 400 `validation` (paths only, never values).
5. Given `always_allowed_apps` (≤ 200, default `[]`) and an app in both `blocked_apps` and `always_allowed_apps`, Then 422 `rule_conflict`.
6. Given Maya's child document overrides only `daily_budget.sat`, Then the resolver takes Saturday from Maya and every other weekday from the family document (unit test of child → family → default per sub-field).
7. Given an active `rule_grant` for `khanacademy.org`, Then the resolved `allowed_domains` contains it and Maya's document is unchanged.

**Notes:** reworks `familyRulesSchema` (`contracts/src/family.ts:52–74`) and the resolver (`:96–110`).
**Definition of done:** shared DoD.

### OK-113: Signed `family-rules.v1` payload and the sync long-poll
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-111, OK-112
- **As** Maya's computer **I want** to learn about a rule change within seconds and receive one signed document with everything I enforce and show **so that** Ana's change applies within a minute and Maya sees it.
- **Traces to:** FR-29, FR-1, FR-2, FR-77, NFR-7, NFR-11, ADR-0008
- **Design:** none (consumed by `TrayPopover.dc.html`, `ChildHome.dc.html` in E2).

**Acceptance criteria**
1. Given `GET /v1/device/family-rules`, Then the response is `{payload_b64, signature_b64, key_id}` and the payload holds `type:'family-rules'`, `schema:'family-rules.v1'`, `revision`, `issued_at`, `not_after = issued_at + 8 d`, `server_time`, `device_id`, `lifecycle {state}`, resolved `rules` (grants unioned), `protected_domains[]`, `protected_apps[]`, `category_map_version`, `signed_lists`, `resolver {endpoint_id}`, `child {tier, language, timezone, adults:[{name}]}`, `facts` and `bonus`.
2. Given the payload, Then `adults` contain names only — no email (JSON key assertion) — and no other child's data.
3. Given `GET /v1/device/sync?revision=41&inbox=…` held open, When a rules save bumps the revision to 42, Then the long-poll returns `{policy_revision: 42}` within 2 s (integration test); with no change it returns 304/empty at ≤ 25 s.
4. Given an answer or alert for this child, Then `NOTIFY child_inbox` wakes the long-poll without changing `policy_revision` unless signed content changed.
5. Given the device's credential is revoked or consent is missing, Then 401 / 403 `consent_required` respectively.
6. Given the sync per-credential limit (1 concurrent), Then a second concurrent sync returns 429.

**Notes:** NOTIFY lost → the device learns the revision at its next heartbeat (architecture §11).
**Definition of done:** shared DoD; `rules_propagation_seconds` emitted from `policy_receipts`.

### OK-114: Rules screen (thin): tabs, daily budget, a child override
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-112, OK-149 (shell can be stubbed)
- **As** Ana **I want** to set the daily screen time for everyone and change Saturday for Maya only **so that** each child's budget fits them without repeating the family's rules.
- **Traces to:** FR-21, FR-22, NFR-15, NFR-16, NFR-21, NFR-22
- **Design:** `Rules.dc.html` (tabs Everyone | Maya | Leo; "Daily screen time Edit"; "Maya differs").

**Acceptance criteria**
1. Given the seeded family, When Ana opens Rules, Then tabs read Everyone | Maya | Leo | Sam, and the daily screen time shows Mon–Sun bars with values ("2 h", "3 h", "1h30") matching the resolved rules.
2. Given the Maya tab, When Ana sets Saturday to 4 h and saves, Then the confirmation reads "Saved. Maya's devices will use the new rules within a minute." and Saturday shows "Maya differs"; a **Reset to family** control restores the family value and removes the badge.
3. Given "No limit" for a day, Then it saves as no limit and renders "No limit" (EN and FR).
4. Given a stale save (Marc saved first), Then the message reads "These rules changed since you opened them. Reload to see Marc's changes." with a Reload button; nothing is overwritten.
5. Given the network fails, Then "That didn't work. Nothing changed. Try again in a moment." shows and the form keeps Ana's edits.
6. Given the parent's language is FR, Then every label, weekday and duration renders from the FR catalogue and locale (e.g. "4 h", weekday names in French).
7. Accessibility: the tabs are a `tablist` with arrow-key navigation; each weekday bar has a text value; the "differs" badge is announced ("Maya differs from the family rule"); targets ≥ 44 px on phones; axe 0 serious/critical.
8. Teen variant: Given the Sam tab, Then the budget editor is identical (rules are not tier-restricted for the parent).

**Notes:** routines, apps and web rows are added in OK-127–OK-129.
**Definition of done:** shared DoD; board checklist for the budget section.

### OK-115: Rust agent: verify, fetch and sync family rules
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 8 · **Depends on:** OK-111, OK-113
- **As** Maya's computer **I want** to verify, store and apply the family rules document **so that** the rules Ana saved hold on the device, even offline, and a forged or old document is refused.
- **Traces to:** FR-29, FR-21, NFR-7, NFR-14, ADR-0008, ADR-0003
- **Design:** none (tray rendering is E2).

**Acceptance criteria**
1. Given `rd-agent-core`, Then a new `FamilyRulesDocument` type parses `family-rules.v1` without `user_id`, `project_id` or `settings` (today's `PolicyDocument`, `policy.rs:411–428`, cannot).
2. Given a payload signed by a `key_id` not in the pinned key set, an altered byte, a `type` other than `family-rules`, an unknown major `schema`, a different `device_id`, or `now > not_after`, Then the agent rejects it and keeps the last good document (unit test per case).
3. Given a revision lower than the stored floor, Then it is rejected; an equal revision is accepted only if the bytes are identical (fixes today's `<` rule at `policy.rs:612`).
4. Given a valid newer document, Then the agent stores it, raises the revision floor in a service-owned store, and reports `applied_policy_revision` in its next heartbeat.
5. Given the agent runs the sync loop, When the long-poll returns a new revision, Then it fetches and applies within 5 s; when the server is unreachable, it keeps enforcing the cached document until `not_after`.
6. Given a family credential, Then Track capture never starts, and a 403 `not_available` from a Track route makes the agent discard that batch and stop Track capture.

**Notes:** device-key request signing (`x-ok-sig`) is implemented here for the calls the agent makes in slice 1. Enforcement UI and lock are E2.
**Definition of done:** shared DoD (Rust: `cargo test`, `clippy -D warnings`); CI job builds the agent on Windows and macOS runners.

### OK-116: Ingestion contract `usage.v1` for apps, sites and videos
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 8 · **Depends on:** OK-105, OK-106, OK-108
- **As** Ana **I want** usage from any child device to arrive through one strict contract that keeps only what the child's age allows **so that** under-13 detail is accurate, and nothing about a teen's apps, sites or videos, a help line, or a full URL is ever stored.
- **Traces to:** FR-42, FR-6, FR-5, FR-77, FR-43b (flag), NFR-1, NFR-2, ADR-0007, ADR-0011, ADR-0006
- **Design:** none (feeds `Activity.dc.html`, `TeenActivity.dc.html`, `ParentToday.dc.html`, `ChildDay.dc.html`).

**Acceptance criteria**
1. Given a valid `usage.v1` body for Maya (detail tier), Then `screen_time_days`, `usage_category_days`, `usage_app_days`, `activity_sites`, `blocked_attempts` and (flag on) `video_views` rows are upserted per `(child, device, local_date)` and the response is 200 `{accepted_days, stored, server_time}`.
2. Given the same body replayed, Then row counts are unchanged and values replaced (idempotent snapshot).
3. Given a body containing `url`, `content`, `message`, `keystrokes` or any unknown key, or a `domain` containing `/`, `?` or `#`, Then 400 `forbidden_field` and 0 rows stored; the error lists paths, never values.
4. Given the same apps, sites, videos and blocked targets for Sam (category tier) — including days dated before his switch — Then only `screen_time_days`, `usage_category_days` and `blocked_attempts` with `target = '*'` are stored (0 detail rows, DB assertion).
5. Given a category-tier `limit_events` entry containing `app_id` or `domain`, Then 400 `forbidden_field`.
6. Given a protected domain (e.g. `kidshelpphone.ca`) or protected app for any child, Then it is dropped and 0 rows mention it; `ingest_dropped_total{reason="protected"}` increments; the response does not echo it.
7. Given the `youtube_titles` flag off for the child's jurisdiction, Then `videos` are dropped; on, they are stored with `title` ≤ 200 characters.
8. Given a `local_date` more than 8 days old, later than the child's local today (10-min tolerance across midnight), or a `started_at` more than 10 min in the future, Then that day is rejected (400 for the day, others accepted).
9. Given a missing `category`, Then it is filled from `category_map`, else `other`.
10. Given a trigger raise on one row, Then only that row is dropped (savepoint), the rest stored, `db_trigger_violations_total{reason}` increments.
11. Given no verified consent, Then 403 `consent_required`.

**Notes:** limit events → alerts are OK-133. A CI test posts the forbidden-field set to **every** device endpoint (NFR-1 "0 acceptances").
**Definition of done:** shared DoD; zod contract exported to JSON Schema (OK-118).

### OK-117: Rust agent: minimal `usage.v1` producer
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-115, OK-116
- **As** Ana **I want** Maya's real computer to report today's total and category minutes **so that** Today shows real time used before the full computer app exists.
- **Traces to:** FR-42, FR-31, ADR-0003
- **Design:** none.

**Acceptance criteria**
1. Given the agent's existing aggregation, Then every 5 minutes and on reconnect it posts `usage.v1` with `total_minutes` and `categories` for each local day not yet acknowledged (≤ 8 days back).
2. Given the child is category tier (from the signed `child.tier`), Then the payload contains no `apps`, `sites` or `videos` keys (unit test).
3. Given a 400 for a day, Then the agent drops that day and does not retry it forever (max 3 attempts).
4. Given offline, Then uploads queue in the SQLite outbox and send on reconnect.

**Notes:** apps, sites, videos and blocked attempts come from E2 (extension, enforcement).
**Definition of done:** shared DoD (Rust).

### OK-118: Cross-language contract tests (zod ↔ Rust)
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-113, OK-115, OK-116
- **As** the engineer **I want** CI to prove that the API and the Rust agent agree on every wire shape and signature **so that** a contract change cannot break enforcement on children's computers silently.
- **Traces to:** NFR-25, NFR-24, FR-29, FR-42, ADR-0003, ADR-0008
- **Design:** none.

**Acceptance criteria**
1. Given `packages/contracts`, Then CI exports JSON Schema from the zod schemas for `family-rules.v1`, `usage.v1`, `heartbeat.v1`, `device-request.v1`, `sync` and the link/enroll bodies.
2. Given Rust serde fixtures for each, Then CI validates every fixture against the exported schema and deserialises every API-produced example in Rust; any mismatch fails the build.
3. Given CI signs a `family-rules.v1` payload with a test key set, Then the Rust verifier accepts it; a payload with one byte changed is rejected.
4. Given a schema change that is not additive within the major version, Then the check fails with the offending path.
5. Given a client release whose contract version the production API does not accept, Then the release job fails (contract policy rule 4; stubbed against staging in E1).

**Notes:** Kotlin and Swift fixtures join in R2/R3 (OK-5nn, OK-8nn).
**Definition of done:** shared DoD; the job is required on `main`.

### OK-119: Seed data v1: the Moreno family through ingestion
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-108, OK-116
- **As** the engineer **I want** a realistic family seeded through the real ingestion path **so that** every screen can be built and tested before the child apps exist, under the same privacy rules as production.
- **Traces to:** FR-48, FR-5, FR-77, NFR-2
- **Design:** all E1 boards (data values match the boards where possible: "Saturday, Oct 31 · The Morenos").

**Acceptance criteria**
1. Given `pnpm db:seed`, Then the Moreno family exists with Ana and Marc (parents), Maya (12, `CA-QC`, French), Leo (9, `CA`), Sam (15, `CA`, teen), a `seeded` consent record, a MacBook for Maya and a Windows laptop for Sam, and 7 days of usage posted through `POST /v1/device/usage` (not raw SQL).
2. Given the seed, Then Sam has 0 detail rows and there are 0 protected rows, although the seed posts Sam's apps and a `kidshelpphone.ca` visit for Maya (assertions at the end of the seed).
3. Given a second, smaller family, Then cross-family isolation tests have data.
4. Given the seed runs twice, Then it is idempotent (same row counts).

**Notes:** v2 adds requests, alerts and every device state (OK-147).
**Definition of done:** shared DoD; seed documented in `apps/api/README`.

### OK-120: Today API: tier-shaped child cards
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105, OK-119
- **As** Ana **I want** one call that tells me how each child's day is going **so that** Today loads fast and shows Sam's time by category without his apps.
- **Traces to:** FR-31, FR-5, FR-22, FR-17, NFR-10, ADR-0006
- **Design:** `ParentToday.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/today`, Then it returns the date and family name and, per child, a `ChildCardDTO` union: `{tier:'detail', top_apps[≤3]}` or `{tier:'category', categories[≤3]}`, plus `time_left`, `budget` (today's weekday, child's timezone, plus today's bonus), `state` (`routine`/`paused`/`limit_reached`/`normal`), `devices_line` facts and `open_requests[]`.
2. Given usage from two of Maya's devices, Then `time_left` = budget + bonus − sum of both (shared budget; a re-enrolled device folded by `max()`).
3. Given Sam, Then the JSON contains no `top_apps` key and no seeded app string (contract test).
4. Given a child with 0 devices, Then the card carries `state: 'no_devices'`.
5. Given a device last heard within 10 min, Then `devices_line` marks it online; otherwise "last seen" with the timestamp.
6. Given 10k seeded families, Then p95 ≤ 300 ms (measured in OK-153).

**Notes:** `/v1/family/children/:id/today` is deleted (no alias).
**Definition of done:** shared DoD.

### OK-121: Today screen
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-120, OK-149
- **As** Ana **I want** to see at a glance each child's time left, what they're doing and any request waiting **so that** I can check the day in a few seconds between meetings.
- **Traces to:** FR-31, FR-5, NFR-14, NFR-15, NFR-16, NFR-21, NFR-22
- **Design:** `ParentToday.dc.html`.

**Acceptance criteria**
1. Given the seeded family, Then the header reads the localised date and "The Morenos"; each child card shows initial and colour, name, "12 · MacBook online" style status line, "25 min left of 3 h", a meter, and the state when not normal.
2. Under-13: Maya's card lists up to three apps with time ("Minecraft 1 h 10").
3. Teen: Sam's card shows "1 h 10 left of 2 h · Social, Video, Games" and the DOM contains no seeded app, site or title string (DOM tier test).
4. Given an open request, Then a banner at the top reads "Maya asks for 15 more minutes" with the note in quotes and an **Answer** button that opens Requests and alerts on that request.
5. Given a child with no devices, Then the card reads "No devices yet. Add Maya's computer to see today here." with a link to Connect devices.
6. Given the page regains focus, Then data refreshes (no reload needed).
7. Error state: Given the API fails, Then "That didn't work. Try again in a moment." with Retry; offline behaviour is OK-149.
8. EN and FR: all text from the catalogues; in FR the duration format follows the locale. Accessibility: each meter has `role="meter"` with `aria-valuetext` "25 minutes left of 3 hours"; the banner is a landmark region with a heading; axe 0 serious/critical; Answer is ≥ 44 px and in the bottom 40 % on a 360×780 viewport when the banner is shown (NFR-21 check at that viewport).

**Notes:** the board's Leo "Roblox paused" line depends on FR-27 (stretch); without pause, the seed shows normal state.
**Definition of done:** shared DoD; board checklist.

### OK-122: Device requests: more time and unblock a site
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-108, OK-107, OK-111
- **As** Maya **I want** to ask for more time or to unblock a site from my computer **so that** I can ask once, calmly, instead of nagging.
- **Traces to:** FR-34, FR-35, FR-28, FR-39, FR-79, NFR-11, ADR-0009
- **Design:** `AskMore.dc.html` (child side, E2); `Requests.dc.html`.

**Acceptance criteria**
1. Given `POST /v1/device/requests {kind:'more_time', minutes:15, note}` with minutes ∈ {15, 30, 60}, Then 201; `expires_at = max(child's local midnight, created + 30 min)`; both parents get an in-app notification (template `new_request`, reference only) in the same transaction, and an email job is queued.
2. Given an open `more_time` request for the child, Then a second returns 409 `request_open`; the 11th request of the child's local day returns 429 `rate_limited`.
3. Given a note over 140 characters, or minutes not in the set, Then 400 `validation`.
4. Given `allow_requests` is off for the child, Then 403 `requests_disabled`.
5. Given `{kind:'unblock_site', target:'scratch.mit.edu'}`, Then 201 with the registrable domain validated; a path or query → 400 `forbidden_field`.
6. Given no consent, Then 403 `consent_required`.
7. Given the request is created, Then a parent notification exists ≤ 10 s later (`request_to_notification_seconds`, NFR-11).
8. Teen and under-13: both may send these kinds; the note and target are stored as asked (PRD §5.9 "as asked").

**Notes:** `rule_change` and `unblock_app` (FR-35b) are E2 backlog.
**Definition of done:** shared DoD.

### OK-123: Answer a request: first answer wins, bonus, grants, expiry
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-122, OK-113
- **As** Ana **I want** my answer applied once, quickly, and Marc told if I answered first **so that** Maya gets one clear answer and we never double-grant.
- **Traces to:** FR-36, NFR-9, NFR-11, ADR-0008
- **Design:** `Requests.dc.html`.

**Acceptance criteria**
1. Given `POST /v1/family/requests/:id/answer {decision:'approve', minutes:15, note}`, Then one conditional `UPDATE … WHERE status IN ('open','talking') RETURNING` marks it approved, `daily_bonuses` for the child's local date increases by 15, `audit_logs` has `request.answered`, and `NOTIFY child_inbox` fires.
2. Given Marc answers the same request after Ana, Then 409 `already_answered {answered_by_name:'Ana', answer:'+15 min'}` and nothing changes.
3. Given `decision:'approve'` for `unblock_site`, Then a `rule_grants` row (`kind:'domain'`) is written, Maya's rules document is untouched, and `rules_changed` fires because signed content changed.
4. Given `decision:'not_now'`, Then nothing changes besides status and note.
5. Given the `requests.expire` job runs every minute, When an open request passes `expires_at`, Then its status is `expired`; Given the job runs at 23:55 child local time for a request created at 23:50, Then it is not expired until 00:20.
6. Given an expired request, When a parent answers, Then 410 `request_expired`.
7. Given an online device, Then the answer reaches it ≤ 60 s p95 (`answer_to_device_seconds`).

**Notes:** "Talk about it" for `rule_change` is with FR-35b (E2 backlog); the status value is supported now.
**Definition of done:** shared DoD.

### OK-124: Requests screen: answer a time request
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-123, OK-149
- **As** Ana **I want** to answer Maya's request in two taps with an optional note **so that** she hears back fast.
- **Traces to:** FR-36, NFR-15, NFR-16, NFR-21, NFR-22
- **Design:** `Requests.dc.html` (request card: "+15 min", "+30 min", "Not now", "Add a note for Maya (optional)").

**Acceptance criteria**
1. Given Maya's open request, Then the card reads "Maya asks for more time", "2 min ago · 25 min left today", the note in quotes, buttons **+15 min**, **+30 min**, **+60 min**, **Not now**, and a note field labelled "Add a note for Maya (optional)".
2. When Ana taps +15 min, Then the card changes to "You said yes: +15 min" and the Today banner disappears.
3. Given Marc answered first, Then the card shows "Marc already answered: +30 min" and Ana's answer is not applied.
4. Given an expired request, Then the card shows "Not answered" and no buttons.
5. Given a network failure, Then "That didn't work. Nothing changed. Try again in a moment." and the buttons stay enabled.
6. EN and FR. Accessibility: the buttons are a labelled group ("Answer Maya's request"); the result is announced in a polite live region; the note field has a visible label and a 140-character counter; axe 0 serious/critical.

**Notes:** +60 min is added to the board (PRD FR-36 lists +60; annotate the board).
**Definition of done:** shared DoD; board annotated.

### OK-125: Rust agent: ask for more time and show the answer
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-115, OK-122, OK-123
- **As** Maya **I want** to ask for 15, 30 or 60 minutes from my computer and see the answer appear **so that** the slice proves the round trip on a real device.
- **Traces to:** FR-34, FR-36, NFR-11, ADR-0003
- **Design:** `AskMore.dc.html`, `TrayPopover.dc.html` (minimal; full UI in E2).

**Acceptance criteria**
1. Given the tray's minimal "Ask for more time" action, When Maya picks 15 and sends with a note, Then the agent posts `device-request.v1` and shows "Asked. Your parent will see it now."
2. Given the sync wakes with an inbox change, Then the agent fetches `GET /v1/device/requests` and shows "Your parent said yes: +15 min" (or "Not now" plus the note), and the time left grows by the bonus from the signed `bonus`.
3. Given offline, Then the request queues and the tray shows "You're offline. Your rules still apply. Your request will be sent when you're back online."
4. Given 403 `requests_disabled`, Then the tray shows "Talk to your parent about more time."
5. EN and FR, from the child's language in the signed payload.

**Notes:** the lock screen and the full child home are E2 (OK-202, OK-203).
**Definition of done:** shared DoD (Rust).

### OK-126: Slice-1 end-to-end check in CI
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-114, OK-117, OK-121, OK-124, OK-125
- **As** the engineer **I want** an automated run of the whole slice — web, API and the real Rust agent **so that** we know a rule saved on the web is enforced on a device before we build wide.
- **Traces to:** FR-21 (thin end-to-end check), FR-29, FR-36, NFR-11, NFR-24
- **Design:** none.

**Acceptance criteria**
1. Given a CI job that starts the API, web and a headless agent on Linux (and nightly on Windows and macOS runners), When Playwright links the agent, saves Maya's budget and checks the agent, Then the agent reports `applied_policy_revision` equal to the saved revision ≤ 60 s after save.
2. When the agent asks for 15 min and Playwright answers +15 on Requests, Then the agent shows the yes and the new time left ≤ 60 s later.
3. When the agent uploads usage, Then Today shows the new time left after a focus refresh.
4. Given any step fails, Then the job fails with the step name and timings.

**Definition of done:** shared DoD; job required on `main` from the end of sprint 5.

### Slice 2a — Rules complete

### OK-127: Rules: bedtime and school routines
- **Epic:** E1 · **Slice:** 2a · **Priority:** Must · **Points:** 3 · **Depends on:** OK-114
- **As** Ana **I want** to set bedtime and school hours, including across midnight, with the apps allowed during them **so that** evenings and school time look after themselves.
- **Traces to:** FR-23, FR-21, NFR-16, Q-16
- **Design:** `Rules.dc.html` (rows "Bedtime — Every day, 8:30 pm – 7:00 am"; "School — Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed").

**Acceptance criteria**
1. Given Ana sets bedtime 20:30–07:00 every day, Then the row reads "Every day, 8:30 pm – 7:00 am" (EN) and the FR locale's 24-h form; the resolved routine crosses midnight correctly (`routineAt` unit tests at 20:29, 20:30, 06:59, 07:00 and on both DST change days in `America/Toronto`).
2. Given School Mon–Fri 08:30–15:00 with Khan Academy allowed, Then the row reads "Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed".
3. Given an end time equal to the start time, Then the inline error "The routine needs an end time different from its start." shows and nothing saves.
4. Given a child override of bedtime, Then the row shows "Maya differs" and Reset restores the family value.
5. Given the routine editor, Then a line reads "Calls always work. Other messaging apps follow the rules unless you add them to always allowed." (Q-16 default).
6. Accessibility: time inputs are native or labelled spinbuttons with hour and minute names; the day picker is a group of toggle buttons with `aria-pressed`. EN and FR.

**Notes:** homework and custom routines are FR-23b (stretch OK-171).
**Definition of done:** shared DoD; board checklist for the routine rows.

### OK-128: Rules: web rules and always-allowed apps and sites
- **Epic:** E1 · **Slice:** 2a · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-112, OK-106
- **As** Ana **I want** to block adult content and specific sites, turn SafeSearch on, and always allow Khan Academy **so that** web rules fit Maya and school work is never blocked.
- **Traces to:** FR-26, FR-25, FR-77, NFR-16, ADR-0005, ADR-0011
- **Design:** `Rules.dc.html` ("Websites — Adult sites blocked · SafeSearch on"; "Apps"), `ChildDay.dc.html` ("Khan Academy — Always allowed").

**Acceptance criteria**
1. Given the Websites editor, Then Ana can toggle categories adult, malware, phishing (resolver) and gambling (Openkin list), SafeSearch, and edit blocked and always-allowed domain lists (≤ 500 each).
2. Given "khan academy" in a domain field, Then the inline error "Use a domain such as example.com." shows and nothing saves; `https://khanacademy.org/x` is normalised to `khanacademy.org` before save.
3. Given `kidshelpphone.ca` in blocked domains, Then "This is a help line. Openkin keeps help lines open for every child." and nothing saves (422 `protected_resource`).
4. Given 501 domains, Then "You can add up to 500 sites." and nothing saves.
5. Given Ana adds Khan Academy to always-allowed apps, Then it appears in the Apps row and Maya's day later shows "Always allowed" for it; adding an app that is blocked gives "Khan Academy is blocked. Remove it from blocked apps first." (422 `rule_conflict`).
6. Given active grants from approved requests, Then they are listed as "Allowed after Maya asked" with a Remove action (`DELETE …/grants/:id` → 204).
7. EN and FR; accessibility: list editors announce add/remove; error text is linked with `aria-describedby`; axe 0 serious/critical.

**Notes:** app block lists and per-app limits are FR-24 (stretch OK-172).
**Definition of done:** shared DoD.

### OK-129: Rules summary facts and the child transparency DTO
- **Epic:** E1 · **Slice:** 2a · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-112, OK-113, OK-128
- **As** Ana **I want** a plain summary of each child's rules that matches exactly what my child sees, and that never promises more than the computer enforces **so that** we argue about the rules, not about what they are.
- **Traces to:** FR-30, FR-2, FR-82, FR-77, NFR-16, ADR-0006
- **Design:** `Rules.dc.html` ("Your children see these rules on their devices, word for word."), `ChildHome.dc.html` (child side).

**Acceptance criteria**
1. Given the `facts` module, Then `RuleFactsDTO` has one group each for daily screen time, bedtime, school, apps (incl. `apps_always`), websites (with coverage `{adult:'resolver', …, gambling:'openkin_list'}`), asking for more time and protected resources.
2. Given the parent summary and `GET /v1/device/transparency` for the same child, Then the rule facts are deep-equal (integration test), and each side renders them in its reader's language and age register (Maya: FR, under-13 wording; Ana: EN).
3. Given a child whose computers all have the extension in Chrome and Edge only, Then the websites line reads "Adult sites blocked in Chrome and Edge" — never the unqualified "Adult sites blocked".
4. Given a seeded device with an administrator OS account, Then both sides show "Some rules can be turned off on this computer".
5. Given any child, Then the summary includes "Help lines and health sites are always open and private." (parent) and the child-side equivalent.
6. Given `GET /v1/family/children/:id/transparency`, Then it names the adults ("What Ana and Marc Moreno can see"), lists the activity the parent sees for the child's tier, and what is never seen.
7. Teen variant: Sam's transparency lists "time by category" and not apps, sites or videos; under-13 variant lists sites, apps and (flag on) YouTube titles.
8. Accessibility: the summary is a definition list with group headings.

**Notes:** replaces string-returning `transparency()` (`family/service.ts:378`).
**Definition of done:** shared DoD; the board's "word for word" line is annotated to "the same rules" (facts are rendered per reader's language).

### Slice 2b — A child's day

### OK-130: A child's day API
- **Epic:** E1 · **Slice:** 2b · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-105, OK-119, OK-132
- **As** Ana **I want** one view of a child's day **so that** I can see time against the budget and how each rule played out.
- **Traces to:** FR-32, FR-5, FR-47, ADR-0006
- **Design:** `ChildDay.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/children/:id/day?date=`, Then it returns a `ChildDayDTO` union: detail `{screen_time, budget, apps:[{name, rule_note, minutes}], devices}`; category `{screen_time, budget, categories:[{category, minutes}], rules (without per-app minutes), devices}`.
2. Given Maya, Then "Minecraft — Limit 1 h 30 a day — 1 h 10" and "Khan Academy — Always allowed — 40 min" appear as structured facts.
3. Given Sam, Then the JSON has no `apps` key and no seeded app string.
4. Given another family's child id, Then 404.
5. Given the call, Then a `view_log` row is written (OK-132).

**Definition of done:** shared DoD.

### OK-131: A child's day screen (under-13 and teen)
- **Epic:** E1 · **Slice:** 2b · **Priority:** Must · **Points:** 5 · **Depends on:** OK-130, OK-149
- **As** Ana **I want** to open Maya's or Sam's day from Today **so that** I see the detail I'm allowed to see for their age, and get to their activity and rules.
- **Traces to:** FR-32, FR-5, NFR-15, NFR-16, NFR-22
- **Design:** `ChildDay.dc.html` ("Maya's day", "Screen time 2 h 35 of 3 h", "Apps today", devices line "MacBook online · iPhone last seen 4 min ago", links "Sites and videos", "Maya's rules").

**Acceptance criteria**
1. Under-13: Given Maya's day, Then it shows "Screen time 2 h 35 of 3 h" with a meter, "Apps today" with each app's rule note and time, the devices line, and links to Maya's activity and Maya's rules.
2. Teen: Given Sam's day, Then it shows time against the budget and time per category, the rules without per-app minutes, and the DOM contains no seeded app string (DOM tier test).
3. Given no usage today, Then "Nothing used yet today." shows.
4. Given the stretch controls (Pause now, +15 min today, the hourly timeline) are not built, Then they are absent, not disabled.
5. Error state: Given 404 (child removed), Then "This child is no longer in your family." with a link to Today.
6. EN and FR; accessibility: the screen-time meter has a text value; app rows are a list with name, rule and time read in order; axe 0 serious/critical.

**Notes:** Pause, +15 and timeline are FR-27, FR-33, FR-32b (stretch OK-174, OK-178, OK-177).
**Definition of done:** shared DoD; board checklist (stretch elements annotated as later).

### OK-132: Who looked: view logging and lists
- **Epic:** E1 · **Slice:** 2b · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-101
- **As** Maya **I want** to see when my parents looked at my day or activity **so that** being watched is never secret.
- **Traces to:** FR-47, NFR-9, NFR-3
- **Design:** `ChildHome.dc.html` ("Who looked", child side in E2); child settings in the parent app.

**Acceptance criteria**
1. Given Ana opens Maya's day three times within 10 minutes, Then exactly 1 `view_log` row exists for `(Maya, Ana, day, bucket)`; a fourth view 11 minutes after the first adds a second row.
2. Given Ana opens Maya's activity, Then a separate `activity` row is written.
3. Given `GET /v1/family/children/:id/views`, Then parents see the last 90 days, newest first, as "Ana looked at Maya's day at 16:07" (EN) and the FR equivalent.
4. Given `GET /v1/device/views` from Maya's device, Then it returns the same items (parity, OK-139), rendered on the child side as "Ana looked at your day at 16:07".
5. Given a row older than 90 days, Then the retention job deletes it (OK-148).

**Definition of done:** shared DoD.

### Slice 2c — Requests and alerts

### OK-133: Alerts module: writer, kinds, dedupe, tier-shaped reads
- **Epic:** E1 · **Slice:** 2c · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105, OK-116, OK-123
- **As** Ana **I want** alerts about limits, devices and answers, worded for each child's age **so that** I know what happened without a teen's alert ever naming his apps.
- **Traces to:** FR-37, FR-5, FR-38 (contract), FR-81, FR-82, ADR-0006, ADR-0011
- **Design:** `Requests.dc.html` ("Earlier today" list).

**Acceptance criteria**
1. Given the kinds R1 clients produce (`request_outcome`, `limit_reached`, `device_silent`, `device_back`, `extension_off`, `unsupported_browser`, `admin_account`, `clock_changed`, `age_notice`, `device_reenrolled`), Then each has a zod `data` schema per tier; the category-tier schema for `limit_reached` is `{rule_kind, category}` and for `unsupported_browser` is `{}`.
2. Given Sam's device sends `limit_events [{rule:'app_limit', rule_index:0, revision:42}]`, Then the server resolves the rule from revision 42 to an app, maps it through `category_map`, and writes `{rule_kind:'app_limit', category:'games'}`; reading it gives "Sam reached a Games limit" — no app and no time.
3. Given Maya's same event, Then the alert carries `{rule_kind, app, minutes}` and reads "Maya reached her Minecraft limit (1 h 30)".
4. Given `GET /v1/family/alerts`, Then every item is built by `shapeAlert(row, tierAt(child, now))`; a detail-tier alert stored before Sam's switch renders in category form after it (integration test across the boundary).
5. Given the same `dedupe_key`, Then a second alert is not written; Given `device_back` for an open `device_silent`, Then the silent alert closes with "Back online at 2:05 pm".
6. Given `POST /v1/device/heartbeat` reporting `extension_state.chrome = 'missing'`, Then an `extension_off` alert is written inline in the handler (dedupe 24 h) — the server half of FR-38(b); for Sam the text names no browser.

**Notes:** silence sweep and producers are E2 (OK-207). Request outcomes come from OK-123.
**Definition of done:** shared DoD.

### OK-134: In-app notifications (bell) shaped at read
- **Epic:** E1 · **Slice:** 2c · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-107, OK-133
- **As** Ana **I want** a bell that tells me about new requests and alerts **so that** I see them when I open the app, without the stored notification holding my child's details.
- **Traces to:** FR-37, FR-39, FR-5, NFR-21, ADR-0006, ADR-0009
- **Design:** header bell (NFR-21; not on a board — annotate).

**Acceptance criteria**
1. Given a new request or alert, Then each parent's bell count increases by 1; opening the list shows items rebuilt by `shapeNotification` from their reference (child name allowed in-app; app/site/minutes only for detail tier at read time).
2. Given the stored `notifications` row, Then `title` and `body` hold catalogue keys only (CHECK, OK-107).
3. Given an item for a request, Then tapping it opens Requests and alerts on that request; marking read decrements the count.
4. Accessibility: the bell button's name includes the count ("Notifications, 2 unread"); the list is keyboard-navigable. EN and FR.

**Definition of done:** shared DoD.

### OK-135: Requests and alerts screen: unblock requests and the alerts list
- **Epic:** E1 · **Slice:** 2c · **Priority:** Must · **Points:** 5 · **Depends on:** OK-124, OK-133
- **As** Ana **I want** to allow or refuse a site request and see today's alerts in one list **so that** I handle everything that needs me in one place.
- **Traces to:** FR-36, FR-37, FR-35, NFR-15, NFR-16, NFR-22
- **Design:** `Requests.dc.html` ("Earlier today"; "Leo asked to unblock scratch.mit.edu — You allowed it. It is on the always-allowed list now."; "Leo's tablet stopped checking in — It may be off or out of battery. Back online at 2:05 pm.").

**Acceptance criteria**
1. Given Leo's `unblock_site` request, Then the card reads "Leo asks to unblock scratch.mit.edu" with **Allow** and **Not now**; on Allow, the alert reads "You allowed it. It is on the always-allowed list now."
2. Given a teen's own unblock request, Then it shows the site as asked (PRD §5.9) — the only place a teen's site may appear.
3. Given the alerts list, Then "Earlier today" shows alerts newest first with time, coloured dot and title/body per kind; teen alerts show category-only text; the DOM tier test finds no seeded teen app or site string outside Sam's own requests.
4. Given more than 20 alerts, Then "Show earlier" loads the next page (`before=` cursor).
5. Given no requests and no alerts, Then "Nothing needs you right now." shows.
6. Given a request that expired, Then "Not answered" shows on both sides.
7. EN and FR; accessibility: each alert is a list item with a time element; colour dots have text equivalents; axe 0 serious/critical.

**Notes:** the board's "Maya arrived at School" Places alert is R2 (E6) and is not seeded in E1; annotate.
**Definition of done:** shared DoD; board checklist.

### Slice 2d — Activity (under-13 and teen)

### OK-136: Activity API: detail and category variants
- **Epic:** E1 · **Slice:** 2d · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105, OK-116, OK-132
- **As** Ana **I want** the activity my child's age allows, for today or 7 days **so that** I see Maya's sites and apps but only Sam's categories.
- **Traces to:** FR-43, FR-44, FR-47, FR-5, FR-46 (footer facts), ADR-0006, ADR-0007
- **Design:** `Activity.dc.html`, `TeenActivity.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/children/:id/activity?range=today|7d`, Then detail tier returns `{tier:'detail', sites:[{domain, category, minutes, blocked, attempts}], apps:[{name, category, minutes}], videos?:[…] (flag on), devices[], footer_facts}` sorted by minutes descending.
2. Category tier returns `{tier:'category', badge:{age}, teen_age, total, budget, categories:[{category, minutes, pct}], blocked_count}` and no `sites`, `apps`, `videos` or blocked `target` keys (contract test).
3. Given `range=7d`, Then totals sum the last 7 local dates in the child's timezone.
4. Given a protected visit seeded for Maya, Then it never appears (0 occurrences).
5. Given the call, Then a `view_log` row (`activity`) is written.
6. Given an invalid `range`, Then 400 `validation`; another family's id → 404.

**Definition of done:** shared DoD.

### OK-137: Under-13 activity screen
- **Epic:** E1 · **Slice:** 2d · **Priority:** Must · **Points:** 5 · **Depends on:** OK-136, OK-131
- **As** Ana **I want** to see Maya's sites and apps with time and blocked tries **so that** I can talk with her about what she actually does online.
- **Traces to:** FR-43, FR-46 (the "never shown" line), FR-45, NFR-15, NFR-16, NFR-22
- **Design:** `Activity.dc.html` ("Maya's activity", Today, tabs Websites | YouTube | Social, "roblox.com Games · 2 tries Blocked", footer).

**Acceptance criteria**
1. Given Maya's activity, Then tabs Websites and Apps and social show rows such as "google.com — Search · SafeSearch on — 12 min" and "roblox.com — Games · 2 tries — Blocked".
2. Given the range switch, Then Today and 7 days both render, with the selected state announced.
3. Given the footer, Then it reads "From Maya's MacBook. Maya can see this same list. Messages and posts are never shown." (devices from `footer_facts`).
4. Given the YouTube flag is off (default), Then the YouTube tab is absent (FR-43b stretch OK-180 adds it).
5. Given no activity, Then "No activity yet for this day." shows.
6. Given Leo (9, `CA`), Then the same view renders; given the FR parent locale, Then all labels and durations are French.
7. Accessibility: tabs are a `tablist`; "Blocked" is text, not colour only; axe 0 serious/critical.

**Notes:** the board's "YouTube" tab and the iPhone line wait for FR-43b and FR-46 (stretch).
**Definition of done:** shared DoD; board checklist.

### OK-138: Teen activity screen
- **Epic:** E1 · **Slice:** 2d · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-136
- **As** Sam **I want** my parents to see only time by category and a count of blocked tries **so that** I keep the privacy a 15-year-old should have, and know exactly what they see.
- **Traces to:** FR-44, FR-5, NFR-2, RK-16, ADR-0006
- **Design:** `TeenActivity.dc.html` ("TEEN · 15", "Today 3 h 10 of 4 h", category bars, "Talk about it with Sam: tips for parents").

**Acceptance criteria**
1. Given Sam's activity, Then it shows "TEEN · 15", "Since Sam turned 13 you see time by category only: not the apps, sites or videos.", total against budget, and each category with time and a percentage bar.
2. Given blocked attempts, Then the line reads "Blocked today: 2 tries · Sam saw the block page" — no category or site (the board's "on an adult site" is replaced; PRD wins, board annotated).
3. Given the board's `apps` sample field, Then nothing binds it: a DOM test finds no seeded app, site, title or blocked-category string anywhere on the page.
4. Given Maya in `CA-QC` after her switch, Then the copy reads "Since Maya turned 14 …".
5. Given the "Talk about it" link, Then it opens the tips page in the parent's language.
6. EN and FR; accessibility: bars have text values ("Social, 1 h 05, 34 %"); axe 0 serious/critical.

**Definition of done:** shared DoD; board annotated for the blocked line and the `apps` field.

### OK-139: Child parity: device mirrors for every surface
- **Epic:** E1 · **Slice:** 2d · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-129, OK-130, OK-132, OK-133, OK-136
- **As** Maya **I want** my app to show the same activity, day, alerts, requests and who-looked as my parents see about me **so that** "I see what they see" is true by construction.
- **Traces to:** FR-45, FR-2, NFR-26 (`data_access_log`), ADR-0006
- **Design:** `ChildHome.dc.html`, `TrayPopover.dc.html` (E2 renders).

**Acceptance criteria**
1. Given `GET /v1/device/activity`, `/day`, `/alerts`, `/requests`, `/views`, `/transparency` for Maya's device, Then each response deep-equals the parent endpoint's DTO for Maya and the same date, minus viewer metadata (integration test per surface, for Maya and for Sam).
2. Given the device credential, Then it reads only its own child's data (another child's id is not addressable; 404).
3. Given reads beyond 30/min per credential, Then 429; a credential exceeding the tray's normal pattern writes a `data_access_log` row.
4. Given no consent, Then 403 `consent_required`.

**Definition of done:** shared DoD.

### Slice 2e — Add a child (and the child lifecycle)

### OK-140: Add a child API: language, timezone, ISO jurisdiction, limit
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 3 · **Depends on:** OK-104
- **As** Ana **I want** to add a child with where they live, their language and timezone **so that** their rules, notices and teen age are right from day one.
- **Traces to:** FR-13, FR-3 (regression), FR-4, NFR-9
- **Design:** `AddChild.dc.html`.

**Acceptance criteria**
1. Given `POST /v1/family/children {name, birth_month, birth_year, jurisdiction, language, timezone, colour}`, Then 201; the child gets `tracking_enabled = false`, `category_tier_from` computed, language defaulting to the parent's and timezone to the family's; `audit_logs` `child.created`.
2. Given name length 0 or > 60, a birth day field, or a jurisdiction failing the ISO format, Then 400 `validation`.
3. Given an age of 18 or more on the creation date, Then 422 `adult` (FR-3 regression kept green).
4. Given 5 children already, Then 409 `family_full`.
5. Given a child created on a fingerprint with a recent category-tier tombstone, Then 202 `{pending_change}` (OK-142).

**Definition of done:** shared DoD.

### OK-141: Add a child screen
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 5 · **Depends on:** OK-140, OK-149
- **As** Ana **I want** a short form that tells me when my child gets teen settings **so that** I understand the age rules before I connect anything.
- **Traces to:** FR-13, FR-4, NFR-15, NFR-16, NFR-22
- **Design:** `AddChild.dc.html` ("Step 1 of 3", "We ask for the birth month only, to know when their rules can grow up with them.", "Where Maya lives", "In Québec, teen settings start at 14.", colour swatches, Continue).

**Acceptance criteria**
1. Given Maya, May 2014, Québec, Then the live hints read "In Québec, teen settings start at 14." and "Maya is 12. At 14 (the age in Québec) she gets teen settings: you see less detail, and she can suggest rule changes."
2. Given Ontario (`CA`) instead, Then the hint reads "teen settings start at 13" and updates without reload.
3. Given a child who is already a teen (Sam, 2011), Then the hint reads "Sam is 15, so Sam has teen settings: you see time by category only."
4. Given a birth date making the child 18 or older, Then "Openkin is for children under 18." and Continue is disabled.
5. Given a sixth child, Then "You can add up to 5 children." and nothing saves.
6. Given Continue, Then the child is saved and Ana lands on Connect <Name>'s devices (Step 2 of 3).
7. Given the language field, Then it defaults to the parent's language and offers English and Français.
8. Accessibility: the step indicator is announced ("Step 1 of 3"); colour swatches are radio buttons with names ("Amber"); hints are in a polite live region; errors are linked to fields; axe 0 serious/critical. EN and FR.

**Definition of done:** shared DoD; board checklist.

### OK-142: Downgrade protection: pending change, teen acknowledgement, 7-day delay
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must (SG) · **Points:** 8 · **Depends on:** OK-105, OK-113, OK-140
- **As** Sam **I want** to be told, and to have a week, before an edit to my birth year or where I live takes my teen privacy away **so that** a parent can't quietly turn me back into an under-13 to see my apps.
- **Traces to:** FR-4, NFR-9, E14, ADR-0006
- **Design:** child settings (parent web; not on a board, annotate); child notice in E2 (`ChildHome.dc.html`).

**Acceptance criteria**
1. Given `PATCH /v1/family/children/:sam {birth_year}` (or `jurisdiction`) that would make Sam under the teen age, Then 202 `{pending_change:{effective_at}}`; Sam's profile is unchanged; `pending_profile_changes` and `audit_logs` rows exist.
2. Given the pending change, Then `tierAt(Sam, now)` stays `category` and ingestion still drops detail (integration test posting apps for Sam during the pending week → 0 detail rows).
3. Given Sam's next `family-rules` fetch, Then the signed payload carries the pending notice; `POST /v1/device/acknowledgements {kind:'downgrade', version}` records `child_acknowledgements` and `pending_profile_changes.acknowledged_at`.
4. Given `effective_at` passes (OK-143 defines when), Then `profile.apply_pending` applies the change, recomputes `category_tier_from`, bumps the revision, and both sides see it in Sam's "Who looked and what changed".
5. Given Ana cancels before it applies, Then the change is withdrawn and Sam's device shows "The change was cancelled."
6. Given the parent screen, Then it shows "This change makes Sam's settings less private. Sam will be told, and it takes effect on <date>." (EN and FR).
7. Given an edit that keeps Sam a teen, or an under-13 edit, Then it applies at once (200).

**Definition of done:** shared DoD; job test with a frozen clock.

### OK-143: A teen who never acknowledges a downgrade (carried N-5)
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must (SG) · **Points:** 2 · **Depends on:** OK-142
- **As** Ana **I want** a correction to Sam's birth year to take effect even if he never taps "I've read this", as long as he was shown it **so that** a real mistake can be fixed, while Sam is never downgraded without being told.
- **Traces to:** FR-4, E14, PRD recheck N-5
- **Design:** as OK-142.

**Acceptance criteria**
1. **Decision (default, for owner confirmation as Q-18):** the change applies **7 days after the notice was first delivered** to at least one of the teen's devices (delivery = the device reported an `applied_policy_revision` ≥ the revision carrying the notice), **with or without the acknowledgement**.
2. Given delivery on day 0 and no acknowledgement, Then on day 7 the change applies, `audit_logs` records `profile.downgrade_applied {acknowledged:false}`, and Sam's devices show "Your settings changed on <date>. Your parents can now see more detail."
3. Given the teen's devices never fetch the notice (all offline or none connected), Then the change stays pending, `effective_at` is null, and the parent sees "Waiting for Sam's device to show this change."
4. Given a reminder policy, Then the notice is shown again at each device sign-in until acknowledged or applied.
5. Given acknowledgement on day 2, Then the change still applies on day 7 (the delay is not shortened).

**Notes:** closes PRD recheck N-5. PRD FR-4 and E14 need one sentence added (§9 O-2).
**Definition of done:** shared DoD; PRD patch raised.

### OK-144: Remove a child: family erasure branch
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 5 · **Depends on:** OK-101, OK-113
- **As** Ana **I want** removing a child to turn Openkin off on their devices and delete their data **so that** nothing about them stays behind.
- **Traces to:** FR-14, FR-8, NFR-3, ADR-0008, ADR-0013, recheck RC-4
- **Design:** child settings ("Remove Maya" confirmation by name; annotate).

**Acceptance criteria**
1. Given Ana types "Maya" to confirm and removes her, Then `DELETE /v1/family/children/:id` returns 204, `eraseChild` deletes every family table's rows for Maya in one transaction (keeping only consent records, attestations and acknowledgements), writes `erasure_ledger`, and a deletion certificate is issued ≤ 30 days later.
2. **Device behaviour (architecture §6.6):** Given Maya's device makes its next call, Then `GET /v1/device/family-rules` returns a signed payload with `lifecycle.state = 'ended'`; the agent stops enforcing and shows "Openkin was turned off by your parent", then calls `POST /v1/device/lifecycle-ack`.
3. Given the ack, Then every later call with that credential returns 401 `device_revoked`; Given no ack, Then calls return 401 7 days after removal (frozen-clock test).
4. Given the credential between removal and ack, Then only `family-rules` and `lifecycle-ack` succeed; every other device route returns 401.
5. Given the table registry test, Then CI fails when a table with a `child_id` column is in neither the erasure list nor the keep-list.
6. Given a teen removed, Then a `child_tombstones` row with the device fingerprint HMAC is kept 90 days (feeds OK-110).
7. Given the confirmation name typed wrong, Then the Remove button stays disabled. EN and FR; accessible confirmation dialog (focus trapped, Escape cancels).

**Notes:** recheck RC-4: these criteria replace the PRD's "immediate 401" with the signed `ended` then 401 sequence; PRD FR-14 and FR-20 acceptance hints need the same patch (§9 O-3).
**Definition of done:** shared DoD; PRD patch raised.

### Slice 2f — Connect devices

### OK-145: Connect devices screen
- **Epic:** E1 · **Slice:** 2f · **Priority:** Must · **Points:** 5 · **Depends on:** OK-109, OK-120, OK-149
- **As** Ana **I want** one page per child that shows how to connect each kind of device and which are online **so that** I know what's connected and what isn't possible yet.
- **Traces to:** FR-17, FR-18, FR-1, NFR-15, NFR-16, NFR-22
- **Design:** `ConnectDevices.dc.html` ("Step 2 of 3", "Connect Maya's devices", four options, "Connected", lines, "Continue to rules", "I'll do this later").

**Acceptance criteria**
1. Given Maya, Then four options show: Mac or Windows computer; Android phone or tablet ("From Google Play"); iPhone or iPad ("Uses Apple Screen Time"); Chromebook ("Coming later"); availability comes from `config_flags` (`GET /v1/family` `platforms`), so in R1 Android and iPhone read "Coming soon" (flag test: turning a flag on changes the label without a deploy).
2. Given the page, Then it reads "Openkin shows Maya a notice on every device, and she can always open it to see what you see", "One device belongs to one child" and "School-managed computers and tablets can't be connected."
3. Given seeded devices, Then the list renders "MacBook online · Windows laptop last seen 2 h ago" (online = heartbeat within 10 min).
4. Given the computer option, Then instructions show the download link and "Sign in with your browser" steps; after approval, the device shows "Connected" within 10 s of the page polling on focus.
5. Given "I'll do this later", Then Ana goes to Rules (Step 3 of 3) and Today later shows the no-devices empty state.
6. EN and FR; accessibility: each option is a link or button with its status in the name ("Android phone or tablet, coming soon"); axe 0 serious/critical.

**Notes:** the iPhone setup copy (PRD E3) is shown on the "Coming soon" detail.
**Definition of done:** shared DoD; board checklist.

### OK-146: Connect devices: consent states
- **Epic:** E1 · **Slice:** 2f · **Priority:** Must · **Points:** 2 · **Depends on:** OK-108, OK-145
- **As** Ana **I want** to be told clearly that I must confirm I'm Maya's parent before her first device **so that** I understand why I can't connect yet and what to do.
- **Traces to:** FR-79, NFR-17, ADR-0004
- **Design:** `ConnectDevices.dc.html` (state above the options; annotate).

**Acceptance criteria**
1. Given `consent.status = 'none'`, Then the page shows "Confirm you're Maya's parent." with the methods from `consent.methods` (links into the E3 flows; in E1 they are placeholders that say "Available in the beta") and the device options are disabled.
2. Given `pending` (signed form under review), Then "We're checking your consent form. This usually takes 1 business day."
3. Given `rejected` or `revoked`, Then "We couldn't confirm you're Maya's parent. No device can connect until we do", with the two methods again.
4. Given `verified`, Then no consent block shows.
5. EN and FR; the block is a region with a heading; disabled options explain why in their accessible name.

**Definition of done:** shared DoD.

### Slice X — E1 exit

### OK-147: Seed data v2: every state for every screen
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 3 · **Depends on:** OK-119, OK-122, OK-133
- **As** the engineer **I want** the seed to cover every state each board shows **so that** E2E, UAT and design reviews exercise all of them.
- **Traces to:** FR-48, FR-77, FR-82, FR-81, FR-5
- **Design:** all E1 boards.

**Acceptance criteria**
1. Given `pnpm db:seed`, Then it adds, through the real endpoints: open and answered requests (more time and unblock), one expired request, alerts of every R1 kind for Maya, Leo and Sam (including a teen `limit_reached`), an admin-account computer, an extension-missing browser, a device last seen 2 h ago, a protected-resource visit, YouTube titles (flag on in dev only), and `view_log` rows.
2. Given the seed, Then every E1 page has non-empty data, 0 teen detail rows and 0 protected rows (end-of-seed assertions).
3. Given a family in each consent state (`none`, `pending`, `rejected`, `verified`), Then OK-146's states are reachable for E2E.

**Definition of done:** shared DoD.

### OK-148: Retention for the new family tables
- **Epic:** E1 · **Slice:** X · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-116, OK-122, OK-132, OK-133
- **As** Maya **I want** what Openkin keeps about me deleted on a schedule **so that** old details don't pile up.
- **Traces to:** FR-8, NFR-3, ADR-0007
- **Design:** none.

**Acceptance criteria**
1. Given rows at N−1 and N+1 days, When `retention.run` runs, Then usage, sites, titles, categories, blocked attempts and bonuses older than 30 days are deleted; requests (with notes), alerts, notifications and `view_log` older than 90 days are deleted; rows inside the window stay (integration test per table).
2. Given `audit_logs` older than 1 year, Then `rd_audit_purge()` deletes them and logs its own row.
3. Given the job, Then it runs per family in `withScope(org)` (OK-101) and records `retention_rows_deleted_total{table}` and `retention_last_success_timestamp`; no log line contains a domain, title or note.
4. Given a failure, Then a rerun is idempotent.

**Definition of done:** shared DoD.

### OK-149: PWA shell, navigation and offline Today
- **Epic:** E1 · **Slice:** X (built in sprint 3, before the screens) · **Priority:** Must · **Points:** 5 · **Depends on:** —
- **As** Ana **I want** an installable app with the same tabs as the designs, that still opens Today when I'm offline **so that** it feels like an app on my phone and never shows me stale data as fresh.
- **Traces to:** NFR-14, NFR-21, NFR-15, NFR-16, ADR-0002
- **Design:** tab bar in `ParentToday.dc.html` / `Rules.dc.html` (Today · Rules · Places · Family); tokens in `docs/design/screens/README.md`.

**Acceptance criteria**
1. Given a phone viewport (360–1023 px), Then a bottom tab bar shows Today · Rules · Places · Family; at ≥ 1024 px a side bar shows the same; no horizontal scroll from 360 to 1440 px.
2. Given Places before R2, Then it shows "Coming soon" (plan-without-location state is E6).
3. Given the manifest and service worker, Then Lighthouse reports the app installable; icons use the lamp mark.
4. Given Today was loaded and the network drops, Then reopening shows the cached Today with "You're offline. Showing Today as of 16:05." and every write (answer, save rules) is disabled with "Connect to the internet to change rules."
5. Given the cache, Then only Today is stored, and it is cleared on sign-out.
6. Given parent pages, Then they use cream `#FFF7EC`, orange `#B4460C` actions and Figtree, with text contrast ≥ 4.5:1 (axe colour-contrast rule passes).
7. Given the header, Then the bell (OK-134) and the family name show; EN/FR switch follows the parent's language.

**Definition of done:** shared DoD; LCP ≤ 2.5 s on Today in the Moto G-class throttled profile (checked in OK-153).

### OK-150: Quality gates on every E1 page: axe, EN/FR parity, DOM tier sweep
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 3 · **Depends on:** the screen stories built by sprint 7 (pages added in sprint 8 inherit the checks when they merge)
- **As** the engineer **I want** CI to check accessibility, translation and teen privacy on every E1 page **so that** a regression on one page cannot ship.
- **Traces to:** NFR-15, NFR-16, NFR-24, FR-5, NFR-22
- **Design:** all E1 boards.

**Acceptance criteria**
1. Given the Playwright suite, Then axe runs on every E1 route in EN and FR at desktop and both mobile profiles and reports 0 serious or critical violations.
2. Given the catalogues, Then a CI check fails if any key exists in only one language (100 % parity), including email and server-fact keys.
3. Given seeded Sam, Then a DOM sweep over every page that can show Sam finds no seeded app, site, title or blocked-category string (Sam's own request target excepted on Requests).
4. Given the board checklists, Then each E1 board has a checked list and a screenshot attached in the review folder.

**Definition of done:** shared DoD; all three checks required on `main`.

### OK-151: Log scrubbing (app and Postgres) and E1 metrics
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 3 · **Depends on:** OK-116, OK-122
- **As** Maya **I want** Openkin's logs never to contain my name, sites, videos or notes **so that** operators and log stores don't hold my details.
- **Traces to:** NFR-23, NFR-4, FR-6
- **Design:** none.

**Acceptance criteria**
1. Given the seed and a full E2E run, When the test greps API logs and the Postgres log, Then no seeded child name, domain, title, note or app string appears.
2. Given the database parameter group, Then statements are logged with placeholders and no bind parameters or error details (Terraform plan test).
3. Given request bodies on `/v1/device/*` and `/v1/family/*` writes, Then pino redacts them.
4. Given the metrics in architecture §9 for E1 (propagation, request→notification, ingestion, trigger violations, refused emails, consent refusals, retention), Then each is emitted and has a Terraform alarm with severity and runbook link.

**Definition of done:** shared DoD.

### OK-152: Weekly privacy check query
- **Epic:** E1 · **Slice:** X · **Priority:** Must (SG) · **Points:** 2 · **Depends on:** OK-133, OK-134, OK-148
- **As** Sam **I want** production checked every week for any detail stored about me **so that** a mistake is caught even if a test missed it.
- **Traces to:** NFR-2, G-5, FR-5, FR-77, ADR-0006
- **Design:** none.

**Acceptance criteria**
1. Given the weekly job, Then for every category-tier child it counts detail rows, alert `data` keys `app`/`domain`/`minutes`/`browser`, family notifications with non-key text, and protected rows for any child; it tolerates detail newer than 24 h only for children whose switch happened in the last 24 h.
2. Given any count > 0, Then `privacy_check_violations` > 0 raises a Sev-1 alarm.
3. Given a seeded violation in staging, Then the alarm fires (test).

**Definition of done:** shared DoD.

### OK-153: Performance budget with 10k families
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 3 · **Depends on:** OK-120, OK-130, OK-136, OK-112
- **As** Ana **I want** the app to open fast on an ordinary phone **so that** checking Today takes seconds.
- **Traces to:** NFR-10, NFR-11
- **Design:** none.

**Acceptance criteria**
1. Given 10k seeded families (2.2 children, 2 devices each, 30 days of usage), Then API p95 ≤ 300 ms for Today, a child's day, activity and rules (k6 run in staging).
2. Given a Moto G-class profile over throttled 4G, Then Today, a child's day and Activity have p75 LCP ≤ 2.5 s and INP ≤ 200 ms (Lighthouse CI).
3. Given the slice-1 harness, Then rule-save → applied p95 ≤ 60 s and request → parent notification p95 ≤ 10 s over 50 runs.

**Definition of done:** shared DoD; results recorded in `04-implementation-notes.md`.

### OK-154: FR-9 gate wording (carried N-4)
- **Epic:** E1 (carried PRD item; FR-9 is built in E3) · **Slice:** X (done in sprint 1) · **Priority:** Must · **Points:** 1 · **Depends on:** —
- **As** the product owner **I want** one stated gate for the misuse-report path **so that** nobody admits a real family before an adult at risk can report misuse.
- **Traces to:** FR-9, NFR-18, PRD recheck N-4
- **Design:** none.

**Acceptance criteria**
1. **Decision:** the stricter §7.3 wording wins — FR-9 must be live **before the first real family** (any family outside the team, including friends and family).
2. Given the PRD patch, Then FR-9's "Gate" sentence and §7.3 read the same, and the change log records it.
3. Given the beta-gate checklist (§8 of this document and later `06-uat-checklist.md`), Then FR-9 is a blocking item whose evidence is the E3 test "a report from a signed-out browser creates a queue item visible to operators" (OK-308).
4. Given the E3 backlog, Then OK-308 is marked **[beta gate]**.

**Definition of done:** PRD patch raised; checklist entry present.

---

## 5. Epic 1 stretch backlog (PRD Should; only after the core is green)

One line each; full stories are written when one is pulled in.

| Key | Title | FR | Pts |
|---|---|---|---|
| OK-171 | Homework and custom routines (up to 10) | FR-23b | 3 |
| OK-172 | App blocks (≤ 200) and per-app daily limits (≤ 100) on Rules | FR-24 | 5 |
| OK-173 | YouTube Restricted Mode toggle | FR-26b | 2 |
| OK-174 | Pause now until a time, and Resume, from a child's day | FR-27 | 5 |
| OK-175 | Allow asking for more time on/off per child (Rules row) | FR-28 | 2 |
| OK-176 | Live refresh of Today within 30 s (SSE or polling) | FR-31b | 3 |
| OK-177 | Hourly timeline on a child's day with routine shading and text equivalent | FR-32b | 3 |
| OK-178 | +15 min today one-day bonus from a child's day | FR-33 | 3 |
| OK-179 | Filter alerts by child; routine started/ended alerts | FR-37b | 2 |
| OK-180 | YouTube tab for under-13s behind the region flag | FR-43b | 3 |
| OK-181 | Per-platform coverage notes in Activity (iPhone, Android) | FR-46 | 2 |
| | **Stretch total** | | **33** |

---

## 6. Backlog for the other epics (one-line items)

Points are first estimates; full stories are written when each epic is planned. **[beta gate]** = must be done before the first real family.

### E2 — Child computer app (R1)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-201 | Always-visible notices on desktop: first-run, each sign-in, weekly, naming the account holders; tray "monitoring is on" | FR-1, FR-7 | 5 |
| OK-202 | Full-screen lock at 0 and at routines (time's up, bedtime) with ask for more; always-allowed and protected still open; lock ≤ 5 s | FR-54, FR-77 | 8 |
| OK-203 | Tray popover and child home: time left, what <adults> can see, never see, protected list, see all rules, who looked, report misuse | FR-53, FR-2, FR-45, FR-47, FR-77, FR-9 | 8 |
| OK-204 | Enforcement engine: shared budget, routines, always-allowed apps, protected focus not counted | FR-54, FR-22, FR-25, FR-77 | 8 |
| OK-205 | Warnings at 10 and 5 min; app blocks and per-app limits (blocked app closed ≤ 3 s); limit events by rule reference | FR-54b, FR-24, FR-37 | 5 |
| OK-206 | Offline ≥ 7 days and clock-change resistance; overspend reconciliation line | FR-56, FR-22 | 5 |
| OK-207 | Heartbeat producer (60 s plus on change, going offline) and the silence sweep worker with bedtime suppression and "Back online" | FR-57, FR-38 | 5 |
| OK-208 | Chrome/Edge extension: DoH categories, gambling list, domain lists, SafeSearch, block page with "Ask to unblock", site minutes detail tier only | FR-55, FR-26, FR-35, FR-42 | 8 |
| OK-209 | Extension installation state, 60-s liveness and uninstall signal → alert ≤ 5 min | FR-38, FR-81 | 5 |
| OK-210 | Unsupported browsers closed and private windows disabled; teen alert names no browser | FR-81 | 5 |
| OK-211 | OS account-type check and the standard-account setup guide (Windows 11, macOS) | FR-82 | 3 |
| OK-212 | Weekly child pulse, aggregate only | FR-83 | 2 |
| OK-213 | Firefox extension (AMO) | FR-55b | 5 |
| OK-214 | Safari web extension in an Xcode-built wrapper | FR-55c | 8 |
| OK-215 | Teen "suggest a change" and "unblock an app" requests, with Accept / Not now / Talk about it in Requests | FR-35b, FR-36 | 5 |
| OK-216 | Code signing (Authenticode, Developer ID, notarization) and extension store submissions | FR-55, FR-1 | 3 |
| OK-217 | R1.x system-wide DNS filtering on desktop (macOS Network Extension, Windows WFP) — date set at E2 planning | FR-26, FR-81 | 8 |
| OK-218 | Bypass bounty (D-5) on standard- and admin-account laptops; FR-30 lines match what held (E2 exit) | FR-30, FR-82 | 3 |
| OK-219 | YouTube title capture in the extension behind the region flag (detail tier only) | FR-43b, FR-55 | 3 |

### E3 — Accounts, consent, billing and trust operations (R1)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-301 | Founding-family signup with guardian attestation, terms and direct notice versions | FR-10, FR-3, NFR-17 | 5 |
| OK-302 | Three-step onboarding with "Step n of 3" and skip | FR-15 | 3 |
| OK-303 | Stripe webhook and signup writes under the public-write rule (OK-155) | FR-50, FR-79, NFR-6 | 3 |
| OK-304 | Stripe Checkout, Customer Portal and Stripe Tax for the founding plan (CAD/USD, QST) | FR-50 | 8 |
| OK-305 | VPC by card payment: checkout writes the consent record | FR-79, FR-50 | 5 |
| OK-306 | VPC by signed consent form with operator review ≤ 1 business day | FR-79 | 5 |
| OK-307 | Consent revocation on dispute, rejected form or refund; devices keep cached rules, no tamper alerts | FR-79 | 3 |
| OK-308 | **[beta gate]** Public "Report misuse" form without an account, operator queue, device suspension ≤ 60 s, account closure | FR-9 | 8 |
| OK-309 | Invite a second parent (attestation, 7-day expiry, children told, removal) | FR-11, FR-3 | 5 |
| OK-310 | Parent settings: language, timezone, notification preferences | FR-12 | 3 |
| OK-311 | Teen switch job: notices at T−30 and T, purge or rewrite detail in one transaction, `CA-QC` acknowledgement | FR-16, FR-5 | 5 |
| OK-312 | Aged out at 18: notice, export offer, profile ends | FR-16b, FR-51b | 3 |
| OK-313 | "Coming soon" email opt-in per platform | FR-17b | 2 |
| OK-314 | Remove a device: signed `ended` on the next call, agent acks, then 401 (or 401 after 7 days) | FR-20 | 3 |
| OK-315 | Remaining account emails (verify, reset, consent status) from generic templates | FR-39 | 3 |
| OK-316 | Web push nudges and Add to Home Screen prompt (Could) | FR-40 | 5 |
| OK-317 | Weekly summary as an in-app page (Should in R1) | FR-41 | 5 |
| OK-318 | Entitlements read from configuration (Should in R1) | FR-49 | 3 |
| OK-319 | Operator-assisted access, export and deletion within 30 days; deletion certificate | FR-51, FR-5 | 5 |
| OK-320 | Self-serve export and the teen's "download everything about me" | FR-51b | 3 |
| OK-321 | Payment failure, lapse (signed `ending`), refund within 30 days (Should in R1) | FR-80 | 5 |
| OK-322 | Password reset (30-min single-use link) and MFA recovery | NFR-8 | 3 |

### E4 — Platform, security and compliance (beta gate)

One full enabling story (the coordinator's recheck item RC-2), then one-line items.

### OK-401: Dedicated, audited role for the breach-scoping query
- **Epic:** E4 · **Priority:** Must (beta gate) · **Points:** 3 · **Depends on:** OK-101, OK-402
- **As** the privacy officer **I want** the affected-families query to run under one named, read-only, audited database principal **so that** after an incident we can say which families were affected without giving any routine role cross-family reads.
- **Traces to:** NFR-26, NFR-18 (j), NFR-6, ADR-0015, ADR-0014, recheck RC-2
- **Design:** `/platform` incident screen (no board).

**Acceptance criteria**
1. Given migration and `db-role.mjs`, Then a role `rd_incident` exists: NOLOGIN for humans, no `BYPASSRLS`, no table ownership, **SELECT only** on `audit_logs`, `view_log`, `data_access_log`, `devices`, `child_profiles` (ids and org columns) and `organizations`; INSERT/UPDATE/DELETE on any table is refused (permission test per table).
2. Given the role, Then `rd_org_visible('*')` is true for `rd_incident` only inside a registered `SYSTEM_JOBS` entry `incident.scope` (the job sets the role with `SET LOCAL ROLE` inside `withSystemScope('incident.scope')`); in any other context it sees 0 rows.
3. Given `/platform`, When an operator requests a scoping run, Then it needs TOTP plus a second operator's approval; the run writes an `audit_logs` row and a `data_access_log` row (actor, approver, parameters, row count) before results are shown.
4. Given the query result, Then it returns organization ids, counts and time ranges only — no child names, sites, apps or notes.
5. Given the pre-beta incident drill, Then the run is executed end to end on staging and its log rows are attached to the drill record.
6. Given CI, Then a test asserts the role's grants equal the allow-list above and fails on any addition.

**Notes:** architecture §8.4 named the query but no principal (recheck RC-2). ADR-0015 gains a "Scoping principal" paragraph.
**Definition of done:** shared DoD; ADR-0015 and architecture §8.4 updated.

| Key | Title | FR / NFR traces | Pts |
|---|---|---|---|
| OK-402 | `security-baseline` Terraform: org CloudTrail to log archive, GuardDuty, Security Hub/Config, WAF on the ALB | NFR-8, NFR-26 | 8 |
| OK-403 | Rules signer service and key-set rotation runbook | FR-29, NFR-7 | 5 |
| OK-404 | Track trim: drop capture columns and workforce modules (expand/contract) | FR-6, NFR-1 | 5 |
| OK-405 | Fallback family resolver in ca-central-1, built and load-tested; CIRA written confirmation | FR-26, LQ-6 | 5 |
| OK-406 | Cross-account AWS Backup ≤ 35 days and a restore drill with erasure-ledger replay | FR-8, NFR-3, NFR-13 | 5 |
| OK-407 | Agent device-key binding, credential rotation and a service-owned revision floor | NFR-7, FR-29 | 5 |
| OK-408 | `/platform` two-person editors for global tables (protected list, flags, jurisdictions, category map) | FR-77, NFR-25 | 5 |
| OK-409 | Incident register, response runbook and the pre-beta drill | NFR-26, NFR-18 | 3 |
| OK-410 | Privacy documents: FR privacy policy, published retention policy, security programme, PIA, s.17 assessments, privacy officer named | NFR-17, NFR-18 | 5 |
| OK-411 | Quarterly protected-resources review with the trust-and-safety advisor | FR-77 | 1 |
| OK-412 | Paging rotation and Sev-1 routing (no child data in pages) | NFR-13, NFR-23 | 3 |

### E5 — Android child app (R2)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-501 | Monitoring-tool declaration, persistent notification, prominent disclosure naming the account holders | FR-58, FR-1, FR-7 | 5 |
| OK-502 | Link, enroll and requests on Android | FR-18, FR-34, FR-35 | 5 |
| OK-503 | Usage stats + accessibility foreground detection and block overlay (no text extraction) | FR-59 | 8 |
| OK-504 | VpnService DNS-only filter; under-13 sites visited without minutes | FR-60, FR-46 | 8 |
| OK-505 | Permission states and revocation alert ≤ 5 min | FR-19, FR-61 | 5 |
| OK-506 | FCM data-only nudges | FR-62 | 3 |
| OK-507 | Child screens: home, ask for more, time's up, bedtime | FR-64, FR-2 | 8 |
| OK-508 | Kotlin contract fixtures in the cross-language CI job | NFR-25 | 3 |
| OK-509 | YouTube titles via accessibility — **Won't until LQ-2 and a Play pre-review clear** | FR-63 | — |
| OK-510 | Play policy package: declarations, videos, Families-policy answer | NFR-19 | 3 |

### E6 — Location and places (R2, paid)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-601 | Location sharing per child: latest position only, every view logged and shown to the child | FR-65, FR-47 | 8 |
| OK-602 | Teen two-way: the parent's last shared position and its age | FR-65, FR-4 | 5 |
| OK-603 | Places (≤ 10) with arrive and leave alerts to parents and child | FR-66 | 8 |
| OK-604 | Sharing notice on the child's device | FR-67 | 2 |
| OK-605 | Self-hosted or Canadian no-logging map tiles; no third-party geocoding | FR-65 | 5 |
| OK-606 | Location entitlement: 402 without the plan; Places upgrade state | FR-49, FR-65 | 2 |

### E7 — Paid GA (R2)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-701 | Plans and tiers from the pricing test, enforced from configuration | FR-49 | 5 |
| OK-702 | Weekly summary becomes Must, with the "ready" email | FR-41, FR-39 | 3 |
| OK-703 | Lapse, downgrade (read-only children over the limit) and refund at GA | FR-80 | 5 |
| OK-704 | Full-price billing and plan changes in the Portal | FR-50 | 3 |
| OK-705 | Web push as Should for GA | FR-40 | 3 |

### E8 — iOS child and parent (R3)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-801 | iPhone setup through Family Controls `.child`; "not in our Apple family yet" path | FR-68, FR-3 | 8 |
| OK-802 | ManagedSettings shields and DeviceActivity schedules; protected never shielded | FR-69, FR-77 | 8 |
| OK-803 | Threshold events and totals only to the server | FR-70, FR-42 | 5 |
| OK-804 | Authorization revoked or app removed → alert | FR-71, FR-38 | 3 |
| OK-805 | Native parent view via DeviceActivityReport, teen-aware, with child parity | FR-72, FR-5, FR-45 | 8 |
| OK-806 | iOS location and places | FR-73, FR-65, FR-66 | 5 |
| OK-807 | iOS notices and deletion-gate disclosure | FR-1, FR-7 | 2 |
| OK-808 | Swift contract fixtures in the cross-language CI job | NFR-25 | 3 |

### E9 — Later

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-901 | SOS (location only on paid plans) | FR-74 | 5 |
| OK-902 | Chromebook (Android build) and Kindle | FR-75 | 8 |
| OK-903 | On-device AI alert categories — Won't this year | FR-76 | — |
| OK-904 | Per-OS-user binding on shared computers | FR-84 | 8 |
| OK-905 | Teen graduation step at 16 | FR-85 | 5 |
| OK-906 | Two households per child | FR-86 | 8 |

---

## 7. Traceability

### 7.1 Epic 1 FR → stories (no orphans)

Primary stories deliver the FR; supporting stories also trace to it.

| FR | E1 scope | Primary stories | Supporting stories |
|---|---|---|---|
| FR-2 | rework | OK-129, OK-139 | OK-113 (signed adults' names, facts) |
| FR-3 | regression | OK-140 | — |
| FR-4 | core (downgrade rule) | OK-142, OK-143 | OK-104, OK-105, OK-110, OK-140, OK-141 |
| FR-5 | core | OK-105 | OK-116, OK-119, OK-120, OK-121, OK-130, OK-131, OK-133, OK-134, OK-136, OK-138, OK-147, OK-150, OK-152 |
| FR-6 | core | OK-116, OK-102 | OK-151 |
| FR-9 | carried (N-4) | OK-154 | OK-308 (E3) |
| FR-13 | core | OK-140, OK-141 | OK-104 |
| FR-14 | rework | OK-144 | OK-148 |
| FR-17 | core | OK-145 | OK-120 |
| FR-18 | rework | OK-109, OK-110, OK-111 | OK-145, OK-155 |
| FR-21 | core | OK-112, OK-114 | OK-126, OK-127 |
| FR-22 | core | OK-112, OK-114 | OK-120 |
| FR-23 | core | OK-127 | — |
| FR-25 | core | OK-128 | OK-112 |
| FR-26 | core | OK-128 | — |
| FR-29 | rework (agent client) | OK-113, OK-115 | OK-111, OK-112, OK-118, OK-126 |
| FR-30 | core | OK-129 | — |
| FR-31 | core | OK-120, OK-121 | OK-117 |
| FR-32 | core | OK-130, OK-131 | — |
| FR-34 | core (API) | OK-122 | OK-125 |
| FR-35 | core (API) | OK-122 | OK-135 |
| FR-36 | core | OK-123, OK-124, OK-135 | OK-125, OK-126 |
| FR-37 | core | OK-133, OK-135 | OK-134 |
| FR-39 | guard | OK-107 | OK-122, OK-134 |
| FR-42 | core | OK-116 | OK-117, OK-118 |
| FR-43 | core | OK-136, OK-137 | — |
| FR-44 | core | OK-136, OK-138 | — |
| FR-45 | core | OK-139 | OK-137 |
| FR-47 | core | OK-132 | OK-130, OK-136 |
| FR-48 | enabler | OK-119, OK-147 | — |
| FR-77 | core | OK-105, OK-106 | OK-113, OK-116, OK-128, OK-129, OK-147, OK-152 |
| FR-78 | core | OK-109, OK-110 | — |
| FR-79 | core (gate) | OK-108, OK-146 | OK-109, OK-116, OK-122, OK-139, OK-155 |

**Check:** all 25 core E1 FRs, the four rework FRs (FR-2, FR-14, FR-18, FR-29), the FR-39 guard, FR-3, FR-48 and the carried FR-9 have at least one primary story. **No FR is unmapped.** Other FRs traced by E1 stories as supporting only (delivered elsewhere): FR-1 (OK-113, E2 OK-201), FR-8 (OK-144, OK-148; E4 OK-406), FR-28 (OK-122; stretch OK-175), FR-38 and FR-81 (OK-133 server contract; E2), FR-43b (OK-116 flag; stretch OK-180), FR-46 (OK-136/137 footer; stretch OK-181), FR-82 (OK-129, OK-147; E2 OK-211).

**Every FR in the PRD has an epic** (§2): E1 as above; E2: FR-1, FR-7, FR-35b, FR-38, FR-53–FR-57, FR-54b, FR-55b, FR-55c, FR-81–FR-83; E3: FR-9–FR-12, FR-15, FR-16, FR-16b, FR-17b, FR-20, FR-39, FR-40, FR-41, FR-49, FR-50, FR-51, FR-51b, FR-79 (methods), FR-80; E5: FR-19, FR-58–FR-64; E6: FR-65–FR-67; E7: FR-40, FR-41, FR-49, FR-50, FR-80 at GA; E8: FR-68–FR-73; E9: FR-74–FR-76, FR-84–FR-86. FR-52 is retired.

### 7.2 Epic 1 NFR → stories

| NFR | Stories |
|---|---|
| NFR-1 | OK-102, OK-104, OK-116 (and the DoD deny-list test) |
| NFR-2 | OK-105, OK-116, OK-119, OK-138, OK-152 |
| NFR-3 | OK-144, OK-148, OK-132 |
| NFR-4 | OK-107, OK-151 |
| NFR-5 | shared DoD (no third-party SDK on parent pages), OK-149 |
| NFR-6 | OK-101, OK-102, OK-103, OK-155 |
| NFR-7 | OK-111, OK-113, OK-115 |
| NFR-9 | OK-109, OK-112, OK-123, OK-132, OK-140, OK-142 |
| NFR-10 | OK-120, OK-153 |
| NFR-11 | OK-113, OK-122, OK-123, OK-125, OK-126, OK-153 |
| NFR-14 | OK-115, OK-149 |
| NFR-15 | OK-114, OK-121, OK-124, OK-131, OK-135, OK-137, OK-141, OK-145, OK-149, OK-150 |
| NFR-16 | OK-107, OK-114, OK-127, OK-128, OK-129, OK-141, OK-150 |
| NFR-17 | OK-108, OK-146 |
| NFR-21 | OK-114, OK-121, OK-124, OK-134, OK-149 |
| NFR-22 | OK-114, OK-121, OK-124, OK-131, OK-135, OK-137, OK-138, OK-141, OK-145, OK-150 |
| NFR-23 | OK-151 |
| NFR-24 | OK-118, OK-126, OK-150 |
| NFR-25 | OK-103, OK-104, OK-118 |
| NFR-26 | OK-139 (`data_access_log` writer); OK-401 (E4) |

### 7.3 ADR → stories

| ADR | Stories |
|---|---|
| 0001 Keep the Track stack | OK-102 |
| 0002 Parent PWA first | OK-149 |
| 0003 Native child apps, contract tests incl. Rust | OK-115, OK-117, OK-118, OK-125 |
| 0004 Verifiable parental consent | OK-108, OK-109, OK-146 |
| 0005 DNS filtering resolver | OK-128 (E4 OK-405) |
| 0006 Server-side visibility | OK-104, OK-105, OK-129, OK-130, OK-133, OK-134, OK-136, OK-138, OK-139, OK-142, OK-152 |
| 0007 Activity aggregates and retention | OK-116, OK-136, OK-148 |
| 0008 Signed rules delivery | OK-111, OK-112, OK-113, OK-115, OK-118, OK-123, OK-144 |
| 0009 Data-only push, email without child data | OK-107, OK-122, OK-134 |
| 0011 Category map | OK-116, OK-128, OK-133 |
| 0012 Protected resources | OK-105, OK-106 |
| 0013 Family identity and tenancy | OK-101, OK-103, OK-104, OK-110, OK-144 |
| 0014 Fail-closed tenancy and route audiences | OK-101, OK-102, OK-103, OK-109, OK-155 (amendment); OK-401 |
| 0015 Security monitoring and incident response | OK-401 (E4) |
| 0010 Location entitlement | E6 (OK-606) |

**Reverse check:** every story OK-101 – OK-155 lists at least one FR, NFR or ADR in its "Traces to" line; none is untraced.

---

## 8. Sprint suggestion (Epic 1)

**Total committed Epic-1 points: 244** across 55 stories (all Must; 25 of them deliver safeguards). The stretch backlog (OK-171 – OK-181, Should) is 33 points more. At a velocity of about 30 per 2-week sprint: **8 full sprints plus a short ninth** (about 18 weeks), or 9 sprints with the ninth's spare capacity taking stretch items or absorbing slippage.

| Sprint | Theme | Stories | Pts |
|---|---|---|---|
| 1 | Foundations A | OK-101, OK-102, OK-103, OK-104, OK-105, OK-154 | 30 |
| 2 | Foundations B, connect | OK-155, OK-106, OK-107, OK-108, OK-109, OK-110 | 29 |
| 3 | Rules to the agent; app shell | OK-111, OK-112, OK-113, OK-115, OK-149 | 28 |
| 4 | Usage in; Today and Rules screens | OK-116, OK-117, OK-118, OK-119, OK-114, OK-120 | 29 |
| 5 | Ask → answer; slice-1 exit | OK-121, OK-122, OK-123, OK-124, OK-125, OK-126, OK-127 | 29 |
| 6 | Rules complete; a child's day; alerts | OK-128, OK-129, OK-132, OK-130, OK-131, OK-133, OK-134 | 29 |
| 7 | Requests and alerts screen; Activity; Add a child API | OK-135, OK-136, OK-137, OK-138, OK-139, OK-140, OK-150 | 29 |
| 8 | Child lifecycle; Connect devices; seed v2 | OK-141, OK-142, OK-143, OK-144, OK-145, OK-146, OK-147 | 30 |
| 9 (short) | Exit hardening, then stretch | OK-148, OK-151, OK-152, OK-153 (+ stretch by priority: OK-175, OK-178, OK-174, …) | 11 (+ ~19 stretch) |

**Notes**
- Slice 1 closes at the end of sprint 5 (OK-126 required on `main` from then on).
- OK-149 (shell) is pulled into sprint 3 because every screen depends on it; OK-154 is a 1-point PRD patch done in sprint 1.
- Must share (PRD §9.1 asks Phase 3 to re-check by points): every committed E1 story is Must; E1's Should FRs are the 33-point stretch, i.e. **Must = 244 / 277 = 88 %** of E1 points. The PRD's 60 % ceiling applies to R1 Musts excluding safeguards across E1–E3; the R1-wide check needs E2 and E3 point totals and is left to Review 2 (§9 O-5).
- Risks to the plan: the Rust agent stories (OK-115, OK-117, OK-125) need someone fluent in the agent codebase; the cross-OS CI runners for OK-126 are new.

**Beta-gate items outside E1** (must close before the first real family): OK-308 (FR-9), OK-305/OK-306 (VPC methods), OK-401–OK-412, OK-404 (Track trim), and the PRD §7.3 legal answers.

---

## 9. Open items for the reviews and the product owner

| # | Item | Proposed handling | Owner |
|---|---|---|---|
| O-1 | **Link-code TTL** (recheck RC-3): PRD 10 min, architecture 5 min. | **Decided: 10 minutes** (coordinator). OK-109 uses 10; the architecture §3.3, §4.2, §6.2 and §8.2 S5 need a follow-up edit to 10 min, keeping the nonce, network check and other-parent notice. | Eng lead |
| O-2 | **Teen never acknowledges a downgrade** (PRD recheck N-5). | Default in OK-143: applies 7 days after the notice is first delivered to a teen device, acknowledged or not; never applies if never delivered. Owner to confirm as **Q-18**; then patch FR-4 and E14. | Product owner |
| O-3 | **Removal and the immediate 401** (recheck RC-4). | OK-144 and OK-314 use the architecture's sequence: signed `ended` on the next call, ack, then 401 (or 401 after 7 days). PRD FR-14 and FR-20 acceptance hints need the matching patch. | Product owner |
| O-4 | **FR-9 gate wording** (PRD recheck N-4). | OK-154: "before the first real family" (§7.3, the stricter version). | Product owner |
| O-5 | R1-wide Must share by points (PRD §9.1). | Needs E2 and E3 estimates; first cut from §6: E2 ≈ 102, E3 ≈ 93 points. Review 2 to compute and cut if Musts (excluding safeguards) exceed 60 %. | Review 2 |
| O-6 | E4 split out of PRD E3. | Platform/security/compliance items (NFR-17/18 documents, NFR-26, beta-gate infra) moved to a separate epic E4 so trust operations (E3) stay product work. PRD §9.2 to note it. | Product owner |
| O-7 | Board annotations required (PRD wins): TeenActivity blocked line and `apps` field; Requests +60 min and the Places alert (R2); Rules "word for word"; stretch controls on ChildDay; bell and child settings not on boards. | Designer annotates the boards before sprint 5 screen work. | Designer |
| O-8 | Recheck minors folded in: RC-6 (definer owner and `search_path`) in OK-101; RC-11 (`data_access_log` and `child_tombstones` on the global allow-list) in OK-103; RC-1 public writes in OK-155; RC-2 breach role in OK-401. | Architecture and ADR-0014/0015 updates are part of those stories' DoD. | Eng lead |

---

## Change log

| Version | Date | Change |
|---|---|---|
| v1 | 2026-11-02 | First draft: 9 epics for the whole product; 55 full Epic-1 stories (244 points) in thin-first order; 11 stretch items; one-line backlogs for E2–E9; full enabling story OK-401 in E4; traceability FR/NFR/ADR; sprint plan. Includes the architecture recheck Majors RC-1 (OK-155), RC-2 (OK-401), RC-3 (10-min TTL in OK-109) and RC-4 (signed `ended` then 401 in OK-144, OK-314), and the PRD recheck carry-overs N-4 (OK-154) and N-5 (OK-143). |
