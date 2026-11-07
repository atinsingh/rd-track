# Openkin: SDLC run package

**Run:** complete-sdlc, Phases 0–7 · **Date:** 2026-11-07 (Batch 2b package; Batch 2: 2026-11-03) · **Branch:** `sdlc/parent-web` (head `ccd4003` plus this package's documents; Batch 2: `13c0667`) · **Source of truth:** [brief.md](brief.md)

**Scope.** Phases 0–3 specify the whole product: the parent web app (PWA), the child computer app, Android and iOS. Phases 4–6 build and test **Epic 1, the parent web app and the API it needs**. Phase 4 delivered **Batch 1**: 18 stories and 74 of Epic 1's 287 points. These are the server-side foundations and an API-level vertical slice, with every safety-critical server rule built and tested. **Then slice 2g** (two owner decisions of 2026-11-02: removal protection, and the Apple HIG design system) went through Phases 1–7 again: PRD v1.4 to v1.4.3, architecture v1.2 to v1.2.4 with ADR-0016 and ADR-0017, stories v1.2 to v1.2.4, and three stories built and tested (OK-162, OK-163a, OK-164; 11 points). See **§6**. **Then Batch 2** closed slice 1, the first end-to-end loop: 21 stories and 85 points (link and enrol with device keys, the heartbeat, requests and answers, the Rust agent's sync, usage and ask, the Rules, Today, Connect and Requests screens, the PWA shell, the quality harness and the slice-1 exit job), through two code reviews, their fixes, a code counsel and its fixes, and Phases 5–7 again. See **§7**. The rest of Epic 1 is Batch 2b and slices 2a–2f, then X.

**Current versions:**
- PRD **v1.4.3** (v1.3.1 for Batch 1);
- architecture **v1.2.4**, with ADR-0001 to ADR-0017 (ADR-0016 at rev 4; ADR-0004 and ADR-0008 amended);
- stories **v1.2.7** (v1.2.6: OK-126b; v1.2.7: the Batch 2 counsel's next-story notes);
- architecture **v1.2.7** for the Batch 2 notes (§5.3 D1–D4, §16.1 the minimum agent version and `day_now()`);
- architecture **v1.2.8** amendment note for the Batch 2b gate (§17);
- functional tests **v1.3**, UAT checklist and scripts **v1.3** (Batch 2b);
- traceability **v1.3**;
- design system `docs/design/design-system.md` **rev 3**.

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
| **Slice 2g** (PRD v1.4, Phases 1–7 again) | Removal protection (FR-7, FR-7b, FR-87) and the Apple HIG design system (NFR-22): PRD v1.4 → **v1.4.3**, architecture → **v1.2.4**, ADR-0016 (rev 4), ADR-0017, stories → **v1.2.4**; built OK-162, OK-163a, OK-164 | **PRD v1.4 gate review: fail** (3 Critical, 14 Major, 8 Minor; V14-1 – V14-25) → resolutions → **recheck: pass with conditions** (RC14-1 – RC14-10, applied in v1.4.2). **Code review 1 (v1.2):** 0 Critical, 3 High, 9 Medium, 10 Low (5 of 6 mutants survived). **Code review 2 (v1.2):** OK-162 pass; OK-163a changes requested (0 Critical, 3 High, 4 Medium, 6 Low). All 6 Highs and the Mediums fixed test-first (`e35a9d7`). **Code counsel (v1.2):** `04-code-counsel-v1.2.md`, written in parallel with Phase 5–7. **E2E:** 66 pass, 0 fail, twice; 71 with the 4 tests added in Phase 5. **UAT dry-run:** UAT-31 – UAT-37 pass (3 defects, 0 Critical), UAT-38 pending build | see §6 |
| **Batch 2 / slice 1** (Phases 4–7) | 21 stories, 85 points: link and enrol with device keys, the heartbeat, requests and answers, the Rust agent's link, sync, usage and ask, the contract gate, the Rules, Today, Connect and Requests screens, the PWA shell, the quality harness, the slice-1 exit job | **Code review 1:** 17 (2 High, 7 Medium, 8 Low; 15/17 mutants killed). **Code review 2:** 17 (1 High, 5 Medium, 10 Low, 1 Info). Fixed test-first on four shared contract decisions (D1–D4); CR1b-2 → OK-126b. **Counsel:** pass with conditions; CCb-1 – CCb-3 fixed (`13c0667`), CCb-4 – CCb-19 to named stories. **E2E:** `pnpm e2e` 394 pass, 0 fail, twice; slice-1 exit 2/2; agent ↔ API OK. **UAT dry-run:** UAT-21 – 27, 39 – 42: 11/11 pass, 2 Minor defects (06 §4.3) | see §7 |
| **Batch 2b** (Phases 4–7) | 31 stories, 116 points: routines, web rules, rule facts and transparency, a child's day and Activity, who looked, alerts, the bell and the alerts list, the device mirrors, add, edit and remove a child with downgrade protection and re-enrolment, Connect devices and consent states, the attempt alert and the removal request, seed v2, retention, the board review, log scrubbing and metrics, the weekly privacy check, the performance budget | **Code review 1:** passed (3 Medium, Lows). **Code review 2:** passed with 1 High (CR2c-1). **Counsel:** 3 Critical (CCc-1 – CCc-3) and more. All fixed in two lanes (`bc52dcd`); follow-ups OK-165 – OK-168. **Phase 5:** two defects found and fixed (F-B2B-1, DEF-P5-B2B-01), one flake made robust; `pnpm e2e` 670/0 twice. **Phase 6:** 21 scripts, 19 pass, 2 need people or staging; DEF-UAT-B2B-01 Minor. **Phase 7:** 36 of 38 FRs built and tested, no flag (§8) | functional tests, UAT, traceability v1.3 |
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
| 10 | §6 below, then [01-prd-v1.4-review.md](01-prd-v1.4-review.md), [01-prd-v1.4-resolutions.md](01-prd-v1.4-resolutions.md), [01-prd-v1.4-recheck.md](01-prd-v1.4-recheck.md), ADR-0016 and ADR-0017, `docs/design/design-system.md`, the v1.2 code reviews and counsel | Slice 2g: removal protection and the HIG look |
| 11 | §7 below, then [04-code-review1-batch2.md](04-code-review1-batch2.md), [04-code-review2-batch2.md](04-code-review2-batch2.md), [04-code-counsel-batch2.md](04-code-counsel-batch2.md), the Batch 2 sections of [04-implementation-notes.md](04-implementation-notes.md) (from "# OK-149"), [05 §1.0a, §2.3, §2.4](05-functional-tests.md), [06 scripts §2 and §4.3](06-uat-scripts.md) | Batch 2: slice 1 |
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
| **Slice-1 exit (OK-126)** | `E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_slice1 E2E_API_PORT=4441 E2E_WEB_PORT=3441 pnpm e2e:slice1` (Rust and Chromium needed; it builds the agent and the web app; [05 §3](05-functional-tests.md#3-how-to-run)) | Slice 1 exit (OK-126), blocking |
| UAT, Batch 2 (manual, the real agent and the screens) | [06-uat-scripts.md §2](06-uat-scripts.md), §2.0 then UAT-21 – UAT-27 and UAT-39 – UAT-42 | — |
| Parent web E2E (Playwright) | `pnpm exec playwright install chromium` once, then `pnpm e2e` (all three projects), `pnpm e2e --project=desktop-chromium`, `pnpm e2e:report`. It seeds its own `openkin_e2e`; the options are in [05 §3](05-functional-tests.md#3-how-to-run). Beside other sessions use your own `E2E_DATABASE_URL` and ports, and **not** `E2E_API_PORT=4190` (a Fetch "bad port"). | Parent web E2E (Playwright), blocking |
| UAT, slice 2g (manual, API and screens) | [06-uat-scripts.md §2g](06-uat-scripts.md#2g-slice-2g-scripts-removal-protection-and-the-apple-hig-look-v11), UAT-31 to UAT-37 (UAT-38 with the device builds) | — |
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
| **Contracts (zod ↔ Rust)** (OK-118: zod ↔ Rust contract tests and the no-stealth schema test) | **Now** (OK-118 landed in sprint 6; the job is blocking) | Repository admin |
| **Slice 1 exit (OK-126)** (web ↔ API ↔ the real Rust agent) | **Now** (OK-126 landed; sprint 7 closes slice 1) | Repository admin |

**Blocked today (2026-11-03): GitHub Actions minutes/billing.** The runners are unavailable, so none of these jobs has run on GitHub for Batch 2; the results in this package are local (05 §1.0a). Restore Actions, run the workflow once on the head, then add the checks (§7.4).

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

These were open at `a492331`; the state below is at `13c0667` (2026-11-03). Batch 2's own UAT findings are in §7.4 and [06 scripts §4.3](06-uat-scripts.md).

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
| **FLAKE-1** | Minor (test flake; no data exposed) | Sign-out navigation race: a 401 on an in-flight request redirects to `/login?next=%2Ffamily` while sign-out goes to `/login`. Reproduced 4/90 with `--repeat-each 30`, desktop only; the session always ends ([05 §4.1](05-functional-tests.md)) | OK-149 (shell) | **Fixed** 2026-11-02 (a "signing out" flag); 6/6 in Batch 2's runs |
| **DEF-UAT-2G-01** | Major for OK-307 | Consent revocation changes the signed `removal_protection` without bumping the rules revision or waking syncs | OK-307 | **Fixed** 2026-11-02 (revision bump on consent changes) |
| DEF-UAT-2G-02 | Minor (i18n) | `PUT …/removal-protection` while consent is revoked answers in English for fr-CA, with the device-connection wording | OK-163a follow-up | **Fixed** 2026-11-02 |
| DEF-UAT-2G-03 | Minor | `/family/protection` selects Today in the sidebar and tab bar | OK-149 / OK-164 follow-up | **Fixed** 2026-11-02 (it selects Rules) |
| Today screen | — (Batch 2 work, not a defect) | No app list for Maya and no categories for Sam on the screen yet. Durations show as "3h 30m" in French. The routine name "Bedtime" is in English. | OK-121, OK-147 | **Done** in Batch 2 (OK-121: apps, categories, fr-CA durations); the seed's English routine name stays for OK-147 |

## 5. Next steps: Batch 2 (closes slice 1) — **closed; see §7**

This section is the plan Batch 2 was built to (kept for the record). Its result, gates, totals, open items and the next steps (Batch 2b, then E2) are in **§7**.

**Status: Batch 2 / slice 1 closed (sprint 7).** OK-126, the slice-1 exit check, is the CI job **"Slice 1 exit (OK-126)"** (`pnpm e2e:slice1`): the real agent links with `rd-agent login`, Ana approves on `/connect`, the agent enrols with its own key; a rule saved on Rules is applied by the agent and reported by its heartbeat in well under 60 s, and +15 on Requests reaches the agent's signed budget (local runs: about 0.2 s and 0.4 s). Make it and "Contracts (zod ↔ Rust)" required on `main` (§4.4). Still open from OK-126: the nightly Windows and macOS runs with the OS keyring (AC1, AC5). See [04-implementation-notes.md](04-implementation-notes.md), "OK-126".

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

## 6. Slice 2g: removal protection and the Apple HIG look

### 6.1 What the slice did

Two owner decisions of 2026-11-02 changed the product: **a child must not be able to remove or turn off Openkin without a parent** (it was "an alert, not a trap"), and **every app follows Apple's Human Interface Guidelines**. Later the same day the owner closed Q-19 (**Android parity**: device admin plus a narrow accessibility guard), made protection apply to minors only and **on by default**, and made LQ-10 a non-blocking advisory.

| Phase | Output |
|---|---|
| 1 PRD | v1.4 → v1.4.3: FR-7 (protected, never hidden, and the release rows (a)–(e)), FR-7b (per platform; the admin escape on computers), FR-87 (allowing a removal: a 10-minute approval or a one-time 8-digit code, step-up within 5 minutes), NFR-21, NFR-22; RK-19 (Google Play), RK-20 (abuse); LQ-10 (advisory) |
| 2 Architecture | v1.2 → v1.2.4: §16 (removal protection: signed fields, release table, trusted time, routes), §6.6; **ADR-0016** removal protection (rev 4) and **ADR-0017** Apple HIG design system; `docs/design/design-system.md` (rev 3) and the restyled boards |
| 3 Stories | v1.2 → v1.2.4: slice 2g **OK-162** (HIG tokens, 3 points), **OK-163a** (protection API, 3, SG), **OK-163b** (attempt alert and the `removal` request, 2, SG, Batch 2b), **OK-164** (screens, 5); backlog **OK-220**, **OK-221** (desktop), **OK-511** (Android, rewritten for parity), **OK-807** (iOS) |
| 4 Build | OK-162: the web app and every family email on the HIG tokens, the tab bar and the 260 px sidebar, no web font. OK-163a: migrations 051–054, the per-device removal secret, signed `removal_protection` / `removal_allowed_until` / `protection_until`, approvals, idempotent TOTP codes, the toggle, `removal-started`, release states (lifecycle-only signed `ended`, `released`, `paused`, row (e)), `removal_attempt` events, the Rust shared verifier with trusted time, 21 shared release vectors. OK-164: Removal protection page, the Allow removal sheet, the Rules row, "Confirm it's you" (`POST /v1/auth/step-up`) and `GET /v1/family/devices`. Suites after the fixes: API 526 + 1 todo, contracts 106, web 160, Rust 222 + 3 + 2 |
| 5 Functional tests | [05 §1.1, §2, §2.1](05-functional-tests.md): 66 pass, 0 fail, twice (22 per project, 13 fixme each); 4 tests added for OK-162 AC1, AC7 and AC8 (gap G-1) → 71 pass; per-AC coverage; FLAKE-1 reproduced and explained; the native plan for removal protection in [tests/native/README.md §4](../tests/native/README.md) |
| 6 UAT | [06 scripts §2g](06-uat-scripts.md) UAT-31 – UAT-38 and [checklist §8](06-uat-checklist.md) G-01 – G-08 with a sign-off table; dry-run: UAT-31 – UAT-37 pass, 3 defects (DEF-UAT-2G-01 Major for OK-307; -02, -03 Minor), UAT-38 pending build |
| 7 Package | This section; [07-traceability.md](07-traceability.md) v1.1 (FR-7 and FR-87 "partly built (slice 2g)"; the generator now counts stories built after Batch 1) |

### 6.2 Gates

| Gate | Result | Resolution |
|---|---|---|
| [PRD v1.4 gate review](01-prd-v1.4-review.md) | **Fail:** 3 Critical (release on a forgeable 401; release incomplete for abuse cases; the desktop admin escape removed), 14 Major, 8 Minor | [Resolutions](01-prd-v1.4-resolutions.md) applied in PRD v1.4.1, architecture v1.2.1, stories v1.2.1 |
| [Recheck](01-prd-v1.4-recheck.md) | **Pass with conditions:** no open Critical; RC14-1 – RC14-4 Major, RC14-5 – RC14-10 Minor | Applied in v1.4.2 / v1.2.2 (row (e), step-up on the toggle, the effective state, trusted time, `removal-started` by code, the default from configuration); owner decisions in v1.4.3 |
| [Code review 1 (v1.2)](04-code-review1-v1.2.md) | Changes requested: 0 Critical, 3 High, 9 Medium, 10 Low; 5 of 6 mutants survived | Fixed test-first in `e35a9d7` (resolution table in the review); deferred: CR1v-12 → OK-207, CR1v-15 de-duplication → OK-163b, CR1v-21 → OK-150b |
| [Code review 2 (v1.2)](04-code-review2-v1.2.md) | OK-162 pass; OK-163a changes requested: 0 Critical, 3 High, 4 Medium, 6 Low | Fixed in `e35a9d7`; CR2v-8 (HKDF/AAD) → OK-111; CR2v-5, -11, -13 accepted |
| [Code counsel (v1.2)](04-code-counsel-v1.2.md) | Written in parallel with this package; it classes items "fix now" (before OK-220, OK-221 or OK-511 starts and before `on` reaches production) or "next story" | Read its verdict before the device builds start (§6.4) |
| Phase 5 e2e | 66/66 non-fixme pass, twice; 71/71 with the new tests | FLAKE-1 open (Minor) |
| Phase 6 UAT dry-run | UAT-31 – UAT-37 pass; 0 Critical | DEF-UAT-2G-01 – 03 owned; sign-off pending (checklist §8.1) |

### 6.3 Open items

| Item | What | Owner | Due |
|---|---|---|---|
| **OK-163b** | The attempt alert (case (d)), "<device> stopped checking in after you allowed its removal", and the `removal` request kind (Ask a parent, exempt from "asking off"); "Review" from Requests and the child's note in the Allow removal sheet (OK-164 AC2) | Eng | Batch 2b, sprint 11 (after OK-122, OK-134, OK-139, OK-124) |
| **Native clients** | **No child device enforces protection yet.** OK-220 and OK-221 (Windows service and policy, macOS daemon and the profile lab), OK-511 (Android guard and the OEM lab), OK-807 (iOS release only through `revokeAuthorization` on signed `ended`/`released` and at 18). Test plans: [tests/native/README.md §4](../tests/native/README.md); UAT-38 | Eng (E2, E5, E8) | With their epics; not gated on LQ-10 |
| **RK-19: Google Play pre-review** | The device-admin and accessibility declarations, with the guard, pre-reviewed **before** the OK-511 build starts; if refused, ship device admin + warning + alert and report `unsupported` | Product owner | Before OK-511 starts |
| **LQ-10 (advisory)** | Counsel's view on removal protection (Québec Law 25 for teens 14+; the Android guard's exception to FR-59). Non-blocking by owner decision; the PIA records it | Product owner, counsel | Before launch in Québec (advisory) |
| **FLAKE-1** | The sign-out race (05 §4.1) | Eng lead, OK-149 | With OK-149 |
| DEF-UAT-2G-01 – 03 | Revision bump on consent changes (OK-307); FR consent message on the toggle; the selected tab on Protection | OK-307; OK-163a and OK-164 follow-ups | As listed in §4.6 |
| OK-129 | The child's line from the **effective** state (`protection_state` from the heartbeat; columns exist since migration 053) | Eng | Slice 2a |
| OK-207, OK-312 | The silence sweep (no `device_silent` alert after an approved removal); aging out issuing a signed `ended` | Eng | E2; E3 |
| UAT sign-off, slice 2g | Checklist §8.1: privacy officer required (SG items); designer for UAT-37 | QA lead (chair) | Before slice 2g merges to `main` |

### 6.4 Next steps

1. Close the code counsel's "fix now" items (`04-code-counsel-v1.2.md`) before any device build or a production `on`.
2. Run UAT-31 – UAT-37 with people (phone and desktop, light and dark, EN and FR) and sign checklist §8.1; decide FLAKE-1's fix with OK-149.
3. File the RK-19 Play pre-review now: it gates OK-511 and takes the longest.
4. Build OK-163b with OK-124 in Batch 2b; extend `removal-protection.spec.ts` with "Review" from Requests and the attempt alert, and UAT-32 / UAT-34 with their steps.
5. Start OK-220 / OK-221 with the Windows and macOS labs of `tests/native/README.md` §4.1–4.2 (the macOS profile result decides "blocked" or "alert only"); then OK-511 after Play; OK-807 with E8.
6. Regenerate [07-traceability.md](07-traceability.md) after each story (`python3 -I sdlc-openkin/scripts/gen-traceability.py`); a story counts as built once it has its own section in `04-implementation-notes.md`.

## 7. Batch 2: slice 1, the first end-to-end loop (closed 2026-11-03; Batch 2b, which followed it, is §8)

### 7.1 What slice 1 delivers

**One child, end to end, through the real parts:** Ana connects Maya's computer, sets a rule, sees the day, and answers a request, and the real Rust agent on Maya's computer applies each change within seconds. Batch 2 replaced the test-only `fixtures.enrollDevice` with real link and enrolment, ran one child through the existing Rust agent, and built the first parent screens. **21 stories, 85 points** (stories §10.5), at `13c0667` with the review and counsel fixes.

| Area | Stories | What now holds |
|---|---|---|
| **Connect a computer** | OK-155, OK-109a, OK-110a, OK-111, OK-157, OK-109b | `rd-agent login` opens a link request with a hashed install fingerprint and shows a code; Ana approves on `/connect` ("Is this code ABCD-EFGH?…", the child picker, the under-18 attestation, the other-network question; expired and refused states) within a **5-minute** TTL; the attestation is a keep-list record and the co-parent gets a generic notice. The agent enrols with **its own Ed25519 key** and pins the signing-key set; **every device call is signed** (`x-ok-sig`, ±5 min, with the server's clock learned from every response, D1). **One computer, one child** (409 `device_bound`, an advisory lock and a partial unique index); a reinstall folds the day, never doubles it. Public writes have a registry and per-writer isolation tests. |
| **Rules reach the device** | OK-114, OK-115b, OK-156 | The Rules screen (tabs in the order the children were added, Mon–Sun bars, "Maya differs", Reset to family, a stale save that names who saved, "No limit", FR). The agent's signed sync loop applies a saved rule in **about 0.3 s** (bound 60 s) and reports it in `heartbeat.v1`; it keeps enforcing offline until `not_after`, re-fetches every 24 h and at the child's midnight, and runs on trusted time. Device limits are shared Postgres token buckets. |
| **Today** | OK-121, OK-120 | One card per child: Maya's apps with time, **Sam's categories only (0 seeded strings in the DOM)**, Leo's empty state, the request banner, a refresh on return, the error state; EN/FR durations. |
| **Ask and answer** | OK-122, OK-123, OK-160, OK-124, OK-125, OK-161 | `rd-agent ask --minutes 15 --note …` → a generic email to both parents → the Today banner → **+15 / +30 / +60 / Not now** on Requests (a bottom sheet on phones) → **the first answer wins** ("Marc already answered: +30 min"), the bonus is signed into the child's rules, and the agent shows "+15" with its budget grown by exactly 15 in **about 0.2 s**. Requests expire at the child's local midnight (or 30 min after, if later). Offline asks queue, are sent once (`client_request_id`, D2) and are dropped if from a past day (`local_date`, D3). Help lines can't be asked for. |
| **Usage** | OK-117 | The agent posts `usage.v1` totals and categories every 5 minutes and on stop; Today's time left follows. |
| **PWA shell** | OK-149 | Today · Rules · Places · Family (tab bar on phones, sidebar from 1024 px); installable; **an offline Today** from the cache with every write disabled; the cache cleared at sign-out and on any 401. |
| **Quality gates** | OK-118, OK-150a | zod ↔ Rust contract fixtures (Ajv against the exported JSON Schema; the minor rule per field), the no-stealth schema test; **every route** in EN and FR on three profiles with axe, catalogue parity, own origins only, and the teen DOM sweep. |
| **Slice exit** | OK-126 | The CI job "Slice 1 exit (OK-126)": the web app, the API, the worker and the real agent in one Playwright journey, each step timed. |
| **Truthful protection** (counsel CCb-1) | — | With no platform guard yet (OK-220, OK-221), a computer reports protection `unsupported` and the parent reads "Not supported on this computer yet", never "Protected". |

What it does **not** deliver yet: the child's UI on the computer (tray popover, lock screen, child home: E2), Windows and macOS runs of the slice (OK-126b), Android and iOS (E5, E8), and the rest of Epic 1 (routines, alerts, Activity, a child's day: Batch 2b and slices 2a–2f).

### 7.2 Gates

| Gate | Result | Resolution |
|---|---|---|
| [Code review 1, Batch 2](04-code-review1-batch2.md) (code quality and tests) | **Changes requested:** 17 findings (2 High, 7 Medium, 8 Low); 15 of 17 mutants killed. The Highs: CR1b-1, a race that bypassed one computer, one child; CR1b-2, OK-126's nightly Windows/macOS half and AC5 unbuilt | Fixed test-first (red commits first): CR1b-1 (advisory lock + 069's partial unique index), CR1b-3, -4, -5, -6 (D2/D3), -7, -8 (Ajv), -9, -10. **CR1b-2 deferred to the new story OK-126b**; CR1b-17 (OK-109a AC5 key name) to the owner; the rest deferred to named stories or accepted (resolution table in the review) |
| [Code review 2, Batch 2](04-code-review2-batch2.md) (architecture, security, maintainability) | **Changes requested: one High, then pass:** 17 findings (1 High, 5 Medium, 10 Low, 1 Info). The High: CR2b-1, a device clock off by > 5 min locked a family device out silently | Fixed: D1 (the server clock from every response, `server_time` on a refusal, one signed retry), CR2b-2 (streaming body cap), -3 (key required), -4, -5 (request limits), -8, -9, -10. CR2b-6 (desktop key binding) a recorded deviation → OK-220, OK-221; others deferred or accepted with owners |
| Review fixes | Server/web and Rust halves in parallel, on four shared contract decisions D1–D4 | API 740 + 2 todo, contracts 214, web 375, Rust 400; `pnpm e2e` 394/0; the slice-1 exit and `e2e-agent.sh` green (04 notes, "Batch 2 review fixes") |
| [Code counsel, Batch 2](04-code-counsel-batch2.md) | **Pass with conditions:** CCb-1 to CCb-3 "fix now"; CCb-4 to CCb-16 "next story"; CCb-17 to CCb-19 "consider" | **Counsel fixes (`13c0667`):** CCb-1 truthful protection (agent `unsupported` without a platform guard; `FAMILY_PROTECTION_MIN_VERSIONS` on the server; "Not supported on this computer yet" on the web), CCb-2 a bounded `day_now()` for the child's day after an offline boot, CCb-3 the minor declared per field and no resend on an English error text. The next-story items are notes on their stories (stories v1.2.7) |
| Phase 5 e2e (this package) | `pnpm e2e` **394 passed, 0 failed, 0 flaky** twice; the slice-1 exit **passed twice** (rule → agent 0.29–0.30 s, answer → agent 0.17–0.19 s); `e2e-agent.sh` green | No product bug; no flake ([05 §1.0a](05-functional-tests.md)) |
| Phase 6 UAT dry-run (this package) | UAT-21 – UAT-27 and UAT-39 – UAT-42 with the real agent (Linux) and the production build: **11 of 11 pass** (5 after a recheck of a script-side problem); SG scripts all pass; save → agent 65 ms, answer → agent 364 ms, an offline ask sent once 18 s after reconnect | **DEF-UAT-B2-01** (Minor: the agent says « +15 min de Ana Moreno », full name and no elision) and **DEF-UAT-B2-02** (Minor: the French offline banner); F-B2-1 – F-B2-5 information ([06 scripts §4.3](06-uat-scripts.md)) |

### 7.3 Test totals at `13c0667`

| Suite | Count | Source |
|---|---|---|
| API (integration, real PostgreSQL) | **747 passed + 2 todo**, 72 files (Batch 1 ended at 394) | Counsel-fix run, 04 notes |
| Contracts (unit) | **217** | Same |
| Web (unit) | **377** | Same |
| Rust workspace | **412**: `rd-agent-core` 325, `rd-agent` 37, `family_sync` 4, `contract_fixtures` 8, `family_rules_fixture` 3, `removal_scenarios` 2, `removal_vectors` 4, `rd-agent-desktop` 29 | Same; clippy `-D warnings` and `cargo fmt --check` clean |
| Parent web E2E (`pnpm e2e`) | **394 passed, 26 skipped, 0 failed** per run: desktop 132, iPhone 14 131, Pixel 7 131; 6 fixme per project | This package, two runs |
| Slice-1 exit (`pnpm e2e:slice1`) | **1 passed** per run | This package, two runs |
| Agent ↔ API (`scripts/e2e-agent.sh`) | **E2E Track OK, E2E Family OK** | This package, one run |
| Traceability | 38 Epic-1 FRs: **14 complete** (6 Batch 1, 4 Batch 1 + 2, 4 Batch 2), **6 partly built**, 16 later, 1 regression, 1 docs; 0 "planned Batch 2" left; 1 flag (FR-3, a tagging gap). 22 NFRs: 8 complete, 12 partly built, 2 later. 1,590 tests scanned (861 unit, 652 integration, 77 e2e: 69 pass, 6 fixme, 2 phone-only) | [07 §2, §4](07-traceability.md) |

### 7.4 Open items

**Owner actions**

| Item | What | Owner | Due |
|---|---|---|---|
| **Required checks on `main`** | Add **Slice 1 exit (OK-126)**, **Contracts (zod ↔ Rust)**, **Batch 1 exit (§10.4)** and **Parent web E2E (Playwright)** (`web-e2e`) to branch protection, with "Contracts, API, web", "Desktop agent (Rust)" and "Agent ↔ API end to end" (§4.4) | Repository admin | Before Batch 2 merges to `main` |
| **GitHub Actions minutes / billing** | **CI runners are unavailable at the moment**, so no job has run on GitHub for Batch 2; every result here is local. Restore Actions, then run the whole workflow once on the branch head before merging | Owner (billing) | Now; it blocks the required checks |
| **Q-14 – Q-18** | Android timing and an iOS prototype; Android sites; messaging at time's up; no Free tier in R1; the teen downgrade (§4.1) | Product owner | As in §4.1 |
| **The French offline banner** | « Vous êtes hors ligne. Voici Aujourd'hui tel qu'à 16 h 05. » reads awkwardly; pick the wording (with CCb-10's "Showing Monday at 10:12 pm" form) | Product owner (FR review, D-9) | With OK-149's CCb-10 label |
| **OK-109a AC5 wording** | The AC names the key `consent.required`; the code keeps `error.consent_required` (CR1b-17). Amend the AC or alias the key | Product owner | Next stories revision |
| **DEF-UAT-B2-01** (Minor) | The agent's answer line uses the parent's full display name and no French elision (« +15 min de Ana Moreno »); the web uses the first name | Eng (OK-125 follow-up; a `given_name` from the server is the OK-124 gap) | Before E2's child UI copies it |
| **DEF-UAT-B2-02** (Minor) | The French offline banner wording (the item above) | Product owner | As above |
| UAT sign-off, Batch 2 | Checklist §7.3: every role; the privacy officer for the SG items (B2-01, -02, -04, -05, -08, -13) | QA lead (chair) | Before Batch 2 merges to `main` |

**Deferred (each has a story)**

| Item | What is left | Target |
|---|---|---|
| **OK-126b** | The nightly Windows and macOS slice run with the OS keychain against a hosted test API (OK-126 AC1's nightly half and AC5; CR1b-2), plus CCb-14 (timeouts, a child zone away from midnight, build the agent once, the order check against the previous release). Plan: `tests/native/README.md` §5 | Backlog (E2/E4 hardening, 5 points) |
| Counsel next-story items | CCb-4 → OK-133 (with OK-134, OK-135, OK-139); CCb-5 → OK-163b; CCb-6 → OK-139, OK-204; CCb-7 → OK-158, OK-140, OK-206; CCb-8 → OK-207, OK-220, OK-407; CCb-9 → OK-206, OK-407; CCb-10 → OK-149 (the offline "as of" day) and the auth epic (a shared-device mode); CCb-11 → OK-151; CCb-12 → OK-153; CCb-13 → OK-407; CCb-14 → OK-147, OK-126b; CCb-15 → OK-134, OK-135; CCb-16 → OK-202; CCb-17 – CCb-19 (consider) → OK-135, OK-202, OK-139 | Those stories ([04-code-counsel-batch2.md](04-code-counsel-batch2.md), Resolution) |
| Review deferrals | CR1b-11, CR2b-14 → OK-153; CR1b-12 → OK-206; CR1b-13 → OK-139; CR1b-14, CR2b-11 → OK-110b; CR1b-15 → OK-147; CR2b-6 (desktop key binding) → OK-220, OK-221; CR2b-12 → OK-134; CR2b-13 → OK-135; CR2b-15 → OK-148; CR2b-16 → OK-151; CR2b-17 → OK-110b, OK-407 | Those stories |
| Server gaps reported by the builders | `answered_by_name` is the display name (the web shows its first word); `RequestDTO` has no child name; the signed `facts` carry no cross-device used minutes (FR-22's "as of last sync"); the `&inbox=` acknowledgement | OK-139, OK-135, E2 |

### 7.5 Next steps

1. **Owner:** restore GitHub Actions, run the workflow on the branch head, then make the four checks required (7.4). Sign UAT for Batch 2 after a person runs UAT-21 – UAT-27 and UAT-39 – UAT-42 (with one Windows and one macOS computer, the manual stand-in for OK-126b).
2. **Batch 2b** (stories §3.2, §8; sprint 11 and the slices it closes):
   - **OK-163b** — the removal-attempt alert and the `removal` request ("Review" from Requests, the child's note in the Allow removal sheet; CCb-5);
   - **OK-164's remaining parts** (AC2's "Review" from Requests and the note; AC4's iOS sheet with OK-807);
   - **routines** (OK-127: bedtime and school), the web rules and always-allowed apps (OK-128), the rules summary and the child transparency DTO (OK-129);
   - **alerts** (OK-133 writer and kinds, OK-134 the bell, OK-135 the Requests and alerts screen; CCb-4, CCb-15);
   - **Activity** (OK-136 – OK-138) and **a child's day** (OK-130 – OK-132, "who looked");
   - turning on the six remaining `test.fixme` journeys as each lands, and UAT-28 – UAT-30.
3. **Then E2, the child computer app** (OK-202 – OK-207, OK-220, OK-221): the tray popover, AskMore and the lock screen on the stubbed-bridge Playwright plan (`tests/native/README.md` §1), the platform guards that turn "unsupported" into real protection (and set `FAMILY_PROTECTION_MIN_VERSIONS`), and **OK-126b**'s nightly Windows/macOS run. E2 planning still waits for O-5 and Q-16.
4. Regenerate [07-traceability.md](07-traceability.md) after each story (`python3 -I sdlc-openkin/scripts/gen-traceability.py`).

## 8. Batch 2b: the rest of Epic 1's parent web app (closed 2026-11-07)

### 8.1 What Batch 2b delivers

**31 stories, 116 points (16 of them safeguards)** in four waves of parallel lanes (stories §8; 04 notes, "(Batch 2b, wave A–D)"), then the Phase 4 gate's fixes in two lanes, merged at `b73a70d`, and two fixes from Phase 5 (`ec3df03`, `7da0bce`). With it, every Epic-1 FR has built and tested scope (07 §2): the parent web app is feature-complete for E1; the child's side waits for E2.

| Area | Stories | What now holds |
|---|---|---|
| **Rules** | OK-127, OK-128, OK-129 | Bedtime and school routines across midnight and DST, with "Maya differs" and Reset; websites (four categories with their source, SafeSearch, ≤ 500 sites, links normalised, **help lines refused inline and by the API**), always-allowed apps, grants from approved requests with Remove; the rule facts and **`ChildTransparencyDTO`**, one builder for the parent's preview and the device |
| **A child's day and Activity** | OK-130, OK-131, OK-136, OK-137, OK-138 | Detail for under-13s (apps with rule notes, sites, titles where the child's **and** the region's flag are on); **category only for teens**, with "TEEN · 15" and "Blocked today: n tries" and 0 seeded strings in the DOM; help-line visits never shown |
| **Who looked** | OK-132 | One view per viewer, child and surface per 10 minutes, audited; the parents' list and the child's list are the same, profile changes by field name only |
| **Alerts and the bell** | OK-133, OK-134, OK-135 | Ten alert kinds with a schema per tier, shaped at read (a stored detail alert reads in category form after the 13th birthday), dedupe, the extension-off alert inline in the heartbeat; the bell's words shaped at read from catalogue keys ("9+" in its name); unblock requests with Allow; the alerts list with paging |
| **Child parity** | OK-139 | The child's device reads its own day, Activity, alerts, requests, who looked and transparency, deep-equal to the parents', 30 reads a minute, a `data_access_log` row on sustained reads |
| **Children** | OK-140, OK-141, OK-142a, OK-142b, OK-143, OK-144a, OK-144b, OK-158, OK-110b | Add a child (ISO jurisdiction, language, time zone, ≤ 5, under 18, **private by default**); the Family tab and child settings (edit with field names in the audit, a time zone from the next midnight, the preview); **a teen's downgrade held until a device that can show it delivers it, then 7 days**; remove a child with step-up and the typed name (erasure, keep-list, tombstone, the computer's signed `ended`); re-enrolment across families |
| **Connect devices** | OK-145, OK-146 | Four options from `config_flags`, the lines, online and last seen, the refetch to Connected; the consent states |
| **Removal protection, rest** | OK-163b | The attempt alert (case (d), counted 24 h, idempotent events, an administrator's removal apart), the `removal` request; Review → Allow answers it (CCc-6) |
| **E1 exit** | OK-147, OK-148, OK-150b, OK-151, OK-152, OK-153 | Seed v2 (every state, four consent families); retention (90/30 days, ended devices scrubbed after 7); the board review (10 boards, screenshots per profile); log scrubbing and the E1 metrics with alarms and runbooks; **the weekly privacy check** (Sev-1); the performance budget (1k and 3k families locally within budget; 10k in staging) |

### 8.2 Gates

| Gate | Result | Resolution |
|---|---|---|
| [Code review 1, Batch 2b](04-code-review1-batch2b.md) | **Passed**: no Critical or High; three Medium (CR1c-1 a reopened silence lost its informational form, CR1c-2 the privacy check's false Sev-1 for a non-Canadian child on a Canadian help line, CR1c-3 the teen limit key) and Lows | All fixed test-first (gate lane 2), or tests added for the surviving mutants (CR1c-6, -7, -9) |
| [Code review 2, Batch 2b](04-code-review2-batch2b.md) | **Passed** with **1 High** (CR2c-1: another family's approval could end a protected computer), 5 Medium, 1 Low | Fixed (lane 1 with CCc-3; CR2c-2 child removal step-up, CR2c-3 the region's titles kill switch, CR2c-4 the device scrub, CR2c-5 the teen boundary in the database, CR2c-6 the fingerprint required) |
| [Code counsel, Batch 2b](04-code-counsel-batch2b.md) | **Three Critical** (CCc-1 the 7-day clock started on a device that shows nothing, CCc-2 the tombstone hold could be cancelled, CCc-3 a copied fingerprint ended another family's protected device) and further items | Fixed in two lanes (`bc52dcd`), resolution table in the counsel; follow-up stories **OK-165 – OK-168** and the beta-gate items (stories, "Batch 2b gate follow-ups"). Two **owner-default decisions** stand: CCc-1's "delivered means shown" (amends A-1/Q-18) and CCc-3's "no proof, no move" (FR-78/E16 vs FR-7) |
| Phase 5 e2e (this package) | **Found two defects, both fixed test-first:** **F-B2B-1** (the e2e harness ran the API as the database owner, bypassing RLS; `5a82d9a` red → `7da0bce` green) and **DEF-P5-B2B-01** (on a phone, the Answer dock covered Sign out in the open menu; `1f60e5f` red → `ec3df03` green); one flake made robust (`ccd4003`). At **`ccd4003`**: `pnpm e2e` **670 passed, 0 failed, 0 flaky, 14 skipped**, twice; the slice-1 exit passed twice; `e2e-agent.sh` green | [05 §1.0b, §4.3](05-functional-tests.md) |
| Phase 6 UAT dry-run (this package) | 21 scripts (UAT-28 – UAT-30 rewritten, UAT-43 – UAT-60 new): **19 pass**, 1 needs the designer, 1 needs staging; every safeguard of the batch exercised (teen category-only on day, Activity, alerts, bell and the device's mirror; who looked; erasure; the downgrade hold with CCc-1/CCc-2; the cross-family move with CCc-3; the attempt alert and the removal request; retention; the privacy check; the regional titles switch) | **DEF-UAT-B2B-01** (Minor: app ids and the 24-hour clock in the server-rendered transparency lines → OK-165); F-B2B-1 also fixed for UAT (§2b.0) ([06 scripts §4.4](06-uat-scripts.md)) |
| Phase 7 traceability | **36 of 38 Epic-1 FRs built and tested** (the other two: FR-3, a regression; FR-9, docs); 21 of 22 NFRs complete (NFR-18 partly: OK-154 is a document change); no flag | [07 §2 – §4](07-traceability.md) |

### 8.3 Test totals at `ccd4003`

| Suite | Count | Source |
|---|---|---|
| API (integration, real PostgreSQL) | **1080 passed**, 3 skipped (the opt-in perf harness), 2 todo | The gate-fix merge (`bc52dcd`), counsel resolution |
| Contracts (unit) | **344** | Same |
| Web (unit) | **583** (53 files) | Re-run at `ec3df03` |
| Rust | `rd-agent-core` 331 lib + the integration tests, `rd-agent`; clippy and fmt clean (one pre-existing Saturday-only test, 04 notes "lane 1, Runs") | The gate-fix merge |
| Parent web E2E (`pnpm e2e`) | **670 passed, 14 skipped, 0 failed** per run (228 per project: desktop 224, iPhone 14 223, Pixel 7 223; 1 stale fixme per project and 11 project-specific checks), twice | 05 §1.0b |
| Slice-1 exit / agent ↔ API | 1 passed per run, twice; E2E Track OK, E2E Family OK | 05 §1.0b |
| UAT dry-run | 21 scripts: 19 pass (75 API steps, 18 screen checks), 2 need people or staging | 06 scripts §4.4 |

### 8.4 Open items

**Owner actions**

| Item | What | Owner | Due |
|---|---|---|---|
| **A-1 / Q-18 as amended by CCc-1** | A downgrade is "delivered" only when a device that can show it reports it; today's desktop agent declares nothing, so a desktop-only teen's downgrade waits until E2's child app (UAT-46, checklist B2B-07) | Product owner | Before the beta |
| **CCc-3 default** | Another family's approval never ends a protected computer without the computer's signed `leaving` or the first family's Allow (FR-78/E16 vs FR-7; PRD §11, architecture §17 v1.2.8) | Product owner | Before the beta |
| **GitHub Actions** | Still unavailable (§7.4): no Batch 2b job has run on GitHub; every result is local | Owner (billing) | Now |
| **UAT sign-off, Batch 2b** | Checklist §9.1: the privacy officer (SG), the designer (UAT-58, the 10 boards), the product owner (the two decisions above) | QA lead (chair) | Before Batch 2b merges to `main` |
| **Staging** | UAT-52 step 3 (the Sev-1 privacy alarm pages on-call), UAT-57 steps 2–3, UAT-60 (10k families, k6, Lighthouse); still blocked by F-5 (no staging seed) | Ops | Beta gate |

**Engineering follow-ups**

| Item | What | Target |
|---|---|---|
| F-B2B-1 (rest) | `scripts/e2e-agent.sh` and the older UAT setup (§0.1) still run the API as the owner; move them to `rd_app` as the e2e harness now does | QA lead, next CI change |
| The stale fixme | `batch2.fixme.spec.ts` keeps one `test.fixme` that `add-child.spec.ts` supersedes; delete the file | Next web change |
| DEF-UAT-B2B-01 | Server-rendered transparency lines: app names, the reader's clock | OK-165 |
| OK-165 – OK-168, beta gate | Server-rendered child text; the removal request's cool-down and coalesced email; ops alarms for the device-move jobs; the attested-key ADR; the tamper producers (OK-207, OK-220/221) | Stories, "Batch 2b gate follow-ups" |
| DEF-UAT-B2-01, F-B2B-4 | Full display names in the agent's answer line and in `already_answered` | OK-125 follow-up / OK-139 |

### 8.5 Next steps

1. **Owner:** decide A-1/CCc-1 and the CCc-3 default; restore GitHub Actions and run the workflow at the branch head; sign UAT for Batch 2 (§7.3) and Batch 2b (checklist §9.1) after people run the scripts (phone and desktop, EN and FR, one Windows and one macOS computer for the agent).
2. **E2, the child computer app** (OK-202 – OK-207, OK-220, OK-221): it shows the downgrade notice (and declares `downgrade_notice`, which starts CCc-1's clock), renders the child's transparency (with OK-165), sends removal attempts, and makes protection real on Windows and macOS; OK-126b's nightly Windows/macOS run.
3. **Staging:** the F-5 seed task, then UAT-52/57/60 and OK-153 at 10k families.
4. Regenerate [07-traceability.md](07-traceability.md) after each story (`python3 -I sdlc-openkin/scripts/gen-traceability.py`).
