# Openkin: SDLC run package

**Run:** complete-sdlc, Phases 0–7 · **Date:** 2026-11-02 · **Branch:** `sdlc/parent-web` · **Source of truth:** [brief.md](brief.md)

**Scope.** Phases 0–3 specify the whole product: the parent web app (PWA), the child computer app, Android and iOS. Phases 4–6 build and test **Epic 1, the parent web app and the API it needs**. Phase 4 delivered **Batch 1**: 18 stories and 74 of Epic 1's 274 points. These are the server-side foundations and an API-level vertical slice, with every safety-critical server rule built and tested. The Epic-1 screens are Batch 2 and later.

**Current versions:**
- PRD **v1.3.1**;
- architecture **v1.1.1**, with ADR-0001 to ADR-0015 (ADR-0004 and ADR-0008 are at v1.2);
- stories **v1.1**;
- UAT checklist and scripts **v1.0**;
- traceability **v1.0**.

---

## 1. The run at a glance

| Phase | What it produced | Review gates (findings raised → resolution) | Version out |
|---|---|---|---|
| **0. Brief** | [00-brief-summary.md](00-brief-summary.md): restatement, users, 5 goals, NFRs, what exists, 12 assumptions (A-1 to A-12) and 13 open questions (Q-1 to Q-13) | none | — |
| **1. PRD** | [01-prd.md](01-prd.md): goals G-1 to G-6, journeys, 99 FR IDs (FR-1 to FR-86 plus the b/c splits; FR-52 is retired), with safeguards (SG) kept outside MoSCoW, 26 NFRs, legal questions LQ-1 to LQ-9, metrics, releases R1–R3, epics E1–E3 | **Review 1:** 30 findings (3 Critical, 19 Major, 8 Minor). **Review 2:** 20 (3 Critical, 10 Major, 7 Minor). **Counsel:** 12 recommendations (REC-1 to REC-12). **Recheck:** passed, and raised N-1 to N-5. All 62 findings are resolved in Appendix A. 4 are partly deferred with a reason: R1-10 (FR-63 waits for LQ-2), REC-10 (two households → FR-86), REC-11 (→ FR-85) and REC-12 (B2B2C). N-1 to N-5 are closed in v1.2 and v1.3.1. | v1 → v1.1 → v1.2 → v1.3 → **v1.3.1** |
| **2. Architecture** | [02-architecture.md](02-architecture.md) (C4, data model, interfaces, flows, deployment, STRIDE, observability) and 15 ADRs in [02-adrs/](02-adrs/) | **Review 1:** 27 (2 Critical, 14 Major, 11 Minor). **Review 2:** 26 (4 Critical, 16 Major, 6 Minor). **Counsel:** 8 (REC-1 to REC-5 incorporated; REC-6, REC-7 and REC-8 deferred to §13.4 with triggers). **Recheck:** passed. All 6 Criticals have a mechanism, and the 11 conditions (RC-1 to RC-11) are closed in the stories (O-8). All findings are resolved in Appendix A (61 rows; 8 carry a deferral, e.g. R2-21 envelope encryption for notes and titles). | v1 → v1.1 → **v1.1.1** (and PRD v1.3) |
| **3. Stories** | [03-stories.md](03-stories.md): 9 epics, 70 Epic-1 stories (274 points, 29 of them safeguards), 12 stretch stories, one-line backlogs for E2–E9, a sprint plan (11 sprints) and Batch 1 (§10) | **Review 1:** 17 (1 Critical, 7 Major, 9 Minor). **Review 2:** 26 (6 Critical, 14 Major, 6 Minor). All 44 rows are resolved in Appendix A. S2-17 (the R1 Must share) is deferred to the owner as **O-5**. S2-14 and S2-21 are partly deferred to named stories. | v1 → **v1.1** (and PRD v1.3.1, architecture v1.1.1) |
| **4. Implementation (Batch 1)** | The code, with strict TDD (red runs recorded): 18 stories, migrations 031 to 050, the CI job `batch1-exit`, and [04-implementation-notes.md](04-implementation-notes.md) | **Code review 1:** 17 (1 Critical, 3 Major, 13 Minor), all fixed (CR1-13 is a process change). **Code review 2:** 18 (0 Critical, 2 High, 8 Medium, 8 Low). 11 are fixed, 4 fixed in part (CR2-6, CR2-8, CR2-10, CR2-13) and 3 deferred (CR2-14, CR2-16, CR2-18). **Code counsel:** F1 to F7 "fix now" are fixed (with named parts deferred). L1 to L11 "later" are deferred to named stories, and L12 is resolved. | — |
| **5. Functional tests** | [05-functional-tests.md](05-functional-tests.md): Playwright suite `tests/e2e` (desktop Chromium, iPhone 14 and Pixel 7 emulation) and the native plan [tests/native/README.md](../tests/native/README.md) | **Result:** 28 tests per project: 15 pass, 0 fail and 13 fixme (Batch 2 screens), green twice in a row. Bugs BUG-1 to BUG-3 were found in pre-SDLC screens, and are fixed. | — |
| **6. UAT** | [06-uat-checklist.md](06-uat-checklist.md) (roles, environments, entry and exit criteria, sign-off) and [06-uat-scripts.md](06-uat-scripts.md) (UAT-01 to UAT-30) | **Dry-run:** UAT-01 to UAT-20 (Batch 1) all ran. 19 pass, and UAT-04 failed at step 5 (DEF-UAT-01, Major; fixed since, re-run step 5). Findings F-2 to F-8 came out of the dry-run. UAT-21 to UAT-30 wait for Batch 2. | v1.0 |
| **7. Final package** | This README, [07-traceability.md](07-traceability.md) and its generator [scripts/gen-traceability.py](scripts/gen-traceability.py) | **Traceability:** 37 Epic-1 FRs. 6 are built and tested, 6 partly built, 6 planned for Batch 2, 17 later, 1 regression and 1 docs-only. 1 flag: FR-3 is tested, but no test carries its ID. | v1.0 |

**Totals across the gates:**
- 220 findings and recommendations from 11 reviews and counsels;
- 16 recheck conditions (N-1 to N-5, RC-1 to RC-11);
- 3 e2e bugs;
- 8 UAT dry-run findings. **No Critical is open.** Every deferral names a story, an owner or a decision date (§4).

## 2. Reading order

| # | Read | For |
|---|---|---|
| 1 | [brief.md](brief.md) | The owner's decisions and the scope of this run |
| 2 | [00-brief-summary.md](00-brief-summary.md) | Assumptions A-1 to A-12, questions Q-1 to Q-13, and what the code had before this run |
| 3 | [01-prd.md](01-prd.md): §1–§2, §5.1 (safeguards), §5.9 (visibility matrix), §9 (release scope), §10 (risks, Q-14 to Q-18) | What and why |
| 4 | [02-architecture.md](02-architecture.md): §1–§5, §8, §13.2 (Epic-1 order), then the ADRs in [02-adrs/](02-adrs/) (start with 0006, 0008, 0013 and 0014) | How |
| 5 | [03-stories.md](03-stories.md): §2–§3 (epics, index), §7 (traceability), §8 (sprints), §9 (open items O-1 to O-9), §10 (Batch 1 and Batch 2) | Build plan and acceptance criteria |
| 6 | [04-implementation-notes.md](04-implementation-notes.md): the summaries, "What Batch 2 must know", and the review resolution table | What was built, deviations, ops actions |
| 7 | [05-functional-tests.md](05-functional-tests.md), [tests/native/README.md](../tests/native/README.md) | E2E coverage, bugs, the native test plan |
| 8 | [06-uat-checklist.md](06-uat-checklist.md), then [06-uat-scripts.md](06-uat-scripts.md) | Running UAT and signing it off |
| 9 | [07-traceability.md](07-traceability.md) | Goal → FR → architecture → story → test → UAT, with coverage status |
| — | The reviews: `01-prd-review1/2`, `01-prd-counsel`, `01-prd-recheck`, `02-arch-review1/2`, `02-arch-counsel`, `02-arch-recheck`, `03-stories-review1/2`, `04-code-review1/2` and `04-code-counsel` | The reasoning behind each change. Each primary document's Appendix A (or the 04 resolution table) says what happened to every finding. |

The design boards are in `docs/design/screens/*.dc.html`. The skill that drives the run is `.claude/skills/complete-sdlc/SKILL.md`.

## 3. Batch 1: what was built and how to test it

### 3.1 What was built

All of it is server-side or Rust-core. There are no new screens: the parent web pages are still the pre-SDLC family pages.

| Safety rule or area | Stories | What now holds |
|---|---|---|
| **Fail-closed tenancy** | OK-101a, OK-101b, OK-102, OK-103 | A request with no scope sees 0 family rows. There are three DB roles (`rd_app`, `rd_platform`, `rd_system`), and only `rd_system` can use the `'*'` scope. Definer functions are on an allow-list, and system jobs are in a registry. Every route has an audience. A family credential on a Track route gets 403 `not_available`. A migration lint checks every family table. A per-endpoint isolation test is generated from the route table. |
| **Teen category-only** | OK-104, OK-105a, OK-105b, OK-116b, OK-119, OK-120 | ISO jurisdictions, with one stored and monotonic tier boundary (13, or 14 in `CA-QC`). `tierAt` and typed DTO unions mean a category DTO cannot carry apps, sites or titles. DB triggers refuse teen detail rows. Ingestion drops a teen's detail before SQL. Today returns category cards for teens. |
| **Crisis and health exclusion** | OK-106, OK-105b, OK-112, OK-113, OK-116b | A protected-resource list per jurisdiction. A block-list save is refused with 422 `protected_resource` in every written form (one normaliser). Ingestion drops protected visits, and a DB trigger backs it up. Protected domains are in the signed payload. |
| **No child data in email** | OK-107, OK-159 | Family notifications store a template key and a reference only. Every family email is built by `familyEmail()`, which takes no free-text field. The every-template EN/FR privacy test covers the deletion certificate. |
| **Consent gate** | OK-108 | `[VPC]` routes return 403 `consent_required` until consent is verified. Consent records are a keep-list table, and the latest decisive record wins. After revocation, rules keep flowing (ADR-0004 v1.2). |
| **Rules to the device** | OK-112, OK-113, OK-115a | The rules API has a per-document version (409 `stale_revision`), resolution per sub-field, always-allowed apps and grants. A signed `family-rules.v1` is built in one snapshot, and a sync long-poll wakes in under 2 s. The Rust `rd-agent-core` verifier checks a pinned key set, the revision and `issued_at` order, and a validity cap. |
| **Usage in** | OK-116a, OK-116b | `usage.v1` ingestion refuses forbidden fields (`url`, `content`, `keystrokes`…). It has idempotent `seq`, date windows, per-item tolerance, size bounds and a `minor` version with `accepts`. |
| **Today out** | OK-120 | `GET /v1/family/today` returns tier-shaped child cards in at most 6 queries. |
| **Seed** | OK-119 | The Morenos (Ana and Marc, with Maya 12 in `CA-QC`, Leo 9 and Sam 15) and the Lees, with a week of usage posted through the real ingestion route. The seed ends with its own privacy assertions. |

**Suites after the review fixes:**
- API: **394 tests** in 53 files;
- contracts: **69**;
- web: **33**;
- `rd-agent-core`: **195 unit and 2 integration** tests;
- E2E: **28 per project**.

Typecheck, lint, `cargo fmt`, `clippy -D warnings`, the API build and `next build` are all green.

### 3.2 How to run every suite

**Requirements:**
- Node 22 and pnpm 10;
- PostgreSQL 16 at `postgres://rd:rd@localhost:5432` (`docker compose -f infra/docker-compose.yml up -d` works);
- Rust stable;
- Playwright's Chromium, for E2E.

Use your own database and port: the DB roles are cluster-wide (UAT finding F-8).

```bash
pnpm install
export TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_test   # never a shared database: each file drops and re-migrates
```

| Suite | Command | CI job |
|---|---|---|
| Typecheck and lint (includes the API's type-level tests) | `pnpm -r typecheck && pnpm -r lint` | Contracts, API, web |
| Contracts (unit) | `pnpm --filter @openkin/contracts test` | Contracts, API, web |
| API (integration, real Postgres) | `pnpm --filter @openkin/api test` | Contracts, API, web |
| Web (unit) | `pnpm --filter @openkin/web test` | Contracts, API, web |
| Browser extension | `node --test agent/browser-extension/test/*.test.mjs` | Contracts, API, web |
| Rust agent | `cd agent && cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace` | Desktop agent (Rust) |
| Agent ↔ API end to end | `E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_e2e ./scripts/e2e-agent.sh`, then `./scripts/e2e-browser.sh` | Agent ↔ API end to end |
| Parent web E2E (Playwright) | `pnpm exec playwright install chromium` once, then `pnpm e2e` (all three projects), `pnpm e2e --project=desktop-chromium`, `pnpm e2e:report`. It seeds its own `openkin_e2e`; the options are in [05 §3](05-functional-tests.md#3-how-to-run). | Parent web E2E (Playwright), non-blocking for now |
| UAT (manual, API) | [06-uat-scripts.md §0](06-uat-scripts.md#0-common-setup-batch-1), then UAT-01 to UAT-20 | — |

### 3.3 The Batch 1 exit test (stories §10.4)

The exit test is one CI job, **"Batch 1 exit (§10.4)"**. Its seven steps are:
1. rules reach the device channel within 2 s, and Rust verifies the document;
2. a teen's usage stores 0 detail rows;
3. help lines are never stored, and blocking one is refused;
4. Today is shaped by tier;
5. the consent gate holds;
6. isolation holds;
7. the every-family-email privacy test passes.

To run it locally:

```bash
export TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_test
export OPENKIN_EXIT_ENVELOPE=/tmp/batch1-exit-family-rules.json
pnpm --filter @openkin/api typecheck                       # the type-level tests only count when tsc runs over test/
(cd apps/api && npx vitest run test/integration/batch1-exit.test.ts \
    test/integration/family-email-privacy.test.ts test/family-email-guard.test.ts)
test -s "$OPENKIN_EXIT_ENVELOPE"                           # step 1 wrote the envelope the device fetched
(cd agent && cargo test -p rd-agent-core --test family_rules_fixture -- --nocapture)
```

Expected: 19 API tests pass (about 12 s) and 2 Rust tests pass. That is the result of the 2026-11-02 run, which UAT-20 repeats.

## 4. Open items

The due dates come from the PRD, the stories or the implementation notes. Where those give an event instead of a date, the event is the due date.

### 4.1 Owner decisions

| ID | Decision | Default in force | Owner | Due |
|---|---|---|---|---|
| **Q-14** | Pull Android forward to run in parallel with E2, and start an iOS prototype now? | No: Android follows E2 | Product owner | **2026-11-23** (it sets the Android staffing date: 2026-11-23 if yes, 2026-12-14 if no) |
| **Q-15** | Android under-13 sites show "visited, no minutes", or a measurement source with its own privacy review? | Accept "visited, no minutes" | Product owner | Before the R2 Android stories are written |
| **Q-16** | At time's up, bedtime and pause, do messaging apps stay open? | Calls (and the default phone and SMS apps on phones) always work; other messaging apps follow the rules | Product owner | Before the E2 lock-screen copy (E2 planning) |
| **Q-17** | R1 has no Free tier: every beta family pays the founding price, or is comped and signs the consent form | Yes | Product owner | Before the E3 billing stories (after D-1 and D-2) |
| **Q-18** | A teen who never acknowledges a downgrade: it applies 7 days after the notice reaches one of the teen's devices, and never if no device received it | Assumption in force; OK-143 is built on it | Product owner | Before OK-143 (sprint 10). A different answer changes OK-143 only. |
| **O-5** | The R1 Must share is 71% against a 60% ceiling. Move about 42 points of non-safeguard Musts to Should (candidates in stories §9 O-5), or class the NFR-enabler stories as enablers. | None | Product owner | **Before E2 planning.** Batch 1 and Batch 2 are not affected. |
| O-6, O-7 | Patch PRD §9.2 for the E4 split; annotate the boards where the PRD wins | — | Product owner; Designer | O-6: next PRD revision. O-7: before sprint 5 screen work (Batch 2) |

### 4.2 Counsel and legal sign-offs

| Item | What is needed | Owner | Due |
|---|---|---|---|
| Engage counsel | LQ-1 to LQ-9 (PRD §7.3), the terms, the privacy notice, the trademark | Product owner | **2026-11-16** (RK-5) |
| Apple Family Controls distribution entitlement | File the request (RK-1). R3 depends on it. | Product owner | **2026-11-09** |
| LQ-1 (for US families), LQ-2 (the title flag), LQ-3, LQ-5, LQ-6, LQ-7 | Counsel's answers. The architecture supports both outcomes as configuration. | Counsel, then the owner | **Beta gate** (before the first real family) |
| LQ-4, LQ-8, LQ-9 (trademark and domain) | Counsel's answers | Counsel, then the owner | Paid GA gate (R2) |
| Privacy officer published (NFR-18a); PIA done (NFR-18b); direct notice and retention policy published (NFR-17); incident register and runbook (NFR-26) | Documents (E4: OK-401 to OK-412) | Owner (privacy officer by default) | Beta gate |
| Trust-and-safety review of the protected-resources list (FR-77, D-10) | Consult a Canadian shelter or tech-safety group | Owner and the T&S advisor | Before the beta, then every quarter |
| **UAT sign-off, Epic 1 Batch 1** (checklist §7.2) | Every role signs. The privacy officer must sign, because Batch 1 has safeguard items. **DEF-UAT-01** is fixed (catalogue lines); re-run UAT-04 step 5. | QA lead (chair); privacy officer; product owner for deferrals | Before Batch 1 merges to `main` |
| Code counsel and code reviews | No open Critical or High. The deferrals are in §4.5. | Eng lead | — |

### 4.3 Ops blocker: database role secrets are not in Terraform

| Item | Detail | Owner | Due |
|---|---|---|---|
| **`SYSTEM_DATABASE_URL` and `PLATFORM_DATABASE_URL` are not in Terraform** | In production, the API **refuses to start** without them (CR2-6, CR2-7). `infra/terraform/modules/secrets` and `modules/ecs` don't create or inject them. Add both as Secrets Manager secrets (the `rd_system` and `rd_platform` roles) and inject them into the API task. | Owner (ops) | **Before the next production deploy of this branch.** It blocks the deploy. |
| The worker's `DATABASE_URL` must use the `rd_system` role | `db-role.mjs` creates the three roles | Owner (ops) | Same deploy |
| `SEEDED_CONSENT_ALLOWED` must stay unset in production; `SYNC_HOLD_MS` ≤ 25 s needs an ALB idle timeout ≥ 30 s | Implementation notes, Batch 1b item 10 | Owner (ops) | Same deploy |
| **F-5:** staging runs with `NODE_ENV=production`, so the seed refuses to run there and there is no way to load demo families. The seed's `.example` addresses can't receive SES mail. | A staging-only seed task with tester addresses that can receive mail | Ops and Eng | Before staging UAT |

### 4.4 Required CI checks on `main`

A workflow cannot make itself required, so the repository admin adds these in branch protection.

| Check (job name) | When to make it required | Owner |
|---|---|---|
| **Batch 1 exit (§10.4)** | **Now** (stories §10.4) | Repository admin |
| Contracts, API, web · Desktop agent (Rust) · Agent ↔ API end to end | **Now** (UAT entry criterion E-1) | Repository admin |
| Parent web E2E (Playwright) | `web-e2e` is blocking now (BUG-1 to BUG-3 fixed, `continue-on-error` removed); add it to `main`'s required checks | Repository admin |
| zod ↔ Rust contract tests and the no-stealth schema test (OK-118) | When OK-118 lands (sprint 6, Batch 2) | Eng lead |
| Slice-1 end to end (OK-126) | When OK-126 lands (sprint 7, the end of Batch 2) | Eng lead |

### 4.5 Deferred findings (each has a target story)

| Finding | What is left | Target | Due |
|---|---|---|---|
| CR2-14 | `x-ok-sig` device request signatures are not implemented (a recorded deviation) | OK-111, OK-115b AC3 | Beta gate |
| CR2-8 (part), counsel L1 | Multi-row `unnest` inserts; the shared Postgres token bucket for device limits (the sync limit is in-process for now) | OK-153; OK-156 AC6 | Batch 2 (OK-156); slice X (OK-153) |
| CR2-16 | Builder `organization_id` predicates, a device FK index, a keyed waiter map, list paging | OK-153 | Slice X |
| CR2-6 (part) | Dates on the legacy system-scope reasons and a `system_scope_entries_total{legacy}` page. `audit_logs_append_only` still accepts `session_user = rd_system`. | OK-151; E3 account closure (purge on a definer); OK-404 | Slice X; E3 |
| CR2-10 (part) | Migrations 035, 036 and 040 need the two-step form or a measured window before a populated production run | Ops runbook | Before the first populated production migration |
| CR2-13 (2), counsel F4 and F7 (parts) | Trusted time on the agent; skew correction from `server_time − sent_at` | OK-115b AC6; OK-117 | Batch 2 |
| Counsel F1 (parts) | Scheduled re-fetch, and `protected_list_version` in the heartbeat; `child.category_tier_from` in the payload (an offline switch at midnight) | OK-115b AC5, OK-156 | Batch 2 |
| CR2-18 | A lint over `information_schema` grants (needs the Track trim first) | OK-103 next pass, after OK-404 | E4 |
| Counsel L2–L11 | As counsel names them: OK-140, OK-121, OK-117/OK-125, before titles are turned on, OK-110a, OK-156 | Those stories | With each story |
| Arch REC-6, REC-7, REC-8; R2-21 | A separate device ECS service; on-device DNS filtering first; React Native for the parent app; envelope encryption for notes and titles | Architecture §13.4 triggers | When the triggers fire (REC-7 before E2's DoH path) |
| PRD REC-10 to REC-12, R1-10 | Two households (FR-86); teen graduation (FR-85); B2B2C; FR-63 waits for LQ-2 | Later / LQ-2 | — |
| Stories S2-14, S2-21 | The tips page (→ OK-182, stretch); p95 checks (→ OK-153, OK-126) | Those stories | — |
| CR1-13 | Process: from Batch 2, commit `test:` before `feat:` where practical | Every implementer | Batch 2 |

### 4.6 Known defects

These are open at `a492331`. A parallel session is fixing the web bugs now, so check [05 §4](05-functional-tests.md#4-bugs-found) for their current state.

| ID | Severity | Defect | Owner story | Due |
|---|---|---|---|---|
| **DEF-UAT-01** | **Major** (safeguard copy; no data leak) | For a teen, the transparency text says parents see "which apps you use … as totals". UAT-04 step 5 fails. | OK-129 (or a catalogue fix now) | **Fixed** 2026-11-02 (catalogue fix, API test) |
| BUG-2 | Major (WCAG 3.1.1) | `<html lang="en">` stays when the page renders in French | OK-150a | **Fixed** 2026-11-02 |
| BUG-3 | Major (WCAG 2.5.3) | The accessible name doesn't match the visible text on the brand link and the "Jump to…" button (axe: serious, on Today and Rules) | OK-149 / OK-150a | **Fixed** 2026-11-02 |
| BUG-1 | Minor | A family parent who opens a Track URL gets a generic 404 instead of `/family` | OK-149 | **Fixed** 2026-11-02 |
| F-2 | Minor (docs) | The root README names `parent@family.example`; the seed's accounts are `ana@morenos.example`, `marc@morenos.example` and `jin@lees.example` | Docs | Next docs pass |
| F-3, F-4 | Minor (dev setup) | Nothing loads `apps/api/.env`. Without `POLICY_SIGNING_KEY_PEM`, a restart of the dev API changes the signing key, so enrolled devices refuse new rules. | Eng | Next dev-tooling pass |
| F-7 | Info | URL, port and path forms of a protected domain answer 400 `validation_failed`, not 422 (nothing is saved either way) | OK-128 (screen copy) | Slice 2a |
| F-8 | Info (test hygiene) | One unexplained first-run failure of UAT-09 step 6 on a shared cluster | QA lead: one Postgres cluster per tester or CI job | Ongoing |
| Today screen | — (Batch 2 work, not a defect) | No app list for Maya and no categories for Sam on the screen yet. Durations show as "3h 30m" in French. The routine name "Bedtime" is in English. | OK-121, OK-147 | Batch 2, slice X |

## 5. Next steps: Batch 2 (closes slice 1)

**Scope** (stories §10.5): **21 stories and 85 points**. Batch 2 replaces the test-only `fixtures.enrollDevice` with real link and enroll, runs one child end to end through the existing Rust agent, and builds the first screens.

| Group | Stories |
|---|---|
| Server | OK-155 (writes on public routes), OK-109a (device link with attestation, 5-minute code), OK-110a (one device, one child), OK-111 (enrollment with a pinned key set), OK-156 (heartbeat), OK-122 (device requests), OK-123 (answer a request), OK-160 (device read of its requests), OK-161 (keep-list records are never cascade-deleted) |
| Rust agent | OK-157 (link and enroll), OK-115b (sync loop, signed requests, Track stop), OK-117 (minimal `usage.v1` producer), OK-125 (ask for more time) |
| Contracts and quality gates | OK-118 (zod ↔ Rust contract tests, no-stealth schema test), OK-150a (axe, EN/FR, DOM tier sweep, third-party egress on every route) |
| Screens | OK-149 (PWA shell and navigation; keeps BUG-1 and BUG-3 fixed), OK-109b (`/connect` approval), OK-114 (Rules, thin), OK-121 (Today), OK-124 (Requests) |
| Slice exit | OK-126 (slice-1 end to end in CI, then required on `main`) |

**Order** (stories §8, sprints 4–7, without the slice 2a, 2b and 2e items scheduled in the same sprints):

1. **Sprint 4:** OK-155 → OK-109a → OK-111, then OK-110a. Build OK-149 and OK-150a early, so every later screen is born inside the shell and the quality harness. *Demo:* link → approve → enroll through the API.
2. **Sprint 5:** OK-156, OK-157, OK-109b, OK-114, OK-115b, OK-122. *Demo:* the real agent links, enrolls, syncs and heartbeats; Ana saves Saturday for Maya.
3. **Sprint 6:** OK-123, OK-160, OK-117, OK-118, OK-121, OK-124, OK-161. *Demo:* an answer on Requests reaches the device. Make OK-118 required.
4. **Sprint 7:** OK-125, then **OK-126**. Slice 1 closes, and OK-126 becomes required on `main`.

**Before Batch 2 starts:**
- the ops items in §4.3 (if the branch will deploy);
- making "Batch 1 exit" and the other existing jobs required (§4.4);
- the Batch 1 UAT sign-off, including the DEF-UAT-01 decision (§4.2);
- reading "What Batch 2 must know" in [04-implementation-notes.md](04-implementation-notes.md). Its key points:
  - `config.vpc` on every device route;
  - `version` on rules PUT;
  - the equal-revision re-fetch: OK-115b or OK-156 must serve the stored bytes or bump the revision;
  - `signing_keys` at enrollment;
  - seed v2 for requests and alerts.

**As stories land:**
- turn on each `test.fixme` in `tests/e2e/specs/batch2.fixme.spec.ts` in its story's PR;
- run UAT-21 to UAT-27 against the build;
- regenerate [07-traceability.md](07-traceability.md) with `python3 -I sdlc-openkin/scripts/gen-traceability.py`.

**After Batch 2:** slices 2a to 2f, then X. That is sprints 7–11: Rules complete, a child's day, requests and alerts, activity, add a child and the child lifecycle, connect devices, then the E1 exit. In parallel, the beta-gate items outside E1 (E3 VPC methods, the E4 platform and compliance work, the legal answers), and the E2 planning that waits for O-5 and Q-16.
