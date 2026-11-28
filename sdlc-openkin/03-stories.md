# 03 — Openkin epics and user stories

**Version:** v1.2.4 (v1.2 added slice 2g: OK-162 – OK-164 and backlog OK-220, OK-221, OK-511 for PRD v1.4; v1.2.1 applies the PRD v1.4 gate-review decisions, [01-prd-v1.4-resolutions.md](01-prd-v1.4-resolutions.md): OK-129, OK-149, OK-162 – OK-164 and the backlog rows updated, totals and the sprint plan recomputed; v1.2.2 applies the recheck's conditions, [01-prd-v1.4-recheck.md](01-prd-v1.4-recheck.md) RC14-1 – RC14-10, and splits OK-163 into OK-163a (Batch 2) and OK-163b (Batch 2b), points unchanged; v1.2.4 applies PRD v1.4.3, the owner decisions of 2026-11-02: OK-511 rewritten for Android parity, no LQ-10 gate on OK-220, OK-221 and OK-511, OK-163a's default `on`) · **Status:** revised after [Review 1](03-stories-review1.md) (1 Critical, 7 Major, 9 Minor) and [Review 2](03-stories-review2.md) (6 Critical, 14 Major, 6 Minor); every finding is resolved or deferred in **Appendix A**. Ready for Phase 4, Batch 1 (§10). · **Date:** 2026-11-02
**Inputs:** [01-prd.md](01-prd.md) **v1.4.3** (§5 FRs, §6 NFRs, §9 release scope) · [02-architecture.md](02-architecture.md) **v1.2.4** (§3.3 modules, §5 interfaces, §13.2 E1 order, §16) · [02-arch-recheck.md](02-arch-recheck.md) (RC-n) · [02-adrs/](02-adrs/) 0001–0017 · design boards in `docs/design/screens/*.dc.html` · template `.claude/skills/complete-sdlc/references/user-story-template.md`.

**What changed in v1.1 (summary; detail in Appendix A):**
- **Cycles and order:** OK-105 is split (105a → OK-106 → 105b); OK-140 AC5 is removed (the tombstone rule lives at link approval); OK-110 is split into 110a (slice 1) and 110b (slice 2e, after alerts, downgrade and erasure); the device read of requests moves to the new OK-160, ahead of OK-125.
- **New stories:** OK-156 heartbeat API, OK-157 Rust agent link and enroll, OK-158 Family tab and child settings screen, OK-159 no child data in **any** family email (every template, the deletion certificate included), OK-160 device read of its own requests, OK-161 keep-list records are never cascade-deleted (RC-7).
- **Splits to ≤ 5 points:** OK-101, OK-105, OK-109, OK-115, OK-116, OK-142 (and OK-110, OK-144, OK-150). No E1 story is above 5 points.
- **Re-estimates:** OK-126, OK-151 and OK-153 go from 3 to 5.
- **Decisions:** link-code TTL is **5 minutes** (architecture R2-8; the v1 10-minute decision is reverted); device notices name the account holders by **name only** (FR-1); Q-18 is recorded as an **assumption pending the owner** (OK-143).
- **Tests added:** FR-1 no-stealth schema test (OK-118), NFR-5 dependency allow-list and network egress test (OK-150a), NFR-18 privacy-by-default test (OK-140), NFR-8 auth rate limit and cookie flags (OK-102), FR-7 and FR-70 E1 cells (OK-129, OK-116a).
- **PRD v1.3.1 and architecture v1.1.1** were issued with this version (their change logs list the edits).
- **Plan:** 274 points over **11 sprints** at 24–26 points in v1.1; **v1.2.1: 287 points over 12 sprints** (slice 2g adds 13 points; §8); **Batch 1** (Phase 4 scope) is defined in §10.

---

## 1. Conventions

- **Keys:** `OK-1nn` = Epic 1 (full stories). Other epics are one-line backlog items: `OK-2nn` E2, `OK-3nn` E3, `OK-4nn` E4, `OK-5nn` E5, `OK-6nn` E6, `OK-7nn` E7, `OK-8nn` E8, `OK-9nn` E9. E1 stretch items (PRD Should) are `OK-17n`.
- **Priority:** MoSCoW within the story's release. **Must (SG)** marks a story that delivers a safeguard (PRD §5.1); safeguards are outside MoSCoW in the PRD, so they are never cut.
- **Points:** Fibonacci 1, 2, 3, 5. **Nothing above 5 in E1** (v1.1): an 8-point story was split into independently testable parts that keep the parent key with a letter suffix (`OK-101a`, `OK-101b`). Backlog one-liners for other epics may still carry 8 and are split when their epic is planned.
- **Slices** follow architecture §13.2: **0** foundations → **1** one child end to end through the existing Rust agent → **2a–2f** wide (Rules complete, a child's day, Requests and alerts, Activity, Add a child, Connect devices) → **2g** removal protection and the design system (v1.2) → **X** E1 exit.
- **Dependencies** are explicit and acyclic (checked by script for v1.1). A dependency on a *fixture* (for example `fixtures.enrollDevice`, OK-101a) is named as such, so a story can be built and tested before the story that delivers the real path.
- **Personas** (PRD §3): **Ana** and **Marc** (parents), **Maya** (12, `CA-QC`, French, under-13 / detail tier), **Leo** (9, `CA`, under-13), **Sam** (15, `CA`, teen / category tier), the **operator**, and **the engineer** for enabling stories. "Teen" and "under-13" follow PRD conventions (teen age 13, or 14 in `CA-QC`).
- **Measurable criteria:** each Given/When/Then names an HTTP status, an error `code` (architecture §5.1), a row count, a time bound, an exact copy string from the PRD or board, or an automated check (axe, catalogue parity, DOM tier test). Copy in quotes is the EN catalogue string; "EN and FR" means both catalogues have the key and the FR string renders (FR wording is reviewed in the Québec comprehension test, D-9).
- **Traces:** every story traces to at least one FR, NFR or ADR. §7 holds the full matrix.
- **Where the PRD and a board differ, the PRD wins** and the board is annotated (NFR-22). Known cases are noted in each story.

---

## 2. Epics (whole product)

| Epic | Name | Goal | Release | FRs | NFRs / notes |
|---|---|---|---|---|---|
| **E1** | **Parent web app and the API it needs** | A parent can connect a child's computer, set rules that a real agent applies within 60 s, see Today, a child's day, requests, alerts and activity, with the teen/under-13 split enforced on the server and nothing a child shouldn't lose. | R1 | **Core (25):** FR-4, FR-5, FR-6, FR-13, FR-17, FR-21, FR-22, FR-23, FR-25, FR-26, FR-30, FR-31, FR-32, FR-34 (API), FR-35 (API), FR-36, FR-37, FR-42, FR-43, FR-44, FR-45, FR-47, FR-77, FR-78, FR-79 (gate). **Rework with points:** FR-2, FR-14, FR-18, FR-29 (agent client), FR-39 (email guard, every family email). **API / schema only:** FR-1 (no-stealth schema test), FR-7 (disclosure fact), FR-70 (contract). **Regression:** FR-3. **Enabler:** FR-48. **Supporting:** FR-8 (retention). **Carried:** FR-9 gate wording (N-4). **Added in v1.2 (core, slice 2g):** FR-7 (protection contract, release states and screens), FR-87 (approvals and parent codes), and the HIG tokens of NFR-22. **Stretch (Should):** FR-23b, FR-24, FR-26b, FR-27, FR-28, FR-31b, FR-32b, FR-33, FR-37b, FR-43b, FR-46. | NFR-1–NFR-11, NFR-14–NFR-18, NFR-21–NFR-26 (E1 parts; §7.2); ADR-0001–0009, 0011–0017 |
| **E2** | **Child computer app (Windows/macOS)** | The child's computer shows that Openkin is on and what the parent sees, enforces the rules honestly (online and offline), and reports tampering. | R1 (R1.x for system-wide DNS) | FR-1, FR-7 and FR-7b (desktop; not gated on LQ-10 since v1.2.4), FR-87 (code entry), FR-34/FR-35 (desktop client), FR-35b, FR-38, FR-53, FR-54, FR-54b, FR-55, FR-55b, FR-55c, FR-56, FR-57, FR-81, FR-82, FR-83 | NFR-5 (child), NFR-12, NFR-20 (desktop); exit criterion D-5 bypass bounty |
| **E3** | **Accounts, consent, billing and trust operations** | A parent can sign up as a founding family, prove they are the parent (VPC), pay, invite a second parent, manage notifications and exercise data rights; operators handle misuse and consent forms. | R1 | FR-9, FR-10, FR-11, FR-12, FR-15, FR-16, FR-16b, FR-17b, FR-20, FR-39 (remaining emails), FR-40 (Could), FR-41 (Should in R1), FR-49 (Should in R1), FR-50, FR-51, FR-51b, FR-79 (methods), FR-80 (Should in R1) | NFR-8 (account controls), NFR-17 (flows); D-1, D-2 before billing stories |
| **E4** | **Platform, security and compliance (beta gate)** | Everything that must be true before the first real family that is not a product screen: security baseline, signer, fallback resolver, backups, Track trim, privacy documents, incident register and drill. | R1 (beta gate) | FR-6 (Track trim), FR-8 (ops), FR-26 (fallback resolver, LQ-6), FR-29 (signer service), FR-77 (quarterly list review) | NFR-1 (columns dropped), NFR-3 (backups), NFR-7, NFR-8, NFR-13, NFR-17 and NFR-18 (documents), NFR-26; ADR-0005, ADR-0008, ADR-0015. *Split out of PRD E3, which listed NFR-17/18/26 documents; see §9 O-6.* |
| **E5** | **Android child app** | The same transparent rules on Android phones and tablets, through Google Play's monitoring-tool policy. | R2 | FR-1, FR-7 and FR-7b (Android parity: device admin plus the FR-59 removal guard; v1.2.4, not gated on LQ-10), FR-87, FR-18, FR-19, FR-34, FR-35, FR-46 (Android note), FR-58, FR-59, FR-60, FR-61, FR-62, FR-63 (Won't until LQ-2), FR-64 | NFR-19, NFR-20 (Android); Q-14, Q-15 |
| **E6** | **Location and places (paid)** | Latest-position location with places and arrive/leave alerts, two-way for teens, every view shown to the child. | R2 | FR-65, FR-66, FR-67 (FR-73 on iOS is in E8) | ADR-0010; map-tile decision (§7.2 PRD) |
| **E7** | **Paid GA: plans, entitlements, weekly summary** | Full pricing and tiers decided by the R1 pricing test, enforced from configuration. | R2 | FR-41 (Must at GA), FR-49 (Must at GA), FR-80 (Must at GA), FR-40 (Should in R2) | ADR-0010; G-6 and §9.3 exit criteria |
| **E8** | **iOS child and parent** | Openkin on iPhone and iPad through Apple Screen Time, with a teen-aware native parent view. | R3 | FR-1, FR-7 and FR-7b (iOS), FR-68, FR-69, FR-70, FR-71, FR-72, FR-73 | Gated on Apple's Family Controls distribution entitlement (RK-1) |
| **E9** | **Later** | Ideas kept with their seams, not scheduled. | Later | FR-75, FR-76 (Won't this year), FR-84, FR-85, FR-86 | ADR-0013 target model |
| **E10** | **Kids' digital safety: social media, school time and family setup** | Social media, short video and AI companions can be blocked; school time allows only calls to parents and SOS; new apps wait for a parent's OK; age-based starting rules; guided setup of each platform's own teen controls. Nothing reads messages. | R1–R3 (per device epic) | FR-26 (social category, OK-1001), FR-74 (SOS, Must), and the new FRs listed in §6 | docs/research/kids-digital-threats.md; ADR-0005 |

Every PRD FR appears in at least one epic (FR-52 is retired and merged into FR-1). §7.1 checks this.

---

## 3. Epic 1 — overview

### 3.1 Goal and value

**Goal:** the brief's seven parent screens (Today, a child's day, Rules, Requests and alerts, Activity under-13 and teen, Add a child, Connect devices) on a tier-aware, fail-closed API, proven end to end through the existing Rust agent before the screens go wide.

**Value hypothesis served (PRD §1.1):** *a parent can set a budget, routines and web rules on a child's computer, which the child can see and which hold.*

### 3.2 Order (architecture §13.2)

| Slice | Stories | Exit check |
|---|---|---|
| **0 Foundations** | OK-101a, OK-101b, OK-102 – OK-104, OK-105a, OK-106, OK-105b, OK-107, OK-159, OK-108, OK-161, OK-155 | Isolation, route × audience, migration-lint (incl. keep-list), tier-trigger and every-family-email privacy suites green |
| **1 Thin: one child end to end through the Rust agent** (Connect → Rules → Today; ask → answer → +15 min) | OK-109a/b, OK-110a, OK-111, OK-156, OK-157, OK-112 – OK-114, OK-115a/b, OK-116a/b, OK-117 – OK-125, OK-160, OK-126 (shell OK-149 and harness OK-150a are built in this slice) | OK-126: a rule saved in the web app is applied by a real agent ≤ 60 s, the agent links and enrolls through the real flow, and an answer reaches the agent; cross-language contract tests required in CI |
| **2a Rules complete** | OK-127 – OK-129 | Rules board E2E, facts parity |
| **2b A child's day** | OK-130 – OK-132 | ChildDay board E2E (under-13 and teen) |
| **2c Requests and alerts** | OK-133 – OK-135 | Requests board E2E; teen alert DOM test |
| **2d Activity (under-13 and teen)** | OK-136 – OK-139 | Activity and TeenActivity E2E; parent = device DTO parity |
| **2e Add a child** (and the child lifecycle) | OK-140, OK-141, OK-142a/b, OK-143, OK-144a/b, OK-110b, OK-158 | AddChild and child-settings E2E; downgrade, erasure (keep-list rows survive) and cross-family re-enrolment integration tests |
| **2f Connect devices** | OK-145 – OK-146 | ConnectDevices E2E incl. consent states |
| **2g Removal protection and the design system** (v1.2) | OK-162 (built in sprint 4, after OK-149), OK-163a (built in sprint 7, Batch 2; v1.2.2), OK-163b, OK-164 | HIG token and email-template checks (OK-162); removal-protection contract tests incl. "a bare 401 leaves protection on", the release states, row (e) and trusted time (OK-163a); the case (d) alert and the `removal` request (OK-163b); Protection and AllowRemoval E2E incl. step-up (OK-164) |
| **X E1 exit** | OK-147, OK-148, OK-150b, OK-151 – OK-153 (OK-149 and OK-150a are built in slice 1; OK-154 was done with PRD v1.3.1) | Seed through ingestion; axe 0 serious/critical; EN/FR parity 100 %; log scrubbing incl. Postgres; privacy query; NFR-24 suites required on `main` |

Rules is in the thin slice only for one child and the daily budget; 2a completes it before the wide screens because a child's day, Activity and Requests all render rule notes.

**Implementation batches (Phase 4):** **Batch 1** is the server-side foundation and the API-level vertical slice with every safety-critical server rule (§10). Batch 2 closes slice 1 (§10.5; it includes OK-162). **OK-163a (v1.2.2)** is in Batch 2 (sprint 7): the removal protection API without the alert and the request (migration 051, the signed fields, the release logic in the shared verifier, the approval, code and toggle routes with step-up, `removal-started`, stored `removal_attempt` events; the removal secret is created in OK-111's enrolment, and the parent-code test vector joins the OK-118 fixtures). **Batch 2b (v1.2.1; v1.2.2)** is OK-163b (the case (d) alert in Requests and alerts, and the `removal` request kind for Ask a parent) and OK-164 (removal protection screens), in sprint 11 after their dependencies (OK-122, OK-134 and OK-139 for OK-163b; OK-145 for OK-164); the device-side builds (OK-220, OK-221, OK-511) follow their epics and are not gated on LQ-10 (v1.2.4, owner decision 2026-11-02). Later batches follow the sprint plan (§8).

### 3.3 Shared definition of done (applies to every E1 story; each story adds its own items)

1. **TDD:** the failing tests for each acceptance criterion were written first (red → green → refactor); unit tests for pure logic, integration tests against a real Postgres (no DB mocks; Testcontainers in CI), Playwright E2E for screens (`desktop-chromium`, `iPhone 14`, `Pixel 7`), with role/label selectors and per-test data from the fixture factory `makeFamily()` (OK-101a) or the seed.
2. **CI green:** typecheck, lint, unit, integration, build and E2E (NFR-24).
3. **Privacy:** no new column can hold content, input counts or URLs (NFR-1 deny-list test); any new family table has `organization_id`, FORCE RLS and composite FKs, or is on the keep-list (OK-103, OK-161); any read of child data goes through `visibility` (OK-105a); a cross-family call returns 404 (OK-101a isolation test extended to new endpoints); no child data in logs (OK-151) or in any email (OK-159).
4. **i18n:** every new string is a catalogue key in EN and FR (parity check, NFR-16); no sentence concatenation; dates, times and durations formatted per locale with the catalogue formatter (durations as "1 h 30", "25 min"). **FR is tested, not assumed (v1.1, S2-18):** each screen story's Playwright run under `fr-CA` reports 0 missing-key or fallback warnings, and one date, one time and one duration on the page equal the `fr-CA` formatter's output (for example `4 h`, `20 h 30`). Agent stories: a Rust unit test renders each new key in `fr` and asserts it differs from `en`.
5. **Accessibility:** axe on the touched pages reports 0 serious or critical violations; meters and charts have text equivalents (NFR-15). **Automated (v1.1, S2-19):** one keyboard-only Playwright test per screen for its primary task, and a bounding-box assertion that primary actions are ≥ 44 × 44 px on `iPhone 14` and `Pixel 7` (≥ 24 px elsewhere, NFR-21); focus is visible (`:focus-visible` outline asserted on the primary action).
6. **Design match:** the per-board checklist (section order, copy, tokens, states) passes against the cited `docs/design/screens/` board, with a Playwright screenshot attached to the review (NFR-22).
7. **Contracts:** wire shapes live in `packages/contracts`; changes are additive within a schema version (architecture §5.1).
8. **Edit-form errors (v1.1, S2-20):** every screen that writes handles a stale save (409 → "These rules changed since you opened them. Reload to see the latest." with Reload; nothing is overwritten) and a network or 5xx failure ("That didn't work. Nothing changed. Try again in a moment.", edits kept, the action re-enabled). Each writing screen story lists this item and has one E2E test per case.
9. **Review:** code reviewed by one engineer; ADR or architecture doc updated if a decision changed.

### 3.4 Story index

| Key | Title | Slice | Pri | Pts | Batch |
|---|---|---|---|---|---|
| OK-101a | Fail-closed tenant scope, DB roles, isolation harness and fixture factory | 0 | Must (SG) | 5 | 1 |
| OK-101b | Definer allow-list and the system-jobs registry | 0 | Must (SG) | 3 | 1 |
| OK-102 | Route audiences allow-list, Track residue guard and auth controls | 0 | Must (SG) | 5 | 1 |
| OK-103 | Family-table migration lint | 0 | Must | 3 | 1 |
| OK-104 | Family schema baseline: ISO jurisdictions, tier boundary, child CHECKs | 0 | Must | 5 | 1 |
| OK-105a | Visibility module: `tierAt`, typed DTO unions, shared builders | 0 | Must (SG) | 5 | 1 |
| OK-106 | Protected resources list and refusals | 0 | Must (SG) | 3 | 1 |
| OK-105b | Database guard: tier and protected triggers, export refusal | 0 | Must (SG) | 3 | 1 |
| OK-107 | Family notification emails without child data | 0 | Must (SG) | 5 | 1 |
| OK-159 | No child data in any family email (every template, the deletion certificate) | 0 | Must (SG) | 3 | 1 |
| OK-108 | Consent gate and seeded consent record | 0 | Must | 3 | 1 |
| OK-161 | Keep-list records are never cascade-deleted (RC-7) | 0 | Must | 3 | |
| OK-155 | Write path for public (unauthenticated) routes (recheck RC-1) | 0 | Must (SG) | 5 | |
| OK-109a | Device link API with the attestation (5-minute code) | 1 | Must (SG) | 5 | |
| OK-109b | `/connect` approval page | 1 | Must (SG) | 3 | |
| OK-110a | One device, one child (same family, fold, fingerprint never returned) | 1 | Must (SG) | 3 | |
| OK-111 | Enrollment with a device key and a pinned signing-key set | 1 | Must | 5 | |
| OK-156 | Heartbeat API `heartbeat.v1` | 1 | Must | 3 | |
| OK-157 | Rust agent: link and enroll with fingerprint and device key | 1 | Must | 5 | |
| OK-112 | Rules API: revision check, always-allowed apps, sub-field resolution, grants | 1 | Must | 5 | 1 |
| OK-113 | Signed `family-rules.v1` payload and the sync long-poll | 1 | Must | 5 | 1 |
| OK-114 | Rules screen (thin): tabs, daily budget, a child override | 1 | Must | 5 | |
| OK-115a | Rust agent: verify and store the family rules document | 1 | Must | 5 | 1 |
| OK-115b | Rust agent: sync loop, signed requests, Track stop | 1 | Must | 3 | |
| OK-116a | Ingestion contract `usage.v1`: shape, idempotency, date windows | 1 | Must | 5 | 1 |
| OK-116b | Ingestion filtering: teen category-only and protected drop | 1 | Must (SG) | 3 | 1 |
| OK-117 | Rust agent: minimal `usage.v1` producer | 1 | Must | 3 | |
| OK-118 | Cross-language contract tests (zod ↔ Rust) and the no-stealth schema test | 1 | Must | 5 | |
| OK-119 | Seed data v1: the Moreno family through ingestion | 1 | Must | 3 | 1 |
| OK-120 | Today API: tier-shaped child cards | 1 | Must (SG) | 5 | 1 |
| OK-121 | Today screen | 1 | Must | 5 | |
| OK-122 | Device requests: more time and unblock a site | 1 | Must | 5 | |
| OK-123 | Answer a request: first answer wins, bonus, grants, expiry | 1 | Must | 5 | |
| OK-160 | Device read of its own requests | 1 | Must | 2 | |
| OK-124 | Requests screen: answer a time request | 1 | Must | 3 | |
| OK-125 | Rust agent: ask for more time and show the answer | 1 | Must | 5 | |
| OK-126 | Slice-1 end-to-end check in CI | 1 | Must | 5 | |
| OK-127 | Rules: bedtime and school routines | 2a | Must | 3 | |
| OK-128 | Rules: web rules and always-allowed apps and sites | 2a | Must (SG) | 5 | |
| OK-129 | Rules summary facts and the child transparency DTO | 2a | Must (SG) | 5 | |
| OK-130 | A child's day API | 2b | Must (SG) | 3 | |
| OK-131 | A child's day screen (under-13 and teen) | 2b | Must | 5 | |
| OK-132 | Who looked: view logging and lists | 2b | Must (SG) | 3 | |
| OK-133 | Alerts module: writer, kinds, dedupe, tier-shaped reads | 2c | Must (SG) | 5 | |
| OK-134 | In-app notifications (bell) shaped at read | 2c | Must (SG) | 3 | |
| OK-135 | Requests and alerts screen: unblock requests and the alerts list | 2c | Must | 5 | |
| OK-136 | Activity API: detail and category variants | 2d | Must (SG) | 5 | |
| OK-137 | Under-13 activity screen | 2d | Must | 5 | |
| OK-138 | Teen activity screen | 2d | Must (SG) | 3 | |
| OK-139 | Child parity: device mirrors for every surface | 2d | Must (SG) | 5 | |
| OK-140 | Add a child API: language, timezone, ISO jurisdiction, limit, private defaults | 2e | Must | 3 | |
| OK-141 | Add a child screen | 2e | Must | 5 | |
| OK-142a | Downgrade protection: pending change and tier hold | 2e | Must (SG) | 5 | |
| OK-142b | Downgrade protection: signed notice, acknowledgement, apply job | 2e | Must (SG) | 3 | |
| OK-143 | A teen who never acknowledges a downgrade (Q-18 assumption) | 2e | Must (SG) | 2 | |
| OK-144a | Remove a child: family erasure branch (server) | 2e | Must | 5 | |
| OK-144b | Remove a child: confirmation dialog | 2e | Must | 2 | |
| OK-110b | Re-enrolment across families and after a removal | 2e | Must (SG) | 3 | |
| OK-158 | Family tab and child settings screen | 2e | Must | 5 | |
| OK-145 | Connect devices screen | 2f | Must | 5 | |
| OK-146 | Connect devices: consent states | 2f | Must | 2 | |
| OK-147 | Seed data v2: every state for every screen | X | Must | 3 | |
| OK-148 | Retention for the new family tables | X | Must (SG) | 3 | |
| OK-149 | PWA shell, navigation and offline Today | X (built in slice 1) | Must | 5 | |
| OK-150a | Quality-gate harness on every route: axe, EN/FR, DOM tier sweep, third-party egress | X (built in slice 1) | Must | 2 | |
| OK-150b | Board checklists and screenshots for every E1 board | X | Must | 1 | |
| OK-151 | Log scrubbing (app and Postgres) and E1 metrics | X | Must | 5 | |
| OK-152 | Weekly privacy check query | X | Must (SG) | 2 | |
| OK-153 | Performance budget with 10k families | X | Must | 5 | |
| OK-154 | FR-9 gate wording (carried N-4) — **done** in PRD v1.3.1 | X | Must | 1 | — |
| OK-162 | Re-base the web app on the Apple HIG tokens (v1.2) | 2g | Must | 3 | 2 |
| OK-163a | Removal protection API: signed fields, release states, approvals, parent codes, toggle, `removal-started` (v1.2; split in v1.2.2) | 2g | Must (SG) | 3 | 2 |
| OK-163b | Removal protection: attempt alert and the `removal` request (v1.2; split in v1.2.2) | 2g | Must (SG) | 2 | 2b |
| OK-164 | Removal protection screens: Allow removal, device protection, Rules row (v1.2) | 2g | Must | 5 | 2b |
| | **74 stories** (31 safeguard stories, 116 points; v1.2.2: OK-163 split into OK-163a + OK-163b, points unchanged) | | | **287** | **Batch 1: 18 stories, 74 points** |

---

## 4. Epic 1 stories

### Slice 0 — Foundations

### OK-101a: Fail-closed tenant scope, DB roles, isolation harness and fixture factory
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** — · **Batch:** 1
- **As** Ana **I want** Openkin's server to see no family's data unless a request is proven to belong to my family **so that** one missing filter can never show my children's data to another family.
- **Traces to:** NFR-6, G-5, FR-5, ADR-0014, ADR-0013
- **Design:** none (API and database).

**Acceptance criteria**
1. Given a request with no `user` or `device` auth, When any query touches a family table, Then 0 rows are returned, because each request starts in `NO_SCOPE` and `rd_org_visible('none')` is false (integration test on every family table).
2. Given the API connects as `rd_app` (or `rd_platform`), When code calls a scope of `'*'`, Then it matches 0 rows; Given the worker connects as `rd_system` inside `withSystemScope(reason, fn)`, Then it matches all rows and increments `system_scope_entries_total{reason}`. `rd_system` is the **only** role for which `'*'` is true (ADR-0014; OK-401 keeps this rule, see Appendix A S1-11).
3. Given two families made by the fixture factory, When Ana's session requests any E1 parent endpoint with a child, device, request or alert id of the other family, Then the response is 404 `not_found` (one isolation test per endpoint, **generated from Fastify's route table** so a new route inherits a test or fails CI).
4. Given a pooled connection that served Ana's request, When the next request on that connection has no auth, Then it sees 0 family rows (scope is set with `set_config(…, true)` inside the transaction).
5. Error state: Given a scope violation is attempted, Then no stack trace or row content appears in the response body (`{"error":{"code":"not_found",…}}` only).
6. **Fixture factory (S2-13, S2-26):** `test/fixtures` exports `makeFamily({children, devices, consent})`, returning ids for a family with parents, children (any jurisdiction and birth month) and an optional verified consent record, and `enrollDevice(child, testKeySet)`, which creates an active device, a device credential and a device key pair **without** the link flow. Both refuse to run when `NODE_ENV=production` (unit test). Every later integration test uses them.

**Notes:** replaces `SYSTEM_SCOPE` in `apps/api/src/app.ts:58–60`, `db/tenant-scope.ts`, `jobs/runner.ts:21`; migration 031 redefines `rd_org_visible`; `db-role.mjs` creates the three roles without `BYPASSRLS` or ownership. Platform `withGrantScope` is used by E3 but its refusal without a grant is tested here. `enrollDevice` is the batch-1 stand-in for OK-109a/OK-111; once those land, slice-1 E2E tests use the real flow.
**Definition of done:** shared DoD; isolation suite required in CI; ADR-0014 follow-ups ticked in the ADR.

### OK-101b: Definer allow-list and the system-jobs registry
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-101a · **Batch:** 1
- **As** Ana **I want** the few database paths that cross families to be listed, owned and tested **so that** a background job or a pre-login lookup cannot read another family's data by accident.
- **Traces to:** NFR-6, ADR-0014, recheck RC-5, RC-6
- **Design:** none.

**Acceptance criteria**
1. Given the database, When CI lists `SECURITY DEFINER` functions in `pg_proc`, Then the set equals the allow-list of **seven** lookups (`rd_auth_device`, `rd_auth_session`, `rd_login_lookup`, `rd_email_exists`, `rd_link_request`, `rd_stripe_org`, `rd_uninstall_nonce`), plus `rd_audit_purge`, the public write functions of OK-155 and, from E4, `rd_incident_scope` (OK-401); an extra function fails CI (RC-5).
2. Given each definer function, Then it is owned by `rd_system` and pins `search_path` (RC-6); a CI test asserts owner and `search_path` for every function in the set.
3. Given a job with no `organization_id` that is not in the `SYSTEM_JOBS` registry, When the runner claims it, Then it fails with a logged error and touches no rows.
4. Given a registry job, Then it selects org ids in `withSystemScope` and processes each family in `withScope(org)` (test with two families asserts no cross-family writes).
5. Given `withSystemScope` used outside a registered job, Then the lint rule fails CI.

**Definition of done:** shared DoD; the allow-list and the registry are committed files reviewed when they change.

### OK-102: Route audiences allow-list, Track residue guard and auth controls
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101a · **Batch:** 1
- **As** Ana **I want** my family's credentials to reach only the routes built for families **so that** workforce features inherited from Track (screenshots, sessions, keystroke counts) can never run on my child's computer.
- **Traces to:** FR-6, NFR-1, NFR-6, NFR-8, RK-9, RK-12, ADR-0014, ADR-0001
- **Design:** none.

**Acceptance criteria**
1. Given a route registered without `config.audience`, When the API starts, Then startup fails with an error naming the route (`onRoute` hook test).
2. Given a family org's user session or device credential, When it calls any route whose audience is not `family` or `shared`, Then the response is 403 `not_available`; a CI test enumerates every route × auth mode × org kind and asserts the status table.
3. Given a family device credential, When it calls `/v1/ingestion/event-batches`, `/v1/sessions*`, `/v1/screenshots/*`, `/v1/device/policy`, `/v1/device/projects`, `/work-limits`, `/schedule-today` or `/update`, Then each returns 403 `not_available` and stores 0 rows.
4. Given any org with `kind = 'family'`, When `policy.resolveFor` runs, Then `screenshots.enabled`, `capture_domains` and `capture_window_titles` are `false` whatever the plan or input (resolver unit test).
5. Given a new child is created, Then `users.tracking_enabled = false` (today `true` at `family/service.ts:126`).
6. Error state: the 403 body carries `code: "not_available"` and a catalogue message key, rendered in the caller's language (EN and FR keys exist).
7. **NFR-8 (E1 part, S1-9):** Given 11 sign-in attempts from one IP within a minute on `/v1/auth/*`, Then the 11th returns 429 `rate_limited`; Given a family parent's session cookie, Then it is `HttpOnly`, `Secure`, `SameSite=Lax` and rotated at sign-in, and a write without `x-rd-csrf: 1` returns 403 (route tests on the auth routes E1 touches).

**Notes:** the agent treats 403 `not_available` on a Track route as "discard the batch and stop Track capture" (OK-115b covers the agent side). Track columns are dropped by the beta gate in E4 (OK-404). MFA and password reset stay E3 (OK-322).
**Definition of done:** shared DoD; the route × audience table is committed as a snapshot and reviewed when it changes.

### OK-103: Family-table migration lint
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-101a · **Batch:** 1
- **As** the engineer **I want** CI to refuse a family table without tenant isolation **so that** isolation does not depend on remembering it in each migration.
- **Traces to:** NFR-6, NFR-25, ADR-0013, ADR-0014
- **Design:** none.

**Acceptance criteria**
1. Given a migration that creates a table with a `child_id`, `device_id` or `organization_id` column, When CI runs the lint, Then it fails unless the table has `organization_id NOT NULL`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, the `tenant_isolation` policy using `rd_org_visible(organization_id)`, and the composite FK `(organization_id, child_id) → child_profiles(organization_id, user_id) ON DELETE CASCADE` (and `(organization_id, device_id) → devices(organization_id, id)` where present) — **unless the table is on the `KEEP_LIST`** (OK-161), which has FORCE RLS but must have **no** cascading FK to `child_profiles` or `devices`.
2. Given a table on the global allow-list (`category_map`, `signed_lists`, `protected_resources`, `config_flags`, `jurisdiction_rules`, `plan_entitlements`, `pulse_aggregates`, `misuse_reports`, `incident_register`, `erasure_ledger`, `account_bans`, and, per recheck RC-11, `data_access_log` and `child_tombstones`), Then the lint passes it; `rd_app` has SELECT only on the first six and no grant on the rest; `data_access_log` is readable only by `rd_platform` and `rd_system`, and erasing a child never cascades into it (integration test: delete a child profile, the child's `data_access_log` rows remain).
3. Given a row inserted with family A's `organization_id` and family B's `child_id`, Then the insert fails with a foreign-key violation (integration test).
4. Given the lint fails, Then its message names the table and the missing item.

**Notes:** runs against the migrated schema (`information_schema` and `pg_policies`), not by parsing SQL.
**Definition of done:** shared DoD; lint is a required CI check.

### OK-104: Family schema baseline: ISO jurisdictions, tier boundary, child CHECKs
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-101a, OK-103 · **Batch:** 1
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

**Notes:** replaces the `region` CHECK enum of migration 030 (seed data only, no real families). `category_tier_from` is the only tier implementation; `tierAt` (OK-105a), the trigger (OK-105b) and `ChildDTO.teen` read it.
**Definition of done:** shared DoD; migration is expand/contract safe (previous image passes against the new schema in CI).

### OK-105a: Visibility module: `tierAt`, typed DTO unions, shared builders
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-104 · **Batch:** 1
- **As** Sam (15) **I want** my parents to see only time by category, enforced by the server on every surface **so that** a bug in one screen cannot show them my apps, sites or videos.
- **Traces to:** FR-5, NFR-2, G-5, ADR-0006
- **Design:** none (consumed by every E1 board).

**Acceptance criteria**
1. Given a child, When `visibility.tierAt(child, instant)` runs, Then it returns `category` when `instant::date ≥ category_tier_from` in the child's timezone, else `detail`; a pending downgrade (OK-142a) keeps `category` until it applies (unit tests for Sam, Maya and Leo at T−1 day, T, T+1 day).
2. Given each surface builder (`shapeToday`, `shapeDay`, `shapeActivity`, `shapeAlert`, `shapeNotification`, `shapeSummary`, `shapeExport`), Then it returns a discriminated union `{tier:'detail', …} | {tier:'category', …}` and the `category` variant's TypeScript type has no `apps`, `app`, `sites`, `domain`, `videos`, `title`, `browser` or blocked `target` field (a type-level test fails compilation if one is added).
3. Given a category-tier builder, Then it reads only `screen_time_days`, `usage_category_days` and `blocked_attempts` counts (query-log assertion in the integration test).
4. Given Sam (teen) and Maya (under-13), Then the same builder output is used by the parent endpoint and the device endpoint (one shared function per surface, asserted in OK-139).

**Notes:** the module is the only place that decides what a parent of a teen may see; the web app renders DTOs and never decides (architecture C1). Ingestion filtering is OK-116b and calls this module. Builders whose surfaces arrive later (`shapeSummary`, `shapeExport`) ship as typed stubs with their type-level test.
**Definition of done:** shared DoD; a lint rule forbids importing usage tables outside `visibility` and `usage`.

### OK-106: Protected resources list and refusals
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-104 · **Batch:** 1
- **As** Maya **I want** Kids Help Phone / Jeunesse, J'écoute and health sites to be always open and never reported **so that** I can get help privately whatever my rules are.
- **Traces to:** FR-77, LQ-8, ADR-0012
- **Design:** `Rules.dc.html` (refusal message, protected line); `ChildHome.dc.html` (E2 renders the list).

**Acceptance criteria**
1. Given the seed, Then `protected_resources` holds, for `CA` and `CA-QC`, at least Kids Help Phone / Jeunesse, J'écoute, 988, Trevor Project, Interligne and 811, **plus at least one vetted sexual-health site and one LGBTQ+ youth site** (S1-14), each with `name_en`, `name_fr`, `kind` (`crisis`, `health`, `sexual_health`, `lgbtq_youth`) and `reviewed_at`; `rd_app` has SELECT only.
2. Given Ana's session, When she calls `GET /v1/family/protected-resources`, Then she receives the entries for her children's jurisdictions in her language.
3. Given Ana saves a family or child rules document whose `blocked_domains` contains `kidshelpphone.ca` (or a subdomain of a protected domain), Then the response is 422 `protected_resource` with the catalogue key for "This is a help line. Openkin keeps help lines open for every child." (EN and FR); nothing is saved. The check is one function, `protected.assertNotBlocked(doc, jurisdictions)`, that OK-112 and OK-122 also call.
4. Given the API user tries to write `protected_resources`, Then the database refuses (permission denied); writes happen only via `/platform` with two-person approval (E4, OK-408).

**Notes:** inclusion in signed rules is OK-113; the ingestion drop is OK-116b; the database guard is OK-105b; the summary line is OK-129. v1.1 removes the dependency on OK-105 (it caused the cycle S2-1): the list and the refusal need only jurisdictions.
**Definition of done:** shared DoD; the list's source and reviewer (trust-and-safety advisor) recorded in the seed file header.

### OK-105b: Database guard: tier and protected triggers, export refusal
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-105a, OK-106 · **Batch:** 1
- **As** Sam **I want** the database itself to refuse my apps and sites, and anyone's help-line visits **so that** a bug in the server code still cannot store them.
- **Traces to:** FR-5, FR-77, NFR-2, NFR-23, ADR-0006, ADR-0012, recheck RC-10
- **Design:** none.

**Acceptance criteria**
1. Given migration 035, When an insert or update on `usage_app_days`, `activity_sites`, `video_views`, or `blocked_attempts` with `target <> '*'` targets a category-tier child (the same `category_tier_from` that `tierAt` reads), Then the trigger raises `teen_detail_forbidden` and 0 rows are stored.
2. Given the domain or app is on the protected list for the child's jurisdiction, Then the trigger raises `protected_resource` (0 rows stored, for any age).
3. **RC-10:** Given either raise, Then the exception message is exactly the code (`teen_detail_forbidden` or `protected_resource`) with no domain, app, child id or other value in `MESSAGE`, `DETAIL` or `HINT` (test reads `SQLSTATE` and the message text).
4. Given a detail-tier builder and a protected domain somehow present in a stored row (seeded with the trigger disabled), Then the builder omits it (defence in depth).
5. Given `lifecycle/tables.ts tableCsv` is called with a family table, Then it throws `family_table_export_refused`; family exports are built only from `visibility.shapeExport` (S1-13; architecture §3.3).

**Definition of done:** shared DoD; `db_trigger_violations_total{reason}` emitted (alarm in OK-151).

### OK-107: Family notification emails without child data
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101a · **Batch:** 1
- **As** Ana **I want** Openkin's notification emails to tell me only that something needs my attention **so that** nothing about my children sits in my inbox, my email provider or a shared screen.
- **Traces to:** FR-39 (guard), NFR-4, NFR-16, ADR-0009
- **Design:** none (email); copy from PRD P2.

**Acceptance criteria**
1. Given `FAMILY_EMAIL_TEMPLATES` (the registry, OK-159), When `notify()` is called for a family org without `emailTemplate` and `ref`, Then it throws; with them, it stores the template key and `ref_type`/`ref_id` and generic `title`/`body` keys only (migration 034 CHECK rejects text).
2. Given a queued family email, When `sendNotificationEmail` runs, Then it reads only `email_template` and the recipient (never `title` or `body`), and renders subject and body from `email.family.<template>.{subject,body}`: EN "There's a new request in Openkin" / "Openkin needs your attention", and the FR keys, chosen by the parent's language.
3. Given a family-org notification row without a template, Then no email is sent, the row is marked `email_refused`, and `email_refused_total` increments (alarm wired in OK-151).
4. Given the email, Then the sender name and footer read "Openkin" (no organisation name), and the link goes to `/family/requests` or `/family/alerts` with no child id.
5. Given `family-email-privacy.test.ts`, When it calls `notify()` for every notification template with the seeded Moreno family and renders every queued email in EN and FR, Then no seeded child name, family name ("Moreno"), note, domain, app, title or category appears in subject, text or HTML. (OK-159 extends the same test to every family email, not only notifications.)
6. Accessibility: the HTML email has a plain-text alternative, `lang` set to `en` or `fr-CA`, and a link with descriptive text ("Open Openkin"), not "click here".

**Notes:** `notificationEmail()` stays for non-family orgs only.
**Definition of done:** shared DoD; the privacy test is required in CI.

### OK-159: No child data in any family email (every template, the deletion certificate)
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-107 · **Batch:** 1
- **As** Ana **I want** every email Openkin sends me — notifications, account and consent emails, the deletion certificate, anything added later — to carry nothing about my children, and not our family name **so that** my inbox, my email provider and anyone reading over my shoulder learn nothing about them.
- **Traces to:** FR-39, FR-14, FR-51, NFR-4, NFR-16, ADR-0009, review S1-1, recheck RC-10
- **Design:** none (email).

**Rule:** a family email carries no child name, **no family name or surname** (the organisation name is usually the children's surname, so it counts as child-linked), no parent surname, no note, site, app, video title, category, time, place, device name, child id or org id — in the subject, the text, the HTML, the sender display name, any header or any SES message tag. It says only what kind of thing happened, and links to a page behind sign-in.

**Acceptance criteria**
1. Given `packages/contracts` `FAMILY_EMAIL_TEMPLATES`, Then it is the **registry of every email a member of a family org can receive**: `new_request`, `needs_attention`, `account_security`, `consent_status`, `deletion_certificate`, and the keys E3 and E7 will use reserved but unsendable until their story ships (`verify_email`, `password_reset`, `invite`, `export_ready`, `weekly_summary_ready`, `payment`, `platform_available`).
2. Given the email sender (`email/sender.ts`), When it is asked to send to an address that belongs to a member of a family org, Then it refuses unless the message was built by `familyEmail({template, l, webUrl, token?, certificateId?})`; the parameter type has no free-text field (a type-level test fails compilation if `name`, `orgName`, `title`, `body` or any `string` other than the URL token is added). A refusal marks the job `email_refused` and increments `email_refused_total{template}`.
3. Given the deletion certificate (today `certificateEmail`, `templates.ts:130–137`, which puts the organisation name in the subject), When the recipient is in a family org, Then the email uses `deletion_certificate`: subject "Your Openkin deletion certificate is ready" (EN and FR), no organisation name, no child name, and a link to the certificate page behind sign-in; **no certificate text or attachment is in the email**. Non-family orgs keep `certificateEmail`.
4. Given `actionEmail` and `invoiceEmail` (`templates.ts:52, 64`, both render `orgName`), When the recipient is in a family org, Then the sender refuses them (criterion 2); the family versions are the reserved registry keys above.
5. Given `family-email-privacy.test.ts`, When it renders **every key in the registry that is sendable** in EN and FR with the seeded Moreno family (Ana and Marc Moreno, Maya, Leo, Sam, their notes, domains and apps), Then no seeded child name, "Moreno", note, domain, app, title, category, device name, child id or org id appears in the subject, text, HTML, the `From` display name, any header or the SES tags (0 matches).
6. Given a registry-completeness test, Then CI fails when a function exported from `email/templates.ts` can be reached for a family recipient without a registry key (the test enumerates the exports and the sender's family path), or when a registry key is added without an EN and an FR catalogue entry.

**Notes:** keeps the guarantee whatever story adds an email later: E3 (OK-315, OK-319), E7 (OK-702) and push (FR-40) must add a registry key and pass this test. The certificate itself is shown in-app (OK-319).
**Definition of done:** shared DoD; the test is required in CI; architecture §5.6 updated (v1.1.1).

### OK-108: Consent gate and seeded consent record
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-101a · **Batch:** 1
- **As** Ana **I want** no device to connect and no data to leave my child's device until I have proven I am the parent **so that** Openkin collects nothing about a child without verifiable parental consent.
- **Traces to:** FR-79, NFR-17, NFR-9, LQ-1, ADR-0004
- **Design:** `ConnectDevices.dc.html` (consent state rendered in OK-146).

**Acceptance criteria**
1. Given a family with no `consent_records` row in status `verified`, When any route marked **[VPC]** is called (link approval, `/v1/device/usage`, `/v1/device/requests`, `/v1/device/heartbeat` and every other `/v1/device/*` route), Then it returns 403 `consent_required` and stores 0 rows; `consent_gate_refusals_total` increments.
2. Given a `verified` record, Then the same calls proceed (200/201).
3. Given a record in `pending`, `rejected` or `revoked`, Then the gate behaves as "no consent" (403).
4. Given `GET /v1/family`, Then it returns `consent: {status, methods[]}` with `methods` from `jurisdiction_rules.vpc_methods`.
5. Given the `seeded` method, When `NODE_ENV=production` and the counsel flag is off, Then creating a `seeded` record is refused by code (unit test); in dev and staging the seed (OK-119) and the fixture factory create one.
6. Given a consent record is created or changes status, Then `audit_logs` has `consent.recorded` or `consent.status_changed` with actor, method and status only (S1-15).
7. Error state: the 403 body has `code: "consent_required"` and a catalogue key that the web app renders as "We couldn't confirm you're Maya's parent. No device can connect until we do" (EN and FR, OK-146).

**Notes:** methods (Stripe card, signed form) are E3 (OK-305, OK-306). Consent records never hold card data. `consent_records` is on the keep-list (OK-161).
**Definition of done:** shared DoD; a CI test enumerates every `[VPC]` route and asserts 403 without consent.

### OK-161: Keep-list records are never cascade-deleted (RC-7)
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-103, OK-108
- **As** the privacy officer **I want** consent records, guardian and device attestations and children's acknowledgements to survive a child's erasure for the period the law asks **so that** after a misuse complaint we can still show who attested what, and when — without keeping anything else about the child.
- **Traces to:** FR-14, FR-78, FR-79, NFR-3, NFR-17, LQ-7, ADR-0013, recheck RC-7, review S1-2
- **Design:** none.

**Decision (architecture v1.1.1 §4.3):** the **keep-list** tables — `consent_records`, `guardian_attestations`, `device_attestations`, `child_acknowledgements` — carry `organization_id NOT NULL` and FORCE RLS like every family table, but **no foreign key to `child_profiles` or `devices`**. Their `child_id` and `device_id` are plain identifiers, checked at insert by a `BEFORE INSERT` trigger (`family_assert_same_org`) that the child or device belongs to the row's organisation. Erasing a child therefore cannot cascade into them; what remains is pseudonymous (ids, statement version, timestamps; no name, birth date or device name). They are deleted at account + 3 years by retention.

**Acceptance criteria**
1. Given the `KEEP_LIST` constant (the four tables above), When the OK-103 lint runs, Then it fails if a keep-list table has any FK to `child_profiles` or `devices`, or any FK with `ON DELETE CASCADE`; and fails if a keep-list table lacks `organization_id NOT NULL` or FORCE RLS.
2. Given an insert into a keep-list table whose `child_id` or `device_id` belongs to another organisation, Then the trigger raises `cross_org_reference` and 0 rows are stored (integration test with two families).
3. Given a child's `child_profiles` row and its `devices` rows are deleted (in the test, as `rd_system` inside `withSystemScope`), Then the child's `device_attestations` and `child_acknowledgements` rows and the family's `consent_records` remain (row counts unchanged). OK-144a repeats this through `eraseChild`.
4. Given a keep-list row, Then its columns hold no child name, birth date, device name or free text (NFR-1 deny-list test covers the keep-list).
5. Given the retention job (OK-148), Then keep-list rows are deleted at account closure + 3 years, not at child erasure.

**Notes:** recheck RC-7 offered two options; this is the "no cascade" option without keeping a de-identified profile row, so `MAX_CHILDREN` and every child list need no `erased_at` filter. Tables created later (`device_attestations` in OK-109a, `child_acknowledgements` in OK-142b) inherit the rule through the lint.
**Definition of done:** shared DoD; architecture §3.3 and §4.3 patched (v1.1.1); ADR-0013 consequence line added.

### OK-155: Write path for public (unauthenticated) routes
- **Epic:** E1 · **Slice:** 0 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101b, OK-103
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
**Definition of done:** shared DoD; ADR-0014 gains a "Public writes" section; architecture §5.1 states the rule (done in v1.1.1).

### Slice 1 — Thin: one child end to end through the existing Rust agent

### OK-109a: Device link API with the attestation (5-minute code)
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-101a, OK-108, OK-155
- **As** Ana **I want** to sign in on Maya's computer, check the code, pick Maya and confirm the computer is used by my child under 18 **so that** only my child's device is connected, and there is a record that I said so.
- **Traces to:** FR-18, FR-78, FR-79, NFR-9, ADR-0014, ADR-0004
- **Design:** none (API; the page is OK-109b).

**Acceptance criteria**
1. Given the agent calls `POST /v1/devices/link-requests {device_name, os, install_fingerprint}`, Then the server stores the request with a hashed secret, the fingerprint HMAC (server pepper), the requester's network prefix and a **5-minute TTL** (architecture R2-8; PRD FR-18 v1.3.1), and returns `{request_id, user_code, poll_secret, approve_url}` with a signed nonce in `approve_url`.
2. Given `GET /v1/devices/link-requests/:id?n=<nonce>` from a signed-in parent, Then it returns `{user_code, device_name, os, children[], network_matches:boolean, statement_version}`; Given a wrong or missing nonce, or another family's session, Then 404.
3. Given Ana approves with `{child_id, nonce, attestation:{confirmed:true, statement_version}}`, Then `device_attestations` stores parent, child, device request, `statement_version` and time; `audit_logs` has `device.link_approved`; and the other parent gets a `notifications` row with template `account_security` and a reference to the device (no child name in the stored row; asserted on the row, not the UI — S2-12).
4. Given the approval omits the attestation or `confirmed: false`, Then 422 `attestation_required` and nothing is stored.
5. Given no verified consent, Then 403 `consent_required` with the catalogue key `consent.required` (the UI copy is OK-146; S2-12).
6. Given the request is older than **5 minutes** (frozen clock: 4 min 59 s → accepted; 5 min 01 s → refused), Then approve and token return 410 `link_expired` and no partial binding is stored (E13).
7. Given `POST …/:id/token` with the poll secret after approval, Then it returns the enrollment code exactly once; a second call returns 410 `link_expired`.
8. Deny: Given `POST …/:id/deny` with the nonce, Then the request is marked denied and the token call returns 403 `link_denied`.

**Notes:** fixes `approveLinkRequest`/`viewLinkRequest`/`denyLinkRequest` in `devices/links.ts`. **TTL: 5 minutes** — v1 had chosen 10; Review 1 (S1-6) noted it reversed the architecture's phishing mitigation (R2-8, threat S5), and the owner reverted it. The nonce, network comparison and other-parent notice stay as additional mitigations. The agent side (the expired-code message) is OK-157.
**Definition of done:** shared DoD.

### OK-109b: `/connect` approval page
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-109a, OK-149
- **As** Ana **I want** an approval page that makes me check the code on the computer in front of me **so that** I can't be tricked into approving someone else's computer.
- **Traces to:** FR-18, FR-78, NFR-15, NFR-16, NFR-21
- **Design:** `/connect` approval page (no board; tokens and voice from `ConnectDevices.dc.html`); copy from PRD P1 step 4.

**Acceptance criteria**
1. Given Ana opens `approve_url` and signs in, Then the page shows "Is this code ABCD-EFGH? Only approve if it is on the screen in front of you.", a picker of her children and the statement "This computer is used by my child, <Name>, who is under 18".
2. Given `network_matches: false`, Then the page asks for an extra confirmation ("This computer seems to be on a different network from you. Are you sitting in front of it?") before Approve is enabled.
3. Given Ana picks Maya, ticks the statement and approves, Then the page reads "Maya's computer is connected." Given 410, Then "This code expired. Start again on Maya's computer."; given 403 `consent_required`, Then the consent copy from OK-146's catalogue key.
4. Given "This isn't my child's computer", Then deny is called and the page reads "Refused. Nothing was connected."
5. EN and FR (shared DoD item 4). Accessibility: the code is announced character by character (`aria-label` with spaces); keyboard path Sign in → pick child → tick → Approve (Playwright keyboard-only test); axe 0 serious/critical.

**Definition of done:** shared DoD; Playwright test on the approval page with link requests made by the API.

### OK-110a: One device, one child (same family, fold, fingerprint never returned)
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-109a
- **As** Ana **I want** a computer to belong to one child, and a reinstalled computer to keep counting the same budget **so that** two children can't share rules by accident and a reinstall doesn't double Maya's time.
- **Traces to:** FR-18, FR-78, RK-15, ADR-0013
- **Design:** `ConnectDevices.dc.html` ("One device belongs to one child").

**Acceptance criteria**
1. Given a device bound to Maya, When Ana approves a link from the same fingerprint for Leo, Then 409 `device_bound` with the catalogue key for "In this version, one computer belongs to one child." (E15, EN and FR).
2. Given re-enrolment in the **same** family for the same child, Then the old device row gets `replaced_by` and today's budget folds both rows with `max()` per local date (no double count; integration test). **(Carried from OK-120 AC2, Batch 1 review CR1-17: `GET /v1/family/today` applies the same fold.)**
3. Given the fingerprint, Then the API never returns it or its HMAC in any response (contract test over every device and family DTO).

**Notes:** fingerprint = SHA-256(OS machine id ‖ "openkin-device-v1") on the client (OK-157), HMAC with a pepper in Secrets Manager on the server. Cross-family re-enrolment and the tombstone path are OK-110b (slice 2e), because they need alerts, downgrade protection and erasure (S2-3).
**Definition of done:** shared DoD.

### OK-111: Enrollment with a device key and a pinned signing-key set
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-109a, OK-155
- **As** Ana **I want** Maya's computer to accept rules only when they are signed by Openkin's keys and to prove its own identity on every call **so that** a child with a local proxy can't forge rules or replay another device's credential.
- **Traces to:** FR-18, FR-29, NFR-7, ADR-0008
- **Design:** none.

**Acceptance criteria**
1. Given a valid enrollment code, When the agent calls `POST /v1/devices/enroll {code, os, os_version, device_public_key}`, Then the server creates the device bound to the child and returns `{device_credential, signing_keys: [{key_id, public_key, status: current}, {key_id, public_key, status: next}]}`.
2. Given an enrolled device, When it calls any `/v1/device/*` route without a valid `x-ok-sig` signature (method, path, body hash, timestamp within ±5 min) by its device key, Then 401 `unauthenticated`.
3. Given a reused or expired enrollment code, Then 410 `link_expired`; Given more than the rate limit, Then 429 `rate_limited`.
4. Given `os` is `android` or `ios`, Then the link and enroll schemas accept it (R2/R3 ready).
5. Given a credential is revoked **immediately** (see the table below), Then within 60 s (credential cache TTL) every call with it returns 401 `device_revoked` (integration test with a frozen clock).

**Notes — Batch 2 review fixes (2026-11-03).** A refused signature answers 401 with the server's time (`{error, server_time}`, decision D1), and a family's device without a stored key is 401 `device_key_required` (CR2b-3). **Recorded deviation (CR2b-6), owners OK-220 and OK-221:** on a standard desktop account the device key and the credential sit in the child's own data directory (`0600` files, or the user's keychain), so a child can copy both and key binding is not effective on desktop until the service or daemon's store holds the key (architecture §16.1 v1.2.6, §8.2 S3). The beta gate says so.

**Notes — revocation semantics (S1-12).** One table, referenced by OK-110b, OK-144a, OK-308 and OK-314:

| Cause | Device sees | Credential |
|---|---|---|
| Child removed (OK-144a), device removed (OK-314), re-enrolled in another family (OK-110b) | signed `lifecycle.state = 'ended'` on the next `family-rules` fetch | valid for `family-rules` and `lifecycle-ack` only, until the ack or 7 days; then 401 `device_revoked` |
| Misuse suspension (FR-9, OK-308) (v1.2.1, PRD FR-7) | signed `lifecycle.state = 'released'` on the next `family-rules` fetch, issued **before** the suspension (removal protection off; OK-163a AC9) | valid for `family-rules` and `lifecycle-ack` only, as for `ended`; every other route 401 `device_revoked` within 60 s |
| Credential compromise, operator containment (§8.4) | nothing first (containment: signed `paused`, never `released`) | 401 `device_revoked` within 60 s |
| Consent revoked or rejected (OK-307) (v1.2.1, PRD FR-79; ADR-0004; v1.2.2: release row (e)) | signed rules keep coming, with `removal_protection: 'off'`, kept `'off'` while consent stays revoked (OK-163a AC6) | keeps enforcing; protection off; 403 `consent_required` on every other gated route; no tamper alerts |

The agent side of the key pair is OK-157; verification is OK-115a; credential rotation and the signer service are beta-gate items in E4.
**Code counsel v1.2 (CC-7, next story; `04-code-counsel-v1.2.md`).** Backlog line: a device-authenticated `POST /v1/device/removal-secret` that rotates a lost removal secret (the device has none, the server still has one); the server offers a parent code only when the heartbeat's `removal_secret_version` matches the signed one; a changed `state_epoch` (the random id of the device's removal-guard state file, CC-5) is an informational reset, two epochs alternating on one id a clone (ops). The enrolment keeps `enrolFamilyDevice` (CC-3: `REMOVAL_PROTECTION_DEFAULT` applied at enrolment only, with the audit row `removal_protection.default_applied`).

**Definition of done:** shared DoD; contract in `packages/contracts/src/family-device.ts`.

### OK-156: Heartbeat API `heartbeat.v1`
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-111, OK-108
- **As** Ana **I want** each of Maya's devices to report that it is online and which rules it has applied **so that** Today, Connect devices and the slice-1 check can show the truth about each device.
- **Traces to:** FR-29, FR-17, FR-38, FR-57, FR-82, NFR-11, review S2-4
- **Design:** none.

**Acceptance criteria**
1. Given `POST /v1/device/heartbeat {schema:'heartbeat.v1', applied_policy_revision, revision_floor, extension_state:{chrome?, edge?}, account_type, client_version, resolver_errors?}` from an enrolled device, Then `devices.last_seen_at` is set to the server time, `policy_receipts` records `(device_id, applied_policy_revision, at)`, and the response is 200 `{policy_revision, server_time, min_client_version}`.
2. Given the first heartbeat whose `applied_policy_revision` equals the organisation's `policy_revision` after a save, Then `rules_propagation_seconds` is observed once for that save (unit test of the receipt logic).
3. Given an unknown key, a wrong `schema` or a non-integer revision, Then 400 `validation` (paths only); Given no consent, Then 403 `consent_required`; Given more than 2 heartbeats per minute per credential outside a state change, Then 429 `rate_limited`.
4. Given `account_type: 'admin'`, Then `devices.account_type` is stored (read by OK-129 and OK-145).
5. Given `extension_state` changes, Then the handler calls the alerts writer hook (a no-op until OK-133 adds `extension_off`).
6. **(Carried from OK-113 AC6, Batch 1 review CR1-17.)** Given two API tasks, Then the per-credential limits — heartbeat 2/min, usage 1/min, **sync 1 concurrent** — hold across tasks: one shared Postgres token bucket, not a per-process set (integration test with two app instances on one database).

**Notes:** architecture §5.3 marks these fields "E1 contract". The agent already sends a heartbeat; OK-115b adds the new fields. Tamper sweeps and the silence alert are E2 (OK-207).
**Definition of done:** shared DoD; `heartbeat.v1` exported to JSON Schema (OK-118).

### OK-157: Rust agent: link and enroll with fingerprint and device key
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-109a, OK-111
- **As** Ana **I want** the real computer app to connect through the new link and enroll flow **so that** the slice-1 check runs against the agent families will install, not a test double.
- **Traces to:** FR-18, FR-29, NFR-7, NFR-16, ADR-0003, ADR-0008, review S2-5
- **Design:** none (minimal agent copy; full UI in E2).

**Acceptance criteria**
1. Given `agent/crates/rd-agent/src/setup.rs`, Then link creation sends `install_fingerprint` = SHA-256(OS machine id ‖ "openkin-device-v1"), read from `IOPlatformUUID` on macOS, `MachineGuid` on Windows and `/etc/machine-id` on Linux (unit test per OS with a stubbed source).
2. Given enrollment, Then the agent generates an Ed25519 device key pair, stores the private key in the OS keyring (Keychain, Windows Credential Manager; a file with 0600 on Linux CI), sends `device_public_key`, and stores the returned `signing_keys` set as the pinned set (both keys).
3. Given the token call returns 410 `link_expired`, Then the agent shows "This code expired. Start again on this computer." (E13); Given 403 `link_denied`, Then "Your parent refused this computer. Nothing was connected."
4. Given every later `/v1/device/*` call, Then it carries `x-ok-sig` signed by the device key (shared signer used by OK-115b).
5. EN and FR: each new agent string renders in `fr` and differs from `en` (Rust unit test).

**Definition of done:** shared DoD (Rust: `cargo test`, `clippy -D warnings`).

### OK-112: Rules API: revision check, always-allowed apps, sub-field resolution, grants
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-101a, OK-106 · **Batch:** 1
- **As** Ana **I want** to save family and per-child rules safely even when Marc edits at the same time **so that** neither of us silently overwrites the other and each child gets exactly the rule we set.
- **Traces to:** FR-21, FR-22, FR-25, FR-29, NFR-9, ADR-0008
- **Design:** `Rules.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/children/:id/rules`, Then the response holds the child document, the resolved rules, `sources` per **sub-field** (`daily_budget.<weekday>`, `web.*`), active `rule_grants` listed separately, and `version`.
2. Given `PUT` with `version: 7` while the stored version is 7, Then it saves, returns `version: 8`, bumps `organizations.policy_revision`, emits `NOTIFY rules_changed '<org>:<revision>'`, and writes `audit_logs` `family.rules_changed` with field names only (no values).
3. Given `PUT` with a stale version, Then 409 `stale_revision` and nothing changes.
4. Given `daily_budget` values outside 0–1440 or a non-integer, Then 400 `validation` (paths only, never values).
5. Given `always_allowed_apps` (≤ 200, default `[]`) and an app in both `blocked_apps` and `always_allowed_apps`, Then 422 `rule_conflict`; Given a protected domain in `blocked_domains`, Then 422 `protected_resource` (OK-106's check).
6. Given Maya's child document overrides only `daily_budget.sat`, Then the resolver takes Saturday from Maya and every other weekday from the family document (unit test of child → family → default per sub-field).
7. Given an active `rule_grant` for `khanacademy.org`, Then the resolved `allowed_domains` contains it and Maya's document is unchanged.

**Notes:** reworks `familyRulesSchema` (`contracts/src/family.ts:52–74`) and the resolver (`:96–110`).
**Definition of done:** shared DoD.

### OK-113: Signed `family-rules.v1` payload and the sync long-poll
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-112; device credentials from the OK-101a fixture · **Batch:** 1
- **As** Maya's computer **I want** to learn about a rule change within seconds and receive one signed document with everything I enforce and show **so that** Ana's change applies within a minute and Maya sees it.
- **Traces to:** FR-29, FR-1, FR-2, FR-77, NFR-7, NFR-11, ADR-0008
- **Design:** none (consumed by `TrayPopover.dc.html`, `ChildHome.dc.html` in E2).

**Acceptance criteria**
1. Given `GET /v1/device/family-rules`, Then the response is `{payload_b64, signature_b64, key_id}` and the payload holds `type:'family-rules'`, `schema:'family-rules.v1'`, `revision`, `issued_at`, `not_after = issued_at + 8 d`, `server_time`, `device_id`, `lifecycle {state}`, resolved `rules` (grants unioned), `protected_domains[]`, `protected_apps[]`, `category_map_version`, `signed_lists`, `resolver {endpoint_id}`, `child {tier, language, timezone, adults:[{name}]}`, `facts` and `bonus`.
2. Given the payload, Then `adults` contain names only — no email (JSON key assertion) — and no other child's data.
3. Given `GET /v1/device/sync?revision=41&inbox=…` held open, When a rules save bumps the revision to 42, Then the long-poll returns `{policy_revision: 42}` within 2 s (integration test); with no change it returns 304/empty at ≤ 25 s.
4. Given an answer or alert for this child, Then `NOTIFY child_inbox` wakes the long-poll without changing `policy_revision` unless signed content changed.
5. Given the device's credential is revoked or consent is missing, Then 401 `device_revoked` / 403 `consent_required` respectively.
6. Given the sync per-credential limit (1 concurrent), Then a second concurrent sync returns 429.
7. Given a test signer with the CI key set, Then the signed payload of criterion 1 is written as a fixture file that OK-115a's Rust tests verify (no server needed on the Rust side).

**Notes:** NOTIFY lost → the device learns the revision at its next heartbeat (architecture §11). The `facts` field carries the rule facts once OK-129 lands; until then it holds the budget facts only. The `adults` names-only rule matches PRD FR-1 v1.3.1 (S1-5). Real enrollment (OK-111) replaces the fixture credential in batch 2; the tests do not change.
**Definition of done:** shared DoD; `rules_propagation_seconds` emitted from `policy_receipts`.

### OK-114: Rules screen (thin): tabs, daily budget, a child override
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-112, OK-149 (shell can be stubbed)
- **As** Ana **I want** to set the daily screen time for everyone and change Saturday for Maya only **so that** each child's budget fits them without repeating the family's rules.
- **Traces to:** FR-21, FR-22, NFR-15, NFR-16, NFR-21, NFR-22
- **Design:** `Rules.dc.html` (tabs Everyone | Maya | Leo; "Daily screen time Edit"; "Maya differs").

**Acceptance criteria**
1. Given the seeded family, When Ana opens Rules, Then tabs read Everyone | Maya | Leo | Sam, and the daily screen time shows Mon–Sun bars with values ("2 h", "3 h", "1 h 30", the catalogue duration format; S2-24) matching the resolved rules.
2. Given the Maya tab, When Ana sets Saturday to 4 h and saves, Then the confirmation reads "Saved. Maya's devices will use the new rules within a minute." and Saturday shows "Maya differs"; a **Reset to family** control restores the family value and removes the badge.
3. Given "No limit" for a day, Then it saves as no limit and renders "No limit" (EN and FR).
4. Given a stale save (Marc saved first), Then the message reads "These rules changed since you opened them. Reload to see Marc's changes." with a Reload button; nothing is overwritten.
5. Given the network fails, Then "That didn't work. Nothing changed. Try again in a moment." shows and the form keeps Ana's edits.
6. Given the parent's language is FR, Then every label, weekday and duration renders from the FR catalogue and locale (e.g. "4 h", weekday names in French).
7. Accessibility: the tabs are a `tablist` with arrow-key navigation; each weekday bar has a text value; the "differs" badge is announced ("Maya differs from the family rule"); targets ≥ 44 px on phones; axe 0 serious/critical.
8. Teen variant: Given the Sam tab, Then the budget editor is identical (rules are not tier-restricted for the parent).

**Notes:** routines, apps and web rows are added in OK-127–OK-129.
**Definition of done:** shared DoD (incl. item 8, edit-form errors); board checklist for the budget section.

### OK-115a: Rust agent: verify and store the family rules document
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-113 (schema only) · **Batch:** 1
- **As** Maya's computer **I want** to verify and store the family rules document **so that** a forged, old or replayed document is refused and the last good one keeps applying.
- **Traces to:** FR-29, FR-21, NFR-7, ADR-0008, ADR-0003
- **Design:** none.

**Acceptance criteria**
1. Given `rd-agent-core`, Then a new `FamilyRulesDocument` type parses `family-rules.v1` without `user_id`, `project_id` or `settings` (today's `PolicyDocument`, `policy.rs:411–428`, cannot).
2. Given a payload signed by a `key_id` not in the pinned key set, an altered byte, a `type` other than `family-rules`, an unknown major `schema`, a different `device_id`, or `now > not_after`, Then the agent rejects it and keeps the last good document (unit test per case).
3. **Rotation (S2-20):** Given a payload signed by the pinned **`next`** key, Then it is accepted; Given a later `key_rotation` makes `next` current, Then documents signed by the old current key are still accepted until its `not_after` and rejected after.
4. Given a revision lower than the stored floor, Then it is rejected; an equal revision is accepted only if the bytes are identical (fixes today's `<` rule at `policy.rs:612`).
5. Given a valid newer document, Then the agent stores it, raises the revision floor in a service-owned store, and exposes `applied_policy_revision` for the next heartbeat.
6. Given a CI-signed fixture (signed by the test key set that OK-113's test signer uses), Then the verifier accepts it — no server is needed to run this story's tests.

**Definition of done:** shared DoD (Rust: `cargo test`, `clippy -D warnings`); CI builds the crate on Linux, Windows and macOS runners.

### OK-115b: Rust agent: sync loop, signed requests, Track stop
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-115a, OK-111, OK-157, OK-156
- **As** Maya's computer **I want** to hear about a rule change within seconds and keep enforcing when offline **so that** Ana's change applies within a minute, and the rules hold without a network.
- **Traces to:** FR-29, NFR-7, NFR-11, NFR-14, ADR-0008
- **Design:** none (tray rendering is E2).

**Acceptance criteria**
1. Given the agent runs the sync loop, When the long-poll returns a new revision, Then it fetches and applies within 5 s; when the server is unreachable, it keeps enforcing the cached document until `not_after` (integration test against a stub server).
2. Given each heartbeat, Then it carries `heartbeat.v1` with `applied_policy_revision`, `revision_floor`, `extension_state` and `account_type` (OK-156).
3. Given every `/v1/device/*` call, Then it is signed with `x-ok-sig` (OK-157's signer); a 401 `device_revoked` stops the loop and shows "Openkin is no longer connected on this computer."
4. Given a family credential, Then Track capture never starts, and a 403 `not_available` from a Track route makes the agent discard that batch and stop Track capture.
5. **(Batch 1 reviews CR1-4, CR2-2, counsel F1; ADR-0008 v1.2.)** Given the `FamilyRulesStore` with its `{revision, issued_at, digest}` floor, Then the agent re-fetches `family-rules` at least every 24 h (± 30 min jitter), at the child's local midnight (in `child.timezone`) and after a heartbeat whose `policy_revision` is above the applied one; a same-revision document with a later `issued_at` is applied (a quiet family is never stale while online); a lost cache recovers by fetching (integration test: 9 days without a rule change, never stale).
6. **(Counsel F7, CR2-13.)** Given the device clock is set back or forward, Then `not_after`, staleness, the day rollover and budget resets use trusted time — `server_time` from the last verified document or response plus monotonic elapsed time — and a disagreement with the wall clock beyond 5 min is reported in the heartbeat as `clock_skew_s`.

**Definition of done:** shared DoD (Rust).

### OK-116a: Ingestion contract `usage.v1`: shape, idempotency, date windows
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-104, OK-108 · **Batch:** 1
- **As** Ana **I want** usage from any child device to arrive through one strict contract **so that** under-13 detail is accurate and nothing Openkin must never collect can be sent at all.
- **Traces to:** FR-42, FR-6, FR-70, FR-43b (flag), NFR-1, ADR-0007, ADR-0011
- **Design:** none (feeds `Activity.dc.html`, `ParentToday.dc.html`, `ChildDay.dc.html`).

**Acceptance criteria**
1. Given a valid `usage.v1` body for Maya (detail tier) from a device made by `fixtures.enrollDevice`, Then `screen_time_days`, `usage_category_days`, `usage_app_days`, `activity_sites`, `blocked_attempts` and (flag on) `video_views` rows are upserted per `(child, device, local_date)` and the response is 200 `{accepted_days, stored, server_time}`.
2. Given the same body replayed, Then row counts are unchanged and values replaced (idempotent snapshot).
3. Given a body containing `url`, `content`, `message`, `keystrokes` or any unknown key, or a `domain` containing `/`, `?` or `#`, Then 400 `forbidden_field` and 0 rows stored; the error lists paths, never values. A CI test posts the forbidden-field set to **every** device endpoint (NFR-1 "0 acceptances").
4. Given a `local_date` more than 8 days old, later than the child's local today (10-min tolerance across midnight), or a `started_at` more than 10 min in the future, Then that day is rejected (400 for the day, others accepted). **Amended after the Batch 1 reviews (CR1-16, counsel F4/F5):** a future `started_at` drops that video only (`rejected_items` code `future_start`); a day already stored from an equal or higher `seq` is `stale_snapshot`; an invalid item drops alone (`invalid_item`); titles are cleaned and cut to 200 code points; minutes are clamped to 1,440; a `blocked[].target` follows the shared normaliser and a URL-shaped one is `forbidden_field` (CR1-1).
5. Given a missing `category`, Then it is filled from `category_map`, else `other`.
6. **FR-70 (S1-10):** Given a totals-only body (`total_minutes`, `categories`, `threshold_events[]`, no apps or sites) — the iOS shape — Then it is accepted and stored as totals.
7. Given no verified consent, Then 403 `consent_required`.

**Notes:** tier and protected filtering are OK-116b; limit events → alerts are OK-133.
**Definition of done:** shared DoD; zod contract exported to JSON Schema (OK-118).

### OK-116b: Ingestion filtering: teen category-only and protected drop
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-116a, OK-105a, OK-105b, OK-106 · **Batch:** 1
- **As** Sam **I want** nothing about my apps, sites or videos — and nothing about anyone's help-line visits — ever stored **so that** no later bug, export or breach can reveal them.
- **Traces to:** FR-5, FR-77, FR-42, FR-43b, NFR-2, ADR-0006, ADR-0012
- **Design:** none.

**Acceptance criteria**
1. Given the same apps, sites, videos and blocked targets for Sam (category tier) — including days dated before his switch — Then only `screen_time_days`, `usage_category_days` and `blocked_attempts` with `target = '*'` are stored (0 detail rows, DB assertion); the tier is evaluated **at ingestion time** with `tierAt(child, now)`.
2. Given a category-tier `limit_events` entry containing `app_id` or `domain`, Then 400 `forbidden_field`.
3. Given a protected domain or app for any child — a help line (`kidshelpphone.ca`), a sexual-health site and an LGBTQ+ youth site from the seed (S1-14) — Then it is dropped and 0 rows mention it; `ingest_dropped_total{reason="protected"}` increments; the response does not echo it.
4. Given the `youtube_titles` flag off for the child's jurisdiction, Then `videos` are dropped; on, they are stored with `title` ≤ 200 characters.
5. Given a trigger raise (OK-105b) on one row, Then only that row is dropped (savepoint), the rest stored, and `db_trigger_violations_total{reason}` increments.

**Definition of done:** shared DoD; ingestion filter lives in `visibility`/`usage` only (lint).

### OK-117: Rust agent: minimal `usage.v1` producer
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-115b, OK-116b
- **As** Ana **I want** Maya's real computer to report today's total and category minutes **so that** Today shows real time used before the full computer app exists.
- **Traces to:** FR-42, FR-31, ADR-0003
- **Design:** none.

**Acceptance criteria**
1. Given the agent's existing aggregation, Then every 5 minutes and on reconnect it posts `usage.v1` with `total_minutes` and `categories` for each local day not yet acknowledged (≤ 8 days back).
2. Given the child is category tier (from the signed `child.tier`), Then the payload contains no `apps`, `sites` or `videos` keys (unit test).
3. Given a 400 for a day, Then the agent drops that day and does not retry it forever (max 3 attempts). **(Batch 1 counsel F4/F5.)** The agent follows `USAGE_ERROR_CLASSES` in the contract (retry / hold / split / drop), sends a per-device `seq` persisted in its data directory and raised on every upload, drops `rejected_days` (`date_window`, `stale_snapshot`) and `rejected_items`, and splits a 413 `payload_too_large` batch into one day per request.
4. Given offline, Then uploads queue in the SQLite outbox and send on reconnect.
5. Error states (S2-20): Given 401 `device_revoked`, Then uploads stop and the outbox is cleared; Given 403 `consent_required`, Then uploads pause (outbox kept, ≤ 8 days) and resume on the next 200; Given a 5xx or a timeout, Then the agent retries with exponential backoff from 30 s to 15 min with jitter (unit test with a stub server).

**Notes:** apps, sites, videos and blocked attempts come from E2 (extension, enforcement).
**Definition of done:** shared DoD (Rust).

### OK-118: Cross-language contract tests (zod ↔ Rust) and the no-stealth schema test
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-113, OK-115a, OK-116a, OK-156, OK-157
- **As** the engineer **I want** CI to prove that the API and the Rust agent agree on every wire shape and signature **so that** a contract change cannot break enforcement on children's computers silently.
- **Traces to:** NFR-25, NFR-24, FR-29, FR-42, FR-1, ADR-0003, ADR-0008
- **Design:** none.

**Acceptance criteria**
1. Given `packages/contracts`, Then CI exports JSON Schema from the zod schemas for `family-rules.v1`, `usage.v1`, `heartbeat.v1`, `device-request.v1`, `sync` and the link/enroll bodies.
2. Given Rust serde fixtures for each, Then CI validates every fixture against the exported schema and deserialises every API-produced example in Rust; any mismatch fails the build.
3. Given CI signs a `family-rules.v1` payload with a test key set, Then the Rust verifier accepts it; a payload with one byte changed is rejected.
4. Given a schema change that is not additive within the major version, Then the check fails with the offending path.
5. Given a client release whose contract version the production API does not accept, Then the release job fails (contract policy rule 4; stubbed against staging in E1).
6. **FR-1 no stealth (S1-4):** Given the exported JSON Schemas for every family contract (device and parent) and the policy resolver's input and output, Then no property name matches `/hid(e|den)|stealth|invisible|rename|app_name|icon|silent/i`, and the `family-rules.v1` payload has no field that can suppress the device notices (CI test; an allow-list file records any reviewed false positive).

**Notes:** Kotlin and Swift fixtures join in R2/R3 (OK-5nn, OK-8nn).
**Definition of done:** shared DoD; the job is required on `main`.

### OK-119: Seed data v1: the Moreno family through ingestion
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 3 · **Depends on:** OK-108, OK-116b; device credentials from the OK-101a fixture (S2-13) · **Batch:** 1
- **As** the engineer **I want** a realistic family seeded through the real ingestion path **so that** every screen can be built and tested before the child apps exist, under the same privacy rules as production.
- **Traces to:** FR-48, FR-5, FR-77, NFR-2
- **Design:** all E1 boards (data values match the boards where possible: "Saturday, Oct 31 · The Morenos").

**Acceptance criteria**
1. Given `pnpm db:seed`, Then the Moreno family exists with Ana and Marc (parents), Maya (12, `CA-QC`, French), Leo (9, `CA`), Sam (15, `CA`, teen), a `seeded` consent record, a MacBook for Maya and a Windows laptop for Sam, and 7 days of usage posted through `POST /v1/device/usage` (not raw SQL).
2. Given the seed, Then Sam has 0 detail rows and there are 0 protected rows, although the seed posts Sam's apps, a `kidshelpphone.ca` visit and a visit to the seeded sexual-health site for Maya (assertions at the end of the seed).
3. Given a second, smaller family, Then cross-family isolation tests have data.
4. Given the seed runs twice, Then it is idempotent (same row counts).

**Notes:** v2 adds requests, alerts and every device state (OK-147).
**Definition of done:** shared DoD; seed documented in `apps/api/README`.

### OK-120: Today API: tier-shaped child cards
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105a, OK-119 · **Batch:** 1
- **As** Ana **I want** one call that tells me how each child's day is going **so that** Today loads fast and shows Sam's time by category without his apps.
- **Traces to:** FR-31, FR-5, FR-22, FR-17, NFR-10, ADR-0006
- **Design:** `ParentToday.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/today`, Then it returns the date and family name and, per child, a `ChildCardDTO` union: `{tier:'detail', top_apps[≤3]}` or `{tier:'category', categories[≤3]}`, plus `time_left`, `budget` (today's weekday, child's timezone, plus today's bonus), `state` (`routine`/`paused`/`limit_reached`/`normal`), `devices_line` facts and `open_requests[]`.
2. Given usage from two of Maya's devices, Then `time_left` = budget + bonus − sum of both (shared budget; a re-enrolled device folded by `max()`).
3. Given Sam, Then the JSON contains no `top_apps` key and no seeded app string (contract test).
4. Given a child with 0 devices, Then the card carries `state: 'no_devices'`.
5. Given a device whose `last_seen_at` is within 10 min, Then `devices_line` marks it online; otherwise "last seen" with the timestamp (`last_seen_at` is set by the fixture in batch 1 and by OK-156 afterwards).
6. Performance: the handler issues a fixed number of queries per request regardless of the number of children (query-count assertion, ≤ 6); p95 ≤ 300 ms at 10k families is verified in OK-153 (S2-21).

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
6. Given the page is hidden and becomes visible (`visibilitychange` → visible), Then exactly one `GET /v1/family/today` is made and the new `time_left` renders without a reload (S2-14).
7. Error state: Given the API fails, Then "That didn't work. Try again in a moment." with Retry; offline behaviour is OK-149.
8. EN and FR: all text from the catalogues; in FR the duration format follows the locale. Accessibility: each meter has `role="meter"` with `aria-valuetext` "25 minutes left of 3 hours"; the banner is a landmark region with a heading; axe 0 serious/critical; Answer is ≥ 44 px and in the bottom 40 % on a 360×780 viewport when the banner is shown (NFR-21 check at that viewport).

**Notes:** the board's Leo "Roblox paused" line depends on FR-27 (stretch); without pause, the seed shows normal state.
**Definition of done:** shared DoD; board checklist.

### OK-122: Device requests: more time and unblock a site
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-108, OK-107, OK-111, OK-106
- **As** Maya **I want** to ask for more time or to unblock a site from my computer **so that** I can ask once, calmly, instead of nagging.
- **Traces to:** FR-34, FR-35, FR-28, FR-39, FR-79, NFR-11, ADR-0009
- **Design:** `AskMore.dc.html` (child side, E2); `Requests.dc.html`.

**Acceptance criteria**
1. Given `POST /v1/device/requests {kind:'more_time', minutes:15, note}` with minutes ∈ {15, 30, 60}, Then 201; `expires_at = max(child's local midnight, created + 30 min)`; both parents get an in-app notification (template `new_request`, reference only) in the same transaction, and an email job is queued.
2. Given an open `more_time` request for the child, Then a second returns 409 `request_open`; the 11th request of the child's local day returns 429 `rate_limited`.
3. Given a note over 140 characters, or minutes not in the set, Then 400 `validation`.
4. Given `allow_requests` is off for the child (set by fixture until stretch OK-175 adds the Rules row; S2-22), Then 403 `requests_disabled`.
5. Given `{kind:'unblock_site', target:'scratch.mit.edu'}`, Then 201 with the registrable domain validated; a path or query → 400 `forbidden_field`; a protected target (e.g. `kidshelpphone.ca`) → 422 `protected_resource` and 0 rows (S1-14).
6. Given no consent, Then 403 `consent_required`.
7. Given the request is created, Then the parent `notifications` rows are written in the same transaction as the request (integration test), and `request_to_notification_seconds` is emitted; p95 ≤ 10 s is verified in OK-153 (S2-21).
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
7. Given the answer, Then `NOTIFY child_inbox` fires in the same transaction (integration test with a listening connection) and `answer_to_device_seconds` is emitted when the device next reads it; p95 ≤ 60 s is verified in OK-126 and OK-153 (S2-21).

**Notes:** "Talk about it" for `rule_change` is with FR-35b (E2 backlog); the status value is supported now. The device's own read of requests is OK-160 (S2-6).
**Definition of done:** shared DoD.

### OK-160: Device read of its own requests
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 2 · **Depends on:** OK-122, OK-123
- **As** Maya's computer **I want** to read Maya's open and answered requests for today **so that** the tray can show the answer as soon as the sync wakes.
- **Traces to:** FR-34, FR-36, FR-45, NFR-11, review S2-6
- **Design:** none (consumed by OK-125; E2 tray).

**Acceptance criteria**
1. Given `GET /v1/device/requests` from Maya's device, Then it returns Maya's requests that are open, or were answered or expired during her local today, newest first, each with `{id, kind, minutes?, target?, status, answer?, note_from_parent?, answered_at?}`, built by the same builder as the parent's list (OK-139 asserts parity later).
2. Given another child's request id in the family, Then it is not returned and is not addressable (404).
3. Given no consent, Then 403 `consent_required`; given a revoked credential, Then 401 `device_revoked`.
4. Given the call, Then `If-None-Match` with the last ETag returns 304 when nothing changed (the tray polls only after a sync wake).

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
7. Given a 410 `request_expired` on answer (it expired while the card was open), Then the card switches to "Not answered" with no buttons and the message "This request expired before you answered."

**Notes:** +60 min is added to the board (PRD FR-36 lists +60; annotate the board).
**Definition of done:** shared DoD; board annotated.

### OK-125: Rust agent: ask for more time and show the answer
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-115b, OK-122, OK-160
- **As** Maya **I want** to ask for 15, 30 or 60 minutes from my computer and see the answer appear **so that** the slice proves the round trip on a real device.
- **Traces to:** FR-34, FR-36, NFR-11, ADR-0003
- **Design:** `AskMore.dc.html`, `TrayPopover.dc.html` (minimal; full UI in E2).

**Acceptance criteria**
1. Given the tray's minimal "Ask for more time" action, When Maya picks 15 and sends with a note, Then the agent posts `device-request.v1` and shows "Asked. Your parent will see it now."
2. Given the sync wakes with an inbox change, Then the agent fetches `GET /v1/device/requests` and shows "Your parent said yes: +15 min" (or "Not now" plus the note), and the time left grows by the bonus from the signed `bonus`.
3. Given offline, Then the request queues and the tray shows "You're offline. Your rules still apply. Your request will be sent when you're back online."
4. Given 403 `requests_disabled`, Then the tray shows "Talk to your parent about more time."
5. EN and FR, from the child's language in the signed payload (each new key renders in `fr` and differs from `en`, Rust unit test).
6. Given 409 `request_open`, Then the tray shows "You already asked. Your parent will answer soon."; given 429, Then "You've asked a lot today. Talk to your parent."

**Notes:** the lock screen and the full child home are E2 (OK-202, OK-203).
**Definition of done:** shared DoD (Rust).

### OK-126: Slice-1 end-to-end check in CI
- **Epic:** E1 · **Slice:** 1 · **Priority:** Must · **Points:** 5 · **Depends on:** OK-114, OK-117, OK-121, OK-124, OK-125, OK-156, OK-157, OK-109b
- **As** the engineer **I want** an automated run of the whole slice — web, API and the real Rust agent **so that** we know a rule saved on the web is enforced on a device before we build wide.
- **Traces to:** FR-21 (thin end-to-end check), FR-29, FR-36, NFR-11, NFR-24
- **Design:** none.

**Acceptance criteria**
1. Given a CI job that starts the API, web and a headless agent on Linux (the nightly Windows and macOS runs moved to **OK-126b**, Batch 2 review CR1b-2), When the agent creates a link request, Playwright approves it on `/connect` (OK-109b) and the agent enrolls (OK-157), saves Maya's budget and waits, Then the agent's heartbeat (OK-156) reports `applied_policy_revision` equal to the saved revision ≤ 60 s after save.
2. When the agent asks for 15 min and Playwright answers +15 on Requests, Then the agent shows the yes and the new time left ≤ 60 s later.
3. When the agent uploads usage, Then Today shows the new time left after a focus refresh.
4. Given any step fails, Then the job fails with the step name and timings.
5. ~~Given the nightly Windows and macOS runs, Then the headless agent uses the OS keyring path of OK-157 (not the Linux file fallback).~~ **Moved to OK-126b** (Batch 2 review CR1b-2): the nightly runs and the OS keyring path are that story's AC.

**Notes:** re-estimated from 3 to 5 (S2-10): new Windows and macOS runners and a headless agent mode are part of the work.
**Definition of done:** shared DoD; job required on `main` from the end of sprint 7.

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
**Definition of done:** shared DoD (incl. item 8, edit-form errors); board checklist for the routine rows.

### OK-128: Rules: web rules and always-allowed apps and sites
- **Epic:** E1 · **Slice:** 2a · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-112, OK-106, OK-114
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
**Definition of done:** shared DoD (incl. item 8, edit-form errors).

### OK-129: Rules summary facts and the child transparency DTO
- **Epic:** E1 · **Slice:** 2a · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-112, OK-113, OK-128, OK-156, OK-163a (v1.2.2: the heartbeat's `protection` field and its columns)
- **As** Ana **I want** a plain summary of each child's rules that matches exactly what my child sees, and that never promises more than the computer enforces **so that** we argue about the rules, not about what they are.
- **Traces to:** FR-30, FR-2, FR-7, FR-82, FR-77, NFR-16, ADR-0006
- **Design:** `Rules.dc.html` ("Your children see these rules on their devices, word for word."), `ChildHome.dc.html` (child side).

**Acceptance criteria**
1. Given the `facts` module, Then `RuleFactsDTO` has one group each for daily screen time, bedtime, school, apps (incl. `apps_always`), websites (with coverage `{adult:'resolver', …, gambling:'openkin_list'}`), asking for more time and protected resources.
2. Given the parent summary and `GET /v1/device/transparency` for the same child, Then the rule facts are deep-equal (integration test), and each side renders them in its reader's language and age register (Maya: FR, under-13 wording; Ana: EN).
3. Given a child whose computers all have the extension in Chrome and Edge only, Then the websites line reads "Adult sites blocked in Chrome and Edge" — never the unqualified "Adult sites blocked".
4. Given a seeded device with an administrator OS account (`devices.account_type = 'admin'`, OK-156), Then both sides show "Some rules can be turned off on this computer", and the child side shows "An adult with this computer's admin password can remove Openkin." (FR-7 protection fact; S1-10; kept in v1.2.1, V14-11). **Effective protection state (v1.2.2, RC14-3, RC14-6; PRD FR-2, FR-7).** The `protection` fact in `ChildTransparencyDTO` is derived from the signed `removal_protection` **and** the device's last heartbeat `protection: {state: 'on'|'off'|'unsupported', reason}` (`heartbeat.v1` gains the field; stored on the device row, OK-163a migration 051), never from platform and account type alone. Given a standard-account computer with state `on` and `removal_protection: 'on'`, Then the child side shows "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it."; given an iOS child with state `on`, "Removing Openkin needs your parent's approval in Family Sharing."; given any other case — `removal_protection: 'off'` (the parent's toggle or consent revoked), a lapse, a standard-account computer whose agent reports `off` or `unsupported` (for example before OK-220 ships), or an Android device — "Your parent is told if Openkin is removed.", and on an admin account that line is followed by the admin line above. A test covers each state and asserts that a standard-account computer reporting `unsupported` never shows "Only a parent" (EN and FR).
5. Given any child, Then the summary includes "Help lines and health sites are always open and private." (parent) and the child-side equivalent.
6. Given `GET /v1/family/children/:id/transparency`, Then it names the adults ("What Ana and Marc Moreno can see"), lists the activity the parent sees for the child's tier, and what is never seen.
7. Teen variant: Sam's transparency lists "time by category" and not apps, sites or videos; under-13 variant lists sites, apps and (flag on) YouTube titles.
8. Accessibility: the summary is a definition list with group headings.

**Notes:** replaces string-returning `transparency()` (`family/service.ts:378`).
**Definition of done:** shared DoD; the board's "word for word" line is annotated to "the same rules" (facts are rendered per reader's language).

### Slice 2b — A child's day

### OK-130: A child's day API
- **Epic:** E1 · **Slice:** 2b · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-105a, OK-119, OK-132
- **As** Ana **I want** one view of a child's day **so that** I can see time against the budget and how each rule played out.
- **Traces to:** FR-32, FR-5, FR-47, ADR-0006
- **Design:** `ChildDay.dc.html`.

**Acceptance criteria**
1. Given `GET /v1/family/children/:id/day?date=`, Then it returns a `ChildDayDTO` union: detail `{screen_time, budget, apps:[{name, rule_note, minutes}], devices}`; category `{screen_time, budget, categories:[{category, minutes}], rules (without per-app minutes), devices}`.
2. Given Maya, Then "Minecraft — Limit 1 h 30 a day — 1 h 10" and "Khan Academy — Always allowed — 40 min" appear as structured facts.
3. Given Sam, Then the JSON has no `apps` key and no seeded app string.
4. Given another family's child id, Then 404.
5. Given the call, Then a `view_log` row is written (OK-132).
6. Given `date` malformed, later than the child's local today, or older than 30 days (retention), Then 400 `validation` (S2-20); no `date` means the child's local today.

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
- **Epic:** E1 · **Slice:** 2b · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-101a
- **As** Maya **I want** to see when my parents looked at my day or activity **so that** being watched is never secret.
- **Traces to:** FR-47, NFR-9, NFR-3
- **Design:** `ChildHome.dc.html` ("Who looked", child side in E2); the parent display is in child settings (OK-158).

**Acceptance criteria**
1. Given Ana opens Maya's day three times within 10 minutes, Then exactly 1 `view_log` row exists for `(Maya, Ana, day, bucket)`; a fourth view 11 minutes after the first adds a second row.
2. Given Ana opens Maya's activity, Then a separate `activity` row is written.
3. Given `GET /v1/family/children/:id/views`, Then parents get the last 90 days, newest first, as items `{viewer_name, surface, at}` plus profile changes from `audit_logs` (`child.edited`, `profile.downgrade_applied`) as `{kind:'change', field_names, at}`, which OK-158 renders as "Ana looked at Maya's day at 16:07" (EN) and the FR equivalent.
4. Given `GET /v1/device/views` from Maya's device, Then it returns the same items (parity, OK-139), rendered on the child side as "Ana looked at your day at 16:07".
5. Given a row older than 90 days, Then the retention job deletes it (OK-148).

**Definition of done:** shared DoD.

### Slice 2c — Requests and alerts

### OK-133: Alerts module: writer, kinds, dedupe, tier-shaped reads
- **Epic:** E1 · **Slice:** 2c · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105a, OK-116b, OK-123, OK-156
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

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-4: one `expireRequests(q, {orgId, childId?, now})` for both expiry paths (the job and the silent `UPDATE` in `createDeviceRequest`), writing the outcome alert (`request:<id>:outcome`) and waking the devices; a per-family `try/catch` and `requests_expire_failures_total` in the job.
- CCb-4: an answer writes `request_outcome` for the **other** parents ("Ana gave Maya +15 min"); its `data` holds the reference, decision and minutes, never the note or target.

### OK-134: In-app notifications (bell) shaped at read
- **Epic:** E1 · **Slice:** 2c · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-107, OK-133, OK-149
- **As** Ana **I want** a bell that tells me about new requests and alerts **so that** I see them when I open the app, without the stored notification holding my child's details.
- **Traces to:** FR-37, FR-39, FR-5, NFR-21, ADR-0006, ADR-0009
- **Design:** header bell (NFR-21; not on a board — annotate); it fills the header slot OK-149 renders (S2-12).

**Acceptance criteria**
1. Given a new request or alert, Then each parent's bell count increases by 1; opening the list shows items rebuilt by `shapeNotification` from their reference (child name allowed in-app; app/site/minutes only for detail tier at read time).
2. Given the stored `notifications` row, Then `title` and `body` hold catalogue keys only (CHECK, OK-107).
3. Given an item for a request, Then tapping it opens Requests and alerts on that request; marking read decrements the count.
4. Accessibility: the bell button's name includes the count ("Notifications, 2 unread"); the list is keyboard-navigable. EN and FR.

**Definition of done:** shared DoD.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-4, CCb-15: on an answer, mark the other parents’ `new_request` items resolved and use the request id as the push collapse key; a teen’s unblock request reads "Sam asked to unblock a site" (no note, no target) and joins the OK-150a DOM sweep; Web Push to the installed PWA as the primary channel, email coalesced (only if unread after 10 min).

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
8. Error states (S2-20): Given Allow fails (network or 5xx), Then "That didn't work. Nothing changed. Try again in a moment." and the buttons stay enabled; Given Marc already answered the unblock request (409 `already_answered`), Then the card shows "Marc already allowed it." (or "Marc said not now.") and no buttons.

**Notes:** the board's "Maya arrived at School" Places alert is R2 (E6) and is not seeded in E1; annotate.
**Definition of done:** shared DoD; board checklist.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-15: a 5-second Undo on an answer; the button says when the day ends first ("+60 (until midnight: 10 min)"); a 10-minute cool-down after "Not now" (422 `ask_cooldown`).
- CCb-17 (consider): an answer after the child’s midnight says "It’s a new day for Maya: +15 goes on today’s time", on the card and the child’s line.

### Slice 2d — Activity (under-13 and teen)

### OK-136: Activity API: detail and category variants
- **Epic:** E1 · **Slice:** 2d · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105a, OK-116b, OK-132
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
1. Given Maya's activity, Then the E1 tabs read exactly **Websites | Apps and social** (the board's "Websites | YouTube | Social" is annotated: YouTube waits for OK-180, and Social is merged with apps; S2-24) and show rows such as "google.com — Search · SafeSearch on — 12 min" and "roblox.com — Games · 2 tries — Blocked".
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
- **Design:** `TeenActivity.dc.html` ("TEEN · 15", "Today 3 h 10 of 4 h", category bars; the "Talk about it with Sam: tips for parents" link waits for stretch OK-182).

**Acceptance criteria**
1. Given Sam's activity, Then it shows "TEEN · 15", "Since Sam turned 13 you see time by category only: not the apps, sites or videos.", total against budget, and each category with time and a percentage bar.
2. Given blocked attempts, Then the line reads "Blocked today: 2 tries · Sam saw the block page" — no category or site (the board's "on an adult site" is replaced; PRD wins, board annotated).
3. Given the board's `apps` sample field, Then nothing binds it: a DOM test finds no seeded app, site, title or blocked-category string anywhere on the page.
4. Given Maya in `CA-QC` after her switch, Then the copy reads "Since Maya turned 14 …".
5. Given E1 has no tips page, Then the "Talk about it" link is absent (not disabled) and the board is annotated; stretch OK-182 adds the page and the link (S2-14).
6. EN and FR; accessibility: bars have text values ("Social, 1 h 05, 34 %"); axe 0 serious/critical.

**Definition of done:** shared DoD; board annotated for the blocked line and the `apps` field.

### OK-139: Child parity: device mirrors for every surface
- **Epic:** E1 · **Slice:** 2d · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-129, OK-130, OK-132, OK-133, OK-136, OK-160
- **As** Maya **I want** my app to show the same activity, day, alerts, requests and who-looked as my parents see about me **so that** "I see what they see" is true by construction.
- **Traces to:** FR-45, FR-2, NFR-26 (`data_access_log`), ADR-0006
- **Design:** `ChildHome.dc.html`, `TrayPopover.dc.html` (E2 renders).

**Acceptance criteria**
1. Given `GET /v1/device/activity`, `/day`, `/alerts`, `/requests` (OK-160), `/views`, `/transparency` for Maya's device, Then each response deep-equals the parent endpoint's DTO for Maya and the same date, minus viewer metadata (integration test per surface, for Maya and for Sam).
2. Given the device credential, Then it reads only its own child's data (another child's id is not addressable; 404).
3. Given reads beyond 30/min per credential, Then 429; given more than 10 reads/min sustained for 5 consecutive minutes on one credential, Then exactly one `data_access_log` row (`reason: 'device_read_rate'`) is written for that 5-minute window (frozen-clock test; S2-14).
4. Given no consent, Then 403 `consent_required`.

**Definition of done:** shared DoD.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-6: decide the contract here, not in OK-204: `used_elsewhere {local_date, minutes, as_of}` (heartbeat answer or `GET /v1/device/today`, same folded builder as Today); until then the tray and CLI say "left on this computer"; a parity test with two devices.
- CCb-19: the device whose ask lost the race (409 `request_open`) shows the open request from `GET /v1/device/requests` ("Waiting for an answer to your ask from the laptop").

### Slice 2e — Add a child (and the child lifecycle)

### OK-140: Add a child API: language, timezone, ISO jurisdiction, limit, private defaults
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 3 · **Depends on:** OK-104
- **As** Ana **I want** to add a child with where they live, their language and timezone, starting from the most private settings **so that** their rules, notices and teen age are right from day one and nothing is shared that I didn't turn on.
- **Traces to:** FR-13, FR-3 (regression), FR-4, NFR-9, NFR-18
- **Design:** `AddChild.dc.html`.

**Acceptance criteria**
1. Given `POST /v1/family/children {name, birth_month, birth_year, jurisdiction, language, timezone, colour}`, Then 201; the child gets `tracking_enabled = false`, `category_tier_from` computed, language defaulting to the parent's and timezone to the family's; `audit_logs` `child.created`.
2. Given name length 0 or > 60, a birth day field, or a jurisdiction failing the ISO format, Then 400 `validation`.
3. Given an age of 18 or more on the creation date, Then 422 `adult` (FR-3 regression kept green).
4. Given 5 children already, Then 409 `family_full`.
5. **NFR-18 (e) privacy by default (S1-8):** Given a new family and a new child, Then the stored defaults are: location sharing off; web push off; `youtube_titles` taken from the jurisdiction flag (off unless the flag is on); parent email preferences on only for `new_request` and `needs_attention` (every other email category off); and "who looked" has **no** setting at all — no API field, column or flag can turn it off (contract test over the family and child DTOs and the preferences schema).

**Notes:** v1 AC5 ("a child created on a fingerprint with a recent tombstone → 202") is removed (S2-2): creating a child involves no device; the tombstone rule is enforced at link approval (OK-110b).
**Definition of done:** shared DoD.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-7: the API stores the pending zone and its `effective_at`; bonuses, usage and requests keep their stored `local_date`.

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

**Definition of done:** shared DoD (incl. item 8); board checklist.

### OK-142a: Downgrade protection: pending change and tier hold
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must (SG) · **Points:** 5 · **Depends on:** OK-105a, OK-113, OK-140
- **As** Sam **I want** an edit to my birth year or where I live that would take my teen privacy away to wait, not apply at once **so that** a parent can't quietly turn me back into an under-13 to see my apps.
- **Traces to:** FR-4, NFR-9, E14, ADR-0006
- **Design:** child settings (OK-158); child notice in E2 (`ChildHome.dc.html`).

**Acceptance criteria**
1. Given `PATCH /v1/family/children/:sam {birth_year}` (or `jurisdiction`) that would make Sam under the teen age, Then 202 `{pending_change:{effective_at:null}}`; Sam's profile is unchanged; `pending_profile_changes` and `audit_logs` (`profile.downgrade_requested`, field names only) rows exist.
2. Given the pending change, Then `tierAt(Sam, now)` stays `category` and ingestion still drops detail (integration test posting apps for Sam during the pending period → 0 detail rows).
3. Given Ana cancels before it applies (`DELETE …/pending-change`), Then the change is withdrawn, `audit_logs` has `profile.downgrade_cancelled`, and the next signed payload carries `notice: {kind:'downgrade_cancelled'}`.
4. Given the parent response, Then it carries the catalogue key for "This change makes Sam's settings less private. Sam will be told, and it takes effect 7 days after Sam's device shows it." (EN and FR; rendered by OK-158).
5. Given an edit that keeps Sam a teen, or any edit of an under-13 child, Then it applies at once (200) and `audit_logs` has `child.edited` with field names only.

**Definition of done:** shared DoD.

### OK-142b: Downgrade protection: signed notice, acknowledgement, apply job
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-142a, OK-156
- **As** Sam **I want** to be shown the change on my device and to be able to say I've read it **so that** I am never downgraded without being told.
- **Traces to:** FR-4, NFR-9, E14, ADR-0006, ADR-0008
- **Design:** child notice in E2 (`ChildHome.dc.html`).

**Acceptance criteria**
1. Given a pending change, Then Sam's next `family-rules` payload carries `notice:{kind:'downgrade', version, change_id}`; `POST /v1/device/acknowledgements {kind:'downgrade', version}` records `child_acknowledgements` (keep-list, OK-161) and `pending_profile_changes.acknowledged_at`.
2. Given the first heartbeat (OK-156) from any of Sam's devices whose `applied_policy_revision` ≥ the revision carrying the notice, Then `pending_profile_changes.delivered_at` is set once and `effective_at = delivered_at + 7 days`.
3. Given `effective_at` passes, When the `profile.apply_pending` job (a `SYSTEM_JOBS` entry) runs, Then it applies the change, recomputes `category_tier_from`, bumps the revision and writes `audit_logs` `profile.downgrade_applied`; Sam's "Who looked and what changed" shows it as a change item (`GET …/views`, OK-132), and the next signed payload carries the applied notice (S2-23).
4. Given the job runs twice, Then the change is applied once (idempotent; frozen-clock test).

**Definition of done:** shared DoD; job test with a frozen clock.

### OK-143: A teen who never acknowledges a downgrade (Q-18 assumption)
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must (SG) · **Points:** 2 · **Depends on:** OK-142b
- **As** Ana **I want** a correction to Sam's birth year to take effect even if he never taps "I've read this", as long as his device showed it **so that** a real mistake can be fixed, while Sam is never downgraded without being told.
- **Traces to:** FR-4, E14, PRD recheck N-5, PRD Q-18
- **Design:** as OK-142a.

**Assumption A-1 (PRD Q-18, pending the product owner):** a downgrade the teen never acknowledges **applies 7 days after the notice reached one of the teen's devices**. "Reached" means a device reported an `applied_policy_revision` ≥ the revision carrying the notice (OK-142b AC2). If no device ever receives it, the change never applies. The story is **Ready** on this assumption (S2-9); if the owner chooses otherwise, criteria 1–3 change and the 2 points are re-estimated.

**Acceptance criteria**
1. Given delivery on day 0 and no acknowledgement, Then on day 7 the change applies and `audit_logs` records `profile.downgrade_applied {acknowledged:false}`; the next signed payload carries the notice key for "Your settings changed on <date>. Your parents can now see more detail." (frozen-clock test).
2. Given the teen's devices never receive the notice (all offline, or none connected), Then the change stays pending with `effective_at = null`, and the parent DTO carries the key for "Waiting for Sam's device to show this change."
3. Given acknowledgement on day 2, Then the change still applies on day 7 (the delay is not shortened).

**Notes:** closes PRD recheck N-5 as an assumption; PRD FR-4 and E14 state it (v1.3.1). v1 AC4 (the notice shown again at each device sign-in) is device behaviour and moves to E2 OK-203 (S2-9).
**Definition of done:** shared DoD.

### OK-144a: Remove a child: family erasure branch (server)
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 5 · **Depends on:** OK-101b, OK-113, OK-161
- **As** Ana **I want** removing a child to turn Openkin off on their devices and delete their data **so that** nothing about them stays behind.
- **Traces to:** FR-14, FR-8, NFR-3, NFR-9, ADR-0008, ADR-0013, recheck RC-4, RC-7
- **Design:** none (API; the dialog is OK-144b).

**Acceptance criteria**
1. Given `DELETE /v1/family/children/:id {confirm_name:"Maya"}`, Then 204; `audit_logs` has `child.removed` (actor and child id only) **written before** erasure; `eraseChild` deletes every family table's rows for Maya in one transaction except the keep-list (OK-161), and writes an `erasure_ledger` row with a `certificate_id`. Issuing and emailing the certificate is E3 OK-319, through the `deletion_certificate` template (OK-159) (S2-8).
2. Given the erasure, Then Maya's `device_attestations` and `child_acknowledgements` rows and the family's `consent_records` remain (row counts unchanged; S1-2).
3. **Device lifecycle (architecture §6.6, server side only):** Given Maya's device makes its next call, Then `GET /v1/device/family-rules` returns a signed payload with `lifecycle.state = 'ended'`; Given `POST /v1/device/lifecycle-ack`, Then the credential is revoked and every later call returns 401 `device_revoked`; Given no ack, Then calls return 401 7 days after removal (frozen-clock test).
4. Given the credential between removal and ack, Then only `family-rules` and `lifecycle-ack` succeed; every other device route returns 401 (OK-111 revocation table).
5. Given the table registry test, Then CI fails when a table with a `child_id` column is in neither the erasure list nor the keep-list.
6. Given a teen removed, Then a `child_tombstones` row with the device fingerprint HMAC is kept 90 days (feeds OK-110b).
7. Given `confirm_name` that does not match the child's name, Then 422 `confirmation_mismatch` and nothing changes.

**Notes:** recheck RC-4: the signed `ended` then 401 sequence replaces the PRD's "immediate 401" (PRD FR-14 and FR-20 patched in v1.3.1). The agent half ("Openkin was turned off by your parent", stop enforcing, send the ack) moves to E2/E3 OK-314 (S2-8).
**Definition of done:** shared DoD.

### OK-144b: Remove a child: confirmation dialog
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 2 · **Depends on:** OK-144a, OK-158
- **As** Ana **I want** removing a child to need me to type their name **so that** I can't remove Maya by a slip.
- **Traces to:** FR-14, NFR-15, NFR-16
- **Design:** child settings ("Remove Maya" confirmation by name; annotate).

**Acceptance criteria**
1. Given Ana taps **Remove Maya** in child settings, Then a dialog explains "Openkin will turn off on Maya's devices and delete what it keeps about her. Records of your consent stay as the law requires." and asks her to type "Maya".
2. Given the name typed wrong, Then **Remove** stays disabled; typed right, Then it calls OK-144a and lands on the Family tab with "Maya was removed."
3. Accessibility: focus is trapped in the dialog, Escape cancels and returns focus to the trigger; EN and FR; axe 0 serious/critical.
4. Given the call fails, Then shared DoD item 8 applies (nothing changed, dialog stays open).

**Definition of done:** shared DoD.

### OK-110b: Re-enrolment across families and after a removal
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-110a, OK-133, OK-142a, OK-144a
- **As** Ana **I want** both families told when a computer moves from one family to another, and a removed teen's computer not to become a way around his privacy **so that** nobody can quietly attach a device that another family (or an abuser) already monitors.
- **Traces to:** FR-18, FR-78, FR-4, RK-15, ADR-0013, review S2-3
- **Design:** none (alerts render in OK-135).

**Acceptance criteria**
1. Given a fingerprint active in family A, When family B approves a link for it, Then family A's device gets the signed `ended` and then 401 `device_revoked` (OK-111 table), and both families get a `device_reenrolled` alert whose `data` is `{device_name}` only — no names, emails or ids of the other family (JSON key assertion).
2. Given a category-tier child was removed in the last 90 days (`child_tombstones`) and a new child is bound to the same fingerprint, Then the binding is accepted but the new child starts in the category tier with a pending change (OK-142a) if their age would make them detail tier.
3. Given the tombstone is older than 90 days, Then the binding behaves as a fresh device.

**Definition of done:** shared DoD.

### OK-158: Family tab and child settings screen
- **Epic:** E1 · **Slice:** 2e · **Priority:** Must · **Points:** 5 · **Depends on:** OK-129, OK-132, OK-140, OK-142a, OK-149
- **As** Ana **I want** one place to see my children, edit a child, see who looked at their day and preview what they see **so that** I can keep their details right and know exactly what Openkin shows them.
- **Traces to:** FR-14, FR-47, FR-2, FR-4, NFR-9, NFR-15, NFR-16, NFR-22, review S1-3
- **Design:** "Family" tab in the tab bar (`ParentToday.dc.html`); child settings is not on a board (annotate, O-7).

**Acceptance criteria**
1. Given the Family tab, Then it lists each child with initial, colour, name, age and device count, and **Add a child** (to OK-141).
2. Given child settings for Maya, When Ana edits name, colour, language or timezone and saves, Then `PATCH /v1/family/children/:id` returns 200 and `audit_logs` has `child.edited` with field names only (S1-15); shared DoD item 8 applies.
3. Given an edit of Sam's birth year that would downgrade him (202 from OK-142a), Then a banner reads "This change makes Sam's settings less private. Sam will be told, and it takes effect 7 days after Sam's device shows it." with **Cancel the change**; while waiting for delivery, "Waiting for Sam's device to show this change." (OK-143).
4. **Who looked (FR-47 parent display):** Given the section, Then the last 90 days from `GET …/views` render newest first as "Ana looked at Maya's day at 16:07" and profile changes as "Birth year changed on Nov 2" (EN and FR).
5. **Preview what <Name> sees (FR-2):** Given **Preview what Maya sees**, Then the page renders `GET /v1/family/children/:id/transparency` in Maya's language and age register (FR, under-13), and for Sam the teen variant lists "time by category" and not apps, sites or videos (DOM tier test: no seeded app, site or title string).
6. Given **Remove Maya**, Then the OK-144b dialog opens.
7. EN and FR; accessibility: sections have headings; the who-looked list uses `<time>` elements; keyboard-only path for edit-and-save; axe 0 serious/critical.

**Definition of done:** shared DoD (incl. item 8); board annotated for the Family tab and child settings.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-7: a timezone edit takes effect at the next local midnight of the old zone (`timezone_from {tz, effective_at}` in the signed document); the screen says "Maya’s day will follow Paris time from tomorrow."; boundary tests at 23:30 and 00:30 for the bonus, D3 and the daily count.

### Slice 2f — Connect devices

### OK-145: Connect devices screen
- **Epic:** E1 · **Slice:** 2f · **Priority:** Must · **Points:** 5 · **Depends on:** OK-109a, OK-120, OK-149, OK-156
- **As** Ana **I want** one page per child that shows how to connect each kind of device and which are online **so that** I know what's connected and what isn't possible yet.
- **Traces to:** FR-17, FR-18, FR-1, NFR-15, NFR-16, NFR-22
- **Design:** `ConnectDevices.dc.html` ("Step 2 of 3", "Connect Maya's devices", four options, "Connected", lines, "Continue to rules", "I'll do this later").

**Acceptance criteria**
1. Given Maya, Then four options show: Mac or Windows computer; Android phone or tablet ("From Google Play"); iPhone or iPad ("Uses Apple Screen Time"); Chromebook ("Coming later"); availability comes from `config_flags` (`GET /v1/family` `platforms`), so in R1 Android and iPhone read "Coming soon" (flag test: turning a flag on changes the label without a deploy).
2. Given the page, Then it reads "Openkin shows Maya a notice on every device, and she can always open it to see what you see", "One device belongs to one child" and "School-managed computers and tablets can't be connected."
3. Given seeded devices, Then the list renders "MacBook online · Windows laptop last seen 2 h ago" (online = `last_seen_at` from OK-156 within 10 min).
4. Given the computer option, Then instructions show the download link and "Sign in with your browser" steps. Given the page gains focus, Then it refetches once, and a device approved before focus shows "Connected" in that first response; while the page is visible it polls every 5 s, so a device approved while visible shows "Connected" ≤ 5 s later (S2-14).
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

### Slice 2g — Removal protection and the design system (v1.2; PRD v1.4, ADR-0016, ADR-0017)

### OK-162: Re-base the web app on the Apple HIG tokens
- **Epic:** E1 · **Slice:** 2g (built in sprint 4, right after OK-149 and before any other Batch 2 screen) · **Priority:** Must · **Points:** 3 · **Depends on:** OK-149 · **Batch:** 2
- **As** a parent on an iPhone **I want** Openkin to look and behave like the apps I know **so that** I can find my way without learning a new look.
- **Traces to:** NFR-22, NFR-21, ADR-0017
- **Design:** `docs/design/design-system.md`; every board in `docs/design/screens/`.

**Acceptance criteria**
1. Given `apps/web`, When the app loads, Then the design tokens come from CSS custom properties that match design-system.md §1 for light, and for dark under `prefers-color-scheme: dark`. A unit test reads the token file and compares it with the spec table.
2. Given any screen, Then the font stack is the system stack with Inter as the fallback, and no Figtree or cream `#FFF7EC` remains (a grep test in CI).
3. Given the shared components, Then there is an inset grouped list (section, row, footer), a large-title header and the tab bar. Each has a story in the component gallery and an axe pass.
4. Given secondary text on `bg.grouped` and `bg.cell`, Then the contrast is ≥ 4.5:1 (an automated check over the tokens).
5. Given the PWA on a phone viewport, Then no fake status bar or home indicator is drawn; those appear only in the design canvas.
6. Given every family email template in `apps/api/src/email/templates.ts` (the OK-159 registry), When it is rendered in EN and FR, Then its colours and font stack are the HIG tokens of design-system.md §1 (tint `#B4460C`, `bg.grouped`, `label`, `label.secondary`) and none of the retired values remain (the AC2 grep covers the templates; v1.2.1, V14-14).
7. Given a viewport ≥ 1024 px, Then the bottom tab bar is replaced by the HIG sidebar of design-system.md §1 (260 px, the four destinations as rows ≥ 44 px, the selected row in `tint.soft` with `aria-current="page"`), and the content column has no horizontal scroll up to 1440 px (Playwright at 1024 and 1440 px; v1.2.1, V14-16).
8. Given dark mode, Then filled tint buttons use ink text `#0B0C0F` on `#FF8A4C`, never white, and the AC4 token check includes this pair (v1.2.1, V14-15).

**Definition of done:** shared DoD; the per-board checklist (OK-150b) uses the restyled boards (commit 3a417c8).

### OK-163a: Removal protection API: signed fields, release states, approvals, parent codes, toggle, `removal-started`
- **Epic:** E1 · **Slice:** 2g · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-102, OK-107, OK-111, OK-113, OK-116a · **Batch:** 2 (v1.2.2: split from OK-163, built now)
- **As** a parent **I want** Openkin to stay on my child's devices unless I allow its removal **so that** the rules we agreed on keep working, and my child can still ask me.
- **Traces to:** FR-7, FR-7b, FR-87, FR-79, FR-9, NFR-9, ADR-0016, ADR-0004, ADR-0008, architecture §16.1
- **Design:** AllowRemoval, Protection (the device side is in E2, E5 and E8; the screens are OK-164).

**Acceptance criteria** (v1.2.1 rewritten after the PRD v1.4 gate review; v1.2.2 split from OK-163 and updated for the recheck, RC14-1 – RC14-9; the alert and request ACs moved to OK-163b)
1. **Migration 051** (v1.2.2; the docs said 045, which was already taken). Given migration 051, Then `devices` has `removal_secret_enc`, `removal_secret_version`, `removal_protection` (column default `'off'`), `protection_state` and `protection_reason`; the lifecycle accepts the state `released` and the ended reason `removed_with_approval`; and `device_removal_approvals` (with `via ('app'|'code')` and `started_at`) exists with FORCE RLS and composite FKs (the OK-103 lint passes).
2. **Default from configuration (RC14-9; v1.2.4).** Given the server flag `REMOVAL_PROTECTION_DEFAULT`, which **defaults to `on`** (owner decision 2026-11-02; unset → `on`), When a device enrols (OK-111), Then its `removal_protection` is the flag's value, not the column default `'off'`, which is only a safe fallback (tested with the flag unset, `off` and `on`).
3. Given an enrolment (OK-111), Then a 32-byte `removal_secret` is generated, stored encrypted, and returned once in the enrolment response, for the device's service, daemon or Keystore only; it is never returned again or logged (log-scrubbing test, OK-151).
4. Given any signed `family-rules.v1`, Then it carries `removal_protection`, `removal_secret_version` and `protection_until` = the first day of the month of the child's 18th birthday (unit test at month and year boundaries).
5. **Step-up and approval.** Given `POST /v1/family/devices/:id/removal-approvals` by a parent whose last authentication (password, passkey or MFA) is ≤ 5 min old, Then the next signed `family-rules.v1` for **that device only** carries `removal_allowed_until` = approval time + 10 min and the approval's `issued_at`, the rules revision increases, an audit row is written, and the child's other devices get no such field. Given a session authenticated more than 5 min ago, Then 403 `step_up_required` and nothing is written. A device of another family → 404; an ended device → 409.
6. **Protection toggle with step-up (RC14-1, RC14-2).** Given `PUT /v1/family/devices/:id/removal-protection {state}` with step-up as in AC5, Then the signed rules carry the new `removal_protection`, the revision increases, an audit row names the actor, and the co-parent is notified ("Removal protection was turned off on <device>", or "…turned on…"; a family notification row, rendered by the bell from OK-134). Without a fresh authentication → 403 `step_up_required` and nothing changes. Given consent `revoked` or `rejected`, Then the family's signed rules carry `removal_protection: 'off'` and `{state:'on'}` → 403 `consent_required`.
7. **Idempotent code.** Given `POST /v1/family/devices/:id/removal-code` with step-up as in AC5, Then the response holds the 8-digit code of the **current** 600-s step (RFC 6238, SHA-256) and its expiry, identical to the shared test vector used by the Rust, Kotlin and Swift verifiers (OK-118 extended); with under 2 min left in the step it also holds the next step's code. Two calls in one step return the same code. Each call writes an audit row naming the actor and notifies the co-parent "A removal code was viewed" (a family notification row). The response body is never logged. An iOS device → 409 and no code.
8. **End state (RC14-7).** Given an approval and `POST /v1/device/removal-started` within its window, Then the device is `ended (removed_with_approval)`, the FR-20 path runs, and with a frozen clock no `device_silent` alert is written 31 min later. Given `removal-started {via: 'code', counter}` with no open approval, Then the server verifies that `counter` is an unused TOTP step of that device's secret, records it and ends the device the same way; a used, future or wrong counter with no open approval → 409. With neither an open approval nor a valid counter → 409. (v1.2 code review: the body also carries the code itself, `{via: 'code', counter, code}`, checked in constant time for a shown step, CR2v-4. **Deferred:** the "no `device_silent` alert 31 min later" clause needs the silence sweep, which is **OK-207**; it is a `test.todo` in `removal-protection.test.ts`.)
9. **Release states (contract) and the shared verifier.** Given a child or device removal or aged out, Then the device's next `family-rules` is a signed `ended`. (v1.2 code review, CR2v-3: **done** for child removal, device revocation and an approved removal, as a lifecycle-only signed document, arch §16.1 v1.2.3; aging out calls the same helper when **OK-312** builds it.) Given consent revoked or rejected, Then the next `family-rules` is still `active` and carries `removal_protection: 'off'` (ADR-0004). Given a misuse suspension (the FR-9 operator path; a fixture until OK-308), Then a signed `lifecycle.state = 'released'` is issued **before** `credential_status = 'suspended'`. Given incident containment (an organisation or `'*'`), Then the state is `paused` and never `released`. The release logic lives in the shared verifier, and its fixtures (OK-118) assert: a bare `401 device_revoked` and a `paused` leave protection on; a verified `ended` or `released` turns it off; a verified `removal_protection: 'off'` turns it off and the rules keep enforcing (row (e)); on **trusted time** (the highest verified `issued_at` plus monotonic uptime since; persisted, never decreasing, paused while off), it turns off at `not_after` + 7 days and at `protection_until` with no server; and a wall clock moved forward 16 days, or past the 18th birthday, with no new document releases nothing (RC14-5).
10. **Attempt events stored.** Given a device event `removal_attempt {kind}` on `POST /v1/device/events`, Then it is validated (the kinds of architecture §16.1) and stored with the device and time; turning it into an alert is OK-163b.

**Notes (code counsel v1.2 fixes, `04-code-counsel-v1.2.md` CC-1 – CC-4; arch §16.1 v1.2.5).**
- **AC2 (CC-3):** the default applies **at enrolment only** (`enrolFamilyDevice`, the enrolment route, the seed), with an audit row `removal_protection.default_applied {from: null, to, reason: 'default'}` (system actor); `issueRemovalSecret` only issues or rotates the secret and never changes `removal_protection`, so a device from before 051 that gets its first secret keeps `off`. `REMOVAL_PROTECTION_DEFAULT=on` is pinned in Terraform (`app-stack`), CI (`api`, `batch1-exit`, `web-e2e`), the e2e setup and `.env.example`; the API logs the value at startup.
- **AC5, AC7, AC8 (CC-1):** `approved_at`, `removal_allowed_until`, the code's step, the `removal-started` windows and every document's `issued_at` / `server_time` come from the database clock (`clock_timestamp()` in the signing transaction); a document carries `issued_at = max(db_now, approved_at)`; an API instance whose clock is more than 60 s off the database's refuses to sign: 503 `signer_clock_skew`, an error log line and `signer_clock_skew_total{route}`.
- **AC7 (CC-4):** the next step's code is shown with **2 minutes or less** left (the device accepts it from then); a shown step's `removal-started` window is its step + 120 s + 10 min. The device accepts the previous step in the first 120 s of a step and the next in the last 120 s (shared vectors `removal-code.v1.json` `acceptance`, `verify`).
- **AC6 (DEF-UAT-2G-02):** `{state:'on'}` while consent is revoked or rejected → 403 `consent_required` with `message_key: 'error.removal_protection_consent_required'`, in the parent's language ("…while your consent isn't confirmed").
- **AC9 (DEF-UAT-2G-01):** recording or changing a consent decision bumps the family's rules revision (`consent`), which wakes held syncs, so the signed `removal_protection` reaches the devices at once.
- **RC14-3 (CC-2):** `heartbeat` accepts `protection {state: 'on'|'off'|'unsupported', reason?}` and stores it in `devices.protection_state` / `protection_reason`; `GET /v1/family/devices` returns `effective` (`on`, `waiting`, `off`, `unsupported`).

**Definition of done:** shared DoD; two-family isolation tests for each new route; architecture §16.1 matches the built routes. The device-side protection builds (OK-220, OK-221, OK-511) are not gated on LQ-10 (v1.2.4, owner decision 2026-11-02; LQ-10 is a non-blocking advisory), and new devices start at `REMOVAL_PROTECTION_DEFAULT`, which defaults to `on`.

### OK-163b: Removal protection: attempt alert and the `removal` request
- **Epic:** E1 · **Slice:** 2g · **Priority:** Must (SG) · **Points:** 2 · **Depends on:** OK-163a, OK-122, OK-123, OK-134, OK-139 · **Batch:** 2b (v1.2.2: split from OK-163)
- **As** a parent **I want** to hear at once when my child tries to remove Openkin, and to get my child's request to remove it **so that** "your parent can see that you tried" is true and we can talk about it.
- **Traces to:** FR-7, FR-87, FR-38, FR-34, FR-28, ADR-0016, architecture §16.1
- **Design:** Requests (attempt alert), CantRemove (Ask a parent).

**Acceptance criteria** (moved from OK-163 AC7 and AC8 in v1.2.2)
1. **Attempt alert.** Given a stored `removal_attempt {kind}` (OK-163a AC10), Then an alert of case (d) is written inline (≤ 5 s in test) and notifies the parents and the child's other devices; a second attempt from the same device within 24 h increments the count on the open alert and writes no second alert (not silent). `kind: 'admin_uninstall'` reads "Openkin was removed by an administrator of <device>". For a teen the text names no app or setting (DOM tier sweep, OK-150a). The alert shows in Requests and alerts.
2. **Removal request exemption.** Given a device request of kind `removal` with a note, Then it is accepted (201) even when asking is off (FR-28) and when another request is open; a second open `removal` request from the same device → 409; it counts toward the 10 a day. It appears in the parents' requests with "Review", and answering it with "Allow" is OK-163a AC5, step-up included.
3. **Silence after an approval.** Given an approval and no `removal-started`, When the device goes silent, Then one alert reads "<device> stopped checking in after you allowed its removal" and is marked informational.

**Code counsel v1.2 (next story; `04-code-counsel-v1.2.md`).**
- **CC-6 (a hard prerequisite for OK-221 and OK-511 sending events):** `POST /v1/device/events` gains an optional `event_id` (a device-made UUID) with a partial unique index on `(device_id, event_id)` and `ON CONFLICT DO NOTHING`; a result per event (`accepted`, `duplicate`, `ignored`); an unknown `kind` is stored as `other` (or dropped) instead of refusing the batch; the device debounces to one event per kind per 10 minutes.
- **CC-8:** the silence sweep treats a device that goes silent within the window of a shown, unused code as informational ("{device} stopped checking in after you showed a parent code"), as AC3 does after an approval.
- **CC-9:** the approval and code routes accept an optional `{request_id}` that closes the child's `removal` request atomically; `FamilyDeviceDTO` gains `last_seen_at` (or `online`) to preselect the method; an approval sends the co-parent a `removal_approved` notice.
- **CC-11 (counters):** `step_up_total{result}`, `step_up_required_total{route}`, `removal_approvals_total`, `removal_code_views_total`, `removal_started_total{via,result}`, `device_events_total{kind,result}`, `lifecycle_documents_total{state}`; no ids in labels. (`signer_clock_skew_total{route}` already exists, CC-1.)

**Definition of done:** shared DoD; two-family isolation tests for the alert and the request; the attempt-alert E2E joins OK-164's specs.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-5: order the checks by kind: `removal` skips `allow_requests` and one-open-per-child; a unique partial index refuses a second open `removal` per device; it counts toward the 10 a day but is **never refused by the cap** (owner to confirm); a 24 h expiry (or none until answered) in the contract; no D3; its own `removal_request` email; "Not now" writes the CCb-4 outcome.

### OK-164: Removal protection screens: Allow removal, device protection, Rules row
- **Epic:** E1 · **Slice:** 2g · **Priority:** Must · **Points:** 5 · **Depends on:** OK-162, OK-163a, OK-163b, OK-124, OK-145 · **Batch:** 2b
- **As** a parent **I want** to see which devices are protected, and to allow a removal in two taps **so that** protection never traps us when Leo really needs a new tablet.
- **Traces to:** FR-7, FR-87, NFR-22
- **Design:** Protection, AllowRemoval, Rules (Removal protection row), Requests (attempt alert).

**Acceptance criteria**
1. Given Connect devices → Protection, Then each device shows its protection state per platform ("Protected by Screen Time", "Protected", "Not protected yet" with "Turn on"), as on the Protection board; an admin-account computer and an Android device say what their protection can't do (PRD FR-7b).
2. Given a removal request or an attempt alert in Requests, When the parent taps Review, Then the Allow removal sheet opens with the child's note. "Allow for 10 minutes" (a filled bottom button, NFR-21) calls OK-163a AC5 and shows the expiry; "Show a one-time parent code" shows the code from OK-163a AC7 with a countdown (and the next step's code in the last 2 minutes), and hides it when the sheet closes.
3. **Step-up prompt (v1.2.1).** Given the parent's last authentication is more than 5 minutes old, When they tap "Allow for 10 minutes", "Show a one-time parent code" or change Removal protection (v1.2.2, RC14-2), Then the app asks them to confirm it is them (password, passkey or MFA) before calling the API; on a 403 `step_up_required` it shows the same prompt and retries once after success; cancelling leaves nothing allowed and no code shown.
4. **No code on iOS (v1.2.1).** Given an iOS device, Then the Allow removal sheet and the device's page offer "Allow for 10 minutes" only, with "On iPhone and iPad, Apple asks a parent or guardian in Family Sharing to approve"; no screen offers or shows a parent code for it.
5. Given Rules → Removal protection, Then the parent can turn protection off and on per device, with a confirmation that names the device and the step-up prompt of AC3 (OK-163a AC6); while consent is revoked or rejected the switch is off and disabled, with the reason.
6. Given a teen, Then no screen in this story names an app or setting attempted; it says "tried to turn off Openkin" only.
7. Given EN and FR, Then every string is translated; axe passes; the board checklist (OK-150b) matches.

**Notes (code counsel v1.2 and the slice 2g UAT findings).**
- **AC1 (CC-2):** a device row reads "Protected…" only for the **effective** state `on` (the switch is on **and** the device's heartbeat says it holds); with the switch on and no confirmation it reads "Waiting for {device} to confirm protection. {name} can still remove Openkin until then."; a device reporting `unsupported` says it can't hold protection yet. The Android line is the parity wording, "Protected. Only a parent can remove Openkin." (ADR-0016 rev 4). The child's line follows the same effective state (`childProtectionLine` in `packages/contracts`, for OK-129 and the native apps). The Rules summary and "Show a one-time parent code" still follow the switch (CC-7 gates the code on the device's secret version).
- **AC5 (DEF-UAT-2G-02):** the toggle's 403 reads as `rp.locked` ("Removal protection stays off while your consent isn't confirmed."), EN and FR.
- **Navigation (DEF-UAT-2G-03):** on `/family/protection` the selected sidebar row and tab is **Rules** (the page's row lives there), not Today (`sectionPath` in `lib/nav.ts`).
- **Follow-up (CC-10, with the auth epic):** WebAuthn user verification (a platform passkey) as a step-up method; a read-only `autocomplete="username"` field next to the password; co-parent notices coalesced to one per device per step (every view still audited); `server_now` in the code response and the countdown on the offset; a Playwright check on the iPhone 14 profile that Confirm stays reachable with the keyboard open (`100dvh`).

**Definition of done:** shared DoD; Playwright specs on desktop Chromium, iPhone 14 and Pixel 7.

### Slice X — E1 exit

### OK-147: Seed data v2: every state for every screen
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 3 · **Depends on:** OK-119, OK-122, OK-133, OK-142a
- **As** the engineer **I want** the seed to cover every state each board shows **so that** E2E, UAT and design reviews exercise all of them.
- **Traces to:** FR-48, FR-77, FR-82, FR-81, FR-5
- **Design:** all E1 boards.

**Acceptance criteria**
1. Given `pnpm db:seed`, Then it adds, through the real endpoints: open and answered requests (more time and unblock), one expired request, alerts of every R1 kind for Maya, Leo and Sam (including a teen `limit_reached`), an admin-account computer, an extension-missing browser, a device last seen 2 h ago, a protected-resource visit (help line, sexual-health and LGBTQ+ youth site), a pending downgrade for Sam, YouTube titles (flag on in dev only), and `view_log` rows.
2. Given the seed, Then every E1 page has non-empty data, 0 teen detail rows and 0 protected rows (end-of-seed assertions).
3. Given a family in each consent state (`none`, `pending`, `rejected`, `verified`), Then OK-146's states are reachable for E2E.

**Definition of done:** shared DoD.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-14: per-worker databases cloned from a template, so `workers` can rise to 4 and the requests specs’ advisory lock goes; shard by project; phone projects on `@mobile` specs only on pull requests.

### OK-148: Retention for the new family tables
- **Epic:** E1 · **Slice:** X · **Priority:** Must (SG) · **Points:** 3 · **Depends on:** OK-116b, OK-122, OK-132, OK-133, OK-161
- **As** Maya **I want** what Openkin keeps about me deleted on a schedule **so that** old details don't pile up.
- **Traces to:** FR-8, NFR-3, ADR-0007
- **Design:** none.

**Acceptance criteria**
1. Given rows at N−1 and N+1 days, When `retention.run` runs, Then usage, sites, titles, categories, blocked attempts and bonuses older than 30 days are deleted; requests (with notes), alerts, notifications and `view_log` older than 90 days are deleted; rows inside the window stay (integration test per table).
2. Given `audit_logs` older than 1 year, Then `rd_audit_purge()` deletes them and logs its own row.
3. Given the job, Then it is the `SYSTEM_JOBS` entry `retention.run` and runs per family in `withScope(org)` (OK-101b), and records `retention_rows_deleted_total{table}` and `retention_last_success_timestamp`; no log line contains a domain, title or note.
4. Given a failure, Then a rerun is idempotent.
5. Given keep-list rows (OK-161), Then they are kept after a child's erasure and deleted only at account closure + 3 years.

**Definition of done:** shared DoD.

### OK-149: PWA shell, navigation and offline Today
- **Epic:** E1 · **Slice:** X (built in sprint 4, before the screens) · **Priority:** Must · **Points:** 5 · **Depends on:** —
- **As** Ana **I want** an installable app with the same tabs as the designs, that still opens Today when I'm offline **so that** it feels like an app on my phone and never shows me stale data as fresh.
- **Traces to:** NFR-14, NFR-21, NFR-15, NFR-16, NFR-5, ADR-0002
- **Design:** tab bar in `ParentToday.dc.html` / `Rules.dc.html` (Today · Rules · Places · Family); tokens in `docs/design/design-system.md` (v1.2.1).

**Acceptance criteria**
1. Given a phone viewport (360–1023 px), Then a bottom tab bar shows Today · Rules · Places · Family; at ≥ 1024 px a side bar shows the same; no horizontal scroll from 360 to 1440 px.
2. Given Places before R2, Then it shows "Coming soon" (plan-without-location state is E6).
3. Given the manifest and service worker, Then Lighthouse reports the app installable; icons use the lamp mark.
4. Given Today was loaded and the network drops, Then reopening shows the cached Today with "You're offline. Showing Today as of 16:05." and every write (answer, save rules) is disabled with "Connect to the internet to change rules."
5. Given the cache, Then only Today is stored, and it is cleared on sign-out.
6. Given parent pages, Then they use the Apple HIG tokens of `docs/design/design-system.md` (`bg.grouped` `#F2F2F7`, tint `#B4460C` actions, the system font stack only, with Inter used only if installed locally and no font bundled or fetched (NFR-5; amended in the v1.2 review fixes); OK-162), with text contrast ≥ 4.5:1 (axe colour-contrast rule passes). (v1.2.1, V14-11: replaces the retired v1.1 look.)
7. Given the header, Then the family name shows and a **notification slot** is rendered (empty until OK-134 fills it with the bell; S2-12); the EN/FR switch follows the parent's language.

**Definition of done:** shared DoD; LCP ≤ 2.5 s on Today in the Moto G-class throttled profile (checked in OK-153).

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-10: when `savedAt` isn’t today in the family’s zone, the offline notice names the day ("Showing Monday at 10:12 pm"), cards say "Yesterday", request cards "may have expired". The shared-device mode ("This is a shared device") is an auth-epic story.

### OK-150a: Quality-gate harness on every route: axe, EN/FR, DOM tier sweep, third-party egress
- **Epic:** E1 · **Slice:** X (built in sprint 5, with the first screens; v1.2.1 moved it from sprint 4 to make room for OK-162) · **Priority:** Must · **Points:** 2 · **Depends on:** OK-149
- **As** the engineer **I want** CI to check accessibility, translation, teen privacy and third-party requests on every page from the first screen on **so that** a regression on one page cannot ship, and pages added later are covered when they merge.
- **Traces to:** NFR-15, NFR-16, NFR-24, NFR-5, FR-5, NFR-22, review S2-15, S1-7
- **Design:** all E1 boards.

**Acceptance criteria**
1. Given the web router table, Then the Playwright harness visits **every route in it** (a new route is covered without editing the test) in EN and FR at desktop and both mobile profiles, and axe reports 0 serious or critical violations.
2. Given the catalogues, Then a CI check fails if any key exists in only one language (100 % parity), including email and server-fact keys; the `fr-CA` run reports 0 missing-key or fallback warnings.
3. Given seeded Sam, Then a DOM sweep over every route that can show Sam finds no seeded app, site, title or blocked-category string (Sam's own request target excepted on Requests).
4. **NFR-5 (S1-7):** Given every route, Then a Playwright network listener asserts every request goes to Openkin's own origins (the app origin and the API origin); any other host fails the test. Given `apps/web/package.json`, Then a CI dependency allow-list fails on any analytics, ads, crash-reporting or session-replay package (deny patterns plus a reviewed allow-list file).

**Definition of done:** shared DoD; all four checks required on `main`.

### OK-150b: Board checklists and screenshots for every E1 board
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 1 · **Depends on:** OK-150a and the E1 screen stories (OK-158, OK-145 last)
- **As** the designer **I want** a checked list and a screenshot per E1 board **so that** the design match (NFR-22) is evidenced, with the PRD-wins annotations recorded.
- **Traces to:** NFR-22
- **Design:** all E1 boards.

**Acceptance criteria**
1. Given each E1 board, Then the review folder has its checked list and a Playwright screenshot per profile, and every annotation in §9 O-7 is present on the board.

**Definition of done:** shared DoD.

### OK-151: Log scrubbing (app and Postgres) and E1 metrics
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 5 · **Depends on:** OK-116b, OK-122, OK-156
- **As** Maya **I want** Openkin's logs never to contain my name, sites, videos or notes **so that** operators and log stores don't hold my details.
- **Traces to:** NFR-23, NFR-4, FR-6
- **Design:** none.

**Acceptance criteria**
1. Given the seed and a full E2E run, When the test greps API logs and the Postgres log, Then no seeded child name, domain, title, note or app string appears.
2. Given the database parameter group, Then statements are logged with placeholders and no bind parameters or error details (Terraform plan test).
3. Given request bodies on `/v1/device/*` and `/v1/family/*` writes, Then pino redacts them.
4. Given the metrics in architecture §9 for E1 (propagation, request→notification, ingestion, trigger violations, refused emails, consent refusals, retention) **and the RC-9 metrics `parent_push_enabled_share{platform}` and `request_to_answer_seconds{channel}`**, Then each is emitted (integration test reads the EMF output) and has a Terraform alarm with severity and runbook link (Terraform plan test; the runbook files exist).

**Notes:** re-estimated from 3 to 5 (S2-10): Postgres parameter-group Terraform, metrics and alarms with runbooks. Alarms are created here; the paging route is E4 OK-412 (a declared beta-gate dependency, S2-11).

**Code counsel v1.2 (CC-11, metrics; the E4 ops story for dashboards and paging).** Gauges: devices whose desired protection is `on` but whose effective state is not (by platform and agent version); devices whose `applied_revision` is more than 24 h behind while they heartbeat; the distribution of `clock_skew_s`; code lockouts reported by heartbeats. Pages: the signer clock guard tripping (`signer_clock_skew_total`, CC-1); a device reporting trusted time ahead of server time; a spike in `removal_started{result="denied", via="code"}`; a device latched `adult` before its `protection_until`; `containIncident` being called. No ids in labels.

**Definition of done:** shared DoD.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-11: emit and alarm the counters of the counsel’s table (no ids in labels): `device_auth_refused_total{code}` with the 401-storm alarm, `device_requests_total{result}` (alarm `stale` > 5 %), `answer_to_device_seconds`, `request_to_notification_seconds`, devices behind for > 24 h, the app vs DB clock, `requests_expire_failures_total`; one structured log line per refused device call.

### OK-152: Weekly privacy check query
- **Epic:** E1 · **Slice:** X · **Priority:** Must (SG) · **Points:** 2 · **Depends on:** OK-101b, OK-133, OK-134, OK-148
- **As** Sam **I want** production checked every week for any detail stored about me **so that** a mistake is caught even if a test missed it.
- **Traces to:** NFR-2, G-5, FR-5, FR-77, ADR-0006
- **Design:** none.

**Acceptance criteria**
1. Given the weekly job, Then for every category-tier child it counts detail rows, alert `data` keys `app`/`domain`/`minutes`/`browser`, family notifications with non-key text, and protected rows for any child; it tolerates detail newer than 24 h only for children whose switch happened in the last 24 h.
2. Given the job, Then it is the `SYSTEM_JOBS` entry `privacy.weekly_check` and runs under `withSystemScope` (S1-16); a test with two families counts both.
3. Given a seeded violation in Postgres (Testcontainers), Then the job emits `privacy_check_violations = 1` and the Terraform alarm on it is Sev-1 (plan test). Firing the alarm in staging and paging on-call is a **beta-gate check** with E4 OK-412 (S2-11).

**Definition of done:** shared DoD.

### OK-153: Performance budget with 10k families
- **Epic:** E1 · **Slice:** X · **Priority:** Must · **Points:** 5 · **Depends on:** OK-120, OK-130, OK-136, OK-112, OK-126; the staging environment (architecture §7.1)
- **As** Ana **I want** the app to open fast on an ordinary phone **so that** checking Today takes seconds.
- **Traces to:** NFR-10, NFR-11
- **Design:** none.

**Acceptance criteria**
1. Given 10k seeded families (2.2 children, 2 devices each, 30 days of usage), Then API p95 ≤ 300 ms for Today, a child's day, activity and rules (k6 run in staging).
2. Given a Moto G-class profile over throttled 4G, Then Today, a child's day and Activity have p75 LCP ≤ 2.5 s and INP ≤ 200 ms (Lighthouse CI).
3. Given the slice-1 harness, Then rule-save → applied p95 ≤ 60 s and request → parent notification p95 ≤ 10 s over 50 runs.

**Notes:** re-estimated from 3 to 5 (S2-10): a 10k-family data generator, k6 scripts, Lighthouse CI and a 50-run propagation harness. The generator also runs at 1k families in CI on every merge to `main` (p95 ≤ 300 ms there) so regressions show before the staging run.
**Definition of done:** shared DoD; results recorded in `04-implementation-notes.md`.

**Notes — code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`).**
- CCb-12: add a write-load scenario (20k simulated agents: heartbeat, long-poll, usage); `device_rate_buckets` and `device_leases` `UNLOGGED`, `fillfactor = 50`; one-statement token take; `last_seen_at` at most every 5 min unless the state changed; a plan test pinning CR2b-14’s pushdown (closes CR2b-14).

### OK-154: FR-9 gate wording (carried N-4) — done
- **Epic:** E1 (carried PRD item; FR-9 is built in E3) · **Slice:** X · **Status:** **Done** with PRD v1.3.1 (2026-11-02) · **Priority:** Must · **Points:** 1 · **Depends on:** —
- **As** the product owner **I want** one stated gate for the misuse-report path **so that** nobody admits a real family before an adult at risk can report misuse.
- **Traces to:** FR-9, NFR-18, PRD recheck N-4
- **Design:** none.

**Acceptance criteria**
1. **Decision:** the stricter §7.3 wording wins — FR-9 must be live **before the first real family** (any family outside the team, including friends and family).
2. Given the PRD patch, Then FR-9's "Gate" sentence and §7.3 read the same, and the change log records it.
3. Given the beta-gate checklist (§8 of this document and later `06-uat-checklist.md`), Then FR-9 is a blocking item whose evidence is the E3 test "a report from a signed-out browser creates a queue item visible to operators" (OK-308).
4. Given the E3 backlog, Then OK-308 is marked **[beta gate]**.

**Definition of done:** PRD patch applied (v1.3.1: FR-9 "Gate" now reads "before the first real family", matching §7.3); checklist entry present in §8.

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
| OK-182 | "Talk about it" tips page for parents of teens (EN/FR, static) and its link on Teen activity (moved out of OK-138, S2-14) | FR-44 | 2 |
| | **Stretch total** | | **35** |

---

## 6. Backlog for the other epics (one-line items)

Points are first estimates; full stories are written when each epic is planned. **[beta gate]** = must be done before the first real family.

### E2 — Child computer app (R1)

**Pri** follows the PRD priority of the story's main FR (v1.1, S2-17): **SG** safeguard, **M/S/C** MoSCoW.

| Key | Title | FR traces | Pri | Pts |
|---|---|---|---|---|
| OK-201 | Always-visible notices on desktop: first-run, each sign-in, weekly, naming the account holders **by name only** (FR-1 v1.3.1); tray "monitoring is on" | FR-1, FR-7 | SG | 5 |
| OK-202 | Full-screen lock at 0 and at routines (time's up, bedtime) with ask for more; always-allowed and protected still open; lock ≤ 5 s | FR-54, FR-77 | M | 8 |
| OK-203 | Tray popover and child home: time left, what <adults> can see, never see, protected list, see all rules, who looked, report misuse; **a pending downgrade notice is shown again at each sign-in until acknowledged or applied** (moved from OK-143) | FR-53, FR-2, FR-4, FR-45, FR-47, FR-77, FR-9 | SG | 8 |
| OK-204 | Enforcement engine: shared budget, routines, always-allowed apps, protected focus not counted | FR-54, FR-22, FR-25, FR-77 | M | 8 |
| OK-205 | Warnings at 10 and 5 min; app blocks and per-app limits (blocked app closed ≤ 3 s); limit events by rule reference | FR-54b, FR-24, FR-37 | S | 5 |
| OK-206 | Offline ≥ 7 days and clock-change resistance; overspend reconciliation line | FR-56, FR-22 | M | 5 |
| OK-207 | Heartbeat producer (60 s plus on change, going offline) and the silence sweep worker with bedtime suppression and "Back online" | FR-57, FR-38 | M | 5 |
| OK-208 | Chrome/Edge extension: DoH categories, gambling list, domain lists, SafeSearch, block page with "Ask to unblock", site minutes detail tier only | FR-55, FR-26, FR-35, FR-42 | M | 8 |
| OK-209 | Extension installation state, 60-s liveness and uninstall signal → alert ≤ 5 min | FR-38, FR-81 | M | 5 |
| OK-210 | Unsupported browsers closed and private windows disabled; teen alert names no browser | FR-81 | M | 5 |
| OK-211 | OS account-type check and the standard-account setup guide (Windows 11, macOS) | FR-82 | M | 3 |
| OK-212 | Weekly child pulse, aggregate only | FR-83 | S | 2 |
| OK-213 | Firefox extension (AMO) | FR-55b | S | 5 |
| OK-214 | Safari web extension in an Xcode-built wrapper | FR-55c | C | 8 |
| OK-215 | Teen "suggest a change" and "unblock an app" requests, with Accept / Not now / Talk about it in Requests | FR-35b, FR-36 | S | 5 |
| OK-216 | Code signing (Authenticode, Developer ID, notarization) and extension store submissions | FR-55, FR-1 | M | 3 |
| OK-217 | R1.x system-wide DNS filtering on desktop (macOS Network Extension, Windows WFP) — date set at E2 planning | FR-26, FR-81 | M (R1.x) | 8 |
| OK-218 | Bypass bounty (D-5) on standard- and admin-account laptops; FR-30 lines match what held (E2 exit) | FR-30, FR-82 | M | 3 |
| OK-219 | YouTube title capture in the extension behind the region flag (detail tier only) | FR-43b, FR-55 | S | 3 |
| OK-220 | Removal protection on desktop (v1.2; v1.2.1): **not gated on LQ-10** (v1.2.4, owner decision 2026-11-02; LQ-10 is a non-blocking advisory). Windows LocalSystem service with recovery (no service-ACL claim); standard-account removal through the service, which holds the elevation, with a parent approval or code; **an OS admin can always uninstall with the admin password alone**, reported as case (d) `admin_uninstall`, with "Report misuse" in the uninstaller; macOS LaunchDaemon and root-owned bundle with the same rules; browser policy in the **child's** policy hive (Windows) or a profile **user-scoped** to the child (macOS): store-hosted extensions only, Guest mode and new profiles off; **lab AC (v1.2.2, RC14-8): verify whether a standard user can remove the macOS user-scoped profile**, and record the path as blocked or "alert only" (FR-38 (b)); setup shows macOS's "managed" notice and explains it to the parent and the child; the heartbeat reports `protection {state, reason}` truthfully (RC14-3); Safari stays under FR-81; removal secret only in the SYSTEM/root store; `removal_attempt` events; `removal-started` on an approved uninstall; **release tests** for each row: signed `ended` and `released`, the lapse at `not_after` + 7 days and `protection_until` on trusted time (a wall clock moved forward releases nothing; v1.2.2), a signed `removal_protection: 'off'` that keeps the rules enforcing, and a bare 401 that keeps protection on | FR-7, FR-7b, FR-38, FR-87, ADR-0016 | M | 8 |
| OK-221 | Desktop guard screens and parent-code entry (v1.2; v1.2.1): **not gated on LQ-10** (v1.2.4); the protection line in the tray and notices from the effective state (v1.2.2: "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it." on a standard account with protection on; "Your parent is told if Openkin is removed." otherwise, plus the admin line on an admin account); a removal unlocked by a code calls `removal-started {via:'code', counter}`; TOTP verified offline, current step only, single use; 5 tries → 15-min lock with a persisted counter and a monotonic lock that survives a clock change and a reboot; anti-replay on `issued_at`; D-5 bounty extended to removal | FR-7, FR-87, FR-1 | M | 5 |
| | **E2 total** (SG 13, M 66, M R1.x 8, S 20, C 8) | | | **115** |

**Code counsel v1.2 backlog lines (`04-code-counsel-v1.2.md`; the façade and the vectors exist since the v1.2 fixes):**
- **OK-207 (CC-8):** the agent retries `removal-started` for about 30 s before it uninstalls and leaves a last-gasp record for the uninstaller; the silence sweep's informational case after a shown code (OK-163b CC-8); the `test.todo` of OK-163a AC8 joins it. The heartbeat reports `clock_skew_s` (wall − `server_time`) and `applied_revision` (CC-5, CC-11).
- **OK-220 (CC-5, CC-7, CC-12):** the service wires `rd-agent-core::removal_guard::RemovalGuard` only (verify → trusted time → latch → state; `tick()` on a timer and before shutdown; the code result persisted before it is shown) and runs `removal-scenarios.v1.json`; the guard state file under ProgramData or `/Library/Application Support`, never the install directory; the secret under DPAPI LocalMachine or a System keychain item, with a Migration Assistant lab check; an update (MSI major upgrade, package replace) is told apart from a removal, produces no event and keeps the lockout; the service refuses a package version lower than the installed one; an optional signed `min_agent_version`.
- **OK-221 (CC-4, CC-7):** code entry through `RemovalGuard::verify_code` (the ±1-step window, single use above the highest counter, the lockout); code entry disabled with "Ask a parent to allow it in the app" when the signed `removal_secret_version` differs from the local one or the secret is missing; the heartbeat reports `removal_secret_version` and `state_epoch`; "current step only" in the row above now reads "the current step, and the neighbouring step at the 120-s edges".

### E3 — Accounts, consent, billing and trust operations (R1)

| Key | Title | FR traces | Pri | Pts |
|---|---|---|---|---|
| OK-301 | Founding-family signup with guardian attestation, terms and direct notice versions | FR-10, FR-3, NFR-17 | M | 5 |
| OK-302 | Three-step onboarding with "Step n of 3" and skip | FR-15 | S | 3 |
| OK-303 | Stripe webhook and signup writes under the public-write rule (OK-155) | FR-50, FR-79, NFR-6 | M | 3 |
| OK-304 | Stripe Checkout, Customer Portal and Stripe Tax for the founding plan (CAD/USD, QST); invoice emails for family orgs go through a registry key (OK-159) | FR-50, FR-39 | M | 8 |
| OK-305 | VPC by card payment: checkout writes the consent record | FR-79, FR-50 | M | 5 |
| OK-306 | VPC by signed consent form with operator review ≤ 1 business day | FR-79 | M | 5 |
| OK-307 | Consent revocation on dispute, rejected form or refund; devices keep the signed rules (ADR-0004) with `removal_protection: 'off'` (PRD v1.4.1, V14-2; release row (e), kept `'off'` and `PUT … {on}` refused while revoked, v1.4.2), no tamper alerts | FR-79 | M | 3 |
| OK-308 | **[beta gate]** Public "Report misuse" form without an account, operator queue, device suspension ≤ 60 s (a signed `released` first, then 401 on every other route; OK-111 table, v1.2.1), account closure | FR-9 | SG | 8 |
| OK-309 | Invite a second parent (attestation, 7-day expiry, children told, removal); the invite email uses the `invite` registry key (OK-159) | FR-11, FR-3 | S | 5 |
| OK-310 | Parent settings: language, timezone, notification preferences | FR-12 | S | 3 |
| OK-311 | Teen switch job: notices at T−30 and T, purge or rewrite detail in one transaction, `CA-QC` acknowledgement | FR-16, FR-5 | M | 5 |
| OK-312 | Aged out at 18: notice, export offer, profile ends | FR-16b, FR-51b | S | 3 |
| OK-313 | "Coming soon" email opt-in per platform (`platform_available` registry key) | FR-17b | S | 2 |
| OK-314 | Agent side of the lifecycle: on a signed `ended` (child removed — moved from OK-144 — or device removed) the agent stops enforcing, shows "Openkin was turned off by your parent" and calls `lifecycle-ack`; server side of device removal | FR-14, FR-20 | M | 5 |
| OK-315 | Remaining account emails (verify, reset, consent status) from the registry keys (OK-159) | FR-39 | M | 3 |
| OK-316 | Web push nudges and Add to Home Screen prompt (Could); payloads pass the OK-159 rule | FR-40 | C | 5 |
| OK-317 | Weekly summary as an in-app page (Should in R1) | FR-41 | S | 5 |
| OK-318 | Entitlements read from configuration (Should in R1) | FR-49 | S | 3 |
| OK-319 | Operator-assisted access, export and deletion within 30 days; deletion certificate issued from the `erasure_ledger` `certificate_id`, shown in-app, emailed with the `deletion_certificate` key (OK-159) | FR-51, FR-14, FR-5 | M | 5 |
| OK-320 | Self-serve export and the teen's "download everything about me" | FR-51b | S | 3 |
| OK-321 | Payment failure, lapse (signed `ending`), refund within 30 days (Should in R1) | FR-80 | S | 5 |
| OK-322 | Password reset (30-min single-use link) and MFA recovery | NFR-8 | M | 3 |
| | **E3 total** (SG 8, M 50, S 32, C 5) | | | **95** |

### E4 — Platform, security and compliance (beta gate)

One full enabling story (the coordinator's recheck item RC-2), then one-line items.

### OK-401: Dedicated, audited role for the breach-scoping query
- **Epic:** E4 · **Priority:** Must (beta gate) · **Points:** 3 · **Depends on:** OK-101a, OK-101b, OK-402
- **As** the privacy officer **I want** the affected-families query to run under one named, read-only, audited database principal **so that** after an incident we can say which families were affected without giving any routine role cross-family reads.
- **Traces to:** NFR-26, NFR-18 (j), NFR-6, ADR-0015, ADR-0014, recheck RC-2, review S1-11
- **Design:** `/platform` incident screen (no board).

**Acceptance criteria**
1. Given migration and `db-role.mjs`, Then a role `rd_incident` exists: NOLOGIN for humans, no `BYPASSRLS`, no table ownership, **SELECT only** on `audit_logs`, `view_log`, `data_access_log`, `devices`, `child_profiles` (ids and org columns) and `organizations`; INSERT/UPDATE/DELETE on any table is refused (permission test per table).
2. Given the predicate of OK-101a (`'*'` is true **only** for `rd_system`), Then it is unchanged: `rd_incident` never matches `'*'` and sees 0 rows on its own. The query runs through one definer function `rd_incident_scope(window, indicators)`, **owned by `rd_system`**, on the OK-101b allow-list, with EXECUTE granted only to `rd_incident`; it is called only from the registered `SYSTEM_JOBS` entry `incident.scope` (v1.1: reconciles S1-11; OK-101a's test stays green).
3. Given `/platform`, When an operator requests a scoping run, Then it needs TOTP plus a second operator's approval; the run writes an `audit_logs` row and a `data_access_log` row (actor, approver, parameters, row count) before results are shown.
4. Given the query result, Then it returns organization ids, counts and time ranges only — no child names, sites, apps or notes.
5. Given the pre-beta incident drill, Then the run is executed end to end on staging and its log rows are attached to the drill record.
6. Given CI, Then a test asserts the role's grants equal the allow-list above and fails on any addition.

**Notes:** architecture §8.4 named the query but no principal (recheck RC-2); v1.1.1 of the architecture names it. ADR-0015 gains a "Scoping principal" paragraph and ADR-0014 lists `rd_incident_scope` in its allow-list.
**Definition of done:** shared DoD; ADR-0015 and architecture §8.4 updated.

| Key | Title | FR / NFR traces | Pts |
|---|---|---|---|
| OK-402 | `security-baseline` Terraform: org CloudTrail to log archive, GuardDuty, Security Hub/Config, WAF on the ALB | NFR-8, NFR-26 | 8 |
| OK-403 | Rules signer service and key-set rotation runbook; DoD includes the ADR-0008 text fix (recheck RC-8: key set, `bonus {local_date, minutes}`) | FR-29, NFR-7 | 5 |
| OK-404 | Track trim: drop capture columns and workforce modules (expand/contract) | FR-6, NFR-1 | 5 |
| OK-405 | Fallback family resolver in ca-central-1, built and load-tested; CIRA written confirmation | FR-26, LQ-6 | 5 |
| OK-406 | Cross-account AWS Backup ≤ 35 days and a restore drill with erasure-ledger replay | FR-8, NFR-3, NFR-13 | 5 |
| OK-407 | Agent device-key binding, credential rotation and a service-owned revision floor | NFR-7, FR-29 | 5 |
| OK-408 | `/platform` two-person editors for global tables (protected list, flags, jurisdictions, category map) | FR-77, NFR-25 | 5 |
| OK-409 | Incident register, response runbook and the pre-beta drill | NFR-26, NFR-18 | 3 |
| OK-410 | Privacy documents: FR privacy policy, published retention policy, security programme, PIA, s.17 assessments, privacy officer named | NFR-17, NFR-18 | 5 |
| OK-411 | Quarterly protected-resources review with the trust-and-safety advisor | FR-77 | 1 |
| OK-412 | Paging rotation and Sev-1 routing (no child data in pages); staging fire-drill of the OK-151 and OK-152 alarms (beta-gate check) | NFR-13, NFR-23, NFR-2 | 3 |
| OK-126b | Nightly Windows/macOS slice run with the OS keyring against a hosted test API (E2/E4 hardening; carved out of OK-126 AC1 and AC5, Batch 2 review CR1b-2): a scheduled job on `windows-latest` and `macos-latest` runs the headless agent built with the `keychain` feature (`KeychainCredentialStore`, OK-157 AC2) through link, enrol, a rule applied ≤ 60 s and an answered ask, against a hosted test API (no Postgres on the runner); a failure names the step and its timings | FR-29, NFR-7, NFR-11, NFR-24 | 5 |

### E5 — Android child app (R2)

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-501 | Monitoring-tool declaration, persistent notification, prominent disclosure naming the account holders | FR-58, FR-1, FR-7 | 5 |
| OK-502 | Link, enroll and requests on Android | FR-18, FR-34, FR-35 | 5 |
| OK-503 | Usage stats + accessibility foreground detection and block overlay (no text extraction; the only exception is OK-511's removal guard, FR-59 v1.4.3) | FR-59 | 8 |
| OK-504 | VpnService DNS-only filter; under-13 sites visited without minutes | FR-60, FR-46 | 8 |
| OK-505 | Permission states and revocation alert ≤ 5 min | FR-19, FR-61 | 5 |
| OK-506 | FCM data-only nudges | FR-62 | 3 |
| OK-507 | Child screens: home, ask for more, time's up, bedtime | FR-64, FR-2 | 8 |
| OK-508 | Kotlin contract fixtures in the cross-language CI job | NFR-25 | 3 |
| OK-509 | YouTube titles via accessibility — **Won't until LQ-2 and a Play pre-review clear** | FR-63 | — |
| OK-510 | Play policy package: declarations, videos, Families-policy answer | NFR-19 | 3 |
| OK-511 | Removal protection on Android (v1.2; v1.2.1; **rewritten in v1.2.4 for parity, PRD v1.4.3, Q-19 closed; not gated on LQ-10**): a child can't remove Openkin or turn off its device admin, accessibility service, usage access or VPN without a parent; the parent allows it with an in-app approval (10-minute window) or the one-time parent code typed in the Openkin sheet (Keystore secret, current step only, single use, 5 tries → 15-min monotonic lock). Mechanism: device admin (`onDisableRequested`/`onDisabled` as the backstop, case (d)) plus the **removal guard** in the FR-59 accessibility service, which matches only Openkin's own label or package name in the nodes of `com.android.settings`, `com.google.android.packageinstaller` / `com.android.packageinstaller` and the lab's OEM equivalents, and covers those screens with "Only a parent can remove Openkin" (Ask a parent / Enter parent code); the child home line is "Only a parent can remove Openkin." while the effective state is on; no Device Owner, no `DISALLOW_*`. **ACs:** (1) **Play pre-review first** (RK-19): the device-admin and accessibility declarations, including the guard, are pre-reviewed before the build starts; if Play refuses the guard, the build ships the v1.4.2 design (device admin, warning, alert) and reports `protection.state` `unsupported`. (2) **OEM lab (Pixel, Samsung, Xiaomi):** the guard covers Openkin's device-admin deactivation, App info (Force stop, Uninstall), the uninstall prompt, and Openkin's accessibility, usage access and VPN switches; each covered attempt sends `removal_attempt` and the parent is alerted ≤ 5 min; an approval or a valid code lets the removal through within 10 min. (3) **Fake-tree unit test:** with fake accessibility trees, the guard fires on a listed system package showing Openkin's label (each shipped locale) or package; it does not fire on a listed package about another app, nor on any other package showing Openkin's label; the matcher returns a boolean only, and no node text is stored, logged, put in an event or sent. (4) **Code-review checklist item:** "no text other than Openkin's label or package is read, and only on the listed system screens; nothing read is stored, logged or sent" (the FR-59 exception, ADR-0016 rev 4). (5) **Release tests**: signed `ended` and `released`, the lapse and `protection_until` on trusted time (moving the Android date forward releases nothing; v1.2.2), a signed `removal_protection: 'off'` (the guard stands down and the rules keep enforcing), and a bare 401 that keeps protection on; a code removal calls `removal-started {via:'code', counter}`. (6) The residual paths (safe mode, factory reset, adb, Developer options) alert through silence and the permission heartbeat (FR-38/FR-61). | FR-7, FR-7b, FR-87, FR-58, FR-59, FR-61, ADR-0016 | 13 |

**Code counsel v1.2 backlog lines for OK-511 (`04-code-counsel-v1.2.md`):**
- **CC-13:** the matcher in a pure-Kotlin module with no Android dependency, `fun isAboutOpenkin(pkg: String, nodes: Sequence<NodeView>, needles: Set<String>): Boolean` (`NodeView` exposes only `text` and `contentDescription`); the package allow-list checked **before** any node is touched; a lint rule (Android Lint or Detekt `ForbiddenMethodCall`) bans `AccessibilityNodeInfo.getText` and `getContentDescription` outside that module; needles from the package name and `getApplicationLabel` under the system locale plus each shipped locale; stop at the first match, bounded by depth and node count; the fake-tree test on the JVM with the scenario vectors; a server-side switch keyed to the reported `unsupported` state for the Play fallback (RK-19).
- **CC-5, CC-4:** a Kotlin port of `RemovalGuard` that runs `removal-scenarios.v1.json` and `removal-code.v1.json` (`acceptance`, `verify`); trusted time on `elapsedRealtime` (CC-15).
- **CC-7, CC-12:** `allowBackup` / `dataExtractionRules` exclude the guard state and the secret blob; a secret lost to a restore disables code entry and asks for the approval path; the guard state lives in the no-backup directory and survives an update; downgrades refused.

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
| OK-807 | iOS notices and the deletion-gate disclosure: "Removing Openkin needs your parent's approval in Family Sharing" (a parent or guardian in Family Sharing approves); the Can't remove screen is Apple's prompt plus an explanation with Ask a parent only, **no parent-code entry**; **release** calls `AuthorizationCenter.shared.revokeAuthorization` **only** on signed `ended` and `released` and at `protection_until` (18), never on the lapse (v1.2.2, RC14-4: revoking would stop enforcement; Apple's gate needs a Family Sharing child account, tied to a minor); on a lapse, or with `removal_protection: 'off'`, the gate stays and the child sees "Ask a parent in Family Sharing to approve removing Openkin"; the lapse runs on trusted time; device-lab tests under `.child`, including "offline for 16 days → shields still applied" (v1.2; v1.2.1; v1.2.2) | FR-1, FR-7, FR-7b | 2 |
| OK-808 | Swift contract fixtures in the cross-language CI job | NFR-25 | 3 |

### E9 — Later

| Key | Title | FR traces | Pts |
|---|---|---|---|
| OK-902 | Chromebook (Android build) and Kindle | FR-75 | 8 |
| OK-903 | On-device AI alert categories — Won't this year | FR-76 | — |
| OK-904 | Per-OS-user binding on shared computers | FR-84 | 8 |
| OK-905 | Teen graduation step at 16 | FR-85 | 5 |
| OK-906 | Two households per child | FR-86 | 8 |

### E10 — Social media and new-risk controls (v1.2.8, from `docs/research/kids-digital-threats.md`)

Desktop enforcement of today's rules is already E2 (OK-202, OK-204, OK-205, OK-208–OK-210, OK-215); these
stories add what the research found missing. **FR traces are "new"**: each needs a PRD line before the
story is written in full. Teen tier holds throughout: no item names an app, site or browser to a parent
of a teen (privacy invariants; `privacy.weekly_check`).

| Key | Title | FR traces | Pri | Pts |
|---|---|---|---|---|
| OK-1001 | `block_social` web category in `WEB_CATEGORIES` (UT1 `social_networks` list, same pipeline as gambling) plus a matching desktop app-ID list, so one toggle covers the site and the app; parent and child rule screens EN/FR. **Rule in place (2026-11-24):** the toggle, `family-rules.v1` minor 2, rule facts and the agent field; open: list content (UT1 ingestion, served `signed_lists`), the app-ID list, enforcement (E2) | FR-26 | M | 5 |
| OK-1002 | `block_ai_companions` category: a curated list we own (sites and desktop apps), reviewed monthly; child-visible wording | new, FR-26 | S | 3 |
| OK-1003 | Short-form video off (`block_short_video`): the extension blocks `youtube.com/shorts/*`, `instagram.com/reels/*`, `facebook.com/reel/*` by path, the rest of the site stays open; paths are matched, never recorded (no full URLs, plan §3.5) | new, FR-55 | S | 5 |
| OK-1004 | Uncategorized strict mode: only a known-good list plus the parent allow-list open; everything else goes to the block page with "Ask to unblock"; default off; no category database (A-3) | new, FR-26, FR-35 | S | 8 |
| OK-1005 | New-app-installed alert on desktop (and later Android), with a "chat app" flag from a list we own (Telegram, Discord, Kik, Wizz and similar); under-13 names the app, teen tier says "a new messaging app" only; the child sees the same alert | new, FR-38 | S | 5 |
| OK-1006 | Late-night use alert: device active after the bedtime routine starts (only where bedtime lock is off or overridden); teen tier names no app | new, FR-54 | C | 3 |
| OK-1007 | VPN and disabled-extension reporting from the agents into the existing `vpn` / `extension` removal-attempt kinds (`removal-protection.ts`), alert ≤ 5 min | FR-38, FR-81 | M | 3 |
| OK-1008 | Guided platform-controls checklist in child settings: Instagram Teen Accounts, TikTok Family Pairing, Snapchat Family Center, YouTube supervised, Discord Family Center; steps and links only, no account linking, checked state stored per child | new | S | 5 |
| OK-1009 | Help-line card on the child home (Take It Down, Kids Help Phone, Cybertip.ca; FR equivalents): domains and apps added to `protected_resources`, so visits are never logged (the DB trigger already refuses them) | FR-77 | SG | 3 |
| OK-1010 | Android in-app Shorts/Reels blocking: the FR-59 accessibility service detects the YouTube Shorts / Instagram Reels / TikTok For You view by view ID only (no text read) and backs out; Play pre-review of the declaration first, like OK-511 | new, FR-59 | S | 8 |
| OK-1011 | Calls-only during block hours: while a routine with `calls_only` is running (default on for `school`), every app is blocked except the phone app, and the phone app only reaches the numbers the parent typed in (≤ 5; never read from the child's address book, plan §3). Messaging, SMS and social apps stay blocked; no per-contact messaging. Android: the agent holds the call-screening role (rejects incoming calls not on the list) and the call-redirection role (cancels outgoing calls not on the list); numbers are compared on the device and never logged or sent. Desktop: no phone app, so the routine blocks all apps but the allow-list. Emergency numbers (911/112) always go through | new, FR-54 | M | 8 |
| OK-1012 | iOS calls-only: no API lets an app filter calls, so child settings walk the parent through Screen Time Downtime (school hours, Phone the only allowed app) and Communication Limits ("During Downtime: Specific contacts" = the parent numbers), plus "set Apple's age-range sharing to Always" (Declared Age Range, research G10); checked state stored per child, as in OK-1008 | new | M | 2 |
| OK-901 | SOS button on the child device, open in every routine and lock screen (moved from E9, now Must): one tap notifies every parent and opens the emergency dialer; location only on paid plans, notify-only on free (FR-74, recheck N-2). PRD FR-74 to move from Could/Later to Must. Offline (research G9): the dialer still opens, the parent alert is queued on the device and sent on reconnect with the original tap time; the child sees "Your parents will be told as soon as you're online" | FR-74 | M | 5 |
| OK-1013 | Approve new apps before they open (research G1): per-child toggle "New apps need my OK", default on under 13, off for teens. A newly seen app is blocked and sends an `unblock_app` request (FR-35b; the server must accept it, item 11b); the parent allows or keeps blocked from the request, and the child sees the outcome. Desktop: first launch of an unknown executable; Android: package-added event; iOS: Ask to Buy via the OK-1008 checklist (no API). Teen tier: the request says "a new app" unless the teen shares the name. Replaces OK-1005's alert when the toggle is on | new, FR-35b | M | 8 |
| OK-1014 | Social-media time allowance (research G3): one daily limit across every social app and site (OK-1001's list plus the ADR-0011 Social category), counted inside the daily budget; at 0 the social apps and sites lock and the rest of the budget stays; "+15 min" (FR-33) can be applied to it. iOS: Apple's Social category limit | new, FR-54 | M | 5 |
| OK-1015 | Starting rules by age (research G5): in onboarding step 3 (FR-15) and child settings, one tap applies a preset for 8–10, 11–12, 13–15 or 16–17 (budget, bedtime, school routine, web categories incl. `block_social` / `block_short_video`, new-app approval); presets are data in `packages/contracts` next to `FAMILY_RULE_DEFAULTS`; the parent sees every value before saving and can change any of them; the child sees the same rules | new, FR-15 | M | 3 |
| OK-1016 | Block apps by age rating (research G2): per-child maximum rating (4+ / 9+ / 13+ / 16+ / 18+). iOS: ManagedSettings rating limit; Android: the Play content rating of the installed package, blocked like a blocked app. Desktop has no common rating, so the rule screen says it doesn't apply there | new | S | 5 |
| OK-1017 | Games and purchases checklist (research G4): extends OK-1008 with Roblox (chat off or friends only, spend limit), Xbox / PlayStation / Nintendo family settings, Apple Ask to Buy and Google Play purchase approval; steps and links only, no account linking | new | S | 2 |
| OK-1018 | Helper adult (research G6): a third adult role below `org_admin` (grandparent, nanny) who can answer time and unblock requests and see the lock state, but not activity or rules; invited by a parent, revocable, shown to the child by name (FR-1, FR-45); does not count toward FR-11's 2 parents | new, FR-11 | C | 8 |
| OK-1019 | Family media agreement (research G8): a short page in the child app, in plain words, that lists the child's current rules; parent and child each tick "We agreed" (stored per child with date); a rule change marks it "changed since you agreed" for both | new | C | 3 |
| | **E10 total** | | | **97** |

---

### Notes from code counsel Batch 2 (2026-11-03, `04-code-counsel-batch2.md`)

Short notes on backlog rows; each story takes them as AC when it is written out.
- **OK-202:** CCb-16: ask and read become service IPC commands (named pipe with an ACL, XPC, or a Unix socket with peer credentials; a local rate limit); one `RequestView` state and its catalogue keys in `packages/contracts`; the tray’s ask gets the note. CCb-18 (consider): a TLS `UnknownIssuer` says "This network blocks Openkin’s connection".
- **OK-204:** CCb-6: enforce `max(local + used_elsewhere, last_known_total)` from the OK-139 contract; read the budget day on `day_now()` (CCb-2).
- **OK-206:** CCb-2: adopt `day_now()` (built in Batch 2: trusted time once a document is verified since start, else `max(trusted, wall)` capped at trusted + 7 days) and accept or tighten its residual (a wall clock set forward while offline after a boot can start the next day early, by ≤ 7 days); a `day_from_wall` flag on such usage days for the reconciliation line. CCb-7: the timezone change at the old zone’s midnight. CCb-9: the signature offset `pub(crate)` and readable only by the signer; ignore `Date` on `Age` responses and 304s and beyond ±10 years; `signature_retries` and `offset_changes` in the heartbeat (a minor bump).
- **OK-207:** CCb-8: `boot_id` and a per-boot counter in the heartbeat; two interleaving `boot_id`s on one credential within 10 minutes write `device_cloned`.
- **OK-220:** CCb-1: ship a real `PlatformGuard` (the service holds protection) and set `FAMILY_PROTECTION_MIN_VERSIONS` for `windows` to that agent version; until then the heartbeat says `unsupported`. CCb-8: **rotate, don’t migrate** the key: the service makes a new key and calls `rotate-key` (OK-407) signed once by the old one. CCb-16: the lock screen asks over IPC.
- **OK-221 (with OK-220):** the same for `macos` (the daemon’s `PlatformGuard`, then `FAMILY_PROTECTION_MIN_VERSIONS`).
- **OK-407:** CCb-8: record `key_store: 'user' | 'service'` at enrolment and rotation, and refuse trust claims (protection `on`, later the FR-38 tamper states) from a `user` key. CCb-13: a server revision **epoch** (the floor compares it first); the restore runbook bumps it; a restore drill in the beta gate.
- **OK-126b:** CCb-14: `timeout-minutes` (15 on `slice1-exit` and `web-e2e`, 30 on the others); a slice-1 child timezone at least 1 h from local midnight, asserted; build `rd-agent` once (`needs: agent`); a nightly order check (the agent at HEAD against the server at the previous release tag, CCb-3).


## 7. Traceability

### 7.1 Epic 1 FR → stories (generated from the "Traces to" lines; no orphans)

Primary stories deliver the FR's E1 scope; supporting stories also trace to it. Generated by script from the stories for v1.1 (S1-17); the script fails if a primary story does not trace its FR.

| FR | E1 scope | Primary stories | Supporting stories |
|---|---|---|---|
| FR-1 | API (schema) | OK-118 | OK-113, OK-145 |
| FR-2 | rework | OK-129, OK-139, OK-158 | OK-113 |
| FR-3 | regression | OK-140 | — |
| FR-4 | core (downgrade rule) | OK-142a, OK-142b, OK-143 | OK-104, OK-140, OK-141, OK-110b, OK-158 |
| FR-5 | core | OK-105a, OK-105b, OK-116b | OK-101a, OK-119, OK-120, OK-121, OK-130, OK-131, OK-133, OK-134, OK-136, OK-138, OK-147, OK-150a, OK-152 |
| FR-6 | core | OK-116a, OK-102 | OK-151 |
| FR-7 | API (protection fact; v1.2: protection contract, approvals, attempt alert, screens; v1.2.1: release states, `protection_until`; v1.2.2: effective state, row (e), trusted time) | OK-129, OK-163a, OK-163b, OK-164 | — |
| FR-8 | core (retention) | OK-148 | OK-144a |
| FR-9 | carried (N-4) | OK-154 | OK-163a |
| FR-13 | core | OK-140, OK-141 | OK-104 |
| FR-14 | rework | OK-144a, OK-144b, OK-158 | OK-159, OK-161 |
| FR-17 | core | OK-145 | OK-156, OK-120 |
| FR-18 | rework | OK-109a, OK-109b, OK-110a, OK-111, OK-157 | OK-155, OK-110b, OK-145 |
| FR-21 | core | OK-112, OK-114 | OK-115a, OK-126, OK-127 |
| FR-22 | core | OK-112, OK-114 | OK-120 |
| FR-23 | core | OK-127 | — |
| FR-25 | core | OK-128 | OK-112 |
| FR-26 | core | OK-128 | — |
| FR-29 | rework (agent client) | OK-113, OK-115a, OK-115b | OK-111, OK-156, OK-157, OK-112, OK-118, OK-126 |
| FR-30 | core | OK-129 | — |
| FR-31 | core | OK-120, OK-121 | OK-117 |
| FR-32 | core | OK-130, OK-131 | — |
| FR-34 | core (API) | OK-122 | OK-160, OK-125, OK-163b |
| FR-35 | core (API) | OK-122 | OK-135 |
| FR-36 | core | OK-123, OK-124, OK-135 | OK-160, OK-125, OK-126 |
| FR-37 | core | OK-133, OK-135 | OK-134 |
| FR-39 | guard (every family email) | OK-107, OK-159 | OK-122, OK-134 |
| FR-42 | core | OK-116a | OK-116b, OK-117, OK-118 |
| FR-43 | core | OK-136, OK-137 | — |
| FR-44 | core | OK-136, OK-138 | — |
| FR-45 | core | OK-139 | OK-160, OK-137 |
| FR-47 | core (API, logging, parent display) | OK-132, OK-158 | OK-130, OK-136 |
| FR-48 | enabler | OK-119, OK-147 | — |
| FR-70 | API (contract) | OK-116a | — |
| FR-77 | core | OK-106, OK-105b, OK-116b | OK-113, OK-119, OK-128, OK-129, OK-147, OK-152 |
| FR-78 | core | OK-109a, OK-110a, OK-110b | OK-161, OK-109b |
| FR-79 | core (gate) | OK-108, OK-146 | OK-161, OK-155, OK-109a, OK-122, OK-163a |
| FR-87 | API and screens (v1.2; v1.2.1: step-up, idempotent code, `removal-started`; v1.2.2: step-up on the toggle, code removal end state, `REMOVAL_PROTECTION_DEFAULT`) | OK-163a, OK-163b, OK-164 | — |

**Check:** all 37 FRs with an E1 cell other than "—" (plus the carried FR-9) have at least one primary story. **No FR is unmapped.** FRs traced by E1 stories as supporting only (delivered in another epic): FR-7b (OK-163a); FR-28 (OK-122, OK-163b); FR-38 (OK-155, OK-156, OK-133, OK-163b); FR-43b (OK-116a, OK-116b); FR-46 (OK-136, OK-137); FR-51 (OK-159); FR-57 (OK-156); FR-81 (OK-133, OK-147); FR-82 (OK-156, OK-129, OK-133, OK-147).

**Every FR in the PRD has an epic** (§2): E1 as above; E2: FR-1, FR-7, FR-35b, FR-38, FR-53–FR-57, FR-54b, FR-55b, FR-55c, FR-81–FR-83; E3: FR-9–FR-12, FR-14 (agent side, OK-314), FR-15, FR-16, FR-16b, FR-17b, FR-20, FR-39, FR-40, FR-41, FR-49, FR-50, FR-51, FR-51b, FR-79 (methods), FR-80; E5: FR-19, FR-58–FR-64; E6: FR-65–FR-67; E7: FR-40, FR-41, FR-49, FR-50, FR-80 at GA; E8: FR-68–FR-73; E9: FR-75, FR-76, FR-84–FR-86; E10: FR-74 (OK-901, moved v1.2.8). FR-52 is retired.

### 7.2 Epic 1 NFR → stories (generated)

| NFR | Stories | E1 test that can fail |
|---|---|---|
| NFR-1 | OK-102, OK-104, OK-116a | NFR-1 deny-list test; forbidden-field test on every device endpoint (OK-116a) |
| NFR-2 | OK-105a, OK-105b, OK-116b, OK-119, OK-138, OK-152 | 0 teen detail rows at ingestion (OK-116b), DB trigger (OK-105b), DOM sweep (OK-150a), weekly query (OK-152) |
| NFR-3 | OK-161, OK-132, OK-144a, OK-148 | retention per table at N±1 (OK-148); keep-list survives erasure (OK-161) |
| NFR-4 | OK-107, OK-159, OK-151 | every-family-email privacy test (OK-159); log scrubbing (OK-151) |
| NFR-5 | OK-149, OK-150a | **third-party egress test on every route and web dependency allow-list (OK-150a)** |
| NFR-6 | OK-101a, OK-101b, OK-102, OK-103, OK-155 | isolation per endpoint (OK-101a), definer allow-list (OK-101b), lint (OK-103), public writers (OK-155) |
| NFR-7 | OK-111, OK-157, OK-113, OK-115a, OK-115b | signature, replay and rotation tests (OK-111, OK-115a) |
| NFR-8 | OK-102 | auth rate limit and cookie flags (OK-102 AC7) |
| NFR-9 | OK-108, OK-109a, OK-112, OK-123, OK-132, OK-140, OK-142a, OK-142b, OK-144a, OK-158, OK-163a | audit rows per action (OK-108, OK-109a, OK-112, OK-123, OK-140, OK-142a, OK-144a, OK-158) |
| NFR-10 | OK-120, OK-153 | query-count assertion (OK-120); p95 at 10k (OK-153) |
| NFR-11 | OK-156, OK-113, OK-115b, OK-122, OK-123, OK-160, OK-125, OK-126, OK-153 | propagation ≤ 60 s in the slice check (OK-126); 50-run harness (OK-153) |
| NFR-14 | OK-115b, OK-121, OK-149 | offline Today (OK-149) |
| NFR-15 | OK-109b, OK-114, OK-121, OK-124, OK-131, OK-135, OK-137, OK-141, OK-144b, OK-158, OK-145, OK-149, OK-150a | axe 0 serious/critical per route (OK-150a) |
| NFR-16 | OK-107, OK-159, OK-109b, OK-157, OK-114, OK-121, OK-124, OK-127, OK-128, OK-129, OK-131, OK-135, OK-137, OK-141, OK-144b, OK-158, OK-145, OK-149, OK-150a | catalogue parity and `fr-CA` fallback check (OK-150a, shared DoD 4) |
| NFR-17 | OK-108, OK-161, OK-146 | consent gate on every [VPC] route (OK-108) |
| NFR-18 | OK-140, OK-154 | **privacy-by-default contract test (OK-140 AC5)**; FR-9 gate (OK-154) |
| NFR-21 | OK-109b, OK-114, OK-121, OK-124, OK-134, OK-149, OK-162 | ≥ 44 px bounding-box assertion (shared DoD 5); 1024 px sidebar (OK-162 AC7) |
| NFR-22 | OK-162, OK-164, OK-114, OK-121, OK-124, OK-131, OK-135, OK-137, OK-141, OK-158, OK-145, OK-150a, OK-150b | board checklists and screenshots (OK-150b) |
| NFR-23 | OK-105b, OK-151 | API and Postgres log grep (OK-151) |
| NFR-24 | OK-118, OK-126, OK-150a | required jobs on `main` (OK-118, OK-126, OK-150a) |
| NFR-25 | OK-103, OK-104, OK-118 | schema compatibility check (OK-118); lint (OK-103) |
| NFR-26 | OK-139 | `data_access_log` writer (OK-139); scoping principal (OK-401, E4) |

### 7.3 ADR → stories (generated)

| ADR | Stories |
|---|---|
| 0001 Keep the Track stack | OK-102 |
| 0002 Parent PWA first | OK-149 |
| 0003 Native child apps, contract tests incl. Rust | OK-157, OK-115a, OK-117, OK-118, OK-125 |
| 0004 Verifiable parental consent | OK-108, OK-109a, OK-146, OK-163a |
| 0005 DNS filtering resolver | OK-128 (E4 OK-405) |
| 0006 Server-side visibility | OK-104, OK-105a, OK-105b, OK-116b, OK-120, OK-129, OK-130, OK-133, OK-134, OK-136, OK-138, OK-139, OK-142a, OK-142b, OK-152 |
| 0007 Activity aggregates and retention | OK-116a, OK-136, OK-148 |
| 0008 Signed rules delivery | OK-111, OK-157, OK-112, OK-113, OK-115a, OK-115b, OK-118, OK-123, OK-142b, OK-144a, OK-163a |
| 0009 Data-only push, email without child data | OK-107, OK-159, OK-122, OK-134 |
| 0010 Location entitlement | E6 (OK-606) |
| 0011 Category map | OK-116a, OK-128, OK-133 |
| 0012 Protected resources | OK-106, OK-105b, OK-116b |
| 0013 Family identity and tenancy | OK-101a, OK-103, OK-104, OK-161, OK-110a, OK-144a, OK-110b |
| 0014 Fail-closed tenancy and route audiences | OK-101a, OK-101b, OK-102, OK-103, OK-155, OK-109a; OK-401 (E4) |
| 0015 Security monitoring and incident response | OK-401 (E4); breach metrics feed from OK-151 |
| 0016 Removal protection (rev 4) | OK-163a, OK-163b (E2 OK-220, OK-221; E5 OK-511; E8 OK-807) |
| 0017 Apple HIG design system (rev 1) | OK-162 |

**Reverse check (script):** all 74 full E1 stories list at least one FR, NFR or ADR; none is untraced. Dependencies are acyclic, every dependency exists, and no story is scheduled before a story it depends on (§8).

---

## 8. Sprint plan (Epic 1), v1.2.2

**Committed Epic-1 points: 287** across 74 stories (all Must; 31 deliver safeguards, 116 points; recomputed from the §3.4 index in v1.2.2, where OK-163 (5) became OK-163a (3) + OK-163b (2)). Stretch (OK-171 – OK-182, Should) is 35 points more. **Planned at 24–26 points per 2-week sprint** until velocity is measured (S2-16): **12 sprints** (about 24 weeks; 287 points don't fit in 11 sprints of at most 26). Re-plan after sprint 3 with the measured velocity. **v1.2.1:** OK-162 joins sprint 4 right after OK-149 (OK-150a moves to sprint 5, still with the first screens); OK-163 and OK-164 are in sprint 11, after all their dependencies (OK-139 in sprint 9; OK-145 in sprint 10); exit hardening moves to sprint 12. **v1.2.2:** OK-163a (3) joins sprint 7, Batch 2, after OK-111 (sprint 4) and its other dependencies; OK-127 (3; nothing depends on it) moves from sprint 7 to sprint 11 to keep sprint 7 at 24; OK-163b (2) and OK-164 stay in sprint 11. Every sprint total is unchanged.

| Sprint | Theme | Stories | Pts | Demo exit (shown on CI or in the app) |
|---|---|---|---|---|
| 1 | Foundations A: tenancy, schema, consent, email | OK-101a, OK-101b, OK-103, OK-104, OK-107, OK-108, OK-154 (done) | 25 | Isolation suite, migration lint, consent gate and notification-email privacy test green |
| 2 | Foundations B: visibility, protected list, all-email guard, rules and usage contracts | OK-105a, OK-106, OK-105b, OK-159, OK-112, OK-116a | 24 | Type-level tier test; triggers refuse teen detail and protected rows; every-family-email test; rules 409 on stale save |
| 3 | Rules to the device channel; usage in; Today API (**Batch 1 exit**) | OK-113, OK-115a, OK-116b, OK-119, OK-120, OK-102 | 26 | The Batch 1 exit test (§10.4) runs as one CI job |
| 4 | Connect (server); app shell on the HIG tokens | OK-155, OK-109a, OK-111, OK-149, OK-162, OK-110a | 26 | Link → approve → enroll through the API; shell installable on the HIG tokens (OK-162 after OK-149, before any other Batch 2 screen) |
| 5 | Agent connects; heartbeat; quality harness; Rules screen; requests in | OK-156, OK-157, OK-150a, OK-109b, OK-114, OK-115b, OK-122 | 26 | The real agent links, enrolls, syncs and heartbeats; the harness runs on every route; Ana saves Saturday for Maya |
| 6 | Answer loop; Today screen; contract tests | OK-123, OK-160, OK-117, OK-118, OK-121, OK-124, OK-161 | 26 | Ana answers on Requests and the device read shows it; zod ↔ Rust and no-stealth checks required on `main` |
| 7 | **Slice-1 exit**; Rules start; Add a child API; removal protection API (Batch 2) | OK-125, OK-126, OK-163a, OK-128, OK-132, OK-140 | 24 | OK-126 green and required on `main`; removal-protection contract tests (a bare 401 leaves protection on; release rows (a)–(e) on trusted time; step-up on approvals, codes and the toggle) |
| 8 | Rules complete; a child's day; alerts and bell | OK-129, OK-130, OK-133, OK-131, OK-134, OK-136 | 26 | ChildDay E2E (under-13 and teen); facts parity |
| 9 | Requests and alerts screen; Activity; parity; downgrade API; seed v2 | OK-135, OK-137, OK-138, OK-139, OK-142a, OK-147 | 26 | Activity and TeenActivity E2E; parent = device DTO parity |
| 10 | Add a child screen; downgrade notice; erasure; child settings; Connect devices | OK-141, OK-142b, OK-143, OK-144a, OK-158, OK-145 | 25 | AddChild, child-settings and ConnectDevices E2E; erasure keeps the keep-list |
| 11 | Removal protection (alert, request and screens, Batch 2b); bedtime and school routines; remove dialog; re-enrolment; consent states; retention | OK-163b, OK-164, OK-127, OK-144b, OK-110b, OK-146, OK-148, OK-152 | 22 | Attempt alert and `removal` request; Allow removal with step-up E2E; routines E2E; re-enrolment and consent-state E2E |
| 12 | Exit hardening | OK-150b, OK-151, OK-153 (+ stretch OK-175, 2) | 11 (+2) | E1 exit checks (§3.2 row X) |

**Notes**
- **Load and chains (S2-16).** No sprint exceeds 26. Chains are kept short: the heads of S4's chain (OK-155 → OK-109a → OK-111, 15 points) depend only on sprint-1 and sprint-2 work and start on day 1; no sprint has more than two Rust stories (≤ 10 points: S3 OK-115a; S5 OK-157, OK-115b; S6 OK-117; S7 OK-125), which spreads the one Rust-fluent engineer the plan names as a risk.
- **Order is checked by script:** no story is scheduled before a story it depends on, and the dependency graph has no cycle.
- **Order (v1.2.1):** re-checked after placing OK-162 – OK-164: no story is scheduled before a story it depends on. **v1.2.2:** re-checked after placing OK-163a in sprint 7 (its dependencies are in sprints 1–4) and OK-127 in sprint 11 (no story depends on it).
- **Slice 1 closes at the end of sprint 7** (OK-126 required on `main` from then on). Slice 1 grew by OK-156, OK-157 and OK-160 (10 points) and the plan is at 24–26, not 30.
- **Must share by points (PRD §9.1; S2-17; recomputed in v1.2.1).** With MoSCoW now on every E2 and E3 line (§6): R1 = E1 287 + E1 stretch 35 + E2 115 + E3 95 = **532 points**, of which safeguards are 137 (E1 116, E2 13, E3 8). Non-safeguard Musts are 287 (E1 171, E2 66, E3 50; OK-217 is R1.x and not counted). **Share with safeguards excluded from both sides (the PRD's method): 287 / 395 = 73 %**, above the 60 % ceiling; with safeguards only excluded from the numerator (Review 2's arithmetic): 287 / 532 = 54 %. Part of E1's non-safeguard Must load is NFR enablers that the PRD's FR count did not see (OK-103, OK-118, OK-126, OK-149, OK-150a/b, OK-151, OK-153, OK-161: 34 points); without them the share is still 253 / 361 = 70 %. **Deferred to the product owner (O-5)** with candidates, because it is a scope decision on PRD Must FRs, not a story-writing one; it does not touch Batch 1.
- **Beta-gate items outside E1** (must close before the first real family): OK-308 (FR-9), OK-305/OK-306 (VPC methods), OK-401 – OK-412 (incl. OK-404 Track trim, and the staging fire-drill of the OK-151/OK-152 alarms in OK-412), and the PRD §7.3 legal answers.

---

## 9. Open items for the product owner and the team

| # | Item | Handling (v1.1) | Owner | Status |
|---|---|---|---|---|
| O-1 | **Link-code TTL** (recheck RC-3). | **5 minutes** (architecture R2-8 wins; the v1 10-minute decision is reverted on the owner's instruction). OK-109a uses 5; PRD FR-18 and E13 patched to 5 min in v1.3.1; the architecture already said 5 (v1.1.1 records the confirmation). | Product owner | **Closed** |
| O-2 | **Teen never acknowledges a downgrade** (PRD recheck N-5). | Recorded as **assumption A-1 / PRD Q-18 (pending the owner)**: it applies 7 days after the notice reaches one of the teen's devices; never if never delivered. OK-143 is Ready on the assumption; PRD FR-4 and E14 state it. | Product owner | Open (assumption in force) |
| O-3 | **Removal and the immediate 401** (recheck RC-4). | PRD FR-14 and FR-20 acceptance hints patched in v1.3.1 to the signed `ended` → ack → 401 sequence (or 401 after 7 days). | Product owner | **Closed** |
| O-4 | **FR-9 gate wording** (PRD recheck N-4). | PRD v1.3.1: FR-9 "Gate" reads "before the first real family", matching §7.3 (OK-154 done). | Product owner | **Closed** |
| O-5 | **R1 Must share by points** (PRD §9.1, S2-17). | 73 % by the PRD's method (§8 notes; v1.2.1, was 71 %). To reach 60 %, about 50 points of non-safeguard Musts would move to Should (was 42). Candidates for the owner: OK-304 to Checkout only, with Portal and Stripe Tax later (−3 to −5); OK-210 private-window policy part (−2); OK-206 offline from 7 to 3 days (−2); OK-322 MFA recovery to Should (−3); OK-311 T−30 notice to Should (−2); OK-153 staging run moved to the beta gate (−2); OK-218 bounty as a beta-exit item outside R1 points (−3); and reclassifying the 34 points of NFR-enabler stories as enablers outside MoSCoW, like safeguards (the PRD would need to say so; alone it brings the share to 70 %). | Product owner | Open — decide before E2 planning; does not affect Batch 1 |
| O-6 | E4 split out of PRD E3. | Platform, security and compliance items are a separate epic E4 so trust operations (E3) stay product work. PRD §9.2 note: not yet patched (minor; with the next PRD revision). | Product owner | Open (minor) |
| O-7 | **Board annotations** (PRD wins): TeenActivity blocked line, `apps` field and the "Talk about it" link (waits for OK-182); Activity tabs "Websites \| Apps and social"; Requests +60 min and the Places alert (R2); Rules "word for word"; stretch controls on ChildDay; the bell, the Family tab and child settings (OK-158), and the `/connect` page are not on boards. **v1.2.1 (PRD v1.4.1), updated v1.2.2:** the Protection and CantRemove boards were fixed in commit `0c0ce23`: Protection says "A Mac admin can still remove it", and CantRemove on Android is now the in-app "Ask a parent to remove Openkin" screen (no guard sheet over Settings; no code entry on iOS). Still open: AllowRemoval needs the step-up prompt and the bottom confirm button; the CantRemove computer sheet should read "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it." (PRD v1.4.2, RC14-6); and the Protection board needs the macOS "managed" notice explanation (RC14-8). | Designer annotates before sprint 5 screen work; OK-150b checks it. | Designer | Open |
| O-8 | **Recheck minors RC-5 – RC-11** (S1-13). | RC-5 seven definer lookups (OK-101b; arch v1.1.1 §5.1); RC-6 owner and `search_path` (OK-101b); RC-7 keep-list (OK-161; arch v1.1.1 §4.3); RC-8 ADR-0008 text (OK-403 DoD); RC-9 push-reach and per-channel metrics (OK-151 AC4; arch v1.1.1 §9); RC-10 RAISE codes only (OK-105b AC3) and every family email (OK-159); RC-11 allow-list (OK-103) and FR-4 wording (PRD v1.3.1). RC-1 → OK-155; RC-2 → OK-401. | Eng lead | **Closed** in stories; ADR text edits ride with OK-101b, OK-155, OK-161, OK-401, OK-403 |
| O-9 | **Emails in the device notices** (S1-5). | **Names only.** PRD FR-1 and P1 step 4 patched in v1.3.1 to match architecture §5.3 and OK-113 AC2. An at-risk adult who needs to act uses the no-account misuse report (FR-9) shown on the same notice; no email address is displayed. OK-201 is written against "names only". | Product owner | **Closed** |

---

## 10. Batch 1 (Phase 4 scope)

### 10.1 What Batch 1 is

The server-side foundations and an **API-level vertical slice** — rules to the device channel, usage in, Today out — with **every safety-critical server rule** built, tested and required in CI. It starts from Review 2's recommendation (OK-101a, 103, 104, 105a, 106, 105b, 108, 112, 113, 115a, 116, 119, 120) and adjusts it to the post-split keys and to the four rules:

- **Kept:** all of Review 2's list, with OK-116 as **116a + 116b**.
- **Added:** **OK-101b** (definer allow-list and system-jobs registry) and **OK-102** (route audiences), which complete *fail-closed tenancy* (a family credential reaches only family routes; the only cross-family paths are listed and owned); **OK-107** and **OK-159**, which deliver *no child data in email* for every family email.
- **Not in Batch 1:** OK-154 (already done in PRD v1.3.1); OK-155, OK-109a/b, OK-111, OK-156, OK-157 (real link and enroll — Batch 2); every screen.
- **Device credentials** come from the test-only fixture `fixtures.enrollDevice(child, testKeySet)` (OK-101a AC6), which refuses to run in production. Real link and enroll replace it in Batch 2 without changing the Batch 1 tests.

**Size: 18 stories, 74 points** — sprints 1–3 of the plan (§8). Every story is server-side or Rust-core, testable with integration tests against a real Postgres (Testcontainers) and `cargo test`; none needs a screen, staging, E4 infrastructure or an open owner decision.

### 10.2 Stories and acceptance criteria in scope

All acceptance criteria of each story are in scope unless the row says otherwise; "AC" numbers refer to the story in §4.

| # | Story | Pts | Safety rule(s) | Acceptance criteria |
|---|---|---|---|---|
| 1 | OK-101a Fail-closed scope, roles, isolation harness, fixture factory | 5 | Fail-closed tenancy | AC1–AC6 (AC6 = `makeFamily`, `enrollDevice`) |
| 2 | OK-101b Definer allow-list and system-jobs registry | 3 | Fail-closed tenancy | AC1–AC5 (AC1 lists the seven lookups; OK-155's write functions and `rd_incident_scope` are added when those stories land) |
| 3 | OK-102 Route audiences, Track residue guard, auth controls | 5 | Fail-closed tenancy | AC1–AC7 |
| 4 | OK-103 Family-table migration lint | 3 | Fail-closed tenancy | AC1–AC4 (the `KEEP_LIST` exception ships as an empty list; OK-161 fills it) |
| 5 | OK-104 ISO jurisdictions, tier boundary, child CHECKs | 5 | Teen category-only (one boundary) | AC1–AC6 |
| 6 | OK-105a `tierAt`, typed DTO unions, shared builders | 5 | Teen category-only | AC1–AC4 (AC1's pending-downgrade case is tested with a stubbed pending row) |
| 7 | OK-106 Protected resources list and refusals | 3 | Crisis/health exclusion | AC1–AC4 (AC4: the DB refusal; the `/platform` editor is E4) |
| 8 | OK-105b DB triggers, RAISE codes only, export refusal | 3 | Teen category-only; crisis/health exclusion | AC1–AC5 |
| 9 | OK-107 Family notification emails without child data | 5 | No child data in email | AC1–AC6 |
| 10 | OK-159 No child data in any family email | 3 | No child data in email | AC1–AC6 |
| 11 | OK-108 Consent gate and seeded consent record | 3 | (gate for all device data) | AC1–AC7 |
| 12 | OK-112 Rules API | 5 | Crisis/health exclusion (AC5 refusal) | AC1–AC7 |
| 13 | OK-113 Signed `family-rules.v1` and sync | 5 | Crisis/health exclusion (`protected_domains` in the payload) | AC1–AC7 (`facts` holds budget facts only until OK-129) |
| 14 | OK-115a Rust verifier | 5 | — (integrity) | AC1–AC6 |
| 15 | OK-116a `usage.v1` contract | 5 | (never-collected fields, FR-6) | AC1–AC7 |
| 16 | OK-116b Teen category-only and protected drop at ingestion | 3 | Teen category-only; crisis/health exclusion | AC1–AC5 |
| 17 | OK-119 Seed v1 through ingestion | 3 | Teen category-only; crisis/health exclusion (end-of-seed assertions) | AC1–AC4 |
| 18 | OK-120 Today API, tier-shaped | 5 | Teen category-only | AC1–AC6 (AC5 with `last_seen_at` from the fixture; AC6 is the query-count proxy) |
| | **Total** | **74** | | |

### 10.3 The four safety-critical server rules in Batch 1

| Rule | Stories | Tests that must be green at the Batch 1 exit |
|---|---|---|
| **Teen category-only** | OK-104, OK-105a, OK-105b, OK-116b, OK-119, OK-120 | Boundary unit tests (`CA` 13, `CA-QC` 14, DST and December); type-level test that a category DTO cannot carry apps, sites, titles or browser; query-log assertion; trigger `teen_detail_forbidden`; 0 detail rows for Sam at ingestion, including back-dated days; Today JSON for Sam has no `top_apps` and no seeded app string |
| **Crisis and health exclusion** | OK-106, OK-105b, OK-112, OK-113, OK-116b, OK-119 | 422 `protected_resource` on a block-list save; trigger `protected_resource`; 0 rows for a help line, a sexual-health site and an LGBTQ+ youth site at ingestion; builder omits a protected row; protected domains in the signed payload; RAISE messages carry the code only |
| **Fail-closed tenancy** | OK-101a, OK-101b, OK-102, OK-103 | `NO_SCOPE` → 0 rows on every family table; `'*'` only for `rd_system`; per-endpoint isolation tests generated from the route table (404); pooled-connection reset; definer allow-list with owner and `search_path`; `SYSTEM_JOBS` two-family test; route × audience × org-kind table; migration lint |
| **No child data in email** | OK-107, OK-159 | Template-only notifications (CHECK, `email_refused`); sender refuses any family email not built by `familyEmail()`; the type has no free-text field; the deletion certificate uses `deletion_certificate` with no organisation name; every sendable registry key rendered EN/FR with the Moreno seed shows 0 child names, "Moreno", notes, domains, apps, titles, categories or ids in subject, body, HTML, headers and tags; registry-completeness test |

### 10.4 Batch 1 exit test (one CI job, required on `main`)

1. **Rules to the device channel:** a parent `PUT` of Maya's rules makes a held `sync` return the new revision within 2 s; the fetched signed document is verified by the Rust `rd-agent-core` test binary, and a one-byte change is rejected.
2. **Teen category-only at ingestion:** `usage.v1` posted for Sam with apps and sites stores 0 detail rows.
3. **Crisis/health exclusion:** visits to `kidshelpphone.ca` and the seeded sexual-health site for Maya store 0 rows; saving `kidshelpphone.ca` in a block list → 422.
4. **Today shaping:** `GET /v1/family/today` returns category cards for Sam and app cards for Maya.
5. **Consent gate:** any device call without consent returns 403.
6. **Isolation:** every endpoint called with another family's ids returns 404; a family device credential on a Track route returns 403 `not_available`.
7. **Email:** the every-family-email privacy test passes, including the deletion certificate.

### 10.5 Batch 2 (closes slice 1; for reference)

Server: OK-155, OK-109a, OK-110a, OK-111, OK-156, OK-122, OK-123, OK-160, OK-161, OK-163a (v1.2.2: the removal protection API without the alert and the request). Agent: OK-157, OK-115b, OK-117, OK-125. Contracts and checks: OK-118, OK-150a. Screens: OK-149, then **OK-162** (v1.2: the HIG tokens, before any other Batch 2 screen; it depends on the shell), then OK-109b, OK-114, OK-121, OK-124. Slice exit: OK-126. (Sprints 4–7, less the 2a/2b/2e items scheduled there.)

**Batch 2b (v1.2.1; v1.2.2)** follows Batch 2: slice 2g's remaining removal-protection stories (the alert and request part split from OK-163, and the screens), in sprint 11 after their dependencies. Its stories are listed in §3.2 ("Implementation batches") and §8, not here, so that the traceability script, which reads this section as Batch 2, doesn't count them as Batch 2.

---

## Appendix A — Review resolution

### Review 1 (completeness and traceability)

| ID | Sev | Resolution |
|---|---|---|
| S1-1 | Critical | **Fixed.** New **OK-159** (SG, Batch 1): one registry of every family email, a sender-level refusal, a parameter type with no free text, the deletion certificate routed through `deletion_certificate` with no organisation name, and a privacy test over every sendable template (family name counts as child-linked). OK-144a issues no email (certificate via OK-319 through the registry). Architecture §5.6 patched (v1.1.1). |
| S1-2 | Major | **Fixed.** New **OK-161** (keep-list tables have no FK to `child_profiles` or `devices`; insert-time same-org trigger); OK-103 AC1 exception; OK-144a AC2 asserts survival; OK-148 AC5. Architecture §3.3 and §4.3 patched (v1.1.1). |
| S1-3 | Major | **Fixed.** New **OK-158** Family tab and child settings: children list, edit with `child.edited`, who looked (FR-47 display), preview what the child sees (FR-2), pending-downgrade banner, Remove (OK-144b). |
| S1-4 | Major | **Fixed.** OK-118 AC6 no-stealth schema test; FR-1 primary = OK-118 in §7.1. |
| S1-5 | Major | **Fixed.** Decision O-9: names only. PRD FR-1 and P1 step 4 patched (v1.3.1). |
| S1-6 | Major | **Fixed.** PRD **v1.3.1** issued (FR-1, FR-4/E14 with Q-18, FR-9 gate, FR-14, FR-18/E13 at 5 min, FR-20); architecture **v1.1.1** issued. TTL is 5 min (owner instruction; R2-8 wins), so no architecture TTL change was needed. |
| S1-7 | Major | **Fixed.** OK-150a AC4: third-party egress test on every route and a web dependency allow-list; §7.2 NFR-5 row names it. |
| S1-8 | Major | **Fixed.** OK-140 AC5 privacy-by-default contract test; §7.2 NFR-18 row. |
| S1-9 | Minor | **Fixed.** OK-102 AC7 (auth rate limit, cookie flags, CSRF). |
| S1-10 | Minor | **Fixed.** FR-7 → OK-129 AC4 disclosure fact; FR-70 → OK-116a AC6; FR-8 → OK-148 primary. |
| S1-11 | Minor | **Fixed.** OK-401 AC2: `'*'` stays `rd_system`-only; the scoping query is a definer function owned by `rd_system`, executable only by `rd_incident`. |
| S1-12 | Minor | **Fixed.** Revocation table in OK-111 notes, referenced by OK-110b, OK-144a, OK-308, OK-314. |
| S1-13 | Minor | **Fixed.** RC-9 metrics in OK-151 AC4; RAISE codes only in OK-105b AC3; `tableCsv` refusal in OK-105b AC5; RC-8 in OK-403's DoD; O-8 lists RC-5 – RC-11. |
| S1-14 | Minor | **Fixed.** OK-106 AC1 seeds sexual-health and LGBTQ+ youth sites; OK-116b AC3 and OK-119 use them; OK-122 AC5 refuses a protected target. |
| S1-15 | Minor | **Fixed.** `consent.recorded` (OK-108 AC6), `child.edited` (OK-142a AC5, OK-158 AC2), `child.removed` before erasure (OK-144a AC1). |
| S1-16 | Minor | **Fixed.** OK-152 AC2 registers `privacy.weekly_check`; OK-148 AC3 registers `retention.run`. |
| S1-17 | Minor | **Fixed.** §7 is generated from the "Traces to" lines by script; the epic table's NFR cell matches §7.2. |

### Review 2 (testability and estimability)

| ID | Sev | Resolution |
|---|---|---|
| S2-1 | Critical | **Fixed.** OK-105a → OK-106 → OK-105b; OK-106 no longer depends on OK-105. |
| S2-2 | Critical | **Fixed.** OK-140 AC5 removed; the tombstone rule is at link approval (OK-110b AC2). |
| S2-3 | Critical | **Fixed.** OK-110a (slice 1, 3) and OK-110b (slice 2e, 3, after OK-133, OK-142a, OK-144a). |
| S2-4 | Critical | **Fixed.** New **OK-156** heartbeat API; OK-115b, OK-118, OK-126, OK-133, OK-142b, OK-145, OK-151 depend on it; OK-120 reads `last_seen_at` (fixture in Batch 1). |
| S2-5 | Critical | **Fixed.** New **OK-157** Rust agent link and enroll; OK-115b, OK-118, OK-126 depend on it. |
| S2-6 | Critical | **Fixed.** New **OK-160** (2 pts) device read of its own requests, ahead of OK-125; kept separate rather than +1 on OK-123 so every story stays on the Fibonacci scale. |
| S2-7 | Major | **Fixed.** OK-101, 105, 109, 115, 116, 142 split into stories of ≤ 5 points. |
| S2-8 | Major | **Fixed.** OK-144a (server only; `erasure_ledger` row with `certificate_id`) and OK-144b (dialog); the agent half moves to OK-314 (re-estimated 3 → 5); certificate issuance stays OK-319. |
| S2-9 | Major | **Fixed.** OK-143 is Ready on assumption A-1 (PRD Q-18, pending the owner); its v1 AC4 moves to E2 OK-203. |
| S2-10 | Major | **Fixed.** OK-126, OK-151 and OK-153 re-estimated 3 → 5. |
| S2-11 | Major | **Fixed.** OK-152 AC3 and OK-151 AC4 are CI-testable (Testcontainers, Terraform plan); the staging fire-drill is a beta-gate check in OK-412; OK-153 declares staging. |
| S2-12 | Major | **Fixed.** OK-149 AC7 renders a header slot (bell in OK-134); OK-109a AC3/AC5 assert the `notifications` row and the 403 key, not UI. |
| S2-13 | Major | **Fixed.** `fixtures.enrollDevice` in OK-101a AC6; OK-113, OK-116a, OK-119 use it; Batch 1 needs no real enrollment. |
| S2-14 | Major | **Fixed.** OK-139 AC3 (10 reads/min for 5 min → one row), OK-145 AC4 (focus refetch, 5-s poll), OK-121 AC6 (`visibilitychange` → one request); the tips page is **deferred** to stretch OK-182 and the link is absent in E1 (rationale: static content, not in the brief's seven screens). |
| S2-15 | Major | **Fixed.** OK-150a (harness on every route, sprint 4) and OK-150b (board checklists, exit). |
| S2-16 | Major | **Fixed.** Plan at 24–26 per sprint, 11 sprints, demo exits per sprint, short chains, ≤ 2 Rust stories per sprint. |
| S2-17 | Major | **Partly fixed, rest deferred.** MoSCoW and SG on every E2/E3 line; the share is computed (§8: 71 % by the PRD's method). The cut is a scope decision on PRD Must FRs and is **deferred to the product owner (O-5)** with candidates; it does not affect Batch 1 or E1 order. |
| S2-18 | Major | **Fixed.** Shared DoD item 4: `fr-CA` run with 0 fallbacks and formatter assertions; Rust `fr` ≠ `en` test for agent strings. |
| S2-19 | Minor | **Fixed.** Shared DoD item 5: keyboard-only test and ≥ 44 px bounding-box assertion per screen. |
| S2-20 | Major | **Fixed.** Shared DoD item 8 (edit-form errors) plus OK-117 AC5, OK-115a AC3 (rotation), OK-130 AC6 (date), OK-135 AC8, OK-124 AC7, OK-125 AC6, OK-141 (DoD 8). |
| S2-21 | Minor | **Fixed.** OK-120 AC6, OK-122 AC7, OK-123 AC7 keep a functional proxy and defer the p95 to OK-153/OK-126. |
| S2-22 | Minor | **Fixed.** OK-122 AC4 "set by fixture until OK-175". |
| S2-23 | Minor | **Fixed.** OK-132 AC3 adds change items; OK-142b AC3 asserts them. |
| S2-24 | Minor | **Fixed.** Durations "1 h 30" (shared DoD 4, OK-114 AC1); Activity tabs "Websites \| Apps and social" (OK-137 AC1, board annotated). |
| S2-25 | Minor | **Fixed.** Counts recomputed: 29 safeguard stories, 111 points. |
| S2-26 | Minor | **Fixed.** `makeFamily()` in OK-101a AC6. |

### Other instructions in this revision

| Item | Resolution |
|---|---|
| Link-code expiry | Reverted to **5 minutes** (R2-8 wins over the earlier 10-minute instruction). OK-109a AC1/AC6; PRD FR-18 and E13 v1.3.1; §9 O-1. |
| Q-18 | Recorded as assumption A-1 pending the owner (OK-143; PRD Q-18 and FR-4/E14 v1.3.1). |
| RC-7 | OK-161 and the architecture v1.1.1 patch note (§3.3, §4.3). |
| Batch 1 | §10: 18 stories, 74 points, with the four safety-critical server rules. |

---

## Change log

| Version | Date | Change |
|---|---|---|
| v1.2.9 | 2026-11-24 | E10 from research round 2 (`docs/research/kids-digital-threats.md` §5): **OK-1013** approve new apps (M, 8), **OK-1014** social-media time allowance (M, 5), **OK-1015** starting rules by age (M, 3), **OK-1016** block by age rating (S, 5), **OK-1017** games and purchases checklist (S, 2), **OK-1018** helper adult (C, 8), **OK-1019** family media agreement (C, 3); OK-901 gains the offline queue (G9), OK-1012 the age-range line (G10). G7 earned time is Won't (FR-33 covers it). E10 now 97 points; FRs still to be added to the PRD. |
| v1.2.8 | 2026-11-24 | New backlog epic **E10** (OK-1001 – OK-1012 plus OK-901 moved from E9 as Must, 63 points; OK-1011/OK-1012 calls-only to parent numbers during block hours) from `docs/research/kids-digital-threats.md`: social and AI-companion categories, short-video blocking, strict mode, new-app and late-night alerts, VPN/extension reporting, platform-controls checklist, help-line card, Android Shorts/Reels blocking. FRs to be added to the PRD before full stories. |
| v1.2.7 | 2026-11-03 | Code counsel Batch 2 (`04-code-counsel-batch2.md`): CCb-1 to CCb-3 fixed in Batch 2; the next-story items CCb-4 to CCb-19 recorded as short notes under OK-133, OK-134, OK-135, OK-139, OK-140, OK-147, OK-149, OK-151, OK-153, OK-158, OK-163b, and in §6 under OK-126b, OK-202, OK-204, OK-206, OK-207, OK-220, OK-221, OK-407. No points changed. |
| v1.2.6 | 2026-11-03 | Batch 2 code review fixes (`04-code-review1-batch2.md` CR1b-2, `04-code-review2-batch2.md` CR2b-6): new backlog story **OK-126b** (E2/E4 hardening, 5 points), "Nightly Windows/macOS slice run with the OS keyring against a hosted test API"; OK-126 AC1's nightly half and AC5 point to it; OK-111 records the desktop device-key deviation (owners OK-220, OK-221). |
| v1.2.5 | 2026-11-02 | Code counsel v1.2 fixes (`04-code-counsel-v1.2.md` CC-1 – CC-5) and the slice 2g UAT findings: notes on OK-163a (the database clock, the default at enrolment only with its audit row, the ±1-step window, the consent revision bump, the protection-specific 403) and OK-164 (the effective state and the waiting line, the Android parity line, Rules selected on Removal protection); CC-6 – CC-13 recorded under OK-163b, OK-111, OK-207, OK-220, OK-221, OK-511, OK-164 (follow-up) and OK-151 (metrics). No points changed. |
| v1.2.4 | 2026-11-02 | PRD v1.4.3, architecture v1.2.4 and ADR-0016 rev 4 (owner decisions of 2026-11-02 after PRD v1.4.2: "Android should have parity, parent can control the removal and only under age less 18 kids should be subjected to avoid lawyer part."): **OK-511 rewritten for Android parity** (device admin plus the FR-59 removal guard with its narrow, recorded no-text exception; ACs: Play pre-review first, the OEM lab on Pixel, Samsung and Xiaomi, a fake-tree unit test, a code-review item "no text other than Openkin's label is read", release tests), 8 → 13 points; **OK-220, OK-221 and OK-511 no longer gated on LQ-10** (now a non-blocking advisory), E2 and E5 rows and the batch note updated; **OK-163a AC2:** `REMOVAL_PROTECTION_DEFAULT` defaults to `on` (column default `'off'` a safe fallback), DoD updated; OK-503 notes the exception; ADR-0016 rev 4. |
| v1.2.2 | 2026-11-02 | After the PRD v1.4 recheck (`01-prd-v1.4-recheck.md`, pass with conditions; RC14-1 – RC14-10) with PRD v1.4.2, architecture v1.2.2 and ADR-0016 rev 3: **OK-163 split** into OK-163a (3 points, Batch 2, sprint 7: migration 051, not 045; `REMOVAL_PROTECTION_DEFAULT`; signed fields; the release logic in the shared verifier, incl. row (e) and trusted time; approval, code and toggle routes with step-up; `removal-started` incl. `via:'code'`; stored `removal_attempt` events) and OK-163b (2 points, Batch 2b, sprint 11: the case (d) alert, the `removal` request kind, the informational silence alert); OK-127 moves from sprint 7 to sprint 11; OK-129 AC4 (effective protection state, the new standard-account line); OK-164 (deps, step-up on the toggle); OK-111 revocation table; backlog OK-220 (macOS profile lab AC), OK-221, OK-307, OK-511, OK-807 (no `revokeAuthorization` on a lapse); §3.2, §3.4, §7.1 – §7.3, §8, §9 O-7, §10.5. **74 stories, 287 points (31 SG, 116)**; sprint totals, E2/E3 totals and the Must share unchanged. |
| v1.2.1 | 2026-11-02 | After the PRD v1.4 gate review (`01-prd-v1.4-review.md`; decisions in `01-prd-v1.4-resolutions.md`): OK-163 ACs rewritten (release states incl. `released` on misuse suspension only, `protection_until`, `removal-started`, step-up, idempotent code with per-view audit and co-parent notice, case (d) counting, `removal` request exemption); OK-164 (step-up prompt, no code on iOS); OK-162 AC6 (email templates), AC7 (≥ 1024 px sidebar), AC8 (dark-mode ink text); OK-129 AC4 (protection line per device state); OK-149 AC6 (HIG tokens); OK-111 revocation table, OK-220, OK-221, OK-307, OK-308, OK-511, OK-807 (LQ-10 gate, Android without text reading, release tests); E1 epic row no longer lists FR-7, FR-87 or NFR-22 under Stretch; §3.2 row 2g; §7 traces and ADR rows 0016–0017; E2 total 115; plan 287 points, 12 sprints, OK-162 in sprint 4, OK-163 and OK-164 in sprint 11 (Batch 2b); Must share 73 % (O-5). 73 stories, 287 points (30 SG, 116). |
| v1.2 | 2026-11-02 | PRD v1.4 (removal protection, Apple HIG): slice 2g with OK-162 – OK-164; backlog OK-220, OK-221, OK-511; OK-807 updated. |
| v1.1 | 2026-11-02 | After Review 1 and Review 2: cycles removed (OK-105a/106/105b; OK-140 AC5); forward dependencies fixed (OK-110a/b; OK-160); new OK-156 heartbeat API, OK-157 agent link/enroll, OK-158 child settings, OK-159 every-family-email privacy, OK-160 device requests read, OK-161 keep-list (RC-7); six 8-point stories and OK-110/144/150 split; OK-126/151/153 re-estimated to 5; link-code TTL reverted to 5 min; FR-1 names only; Q-18 assumption; FR-1, NFR-5, NFR-8, NFR-18 tests; shared DoD items for FR, accessibility and edit errors; MoSCoW on E2/E3; traceability regenerated; 11-sprint plan at 24–26; Batch 1 defined (§10); Appendix A. PRD v1.3.1 and architecture v1.1.1 issued alongside. 70 stories, 274 points. |
| v1 | 2026-11-02 | First draft: 9 epics for the whole product; 55 full Epic-1 stories (244 points) in thin-first order; 11 stretch items; one-line backlogs for E2–E9; full enabling story OK-401 in E4; traceability FR/NFR/ADR; sprint plan. Includes the architecture recheck Majors RC-1 (OK-155), RC-2 (OK-401), RC-3 (10-min TTL in OK-109) and RC-4 (signed `ended` then 401 in OK-144, OK-314), and the PRD recheck carry-overs N-4 (OK-154) and N-5 (OK-143). |


## Batch 2b gate follow-ups (recorded 2026-11-07)

From the Batch 2b code counsel (`04-code-counsel-batch2b.md`); each is a story for a later batch, not part of Batch 2b's Done.

| ID | Story | From | Release |
|---|---|---|---|
| OK-165 | The server renders the child's transparency text (parent preview, device, child rules page); clients only display it. | CCc-9 | before E2 |
| OK-166 | The `removal` request: cool-down after Not now, one coalesced email per device per day, answer from Requests. | CCc-11 | E2 |
| OK-167 | Ops: failure alarms for `family.device_reenrolled` and `family.device_move_held`; migration convention for widening CHECK enums. | CCc-10, CCc-17 | E4 |
| OK-168 | ADR: device identity on attested keys and declared capabilities for mobile. | CCc-14 | before R2 |
| Beta gate | Tamper cases (a) and (d) need their producers (OK-207 silence sweep; OK-220/221 attempt events) before the beta. | CCc-12 | beta exit |
| OK-153 staging | 10k families with the jobs, the bell and the device mirror reads; the heartbeat's per-beat work. | CCc-13, CCc-18 | staging |
