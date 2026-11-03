# 07 — Traceability matrix (Epic 1)

**Version:** v1.2 (v1.1: slice 2g, OK-162, OK-163a and OK-164 built and tested; the generator counts stories built after Batch 1. **v1.2: Batch 2 / slice 1 built and tested (21 stories); the generator reads bare story headings, labels Batch 2 apart from slice 2g, scans the slice-1 exit spec, the web `.test.tsx` files and every Rust `#[test]`**) · **Date:** 2026-11-03 · **Branch:** `sdlc/parent-web` (head `13c0667`)
**Chain:** brief goal → PRD goal → FR/NFR → architecture section and ADR → story → test (unit, integration, e2e) → UAT script.
**Inputs:** [brief.md](brief.md) and [00-brief-summary.md](00-brief-summary.md) §4 · [01-prd.md](01-prd.md) v1.3.1 (v1.4.3 for the §4 regeneration of 2026-11-02) · [02-architecture.md](02-architecture.md) v1.1.1 (v1.2.4) and [02-adrs/](02-adrs/) · [03-stories.md](03-stories.md) v1.1 (v1.2.4) · the test sources · [05-functional-tests.md](05-functional-tests.md) §2 (e2e results; v1.1) · [06-uat-scripts.md](06-uat-scripts.md) §3–§4 (UAT mapping and dry-run results, §4.2 for slice 2g) · [04-implementation-notes.md](04-implementation-notes.md) (which stories are built after Batch 1).

Everything in §4 is **generated** by [`scripts/gen-traceability.py`](scripts/gen-traceability.py), which greps the IDs out of the documents and the test files. Nothing in the tables is typed by hand. To regenerate it, run this from the repository root and replace §4 with the output:

```bash
python3 -I sdlc-openkin/scripts/gen-traceability.py > /tmp/trace.md
```

---

## 1. How the matrix is built

| Link | Source, and how it is read |
|---|---|
| **Brief goal** (B1–B5) | `00-brief-summary.md` §4: **B1** one place for every rule · **B2** the child sees the same · **B3** enforced reliably, tamper alerts · **B4** privacy line safe · **B5** a sellable "family computers" product first. |
| **PRD goal → brief goal** | A fixed rule from the goal texts: G-1 → B1, G-2 → B3, G-3 → B3, G-4 → B2, G-5 → B4, G-6 → B5. |
| **FR → PRD goal** | First, the goal rows and §8 metric rows that name the FR. Then, the `G-n` in the primary stories' "Traces to" lines. If neither gives a goal, the FR's PRD section decides: §5.1 safeguards → G-5; §5.2 consent → G-1, G-5; §5.3 children and §5.4 devices → G-1; §5.5 rules and §5.6 Today → G-2; §5.7 requests and alerts → G-2, G-4; §5.8 activity → G-4, G-5; §5.14 iOS → G-2, G-3; §5.16 enablers → G-1. The PRD has no per-FR goal column, so the section rule is the only editorial step. It is written in the script, not applied by hand. |
| **Epic-1 FR set** | Stories §7.1, which was itself generated from the "Traces to" lines. It holds 38 FRs: the PRD's **25 core** E1 FRs, the rework FRs (FR-2, FR-14, FR-18, FR-29, FR-39 guard), the API- or schema-only FRs (FR-1, FR-7, FR-70), FR-87 (slice 2g, stories v1.2), the regression FR-3, the enabler FR-48, the supporting FR-8 and the carried FR-9. The 11 stretch FRs are listed separately (§4 C). |
| **Architecture** | The numbered sections of `02-architecture.md` whose text names the FR. The first four are shown. Appendix A is excluded. |
| **ADRs** | The ADR files that name the FR, plus the ADRs in the primary stories' "Traces to" lines. |
| **Stories** | The primary and supporting columns of stories §7.1. **Bold** = built: in Batch 1 (stories §10.2), or, marked **(2g)**, after it — a story is built after Batch 1 when `04-implementation-notes.md` has a top-level section for it (`# OK-162 (Batch 2, v1.2): …`; v1.1 of this matrix: OK-162, OK-163a, OK-164). (B2) = Batch 2 (§10.5). (B2b) = Batch 2b (the story's `**Batch:** 2b`). **v1.2:** a bare heading (`# OK-114`) counts too; a built story is labelled **(B2)** when it is Batch 2 and **(2g)** when its story header says `**Slice:** 2g`; an unbuilt §10.5 story would read "(B2, planned)". |
| **Tests** | Every `describe`/`it`/`test` (a title written as a template literal, e.g. `` `at ${width}px…` ``, matches the 05 row that names each value) in `apps/api/test/**`, `packages/contracts/test`, `apps/web/src/**/*.test.ts` and `tests/e2e/specs`, and every `#[test]` in `rd-agent-core` `family_rules.rs` and `tests/family_rules_fixture.rs`. A test carries the IDs in its titles and its file's header comment (for e2e, also the comments in its body). **v1.2:** also `apps/web/src/**/*.test.tsx`, the slice-1 exit (`tests/e2e/slice1/*.spec.ts`) and every `#[test]` in the agent's crates (`agent/crates/*/src/**`, `agent/crates/*/tests/*`), which carry the **built** story IDs their file names (a comment about a later story credits nothing); an e2e test that names stories in its title or body carries only those, and the file header counts only for a test that names none. **Unit:** contracts, web, Rust `src`, and the API's type-level files (`*-types.test.ts`, `i18n.test.ts`). **Integration:** every other API test (a real PostgreSQL 16, no mocks) and Rust `tests/`. **E2E:** Playwright, with the desktop-chromium result from the 05 §2 coverage matrix (not the §2.1 per-AC tables). |
| **UAT** | 06 §3 (script → FRs), with the 06 §4 dry-run result: pass, FAIL step, or pending (Batch 2 scripts are not run yet). |
| **Status** | **built and tested (Batch 1 / slice 2g):** every primary story is built. **partly built (Batch 1 / slice 2g):** some primary stories are built, and the rest are in Batch 2, Batch 2b or later. **planned Batch 2:** no primary story is built, and at least one is in §10.5. **later:** slices 2a–X. **regression:** built before the SDLC run. A **⚠ … NO TEST FOUND** flag is set when the FR is claimed built (fully, in part, or before this run) and no unit or integration test, and no passing e2e test, names the FR or one of its built primary stories. |

## 2. Coverage summary

**Epic-1 FRs: 38.** **v1.2 (Batch 2, slice 1):** the 21 Batch 2 stories are built and tested, so the six FRs that were "planned Batch 2" move: FR-1, FR-18, FR-34 and FR-35 are **built and tested (Batch 2)**, and FR-36 and FR-78 are **partly built (Batch 2)** (the rest of each is in later stories: OK-139's parity and OK-135's unblock screens for FR-36; OK-110b's cross-family re-enrolment for FR-78). FR-21, FR-22, FR-29 and FR-31, partly built by Batch 1's API, are now **complete** with Batch 2's screens and agent. Nothing is "planned Batch 2" any more.

| Status | FRs | Which |
|---|---|---|
| Built and tested (Batch 1) | **6** | FR-5, FR-6, FR-39, FR-42, FR-70, FR-77 |
| **Built and tested (Batch 1 and Batch 2)** (v1.2) | **4** | FR-21, FR-22, FR-29, FR-31 |
| **Built and tested (Batch 2)** (v1.2) | **4** | FR-1, FR-18, FR-34, FR-35 |
| Partly built (Batch 1) | **2** | FR-48, FR-79 (rest later) |
| **Partly built (Batch 2)** (v1.2) | **2** | FR-36, FR-78 (rest later) |
| Partly built (slice 2g) | **2** | FR-7 (rest: OK-163b, Batch 2b; OK-129 and the device builds, later), FR-87 (rest: OK-163b) |
| Later (slices 2a–X) | **16** | FR-2, FR-4, FR-8, FR-13, FR-14, FR-17, FR-23, FR-25, FR-26, FR-30, FR-32, FR-37, FR-43, FR-44, FR-45, FR-47 |
| Regression (built before this run) | **1** | FR-3 ⚠ |
| Carried, done in the PRD (docs only) | **1** | FR-9 |

**The PRD's 25 core E1 FRs:** 9 built and tested (FR-5, FR-6, FR-21, FR-22, FR-31, FR-34, FR-35, FR-42, FR-77), 3 partly built (FR-36, FR-78, FR-79) and 13 later. **20 of the 38 FRs (53%) have some built and tested scope, and 14 (37%) are complete.** Batch 1 (74 points), slice 2g's built stories (11) and Batch 2 (85) are 170 of Epic 1's 287 points (59%).

**Every built FR has tests.** All 20 FRs with built scope have integration tests against a real PostgreSQL. Every Batch 2 story (§4 F, "Batch 2") has unit or integration tests (Rust counted since v1.2), except OK-126, which is test-only and proved by its passing slice-1 exit journey; the screen stories also have passing e2e journeys. Batch 2's UAT scripts (UAT-21 – UAT-27, UAT-39 – UAT-42) were dry-run on 2026-11-03 (06 §4.3; the results show in §4 B and F).

**NFRs in E1 (stories §7.2): 22.**
- 8 are complete at their E1 scope and tested: NFR-1 and NFR-8 (Batch 1); **NFR-5, NFR-14 and NFR-24** (Batch 2: the egress listener and the dependency allow-list, the offline Today and the agent's offline enforcement, the slice-1 exit and the contract gate); **NFR-6, NFR-7 and NFR-25** (Batch 1 and Batch 2: the public write path, the device-key signatures, the zod ↔ Rust gate).
- 12 are partly built, and every one of them has tests (§4 D), among them NFR-3 now (OK-161's keep-list; retention is OK-148), NFR-15, NFR-16, NFR-21 and NFR-22 (the four slice-1 screens and the quality gate on every route; the other screens are later).
- 2 are later: NFR-18 and NFR-26.

**Goals.** Epic-1 FRs reach G-1, G-2, G-3, G-4 and G-5. **G-6 (B5, "R1 proves people will pay") has no Epic-1 FR**: it is delivered by E3 (billing, the paid beta) and the §9.3 beta, not by the parent web app.

## 3. Gaps and flags

| # | Flag | Evidence | Action |
|---|---|---|---|
| T-1 | **FR-3 (minors only) is claimed built, and no test names it.** FR-3 is the only FR the script flags. | No test names FR-3 or OK-140 (its primary story, which is later). It **is** tested without an ID: `apps/api/test/family.test.ts` posts a child born in 2008 and expects 422 `adult` (around line 123). The 18+ case is also in UAT-19, and OK-104 AC6 covers it. | This is a tagging gap, not a coverage gap. Add "FR-3" to that test's title, or let OK-140 own it. Owner: Eng lead, with OK-140. |
| T-2 | **FR-2 is shown on the web, but its E1 story is not built, and the live text is wrong for teens** (DEF-UAT-01, Major). | UAT-04 step 5 FAIL: for a teen, `/v1/family/children/:id/transparency` lists "Which apps you use and for how long each day". FR-2 is "later" (OK-129, OK-139, OK-158). | **Fixed** 2026-11-02: the teen lines now say time and blocks by category, never apps (EN, FR), with an API test. OK-129 keeps the DTO. |
| T-3 | **Three e2e journeys fail on safeguard-adjacent quality bars**: FR-6/RK-9 (Track page, BUG-1), NFR-16 (`lang`, BUG-2) and NFR-15 (axe on Today and Rules, BUG-3). | 05 §2: 4 failures per project (11 pass, 4 fail, 13 fixme). The API side of FR-6 passes (`track-routes` › API 403). | **Fixed** 2026-11-02: 15 pass, 0 fail, 13 fixme per project, twice in a row; `web-e2e` is blocking. Make it a required check ([README.md](README.md) §5). |
| T-4 | **The Batch 2 FRs have their tests written ahead, but they don't run.** | 13 `test.fixme` journeys per project (`batch2.fixme.spec.ts`, plus `today` and `i18n` OK-121). UAT-21 to UAT-30 are pending. | Turn on each fixme in its story's PR (05 §2). |
| T-5 | **Nine core FRs have no e2e journey, not even a fixme.** | FR-5 is covered only through the Today journeys, which the script maps to OK-120 (a supporting story), not to FR-5's primary stories. FR-42 is API-only by design, and its integration and UAT tests run in Batch 1. FR-4, FR-23, FR-25, FR-26, FR-30, FR-45 and FR-47 are later, and there is no journey for them in `tests/e2e` yet. | Add journeys with slices 2a (Rules: FR-23, FR-25, FR-26, FR-30), 2b and 2d (FR-45, FR-47) and 2e (FR-4). OK-150a's DOM tier sweep covers FR-5 on every route from Batch 2. |
| T-6 | **NFR-3 (retention), NFR-5 (no third-party egress), NFR-18 (privacy by default) and NFR-26 (incident register) have no test yet.** | §4 D: 0 tests. Their stories are OK-148, OK-150a, OK-140 and OK-139, plus OK-401 in E4. | NFR-5 lands in Batch 2 (OK-150a). The others are in slices 2e and X, and E4. |
| T-7 | **v1.1: removal protection is built on the server and the parent's screens, but on no child device.** | FR-7 and FR-87 are "partly built (slice 2g)". OK-220, OK-221, OK-511 and OK-807 are outside Epic 1 and not built; UAT-38 is pending build. | Until they ship, the child's line must stay "Your parent is told if Openkin is removed." (FR-7; OK-129). Plans: `tests/native/README.md` §4. Android starts with the RK-19 Play pre-review. |
| T-8 | **v1.1: OK-163b (the attempt alert and the `removal` request) has no test and no UAT script yet.** | Batch 2b; UAT-34 step 5 records that no alert is written today. | Its e2e joins `removal-protection.spec.ts` (OK-163b DoD); its UAT steps join UAT-32 and UAT-34. |
| T-9 | **v1.1: two slice 2g ACs were not in the e2e suite:** OK-162 AC7 (Playwright at 1024 and 1440 px) and AC1/AC8 (dark mode on the rendered page). | 05 §2.2 G-1. | **Closed** in Phase 5: three `hig.spec.ts` tests added; green in run 3. |
| T-10 | **v1.1: the matrix only knew Batch 1 as "built".** | Before v1.1 the generator read "built" from stories §10.2 only, so FR-7 and FR-87 showed "planned Batch 2" and `removal-protection.spec.ts` showed `[?]` (05 did not list it). | **Fixed:** the generator also reads the story sections of `04-implementation-notes.md` and Batch 2b; 05 §2 lists both slice 2g specs; every e2e entry now maps (`[pass]` or `[fixme]`). |

| T-11 | **v1.2: the Batch 2 fixmes are on.** | T-4's 13 fixme journeys per project: Today, Rules, Requests and `/connect` are now real tests (05 §2); 6 per project remain, for slices 2b, 2d, 2e and 2f. UAT-21 – UAT-27 were rewritten against the build and UAT-39 – UAT-42 added. | T-4 is **closed** for Batch 2. |
| T-12 | **v1.2: NFR-5 has its test.** | T-6: the egress listener on every route (`quality-gate`, `pwa`) and `dependencies.test.ts` (OK-150a). NFR-3 has OK-161's keep-list tests; its retention part (OK-148), NFR-18 and NFR-26 have none yet. | T-6 is closed for NFR-5. |
| T-13 | **v1.2: OK-126's nightly Windows/macOS half and AC5 moved to OK-126b** (Batch 2 review CR1b-2). The OS keychain path of OK-157 AC2 is run by nothing. | §4 F shows OK-126 as built (its Linux journey passes); OK-126b is backlog, outside the Batch 2 count. | Plan: `tests/native/README.md` §5; manual Windows and macOS runs of UAT-21, 24, 27 and 39 until then (checklist §6). |
| T-14 | **v1.2: the generator did not see Batch 2.** | Three stories have bare note headings (`# OK-109b`, `# OK-114`, `# OK-117`), so v1.1's pattern missed them; Batch 2 and slice 2g were both labelled "2g"; the slice-1 exit spec (`tests/e2e/slice1/`), the web `.test.tsx` files and the Rust tests outside `family_rules` were not scanned, so OK-157, OK-115b, OK-117, OK-125 and OK-126 had no tests; `batch2.fixme.spec.ts`'s header credited its old stories with the remaining fixmes. | **Fixed** in the generator (v1.2), §1. |
| T-15 | **v1.2: the agent and the child's side are proved on Linux only, and the child sees nothing yet.** | FR-1's device notice and FR-2 ("what my parent can see") are E2/slice 2a (OK-202, OK-129, OK-139); the CLI prints no first-run notice (checklist B2-02: N/A). | E2; slice 2a. |
| T-16 | **v1.2: no CI run on GitHub for Batch 2.** | Actions runners are unavailable (minutes/billing), so "Slice 1 exit", "Contracts (zod ↔ Rust)", `batch1-exit` and `web-e2e` have only local results (05 §1.0a). | Owner: restore Actions, run once, make them required (README §7.4). |

**Nothing is claimed built without a test, apart from T-1 (FR-3, a tagging gap).**

---


## 4. Generated matrix

<!-- generated by sdlc-openkin/scripts/gen-traceability.py; do not edit by hand -->

### Summary (generated)

| Status | FRs |
|---|---|
| built and tested (Batch 1 and Batch 2) | 4 |
| built and tested (Batch 1) | 6 |
| built and tested (Batch 2) | 4 |
| partly built (Batch 1) | 2 |
| partly built (Batch 2) | 2 |
| partly built (slice 2g) | 2 |
| later (slices 2a–X) | 16 |
| regression (pre-SDLC build) | 1 |
| carried, done in PRD v1.3.1 (docs) | 1 |
| **Total Epic-1 FRs (stories §7.1)** | **38** |

**Flagged — claimed built with no unit/integration test or passing e2e found:** FR-3.

Tests scanned: 1590 (unit 861, integration 652, e2e 77).

### Goal roll-up (generated)

| PRD goal | Brief goal | Epic-1 FRs | Built and tested / partly built / planned Batch 2 / later or other |
|---|---|---|---|
| G-1 | B1 | FR-13, FR-14, FR-17, FR-18, FR-48, FR-79, FR-87 | 1 / 3 / 0 / 3 |
| G-2 | B3 | FR-21, FR-22, FR-23, FR-25, FR-26, FR-29, FR-30, FR-31, FR-32, FR-34, FR-35, FR-36, FR-37, FR-39, FR-70 | 8 / 1 / 0 / 6 |
| G-3 | B3 | FR-70 | 1 / 0 / 0 / 0 |
| G-4 | B2 | FR-34, FR-35, FR-36, FR-37, FR-39, FR-42, FR-43, FR-44, FR-45, FR-47 | 4 / 1 / 0 / 5 |
| G-5 | B4 | FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-42, FR-43, FR-44, FR-45, FR-47, FR-77, FR-78, FR-79 | 5 / 3 / 0 / 9 |
| G-6 | B5 | — | 0 / 0 / 0 / 0 |

### A. Epic-1 FR → goal → architecture → stories → status

| FR | PRD § · pri | E1 scope | PRD goal → brief goal | Architecture § | ADRs | Primary stories (**built**: Batch 1; (B2) Batch 2; (2g) slice 2g) | Supporting | Status |
|---|---|---|---|---|---|---|---|---|
| FR-1 | §5.1 · SG | API (schema) | G-5 → B4 | §3.2, §5.3, §6.2, §8.2 | ADR-0003, ADR-0008, ADR-0016 | **OK-118** (B2) | OK-113, OK-145 | built and tested (Batch 2) |
| FR-2 | §5.1 · SG | rework | G-5 → B4 | §3.2, §3.3, §5.2, §5.3 | ADR-0006, ADR-0012, ADR-0016 | OK-129, OK-139, OK-158 | OK-113 | later (slices 2a–X) |
| FR-3 | §5.1 · SG | regression | G-5 → B4 | §3.3, §4.2, §4.3, §5.2 | ADR-0004, ADR-0016 | OK-140 | — | ⚠ regression (pre-SDLC build) — NO TEST FOUND |
| FR-4 | §5.1 · SG | core (downgrade rule) | G-5 → B4 | §3.2, §3.3, §4.2, §4.3 | ADR-0006, ADR-0008, ADR-0013 | OK-142a, OK-142b, OK-143 | OK-104, OK-140, OK-141, OK-110b, OK-158 | later (slices 2a–X) |
| FR-5 | §5.1 · SG | core | G-5 → B4 | §3.3, §4.3, §4.4, §5.2 | ADR-0006, ADR-0011, ADR-0012 | **OK-105a**, **OK-105b**, **OK-116b** | OK-101a, OK-119, OK-120, OK-121, OK-130, OK-131, OK-133, OK-134, OK-136, OK-138, OK-147, OK-150a, OK-152 | built and tested (Batch 1) |
| FR-6 | §5.1 · SG | core | G-5 → B4 | §3.2, §3.3, §4.2, §5.1 | ADR-0001, ADR-0007, ADR-0011, ADR-0013, ADR-0014 | **OK-116a**, **OK-102** | OK-151 | built and tested (Batch 1) |
| FR-7 | §5.1 · SG | API (protection fact; v1.2: protection contract, approvals, attempt alert, screens; v1.2.1: release states, `protection_until`; v1.2.2: effective state, row (e), trusted time) | G-5 → B4 | §3.2, §6.6, §8.2, §8.5 | ADR-0004, ADR-0006, ADR-0008, ADR-0016 | OK-129, **OK-163a** (2g), OK-163b (B2b), **OK-164** (2g) | — | partly built (slice 2g); rest Batch 2b and later |
| FR-8 | §5.1 · SG | core (retention) | G-5 → B4 | §3.2, §3.3, §4.4 | ADR-0007, ADR-0010 | OK-148 | OK-144a | later (slices 2a–X) |
| FR-9 | §5.1 · SG | carried (N-4) | G-5 → B4 | §3.2, §3.3, §4.3, §4.4 | ADR-0008, ADR-0016 | OK-154 | OK-163a | carried, done in PRD v1.3.1 (docs) |
| FR-13 | §5.3 · M | core | G-1 → B1 | §3.2, §3.3, §4.2, §4.3 | ADR-0007, ADR-0013 | OK-140, OK-141 | OK-104 | later (slices 2a–X) |
| FR-14 | §5.3 · M | rework | G-1 → B1 | §3.3, §4.2, §4.3, §4.4 | ADR-0001, ADR-0008, ADR-0013, ADR-0016 | OK-144a, OK-144b, OK-158 | OK-159, OK-161 | later (slices 2a–X) |
| FR-17 | §5.4 · M | core | G-1 → B1 | §3.2, §3.3, §4.2, §4.3 | — | OK-145 | OK-156, OK-120 | later (slices 2a–X) |
| FR-18 | §5.4 · M | rework | G-1 → B1 | §3.2, §3.3, §4.2, §5.2 | ADR-0003, ADR-0004, ADR-0008, ADR-0013, ADR-0014 | **OK-109a** (B2), **OK-109b** (B2), **OK-110a** (B2), **OK-111** (B2), **OK-157** (B2) | OK-155, OK-110b, OK-145 | built and tested (Batch 2) |
| FR-21 | §5.5 · M | core | G-2 → B3 | §3.2, §3.3, §4.2, §5.2 | ADR-0008 | **OK-112**, **OK-114** (B2) | OK-115a, OK-126, OK-127 | built and tested (Batch 1 and Batch 2) |
| FR-22 | §5.5 · M | core | G-2 → B3 | §4.3, §8.5 | ADR-0007, ADR-0008 | **OK-112**, **OK-114** (B2) | OK-120 | built and tested (Batch 1 and Batch 2) |
| FR-23 | §5.5 · M | core | G-2 → B3 | — | — | OK-127 | — | later (slices 2a–X) |
| FR-25 | §5.5 · M | core | G-2 → B3 | §4.2, §4.3, §5.2, §13.1 | ADR-0005, ADR-0011 | OK-128 | OK-112 | later (slices 2a–X) |
| FR-26 | §5.5 · M | core | G-2 → B3 | §3.2, §3.3, §4.3, §5.2 | ADR-0005, ADR-0011, ADR-0012 | OK-128 | — | later (slices 2a–X) |
| FR-29 | §5.5 · M | rework (agent client) | G-2 → B3 | §3.2, §3.3, §4.2, §5.3 | ADR-0003, ADR-0008, ADR-0009 | **OK-113**, **OK-115a**, **OK-115b** (B2) | OK-111, OK-156, OK-157, OK-112, OK-118, OK-126 | built and tested (Batch 1 and Batch 2) |
| FR-30 | §5.5 · M | core | G-2 → B3 | §3.2, §3.3, §5.2, §5.5 | ADR-0006, ADR-0012 | OK-129 | — | later (slices 2a–X) |
| FR-31 | §5.6 · M | core | G-2 → B3 | §3.3, §4.3, §5.2, §13.1 | ADR-0006, ADR-0011 | **OK-120**, **OK-121** (B2) | OK-117 | built and tested (Batch 1 and Batch 2) |
| FR-32 | §5.6 · M | core | G-2 → B3 | §3.2, §3.3, §4.3, §5.2 | ADR-0006 | OK-130, OK-131 | — | later (slices 2a–X) |
| FR-34 | §5.7 · M | core (API) | G-2, G-4 → B2, B3 | §3.3, §4.3, §5.3, §8.2 | ADR-0009, ADR-0016 | **OK-122** (B2) | OK-160, OK-125, OK-163b | built and tested (Batch 2) |
| FR-35 | §5.7 · M | core (API) | G-2, G-4 → B2, B3 | §3.2, §5.3 | ADR-0009 | **OK-122** (B2) | OK-135 | built and tested (Batch 2) |
| FR-36 | §5.7 · M | core | G-2, G-4 → B2, B3 | §3.2, §3.3, §4.3, §5.2 | ADR-0008 | **OK-123** (B2), **OK-124** (B2), OK-135 | OK-160, OK-125, OK-126 | partly built (Batch 2); rest later |
| FR-37 | §5.7 · M | core | G-2, G-4 → B2, B3 | §3.2, §3.3, §4.2, §4.3 | ADR-0006, ADR-0011 | OK-133, OK-135 | OK-134 | later (slices 2a–X) |
| FR-39 | §5.7 · M | guard (every family email) | G-2, G-4 → B2, B3 | §3.2, §3.3, §4.2, §5.2 | ADR-0002, ADR-0009 | **OK-107**, **OK-159** | OK-122, OK-134 | built and tested (Batch 1) |
| FR-42 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §5.3 | ADR-0007, ADR-0011, ADR-0012 | **OK-116a** | OK-116b, OK-117, OK-118 | built and tested (Batch 1) |
| FR-43 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0006, ADR-0007, ADR-0011 | OK-136, OK-137 | — | later (slices 2a–X) |
| FR-44 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0006, ADR-0007, ADR-0011, ADR-0012 | OK-136, OK-138 | — | later (slices 2a–X) |
| FR-45 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.3, §5.2, §5.3, §6.5 | ADR-0006, ADR-0011 | OK-139 | OK-160, OK-137 | later (slices 2a–X) |
| FR-47 | §5.8 · M | core (API, logging, parent display) | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §4.4 | ADR-0010 | OK-132, OK-158 | OK-130, OK-136 | later (slices 2a–X) |
| FR-48 | §5.16 · R1 | enabler | G-1 → B1 | §3.3, §7.1, §13.2, §13.4 | — | **OK-119**, OK-147 | — | partly built (Batch 1); rest later |
| FR-70 | §5.14 · M | API (contract) | G-2, G-3 → B3 | §4.3, §5.3 | ADR-0007, ADR-0011 | **OK-116a** | — | built and tested (Batch 1) |
| FR-77 | §5.1 · SG | core | G-5 → B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0005, ADR-0006, ADR-0008, ADR-0012 | **OK-106**, **OK-105b**, **OK-116b** | OK-113, OK-119, OK-128, OK-129, OK-147, OK-152 | built and tested (Batch 1) |
| FR-78 | §5.1 · SG | core | G-5 → B4 | §3.3, §4.1, §4.2, §4.3 | ADR-0004, ADR-0007, ADR-0013, ADR-0014 | **OK-109a** (B2), **OK-110a** (B2), OK-110b | OK-161, OK-109b | partly built (Batch 2); rest later |
| FR-79 | §5.2 · M | core (gate) | G-1, G-5 → B1, B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0004, ADR-0016 | **OK-108**, OK-146 | OK-161, OK-155, OK-109a, OK-122, OK-163a | partly built (Batch 1); rest later |
| FR-87 | §5.4 · M | API and screens (v1.2; v1.2.1: step-up, idempotent code, `removal-started`; v1.2.2: step-up on the toggle, code removal end state, `REMOVAL_PROTECTION_DEFAULT`) | G-1 → B1 | §6.6, §8.2, §8.5, §16.1 | ADR-0004, ADR-0008, ADR-0016 | **OK-163a** (2g), OK-163b (B2b), **OK-164** (2g) | — | partly built (slice 2g); rest Batch 2b |

### B. Epic-1 FR → tests → UAT

Unit and integration columns list tests of the FR's **built** primary stories (and tests naming the FR). The e2e column also lists `test.fixme` journeys written ahead for unbuilt stories. Format: `file` (tests in file): first test name.

| FR | Unit | Integration (real Postgres; Rust `tests/`) | E2E (Playwright) [result in 05 §2] | UAT script (dry-run result) |
|---|---|---|---|---|
| FR-1 | `contract-fixtures.test.ts` (14): OK-118 the fixture registry › registers every *.v1.json fixture exactly once, an<br>`json-schema.test.ts` (5): OK-118 AC1: JSON Schema exported from the zod contracts › exports every family w<br>+3 file(s) | `contract_fixtures.rs` (8): every_fixture_is_registered_exactly_once | — | UAT-21 (pass) |
| FR-2 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-04 (FAIL step), UAT-07 (pass), UAT-29 (pending) |
| FR-3 | — | — | — | UAT-12 (pass), UAT-19 (pass) |
| FR-4 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-19 (pass) |
| FR-5 | `today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>`visibility-types.test.ts` (1): OK-105a AC2 typed DTO unions › compiles only if no category variant can carry a <br>+5 file(s) | `db-guard.test.ts` (12): OK-105b AC1 teen detail is refused by the database › refuses Sam’s apps, sites, <br>`today.test.ts` (12): OK-120 AC1 the Today call › returns the date, the family name and one card per c<br>+2 file(s) | `quality-gate.spec.ts` › Teen DOM sweep (OK-150a AC3, FR-5) › ${path} shows none of Sam’s seede **[pass]**<br>`today.spec.ts` › Today (OK-121) › Sam (a teen) sees categories only, and no seeded app, **[pass]** | UAT-02 (pass), UAT-03 (pass), UAT-04 (FAIL step), UAT-09 (pass), UAT-20 (pass), UAT-23 (pass), UAT-28 (pending), UAT-30 (pending), UAT-34 (pass) |
| FR-6 | — | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`family.test.ts` (15): family signup › creates a family on the Family plan, with a parent who isn’t tra<br>+1 file(s) | `track-routes.spec.ts` › Track routes for a family › the API answers 403 not_available to a par **[pass]**<br>`track-routes.spec.ts` › Track routes for a family › opening a Track page lands a family parent **[pass]** | UAT-06 (pass), UAT-08 (pass), UAT-10 (pass), UAT-20 (pass) |
| FR-7 | `protection.test.tsx` (19): Sheet (design-system.md §2: HIG sheet) › is a modal dialog named by its title, w<br>`requests.test.tsx` (1): a removal request links to Allow removal (OK-164) › Review opens Protection; Not<br>+6 file(s) | `family-devices.test.ts` (7): OK-164 GET /v1/family/devices › lists this family's children's devices only, by <br>`isolation.test.ts` (4): OK-101a AC3: cross-family ids answer 404 on every family endpoint › covers every<br>+6 file(s) | `removal-protection.spec.ts` › Removal protection (OK-164) › turn on through "Confirm it’s you", allo **[pass]**<br>`removal-protection.spec.ts` › Removal protection (OK-164) › Rules › Removal protection shows the sum **[pass]** | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-34 (pass), UAT-35 (pass), UAT-37 (pass), UAT-38 (pending), UAT-40 (pass) |
| FR-8 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | — |
| FR-9 | — | — | — | — |
| FR-13 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | `batch2.fixme.spec.ts` › Add a child (OK-141, slice 2e) › Québec hint, under-18 limit, then Con **[fixme]** | UAT-19 (pass) |
| FR-14 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-18 (pass) |
| FR-17 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | `batch2.fixme.spec.ts` › Connect devices (OK-145, slice 2f) › four device options with their st **[fixme]** | UAT-02 (pass), UAT-27 (pass) |
| FR-18 | `connect.test.tsx` (13): ApprovalForm (AC1) › asks to check the code on the screen in front of the parent<br>`connect.test.ts` (11): spokenCode (AC5: announced character by character) › spells the code with a spac<br>+6 file(s) | `device-enrolment.test.ts` (12): OK-111 AC1 enrolment with the device key returns the credential and the pinned k<br>`device-link-attestation.test.ts` (14): OK-109a AC1 the agent opens a request › stores a hashed secret, the fingerprint <br>+7 file(s) | `slice1-exit.spec.ts` › slice 1 exit: link and approve on /connect, a rule from Rules and +15  **[pass]**<br>`batch2.fixme.spec.ts` › Connect devices (OK-145, slice 2f) › four device options with their st **[fixme]**<br>`connect.spec.ts` › /connect approval (OK-109b) › approve a link code for Maya with the at **[pass]**<br>`connect.spec.ts` › /connect approval (OK-109b) › on another network, Approve waits for "I **[pass]**<br>+4 more | UAT-21 (pass) |
| FR-21 | `rules.test.tsx` (15): RulesTabs (AC1, AC7) › is a tablist named "Whose rules", with Everyone then one <br>`rules.test.ts` (17): durationText: the catalogue duration format (S2-24, shared DoD 4) › hours, hours<br>+1 file(s) | `family.test.ts` (15): family signup › creates a family on the Family plan, with a parent who isn’t tra<br>`rules-api.test.ts` (14): OK-112 AC1 GET a child’s rules › holds the document, the resolved rules, sources | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › tabs per child; a child’s Saturday, No limit, then Re **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › keyboard only: arrow keys between tabs, then set and  **[pass]**<br>`rules.spec.ts` › Rules: saving problems (OK-114 AC4, AC5; shared DoD 8) › a stale save  **[pass]**<br>+3 more | UAT-14 (pass), UAT-15 (pass), UAT-16 (pass), UAT-22 (pass), UAT-27 (pass) |
| FR-22 | `rules.test.tsx` (15): RulesTabs (AC1, AC7) › is a tablist named "Whose rules", with Everyone then one <br>`rules.test.ts` (17): durationText: the catalogue duration format (S2-24, shared DoD 4) › hours, hours<br>+1 file(s) | `family.test.ts` (15): family signup › creates a family on the Family plan, with a parent who isn’t tra<br>`rules-api.test.ts` (14): OK-112 AC1 GET a child’s rules › holds the document, the resolved rules, sources | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › tabs per child; a child’s Saturday, No limit, then Re **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › keyboard only: arrow keys between tabs, then set and  **[pass]**<br>`rules.spec.ts` › Rules: saving problems (OK-114 AC4, AC5; shared DoD 8) › a stale save  **[pass]**<br>+3 more | UAT-02 (pass), UAT-16 (pass), UAT-22 (pass) |
| FR-23 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | — |
| FR-25 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-05 (pass), UAT-16 (pass) |
| FR-26 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-05 (pass) |
| FR-29 | `heartbeat.test.ts` (6): heartbeat.v1 (OK-156) › accepts every valid body of the shared fixture<br>`api.rs` (18): connects_to_the_server_the_build_names_and_none_otherwise<br>+7 file(s) | `device-enrolment.test.ts` (12): OK-111 AC1 enrolment with the device key returns the credential and the pinned k<br>`family-rules-sync.test.ts` (16): OK-113 AC1/AC2 the signed payload › is an envelope signed by the current key, ho<br>+3 file(s) | — | UAT-04 (FAIL step), UAT-07 (pass), UAT-14 (pass), UAT-15 (pass), UAT-20 (pass), UAT-27 (pass) |
| FR-30 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-29 (pending) |
| FR-31 | `today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>`visibility-types.test.ts` (1): OK-105a AC2 typed DTO unions › compiles only if no category variant can carry a <br>+3 file(s) | `device-requests.test.ts` (1): OK-122 Today lists the open requests (OK-120 open_requests) › names each open re<br>`today.test.ts` (12): OK-120 AC1 the Today call › returns the date, the family name and one card per c | `batch2.fixme.spec.ts` › A child’s day (OK-131, slice 2b) › under-13: Maya’s day lists apps wit **[fixme]**<br>`i18n.spec.ts` › French › the sign-in and Today pages render in French **[pass]**<br>`i18n.spec.ts` › French › OK-121 AC8: durations follow the fr-CA format ("1 h 30", "25  **[pass]**<br>`pwa.spec.ts` › Offline Today (AC4, AC5) › offline, reopening shows the cached Today w **[pass]**<br>+11 more | UAT-02 (pass), UAT-23 (pass) |
| FR-32 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | `batch2.fixme.spec.ts` › A child’s day (OK-131, slice 2b) › under-13: Maya’s day lists apps wit **[fixme]**<br>`batch2.fixme.spec.ts` › A child’s day (OK-131, slice 2b) › teen: Sam’s day shows categories on **[fixme]** | UAT-30 (pending) |
| FR-34 | `device-requests.test.ts` (6): device-request.v1 (OK-122) › accepts every valid body of the shared fixture<br>`api.rs` (18): connects_to_the_server_the_build_names_and_none_otherwise | `device-request-reads.test.ts` (14): OK-160 AC1 today’s requests of the device’s child, newest first › lists open req<br>`device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh | `quality-gate.spec.ts` › Quality gate, ${lang === 'en' ? 'English' : 'French'} (OK-150a) › ${en **[pass]**<br>`today.spec.ts` › Today stays current and fails gently (OK-121 AC6, AC7) › the API fails **[pass]** | UAT-24 (pass), UAT-39 (pass) |
| FR-35 | `device-requests.test.ts` (6): device-request.v1 (OK-122) › accepts every valid body of the shared fixture<br>`api.rs` (18): connects_to_the_server_the_build_names_and_none_otherwise | `device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh | `today.spec.ts` › Today stays current and fails gently (OK-121 AC6, AC7) › the API fails **[pass]** | UAT-24 (pass) |
| FR-36 | `requests.test.tsx` (15): an open request (AC1, AC6) › reads "Maya asks for more time", "2 min ago · 25 mi<br>`requests.test.ts` (26): the card’s title (AC1; §5.9: a child’s own request is shown as asked, teen or no<br>+4 file(s) | `device-request-reads.test.ts` (14): OK-160 AC1 today’s requests of the device’s child, newest first › lists open req<br>`isolation.test.ts` (4): OK-101a AC3: cross-family ids answer 404 on every family endpoint › covers every<br>+2 file(s) | `batch2.fixme.spec.ts` › A child’s day (OK-131, slice 2b) › teen: Sam’s day shows categories on **[fixme]**<br>`requests.spec.ts` › Answer a time request, against the server (OK-124 AC1–AC4, AC7) › Maya **[pass]**<br>`requests.spec.ts` › Answer a time request, against the server (OK-124 AC1–AC4, AC7) › two  **[pass]**<br>`requests.spec.ts` › Answer a time request, against the server (OK-124 AC1–AC4, AC7) › a re **[pass]**<br>+11 more | UAT-24 (pass), UAT-25 (pass), UAT-39 (pass) |
| FR-37 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | `batch2.fixme.spec.ts` › A child’s day (OK-131, slice 2b) › teen: Sam’s day shows categories on **[fixme]** | UAT-28 (pending) |
| FR-39 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field | `device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh<br>`family-email-guard.test.ts` (10): OK-159 AC1 the registry › is every email a family member can receive; the E3/E7 <br>+3 file(s) | — | UAT-17 (pass), UAT-18 (pass), UAT-20 (pass), UAT-24 (pass), UAT-28 (pending), UAT-33 (pass) |
| FR-42 | — | `usage-ingest.test.ts` (18): OK-116a AC1 a valid body for Maya (detail tier) › upserts the day per child, dev | — | UAT-03 (pass), UAT-06 (pass), UAT-08 (pass), UAT-27 (pass) |
| FR-43 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | `batch2.fixme.spec.ts` › Activity (OK-137, OK-138, slice 2d) › under-13: Maya’s activity has We **[fixme]**<br>`batch2.fixme.spec.ts` › Activity (OK-137, OK-138, slice 2d) › teen: Sam’s activity is by categ **[fixme]** | UAT-30 (pending) |
| FR-44 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | `batch2.fixme.spec.ts` › Activity (OK-137, OK-138, slice 2d) › under-13: Maya’s activity has We **[fixme]**<br>`batch2.fixme.spec.ts` › Activity (OK-137, OK-138, slice 2d) › teen: Sam’s activity is by categ **[fixme]** | UAT-30 (pending) |
| FR-45 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-29 (pending) |
| FR-47 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field<br>`today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>+48 file(s) | `audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>`consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>+40 file(s) | — | UAT-30 (pending) |
| FR-48 | — | `batch1-exit.test.ts` (7): Batch 1 exit (§10.4) › 1. rules to the device channel: a parent PUT wakes a held<br>`seed.test.ts` (9): OK-119 AC1 the Moreno family › has Ana and Marc, Maya (12, CA-QC, French), Leo ( | — | UAT-01 (pass) |
| FR-70 | — | `usage-ingest.test.ts` (18): OK-116a AC1 a valid body for Maya (detail tier) › upserts the day per child, dev | — | UAT-08 (pass) |
| FR-77 | `device-requests.test.ts` (1): device-request.v1 (OK-122) › a protected target is a valid shape (the server ref | `db-guard.test.ts` (12): OK-105b AC1 teen detail is refused by the database › refuses Sam’s apps, sites, <br>`device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh<br>+2 file(s) | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]** | UAT-05 (pass), UAT-06 (pass), UAT-07 (pass), UAT-20 (pass), UAT-24 (pass), UAT-29 (pending), UAT-30 (pending) |
| FR-78 | `connect.test.tsx` (13): ApprovalForm (AC1) › asks to check the code on the screen in front of the parent<br>`connect.test.ts` (11): spokenCode (AC5: announced character by character) › spells the code with a spac<br>+1 file(s) | `device-link-attestation.test.ts` (14): OK-109a AC1 the agent opens a request › stores a hashed secret, the fingerprint <br>`device-links.test.ts` (1): device link requests › expires after five minutes (OK-109a)<br>+3 file(s) | `connect.spec.ts` › /connect approval (OK-109b) › approve a link code for Maya with the at **[pass]**<br>`connect.spec.ts` › /connect approval (OK-109b) › a code that expires while the page is op **[pass]**<br>`connect.spec.ts` › /connect approval (OK-109b) › no verified consent: 403 shows the conse **[pass]** | UAT-21 (pass) |
| FR-79 | — | `consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>`device-link-attestation.test.ts` (14): OK-109a AC1 the agent opens a request › stores a hashed secret, the fingerprint <br>+3 file(s) | — | UAT-01 (pass), UAT-12 (pass), UAT-13 (pass), UAT-20 (pass), UAT-21 (pass), UAT-35 (pass) |
| FR-87 | `protection.test.tsx` (19): Sheet (design-system.md §2: HIG sheet) › is a modal dialog named by its title, w<br>`requests.test.tsx` (1): a removal request links to Allow removal (OK-164) › Review opens Protection; Not<br>+6 file(s) | `family-devices.test.ts` (7): OK-164 GET /v1/family/devices › lists this family's children's devices only, by <br>`isolation.test.ts` (4): OK-101a AC3: cross-family ids answer 404 on every family endpoint › covers every<br>+6 file(s) | `removal-protection.spec.ts` › Removal protection (OK-164) › turn on through "Confirm it’s you", allo **[pass]**<br>`removal-protection.spec.ts` › Removal protection (OK-164) › Rules › Removal protection shows the sum **[pass]** | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-37 (pass), UAT-38 (pending) |

### C. Epic-1 stretch FRs (PRD Should; after the core is green)

| FR | Stretch story | Status |
|---|---|---|
| FR-23b | OK-171 | later (stretch) |
| FR-24 | OK-172 | later (stretch) |
| FR-26b | OK-173 | later (stretch) |
| FR-27 | OK-174 | later (stretch) |
| FR-28 | OK-175 | later (stretch) |
| FR-31b | OK-176 | later (stretch) |
| FR-32b | OK-177 | later (stretch) |
| FR-33 | OK-178 | later (stretch) |
| FR-37b | OK-179 | later (stretch) |
| FR-43b | OK-180 | later (stretch) |
| FR-46 | OK-181 | later (stretch) |

### D. Epic-1 NFR → stories → tests

| NFR | Stories (**built**) | Tests found (unit / int / e2e) | Status |
|---|---|---|---|
| NFR-1 | **OK-102**, **OK-104**, **OK-116a** | 5 / 55 / 2 | built and tested (Batch 1) |
| NFR-2 | **OK-105a**, **OK-105b**, **OK-116b**, **OK-119**, OK-138, OK-152 | 2 / 49 / 2 | partly built (Batch 1) |
| NFR-3 | **OK-161**, OK-132, OK-144a, OK-148 | 0 / 12 / 0 | partly built (Batch 2) |
| NFR-4 | **OK-107**, **OK-159**, OK-151 | 1 / 21 / 0 | partly built (Batch 1) |
| NFR-5 | **OK-149**, **OK-150a** | 82 / 0 / 15 | built and tested (Batch 2) |
| NFR-6 | **OK-101a**, **OK-101b**, **OK-102**, **OK-103**, **OK-155** | 0 / 77 / 2 | built and tested (Batch 1 and Batch 2) |
| NFR-7 | **OK-111**, **OK-157**, **OK-113**, **OK-115a**, **OK-115b** | 194 / 100 / 1 | built and tested (Batch 1 and Batch 2) |
| NFR-8 | **OK-102** | 0 / 26 / 2 | built and tested (Batch 1) |
| NFR-9 | **OK-108**, **OK-109a**, **OK-112**, **OK-123**, OK-132, OK-140, OK-142a, OK-142b, OK-144a, OK-158, **OK-163a** | 161 / 181 / 4 | partly built (Batch 1 and Batch 2 and slice 2g) |
| NFR-10 | **OK-120**, OK-153 | 1 / 13 / 0 | partly built (Batch 1) |
| NFR-11 | **OK-156**, **OK-113**, **OK-115b**, **OK-122**, **OK-123**, **OK-160**, **OK-125**, **OK-126**, OK-153 | 206 / 148 / 2 | partly built (Batch 1 and Batch 2) |
| NFR-14 | **OK-115b**, **OK-121**, **OK-149** | 266 / 9 / 26 | built and tested (Batch 2) |
| NFR-15 | **OK-109b**, **OK-114**, **OK-121**, **OK-124**, OK-131, OK-135, OK-137, OK-141, OK-144b, OK-158, OK-145, **OK-149**, **OK-150a** | 214 / 20 / 59 | partly built (Batch 2) |
| NFR-16 | **OK-107**, **OK-159**, **OK-109b**, **OK-157**, **OK-114**, **OK-121**, **OK-124**, OK-127, OK-128, OK-129, OK-131, OK-135, OK-137, OK-141, OK-144b, OK-158, OK-145, **OK-149**, **OK-150a** | 261 / 42 / 58 | partly built (Batch 1 and Batch 2) |
| NFR-17 | **OK-108**, **OK-161**, OK-146 | 0 / 41 / 0 | partly built (Batch 1 and Batch 2) |
| NFR-18 | OK-140, OK-154 | 0 / 0 / 0 | later |
| NFR-21 | **OK-109b**, **OK-114**, **OK-121**, **OK-124**, OK-134, **OK-149**, **OK-162** | 248 / 21 / 57 | partly built (Batch 2 and slice 2g) |
| NFR-22 | **OK-162**, **OK-164**, **OK-114**, **OK-121**, **OK-124**, OK-131, OK-135, OK-137, OK-141, OK-158, OK-145, **OK-150a**, OK-150b | 220 / 22 / 49 | partly built (Batch 2 and slice 2g) |
| NFR-23 | **OK-105b**, OK-151 | 0 / 23 / 0 | partly built (Batch 1) |
| NFR-24 | **OK-118**, **OK-126**, **OK-150a** | 66 / 8 / 3 | built and tested (Batch 2) |
| NFR-25 | **OK-103**, **OK-104**, **OK-118** | 50 / 39 / 0 | built and tested (Batch 1 and Batch 2) |
| NFR-26 | OK-139 | 0 / 0 / 0 | later |

### E. Batch 1 story → tests

| Story | Unit | Integration | E2E | UAT |
|---|---|---|---|---|
| OK-101a | 0 | 15 | 0 | UAT-09, UAT-20 |
| OK-101b | 0 | 10 | 0 | UAT-09, UAT-20 |
| OK-102 | 0 | 26 | 2 | UAT-08, UAT-09, UAT-10, UAT-11, UAT-20 |
| OK-103 | 0 | 20 | 0 | UAT-09, UAT-20 |
| OK-104 | 5 | 11 | 0 | UAT-03, UAT-19, UAT-20 |
| OK-105a | 2 | 10 | 0 | UAT-02, UAT-04, UAT-20 |
| OK-105b | 0 | 23 | 0 | UAT-03, UAT-05, UAT-06, UAT-20 |
| OK-106 | 0 | 8 | 1 | UAT-05, UAT-07, UAT-20 |
| OK-107 | 0 | 11 | 0 | UAT-17, UAT-18, UAT-20 |
| OK-108 | 0 | 29 | 0 | UAT-01, UAT-12, UAT-13, UAT-20 |
| OK-112 | 23 | 29 | 1 | UAT-05, UAT-14, UAT-16, UAT-20, UAT-22 |
| OK-113 | 0 | 32 | 0 | UAT-04, UAT-07, UAT-14, UAT-15, UAT-20 |
| OK-115a | 33 | 3 | 0 | UAT-15, UAT-20, UAT-27 |
| OK-116a | 0 | 18 | 0 | UAT-08, UAT-20 |
| OK-116b | 0 | 11 | 0 | UAT-03, UAT-06, UAT-20 |
| OK-119 | 0 | 16 | 0 | UAT-01, UAT-06, UAT-20 |
| OK-120 | 1 | 13 | 0 | UAT-02, UAT-04, UAT-20, UAT-23 |
| OK-159 | 1 | 12 | 0 | UAT-17, UAT-18, UAT-20 |

### F. Stories built after Batch 1 (Batch 2 and slice 2g) → tests

The stories with their own section in `04-implementation-notes.md`. E2E: the tests that carry the story ID (the slice-1 exit spec included), with the desktop-chromium result from 05 §2. Rust tests count under unit (`src/`) or integration (`tests/`).

| Story | Built in | Unit | Integration | E2E [result] | UAT (dry-run result) |
|---|---|---|---|---|---|
| OK-109a | Batch 2 | 1 | 31 | 3 [pass] | UAT-21 (pass) |
| OK-109b | Batch 2 | 24 | 14 | 7 [fixme, pass] | UAT-21 (pass), UAT-41 (pass) |
| OK-110a | Batch 2 | 6 | 13 | 0 [—] | UAT-21 (pass) |
| OK-111 | Batch 2 | 27 | 63 | 0 [—] | UAT-21 (pass) |
| OK-114 | Batch 2 | 32 | 2 | 6 [pass] | UAT-22 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-115b | Batch 2 | 169 | 5 | 0 [—] | UAT-27 (pass), UAT-40 (pass) |
| OK-117 | Batch 2 | 84 | 8 | 0 [—] | UAT-27 (pass) |
| OK-118 | Batch 2 | 45 | 8 | 0 [—] | — |
| OK-121 | Batch 2 | 44 | 4 | 15 [fixme, pass, —] | UAT-23 (pass), UAT-24 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-122 | Batch 2 | 24 | 19 | 1 [pass] | UAT-24 (pass), UAT-39 (pass) |
| OK-123 | Batch 2 | 69 | 54 | 0 [—] | UAT-24 (pass), UAT-25 (pass) |
| OK-124 | Batch 2 | 41 | 0 | 15 [fixme, pass, —] | UAT-24 (pass), UAT-25 (pass), UAT-39 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-125 | Batch 2 | 105 | 4 | 0 [—] | UAT-24 (pass), UAT-25 (pass), UAT-39 (pass), UAT-41 (pass) |
| OK-126 | Batch 2 | 0 | 0 | 1 [pass] | UAT-24 (pass), UAT-27 (pass) |
| OK-149 | Batch 2 | 56 | 0 | 11 [pass] | UAT-26 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-150a | Batch 2 | 21 | 0 | 2 [pass] | UAT-23 (pass), UAT-41 (pass) |
| OK-155 | Batch 2 | 0 | 17 | 0 [—] | UAT-21 (pass) |
| OK-156 | Batch 2 | 24 | 55 | 0 [—] | UAT-27 (pass), UAT-40 (pass) |
| OK-157 | Batch 2 | 46 | 15 | 1 [pass] | UAT-21 (pass), UAT-27 (pass), UAT-41 (pass) |
| OK-160 | Batch 2 | 64 | 22 | 0 [—] | UAT-24 (pass), UAT-39 (pass) |
| OK-161 | Batch 2 | 0 | 12 | 0 [—] | — |
| OK-162 | slice 2g | 39 | 1 | 7 [pass] | UAT-33 (pass), UAT-36 (pass), UAT-37 (pass), UAT-42 (pass) |
| OK-163a | slice 2g | 86 | 61 | 0 [—] | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-34 (pass), UAT-35 (pass) |
| OK-164 | slice 2g | 46 | 15 | 2 [pass] | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-34 (pass), UAT-35 (pass), UAT-36 (pass), UAT-37 (pass), UAT-40 (pass) |
