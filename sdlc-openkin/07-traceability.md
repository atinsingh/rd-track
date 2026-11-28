# 07 — Traceability matrix (Epic 1)

**Version:** v1.3 (v1.1: slice 2g, OK-162, OK-163a and OK-164 built and tested; the generator counts stories built after Batch 1. v1.2: Batch 2 / slice 1 built and tested (21 stories); the generator reads bare story headings, labels Batch 2 apart from slice 2g, scans the slice-1 exit spec, the web `.test.tsx` files and every Rust `#[test]`. **v1.3: Batch 2b built and tested (31 stories); the generator labels Batch 2b apart from Batch 2 and slice 2g and writes §4 G, the coverage gaps; every Epic-1 FR now has built and tested scope**) · **Date:** 2026-11-07 · **Branch:** `sdlc/parent-web` (head `ccd4003`)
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
| **Batch 2b (v1.3)** | A story is **Batch 2b** when its `04-implementation-notes.md` section is at or after the first wave heading (`# OK-133 (Batch 2b, wave A)`); the bare headings among them (`# OK-140`, `# OK-144a`) count too. OK-163b (a slice 2g story built in Batch 2b) is Batch 2b; OK-164 (heading "(Batch 2b, v1.2.2)", built with slice 2g before wave A) stays slice 2g. The generator finds the 31 stories of the batch exactly. A built Batch 2b story reads **(B2b)**; statuses name every batch that built a part ("Batch 2 and Batch 2b"). The new specs in `tests/e2e/specs` and the API, contract, web and Rust test files were already in the scanned paths; the e2e results come from 05 §2, which v1.3 extends with a row per new test (a templated title, e.g. `` `${board}: …` ``, is written as in the source so it matches). |
| **Coverage gaps (v1.3)** | §4 G, generated: (1) PRD FRs whose E1 column names Epic-1 work but that no story's "Traces to" reaches; (2) Epic-1 FRs with no primary story; (3) built stories with no unit or integration test and no passing e2e; (4) built stories with no e2e test carrying their ID, per batch (by design for server-only stories: listed for review); (5) stories built after Batch 1 that no UAT script names. |
| **Status** | **built and tested (Batch 1 / slice 2g):** every primary story is built. **partly built (Batch 1 / slice 2g):** some primary stories are built, and the rest are in Batch 2, Batch 2b or later. **planned Batch 2:** no primary story is built, and at least one is in §10.5. **later:** slices 2a–X. **regression:** built before the SDLC run. A **⚠ … NO TEST FOUND** flag is set when the FR is claimed built (fully, in part, or before this run) and no unit or integration test, and no passing e2e test, names the FR or one of its built primary stories. |

## 2. Coverage summary

**v1.3 (Batch 2b).** **All 36 Epic-1 FRs that need building are built and tested**: the other two are FR-3 (a regression, built before this run and covered again by OK-140's tests, so T-1 is closed) and FR-9 (done in the PRD, docs). The 16 FRs that were "later" in v1.2 are built and tested by Batch 2b alone, and the six "partly built" ones are complete: FR-36 and FR-78 (Batch 2 and Batch 2b), FR-48 and FR-79 (Batch 1 and Batch 2b), FR-7 and FR-87 (slice 2g and Batch 2b).

| Status (v1.3) | FRs | Which |
|---|---|---|
| Built and tested (Batch 1) | 6 | FR-5, FR-6, FR-39, FR-42, FR-70, FR-77 |
| Built and tested (Batch 1 and Batch 2) | 4 | FR-21, FR-22, FR-29, FR-31 |
| Built and tested (Batch 2) | 4 | FR-1, FR-18, FR-34, FR-35 |
| **Built and tested (Batch 2b)** | **16** | FR-2, FR-4, FR-8, FR-13, FR-14, FR-17, FR-23, FR-25, FR-26, FR-30, FR-32, FR-37, FR-43, FR-44, FR-45, FR-47 |
| **Built and tested (Batch 1 and Batch 2b)** | **2** | FR-48, FR-79 |
| **Built and tested (Batch 2 and Batch 2b)** | **2** | FR-36, FR-78 |
| **Built and tested (slice 2g and Batch 2b)** | **2** | FR-7, FR-87 (server and parent screens; **no child device enforces protection yet**: T-7) |
| Regression (built before this run) | 1 | FR-3 (now tested by OK-140: no flag) |
| Carried, done in the PRD (docs only) | 1 | FR-9 |

**The PRD's 25 core E1 FRs: 25 built and tested.** Batch 1 (74 points), slice 2g (11), Batch 2 (85) and Batch 2b (116) are **286 of Epic 1's 287 points**; the last point is OK-154, a PRD wording change done in v1.3.1.

**Every built FR and every built story has tests** (§4: no flag; §4 G item 3: none). Every Batch 2b story has unit or integration tests (§4 F), 19 of 31 also e2e journeys (05 §2.5); the 12 without one are server stories by design (item 4a, T-18). Every Batch 2b story has a UAT script (06 §3; item 5 lists only OK-118 and OK-161 from Batch 2, CI and database checks with no tester step). The Batch 2b UAT scripts were dry-run on 2026-11-07 (06 §4.4): 19 of 21 pass, UAT-58 waits for the designer and UAT-60 for staging (both read "pending" in §4 B and F).

**NFRs (stories §7.2): 21 of 22 complete at their E1 scope and tested;** NFR-18 reads "partly built" only because its second story, OK-154, is the PRD wording change, which the generator can't see as built (T-19). NFR-3 (retention, OK-148), NFR-23 (OK-151), NFR-26 (OK-139's `data_access_log`), NFR-10 (OK-153, locally to 3k families) and NFR-2 (OK-152's weekly check) have their tests now (T-6 closed).

**Tests scanned:** 2,220 (1,113 unit, 961 integration, 146 e2e: 95 e2e entries pass in the FR table, 2 fixme), up from 1,590 at v1.2.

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

| T-17 | **v1.3: the generator now sees Batch 2b.** | v1.2 labelled every story built after Batch 1 as "Batch 2" unless its header said slice 2g, so the 31 Batch 2b stories read "(B2)". | **Fixed** in the generator (§1 "Batch 2b"); its count (31) equals stories §8's waves A–D. T-1 (FR-3) is **closed**: OK-140, its primary story, is built and tested. |
| T-18 | **v1.3: 12 of 31 Batch 2b stories have no e2e test carrying their ID** (§4 G 4a). | OK-110b, OK-129, OK-133, OK-139, OK-140, OK-142a, OK-142b, OK-143, OK-148, OK-151, OK-152, OK-153. | **By design:** each is a server story whose screen is another story's (OK-129 → `child-settings` preview; OK-133 → `requests-alerts`, `bell`; OK-140 → `add-child`; OK-142a → the banner in `child-settings`) or has no screen (re-enrolment, the downgrade clock, retention, log scrubbing, the privacy check, performance); each has integration tests and a UAT script (UAT-28, 29, 44, 46, 48, 51, 52, 57, 60). The device mirrors (OK-139) have no client yet: E2 |
| T-19 | **v1.3: NFR-18 reads "partly built".** | Its stories are OK-140 (built) and OK-154 (the FR-9 gate wording, done in PRD v1.3.1, no notes section). | No action: a document story. |
| T-20 | **v1.3: one PRD FR with E1 work has no Epic-1 story** (§4 G item 1): FR-52. | Its E1 column reads "R1 visibility work is in FR-1 (E2)": FR-52 is retired into FR-1, whose E1 scope is OK-118's schema test. | No action: retired FR. No Epic-1 FR lacks a primary story (G item 2). |
| T-21 | **v1.3: the browser suites ran the API as the database owner** (F-B2B-1, 05 §4.3). | The UAT dry-run found another family's child answering 500 / 200-empty where a deploy answers 404; the owner bypasses RLS. | **Fixed** for `pnpm e2e` and the slice-1 exit (`7da0bce`; `isolation.spec.ts`); `e2e-agent.sh` and the older UAT setup remain (QA lead). |
| T-22 | **v1.3: Phase 5 found a product defect, DEF-P5-B2B-01** (phones: the Answer dock covered Sign out). | 05 §4.3. | **Fixed** test-first (`1f60e5f` → `ec3df03`); the `today` row in 05 §2. |
| T-23 | **v1.3: FR-7 and FR-87 read "built and tested", and still no child device enforces protection** (T-7). | The E1 scope is the server, the parent screens and the attempt alert (OK-163b); the platform guards are OK-220, OK-221, OK-511, OK-807 (outside Epic 1). The beta gate needs tamper cases (a) and (d) produced on devices (stories, "Batch 2b gate follow-ups"). | Unchanged: the child's line stays "Your parent is told if Openkin is removed." until the guards ship. |
| T-24 | **v1.3: one stale fixme** in `batch2.fixme.spec.ts` (Add a child), superseded by `add-child.spec.ts`. | §4 B shows `[fixme]` beside OK-141's and OK-145's passing journeys. | Delete the file with the next web change (05 §5 G-B2B-3). |
| T-25 | **v1.3: two owner decisions stand behind passing rows.** | FR-4 (CCc-1: delivered means shown, amending A-1/Q-18) and FR-78 (CCc-3: no move without the computer's proof). | Product owner, before the beta (README §8.4; checklist §9). |

**v1.3: nothing is claimed built without a test; no FR or story is flagged.** (v1.2: nothing was claimed built without a test, apart from T-1, FR-3, a tagging gap, now closed.)

---


## 4. Generated matrix

<!-- generated by sdlc-openkin/scripts/gen-traceability.py; do not edit by hand -->

### Summary (generated)

| Status | FRs |
|---|---|
| built and tested (Batch 1 and Batch 2) | 4 |
| built and tested (Batch 1 and Batch 2b) | 2 |
| built and tested (Batch 1) | 6 |
| built and tested (Batch 2 and Batch 2b) | 2 |
| built and tested (Batch 2) | 4 |
| built and tested (Batch 2b) | 16 |
| built and tested (slice 2g and Batch 2b) | 2 |
| regression (pre-SDLC build) | 1 |
| carried, done in PRD v1.3.1 (docs) | 1 |
| **Total Epic-1 FRs (stories §7.1)** | **38** |

**Flagged — claimed built with no unit/integration test or passing e2e found:** none.

Tests scanned: 2220 (unit 1113, integration 961, e2e 146).

### Goal roll-up (generated)

| PRD goal | Brief goal | Epic-1 FRs | Built and tested / partly built / planned Batch 2 / later or other |
|---|---|---|---|
| G-1 | B1 | FR-13, FR-14, FR-17, FR-18, FR-48, FR-79, FR-87 | 7 / 0 / 0 / 0 |
| G-2 | B3 | FR-21, FR-22, FR-23, FR-25, FR-26, FR-29, FR-30, FR-31, FR-32, FR-34, FR-35, FR-36, FR-37, FR-39, FR-70 | 15 / 0 / 0 / 0 |
| G-3 | B3 | FR-70 | 1 / 0 / 0 / 0 |
| G-4 | B2 | FR-34, FR-35, FR-36, FR-37, FR-39, FR-42, FR-43, FR-44, FR-45, FR-47 | 10 / 0 / 0 / 0 |
| G-5 | B4 | FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-42, FR-43, FR-44, FR-45, FR-47, FR-77, FR-78, FR-79 | 15 / 0 / 0 / 2 |
| G-6 | B5 | — | 0 / 0 / 0 / 0 |

### A. Epic-1 FR → goal → architecture → stories → status

| FR | PRD § · pri | E1 scope | PRD goal → brief goal | Architecture § | ADRs | Primary stories (**built**: Batch 1; (B2) Batch 2; (2g) slice 2g; (B2b) Batch 2b) | Supporting | Status |
|---|---|---|---|---|---|---|---|---|
| FR-1 | §5.1 · SG | API (schema) | G-5 → B4 | §3.2, §5.3, §6.2, §8.2 | ADR-0003, ADR-0008, ADR-0016 | **OK-118** (B2) | OK-113, OK-145 | built and tested (Batch 2) |
| FR-2 | §5.1 · SG | rework | G-5 → B4 | §3.2, §3.3, §5.2, §5.3 | ADR-0006, ADR-0012, ADR-0016 | **OK-129** (B2b), **OK-139** (B2b), **OK-158** (B2b) | OK-113 | built and tested (Batch 2b) |
| FR-3 | §5.1 · SG | regression | G-5 → B4 | §3.3, §4.2, §4.3, §5.2 | ADR-0004, ADR-0016 | **OK-140** (B2b) | — | regression (pre-SDLC build) |
| FR-4 | §5.1 · SG | core (downgrade rule) | G-5 → B4 | §3.2, §3.3, §4.2, §4.3 | ADR-0006, ADR-0008, ADR-0013 | **OK-142a** (B2b), **OK-142b** (B2b), **OK-143** (B2b) | OK-104, OK-140, OK-141, OK-110b, OK-158 | built and tested (Batch 2b) |
| FR-5 | §5.1 · SG | core | G-5 → B4 | §3.3, §4.3, §4.4, §5.2 | ADR-0006, ADR-0011, ADR-0012 | **OK-105a**, **OK-105b**, **OK-116b** | OK-101a, OK-119, OK-120, OK-121, OK-130, OK-131, OK-133, OK-134, OK-136, OK-138, OK-147, OK-150a, OK-152 | built and tested (Batch 1) |
| FR-6 | §5.1 · SG | core | G-5 → B4 | §3.2, §3.3, §4.2, §5.1 | ADR-0001, ADR-0007, ADR-0011, ADR-0013, ADR-0014 | **OK-116a**, **OK-102** | OK-151 | built and tested (Batch 1) |
| FR-7 | §5.1 · SG | API (protection fact; v1.2: protection contract, approvals, attempt alert, screens; v1.2.1: release states, `protection_until`; v1.2.2: effective state, row (e), trusted time) | G-5 → B4 | §3.2, §6.6, §8.2, §8.5 | ADR-0004, ADR-0006, ADR-0008, ADR-0016 | **OK-129** (B2b), **OK-163a** (2g), **OK-163b** (B2b), **OK-164** (2g) | — | built and tested (slice 2g and Batch 2b) |
| FR-8 | §5.1 · SG | core (retention) | G-5 → B4 | §3.2, §3.3, §4.4 | ADR-0007, ADR-0010 | **OK-148** (B2b) | OK-144a | built and tested (Batch 2b) |
| FR-9 | §5.1 · SG | carried (N-4) | G-5 → B4 | §3.2, §3.3, §4.3, §4.4 | ADR-0008, ADR-0016 | OK-154 | OK-163a | carried, done in PRD v1.3.1 (docs) |
| FR-13 | §5.3 · M | core | G-1 → B1 | §3.2, §3.3, §4.2, §4.3 | ADR-0007, ADR-0013 | **OK-140** (B2b), **OK-141** (B2b) | OK-104 | built and tested (Batch 2b) |
| FR-14 | §5.3 · M | rework | G-1 → B1 | §3.3, §4.2, §4.3, §4.4 | ADR-0001, ADR-0008, ADR-0013, ADR-0016 | **OK-144a** (B2b), **OK-144b** (B2b), **OK-158** (B2b) | OK-159, OK-161 | built and tested (Batch 2b) |
| FR-17 | §5.4 · M | core | G-1 → B1 | §3.2, §3.3, §4.2, §4.3 | — | **OK-145** (B2b) | OK-156, OK-120 | built and tested (Batch 2b) |
| FR-18 | §5.4 · M | rework | G-1 → B1 | §3.2, §3.3, §4.2, §5.2 | ADR-0003, ADR-0004, ADR-0008, ADR-0013, ADR-0014 | **OK-109a** (B2), **OK-109b** (B2), **OK-110a** (B2), **OK-111** (B2), **OK-157** (B2) | OK-155, OK-110b, OK-145 | built and tested (Batch 2) |
| FR-21 | §5.5 · M | core | G-2 → B3 | §3.2, §3.3, §4.2, §5.2 | ADR-0008 | **OK-112**, **OK-114** (B2) | OK-115a, OK-126, OK-127 | built and tested (Batch 1 and Batch 2) |
| FR-22 | §5.5 · M | core | G-2 → B3 | §4.3, §8.5 | ADR-0007, ADR-0008 | **OK-112**, **OK-114** (B2) | OK-120 | built and tested (Batch 1 and Batch 2) |
| FR-23 | §5.5 · M | core | G-2 → B3 | — | — | **OK-127** (B2b) | — | built and tested (Batch 2b) |
| FR-25 | §5.5 · M | core | G-2 → B3 | §4.2, §4.3, §5.2, §13.1 | ADR-0005, ADR-0011 | **OK-128** (B2b) | OK-112 | built and tested (Batch 2b) |
| FR-26 | §5.5 · M | core | G-2 → B3 | §3.2, §3.3, §4.3, §5.2 | ADR-0005, ADR-0011, ADR-0012 | **OK-128** (B2b) | — | built and tested (Batch 2b) |
| FR-29 | §5.5 · M | rework (agent client) | G-2 → B3 | §3.2, §3.3, §4.2, §5.3 | ADR-0003, ADR-0008, ADR-0009 | **OK-113**, **OK-115a**, **OK-115b** (B2) | OK-111, OK-156, OK-157, OK-112, OK-118, OK-126 | built and tested (Batch 1 and Batch 2) |
| FR-30 | §5.5 · M | core | G-2 → B3 | §3.2, §3.3, §5.2, §5.5 | ADR-0006, ADR-0012 | **OK-129** (B2b) | — | built and tested (Batch 2b) |
| FR-31 | §5.6 · M | core | G-2 → B3 | §3.3, §4.3, §5.2, §13.1 | ADR-0006, ADR-0011 | **OK-120**, **OK-121** (B2) | OK-117 | built and tested (Batch 1 and Batch 2) |
| FR-32 | §5.6 · M | core | G-2 → B3 | §3.2, §3.3, §4.3, §5.2 | ADR-0006 | **OK-130** (B2b), **OK-131** (B2b) | — | built and tested (Batch 2b) |
| FR-34 | §5.7 · M | core (API) | G-2, G-4 → B2, B3 | §3.3, §4.3, §5.3, §8.2 | ADR-0009, ADR-0016 | **OK-122** (B2) | OK-160, OK-125, OK-163b | built and tested (Batch 2) |
| FR-35 | §5.7 · M | core (API) | G-2, G-4 → B2, B3 | §3.2, §5.3 | ADR-0009 | **OK-122** (B2) | OK-135 | built and tested (Batch 2) |
| FR-36 | §5.7 · M | core | G-2, G-4 → B2, B3 | §3.2, §3.3, §4.3, §5.2 | ADR-0008 | **OK-123** (B2), **OK-124** (B2), **OK-135** (B2b) | OK-160, OK-125, OK-126 | built and tested (Batch 2 and Batch 2b) |
| FR-37 | §5.7 · M | core | G-2, G-4 → B2, B3 | §3.2, §3.3, §4.2, §4.3 | ADR-0006, ADR-0011 | **OK-133** (B2b), **OK-135** (B2b) | OK-134 | built and tested (Batch 2b) |
| FR-39 | §5.7 · M | guard (every family email) | G-2, G-4 → B2, B3 | §3.2, §3.3, §4.2, §5.2 | ADR-0002, ADR-0009 | **OK-107**, **OK-159** | OK-122, OK-134 | built and tested (Batch 1) |
| FR-42 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §5.3 | ADR-0007, ADR-0011, ADR-0012 | **OK-116a** | OK-116b, OK-117, OK-118 | built and tested (Batch 1) |
| FR-43 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0006, ADR-0007, ADR-0011 | **OK-136** (B2b), **OK-137** (B2b) | — | built and tested (Batch 2b) |
| FR-44 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0006, ADR-0007, ADR-0011, ADR-0012 | **OK-136** (B2b), **OK-138** (B2b) | — | built and tested (Batch 2b) |
| FR-45 | §5.8 · M | core | G-4, G-5 → B2, B4 | §3.3, §5.2, §5.3, §6.5 | ADR-0006, ADR-0011 | **OK-139** (B2b) | OK-160, OK-137 | built and tested (Batch 2b) |
| FR-47 | §5.8 · M | core (API, logging, parent display) | G-4, G-5 → B2, B4 | §3.2, §3.3, §4.3, §4.4 | ADR-0010 | **OK-132** (B2b), **OK-158** (B2b) | OK-130, OK-136 | built and tested (Batch 2b) |
| FR-48 | §5.16 · R1 | enabler | G-1 → B1 | §3.3, §7.1, §13.2, §13.4 | — | **OK-119**, **OK-147** (B2b) | — | built and tested (Batch 1 and Batch 2b) |
| FR-70 | §5.14 · M | API (contract) | G-2, G-3 → B3 | §4.3, §5.3 | ADR-0007, ADR-0011 | **OK-116a** | — | built and tested (Batch 1) |
| FR-77 | §5.1 · SG | core | G-5 → B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0005, ADR-0006, ADR-0008, ADR-0012 | **OK-106**, **OK-105b**, **OK-116b** | OK-113, OK-119, OK-128, OK-129, OK-147, OK-152 | built and tested (Batch 1) |
| FR-78 | §5.1 · SG | core | G-5 → B4 | §3.3, §4.1, §4.2, §4.3 | ADR-0004, ADR-0007, ADR-0013, ADR-0014 | **OK-109a** (B2), **OK-110a** (B2), **OK-110b** (B2b) | OK-161, OK-109b | built and tested (Batch 2 and Batch 2b) |
| FR-79 | §5.2 · M | core (gate) | G-1, G-5 → B1, B4 | §3.2, §3.3, §4.3, §5.2 | ADR-0004, ADR-0016 | **OK-108**, **OK-146** (B2b) | OK-161, OK-155, OK-109a, OK-122, OK-163a | built and tested (Batch 1 and Batch 2b) |
| FR-87 | §5.4 · M | API and screens (v1.2; v1.2.1: step-up, idempotent code, `removal-started`; v1.2.2: step-up on the toggle, code removal end state, `REMOVAL_PROTECTION_DEFAULT`) | G-1 → B1 | §6.6, §8.2, §8.5, §16.1 | ADR-0004, ADR-0008, ADR-0016 | **OK-163a** (2g), **OK-163b** (B2b), **OK-164** (2g) | — | built and tested (slice 2g and Batch 2b) |

### B. Epic-1 FR → tests → UAT

Unit and integration columns list tests of the FR's **built** primary stories (and tests naming the FR). The e2e column also lists `test.fixme` journeys written ahead for unbuilt stories. Format: `file` (tests in file): first test name.

| FR | Unit | Integration (real Postgres; Rust `tests/`) | E2E (Playwright) [result in 05 §2] | UAT script (dry-run result) |
|---|---|---|---|---|
| FR-1 | `contract-fixtures.test.ts` (14): OK-118 the fixture registry › registers every *.v1.json fixture exactly once, an<br>`json-schema.test.ts` (5): OK-118 AC1: JSON Schema exported from the zod contracts › exports every family w<br>+3 file(s) | `contract_fixtures.rs` (8): every_fixture_is_registered_exactly_once | — | UAT-21 (pass), UAT-45 (pass) |
| FR-2 | `child-settings.test.tsx` (6): the Family tab (AC1) › lists each child with initial, colour, name, age and devi<br>`childSettings.test.ts` (9): the Family tab rows (AC1) › age, the teen badge and the device count<br>+6 file(s) | `device-limits.test.ts` (13): CR2b-5 per-device limits on the request routes › asks: 10 a minute per device, r<br>`device-parity.test.ts` (13): OK-139 AC1 each device mirror deep-equals the parents’ DTO for the same child an<br>+5 file(s) | `child-settings.spec.ts` › The Family tab (OK-158 AC1) › each child with initial, name, age and d **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC2, AC7: edit and save with the keyboard: 2 **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC3: a birth year that makes Sam less privat **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC4, AC7: who looked: Ana’s look at Maya’s d **[pass]**<br>+5 more | UAT-04 (FAIL step), UAT-07 (pass), UAT-29 (pass), UAT-56 (pass) |
| FR-3 | `addChild.test.ts` (2): what is sent (AC6, AC7; OK-140) › the language defaults to the parent’s, as Engl<br>`family-children.test.ts` (8): OK-140 childCreate › AC1: takes an ISO jurisdiction, a language and a time zone; | `add-child.test.ts` (12): OK-140 AC1: add a child › 201 with an ISO jurisdiction; the language defaults to<br>`erasure-device-scrub.test.ts` (4): CR2c-4 an erased child’s device rows are scrubbed after the 7-day delivery › wit<br>+4 file(s) | — | UAT-12 (pass), UAT-19 (pass), UAT-44 (pass) |
| FR-4 | `addChild.test.ts` (11): places and teen ages (FR-4, ADR-0013) › offers Québec, Ontario and the rest, as <br>`childSettings.test.ts` (9): the Family tab rows (AC1) › age, the teen badge and the device count<br>+4 file(s) | `add-child.test.ts` (12): OK-140 AC1: add a child › 201 with an ISO jurisdiction; the language defaults to<br>`child-erasure.test.ts` (14): OK-144a AC5: the erasure registry › every table with a child_id is erased or kep<br>+9 file(s) | — | UAT-19 (pass), UAT-44 (pass), UAT-46 (pass), UAT-56 (pass) |
| FR-5 | `today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>`visibility-types.test.ts` (1): OK-105a AC2 typed DTO unions › compiles only if no category variant can carry a <br>+12 file(s) | `alerts.test.ts` (24): OK-133 AC2 a teen’s app limit is resolved from its revision to a category, never<br>`bell.test.ts` (10): OK-134 AC1 a new request or alert adds one to each parent’s bell, rebuilt from i<br>+9 file(s) | `bell.spec.ts` › keyboard only: Tab to the bell, Enter opens the list, Tab moves throug **[pass]**<br>`bell.spec.ts` › more than nine unread (${lang}) › the bell’s name contains its visible **[pass]**<br>`bell.spec.ts` › French › "Notifications, 1 non lues" and the shaped words (AC4) **[pass]**<br>`quality-gate.spec.ts` › Teen DOM sweep (OK-150a AC3, FR-5) › ${path} shows none of Sam’s seede **[pass]**<br>+1 more | UAT-02 (pass), UAT-03 (pass), UAT-04 (FAIL step), UAT-09 (pass), UAT-20 (pass), UAT-23 (pass), UAT-28 (pass), UAT-30 (pass), UAT-34 (pass), UAT-46 (pass), UAT-52 (pass) |
| FR-6 | — | `alerts.test.ts` (24): OK-133 AC2 a teen’s app limit is resolved from its revision to a category, never<br>`audiences.test.ts` (11): OK-102 route audiences › AC1: a route registered without an audience stops the A<br>+3 file(s) | `track-routes.spec.ts` › Track routes for a family › the API answers 403 not_available to a par **[pass]**<br>`track-routes.spec.ts` › Track routes for a family › the sidebar has none of Track’s settings f **[pass]**<br>`track-routes.spec.ts` › Track routes for a family › opening a Track page lands a family parent **[pass]** | UAT-06 (pass), UAT-08 (pass), UAT-10 (pass), UAT-20 (pass), UAT-57 (pass) |
| FR-7 | `child-settings.test.tsx` (1): the preview (AC5, OK-129 AC8) › renders in the child’s language, with the rule f<br>`protection.test.tsx` (19): Sheet (design-system.md §2: HIG sheet) › is a modal dialog named by its title, w<br>+10 file(s) | `computer-move.test.ts` (8): CR2c-6 every link request carries the computer’s fingerprint › a link request wi<br>`family-devices.test.ts` (7): OK-164 GET /v1/family/devices › lists this family's children's devices only, by <br>+12 file(s) | `removal-protection.spec.ts` › Removal protection (OK-164) › turn on through "Confirm it’s you", allo **[pass]**<br>`removal-protection.spec.ts` › Removal protection (OK-164) › Rules › Removal protection shows the sum **[pass]** | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-34 (pass), UAT-35 (pass), UAT-37 (pass), UAT-38 (pending), UAT-40 (pass), UAT-48 (pass), UAT-49 (pass) |
| FR-8 | — | `child-erasure.test.ts` (14): OK-144a AC5: the erasure registry › every table with a child_id is erased or kep<br>`family-retention.test.ts` (11): OK-148 AC3, AC4 a failure, then a rerun › a family whose delete fails is left as | — | UAT-47 (pass), UAT-51 (pass) |
| FR-9 | — | — | — | — |
| FR-13 | `add-child.test.tsx` (7): the form (AC8) › announces "Step 1 of 3" as the form’s description<br>`addChild.test.ts` (11): places and teen ages (FR-4, ADR-0013) › offers Québec, Ontario and the rest, as <br>+1 file(s) | `add-child.test.ts` (12): OK-140 AC1: add a child › 201 with an ISO jurisdiction; the language defaults to<br>`erasure-device-scrub.test.ts` (4): CR2c-4 an erased child’s device rows are scrubbed after the 7-day delivery › wit<br>+4 file(s) | `add-child.spec.ts` › Add a child (OK-141) › Step 1 of 3; the hints for Maya in Québec, then **[pass]**<br>`add-child.spec.ts` › Add a child (OK-141) › 18 or older: "Openkin is for children under 18. **[pass]**<br>`add-child.spec.ts` › Add a child (OK-141) › a sixth child: "You can add up to 5 children."  **[pass]**<br>`add-child.spec.ts` › Add a child (OK-141) › an empty name: the error is linked to the field **[pass]**<br>+4 more | UAT-19 (pass), UAT-44 (pass) |
| FR-14 | `child-settings.test.tsx` (6): the Family tab (AC1) › lists each child with initial, colour, name, age and devi<br>`childSettings.test.ts` (9): the Family tab rows (AC1) › age, the teen badge and the device count<br>+3 file(s) | `child-erasure.test.ts` (14): OK-144a AC5: the erasure registry › every table with a child_id is erased or kep<br>`isolation.test.ts` (4): OK-101a AC3: cross-family ids answer 404 on every family endpoint › covers every<br>+2 file(s) | `child-settings.spec.ts` › The Family tab (OK-158 AC1) › each child with initial, name, age and d **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC2, AC7: edit and save with the keyboard: 2 **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC3: a birth year that makes Sam less privat **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC4, AC7: who looked: Ana’s look at Maya’s d **[pass]**<br>+8 more | UAT-18 (pass), UAT-47 (pass), UAT-56 (pass) |
| FR-17 | `connect-devices.test.tsx` (6): the options (AC1, AC6) › the computer is a link; the others are buttons that ope<br>`connectDevices.test.ts` (9): the devices line (AC3) › reads "MacBook online · Windows laptop last seen 2 h ag | `connect-devices.test.ts` (5): OK-145 AC1 platforms from config_flags › GET /v1/family says which platforms can<br>`heartbeat.test.ts` (1): OK-156 AC4 account type › stores account_type admin (read by OK-129 and OK-145), | `batch2.fixme.spec.ts` › Add a child (OK-141, slice 2e) › Québec hint, under-18 limit, then Con **[fixme]**<br>`connect-devices.spec.ts` › Connect devices (OK-145) › four device options with their status in th **[pass]**<br>`connect-devices.spec.ts` › Connect devices (OK-145) › the iPhone’s coming-soon detail has the Scr **[pass]**<br>`connect-devices.spec.ts` › Connect devices (OK-145) › a flag turned on changes the label without  **[pass]**<br>+6 more | UAT-02 (pass), UAT-27 (pass), UAT-45 (pass) |
| FR-18 | `connect.test.tsx` (13): ApprovalForm (AC1) › asks to check the code on the screen in front of the parent<br>`connect.test.ts` (11): spokenCode (AC5: announced character by character) › spells the code with a spac<br>+7 file(s) | `child-erasure.test.ts` (4): OK-144a AC3, AC4: the device lifecycle after the removal (arch §6.6, OK-111 tabl<br>`connect-devices.test.ts` (5): OK-145 AC1 platforms from config_flags › GET /v1/family says which platforms can<br>+10 file(s) | `slice1-exit.spec.ts` › slice 1 exit: link and approve on /connect, a rule from Rules and +15  **[pass]**<br>`batch2.fixme.spec.ts` › Add a child (OK-141, slice 2e) › Québec hint, under-18 limit, then Con **[fixme]**<br>`connect.spec.ts` › /connect approval (OK-109b) › approve a link code for Maya with the at **[pass]**<br>`connect.spec.ts` › /connect approval (OK-109b) › on another network, Approve waits for "I **[pass]**<br>+4 more | UAT-21 (pass), UAT-45 (pass), UAT-48 (pass) |
| FR-21 | `rules.test.tsx` (15): RulesTabs (AC1, AC7) › is a tablist named "Whose rules", with Everyone then one <br>`rules.test.ts` (17): durationText: the catalogue duration format (S2-24, shared DoD 4) › hours, hours<br>+1 file(s) | `family.test.ts` (15): family signup › creates a family on the Family plan, with a parent who isn’t tra<br>`rules-api.test.ts` (14): OK-112 AC1 GET a child’s rules › holds the document, the resolved rules, sources | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › tabs per child; a child’s Saturday, No limit, then Re **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › keyboard only: arrow keys between tabs, then set and  **[pass]**<br>`rules.spec.ts` › Rules: saving problems (OK-114 AC4, AC5; shared DoD 8) › a stale save  **[pass]**<br>+3 more | UAT-14 (pass), UAT-15 (pass), UAT-16 (pass), UAT-22 (pass), UAT-27 (pass) |
| FR-22 | `rules.test.tsx` (15): RulesTabs (AC1, AC7) › is a tablist named "Whose rules", with Everyone then one <br>`rules.test.ts` (17): durationText: the catalogue duration format (S2-24, shared DoD 4) › hours, hours<br>+1 file(s) | `family.test.ts` (15): family signup › creates a family on the Family plan, with a parent who isn’t tra<br>`rules-api.test.ts` (14): OK-112 AC1 GET a child’s rules › holds the document, the resolved rules, sources | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › tabs per child; a child’s Saturday, No limit, then Re **[pass]**<br>`rules.spec.ts` › Rules (OK-114) › keyboard only: arrow keys between tabs, then set and  **[pass]**<br>`rules.spec.ts` › Rules: saving problems (OK-114 AC4, AC5; shared DoD 8) › a stale save  **[pass]**<br>+3 more | UAT-02 (pass), UAT-16 (pass), UAT-22 (pass) |
| FR-23 | `routines.test.tsx` (8): the row (AC1) › reads "Bedtime — Every day, 8:30 pm – 7:00 am" with Edit<br>`routines.test.ts` (9): the rows (AC1, AC2) › Bedtime reads "Every day, 8:30 pm – 7:00 am" in English<br>+1 file(s) | `routines.test.ts` (8): OK-127 AC1 routineAt: bedtime 20:30–07:00 crosses midnight › starts at 20:30, no | `rules-routines.spec.ts` › Rules: routines (OK-127) › bedtime row, a child’s own bedtime (days an **[pass]**<br>`rules-routines.spec.ts` › Rules: routines (OK-127) › keyboard only: open Bedtime, turn Sunday of **[pass]**<br>`rules-routines.spec.ts` › Rules: the school row (OK-127 AC2) › School reads "Mon – Fri, 8:30 am  **[pass]**<br>`rules-routines.spec.ts` › Rules: routines in French (OK-127 AC1, AC6) › the bedtime row in the f **[pass]** | UAT-54 (pass) |
| FR-25 | `web-rules.test.tsx` (11): ListEditor (AC7: announces add and remove; errors linked) › is a list named by i<br>`webRules.test.ts` (13): sites (AC1, AC2, AC4) › normalises a pasted link to its domain (https://khanacad<br>+2 file(s) | `isolation.test.ts` (4): OK-101a AC3: cross-family ids answer 404 on every family endpoint › covers every<br>`web-rules-api.test.ts` (9): OK-128 AC1 categories and SafeSearch › saves each category on its own and resolv | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › categories, a pasted link, a n **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › a help line in the blocked sit **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › keyboard only: open Websites,  **[pass]**<br>+3 more | UAT-05 (pass), UAT-16 (pass), UAT-54 (pass) |
| FR-26 | `web-rules.test.tsx` (11): ListEditor (AC7: announces add and remove; errors linked) › is a list named by i<br>`webRules.test.ts` (13): sites (AC1, AC2, AC4) › normalises a pasted link to its domain (https://khanacad<br>+2 file(s) | `isolation.test.ts` (4): OK-101a AC3: cross-family ids answer 404 on every family endpoint › covers every<br>`web-rules-api.test.ts` (9): OK-128 AC1 categories and SafeSearch › saves each category on its own and resolv | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › categories, a pasted link, a n **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › a help line in the blocked sit **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › keyboard only: open Websites,  **[pass]**<br>+3 more | UAT-05 (pass), UAT-54 (pass), UAT-55 (pass) |
| FR-29 | `heartbeat.test.ts` (6): heartbeat.v1 (OK-156) › accepts every valid body of the shared fixture<br>`api.rs` (19): heartbeat_answer_reads_used_elsewhere_and_ignores_a_malformed_one<br>+7 file(s) | `device-enrolment.test.ts` (12): OK-111 AC1 enrolment with the device key returns the credential and the pinned k<br>`family-rules-sync.test.ts` (16): OK-113 AC1/AC2 the signed payload › is an envelope signed by the current key, ho<br>+3 file(s) | — | UAT-04 (FAIL step), UAT-07 (pass), UAT-14 (pass), UAT-15 (pass), UAT-20 (pass), UAT-27 (pass) |
| FR-30 | `child-settings.test.tsx` (1): the preview (AC5, OK-129 AC8) › renders in the child’s language, with the rule f<br>`preview.test.ts` (5): the preview (OK-158 AC5) › names the adults, in the child’s language (French eli<br>+2 file(s) | `heartbeat.test.ts` (1): OK-156 AC4 account type › stores account_type admin (read by OK-129 and OK-145),<br>`transparency.test.ts` (14): OK-129 AC1 the facts module › gives one group each, in order, with apps always a<br>+2 file(s) | — | UAT-29 (pass) |
| FR-31 | `today-types.test.ts` (1): OK-120 ChildCardDTO › compiles only if a teen’s card cannot carry apps, sites or<br>`visibility-types.test.ts` (1): OK-105a AC2 typed DTO unions › compiles only if no category variant can carry a <br>+3 file(s) | `device-requests.test.ts` (1): OK-122 Today lists the open requests (OK-120 open_requests) › names each open re<br>`today.test.ts` (12): OK-120 AC1 the Today call › returns the date, the family name and one card per c | `i18n.spec.ts` › French › the sign-in and Today pages render in French **[pass]**<br>`i18n.spec.ts` › French › OK-121 AC8: durations follow the fr-CA format ("1 h 30", "25  **[pass]**<br>`pwa.spec.ts` › Offline Today (AC4, AC5) › offline, reopening shows the cached Today w **[pass]**<br>`today.spec.ts` › Today (OK-121) › header, then Maya’s under-13 card: status line, time  **[pass]**<br>+11 more | UAT-02 (pass), UAT-23 (pass) |
| FR-32 | `child-day.test.tsx` (5): ChildDayView (OK-131) › AC1: Maya’s day: the meter with its text, Apps today as <br>`childDay.test.ts` (6): a child’s day (OK-131) › names the day after the child<br>+1 file(s) | `child-day.test.ts` (7): OK-130 AC1, AC2 an under-13’s day › “Minecraft — Limit 1 h 30 a day — 1 h 10” an<br>`contract_fixtures.rs` (8): every_fixture_is_registered_exactly_once | `child-day.spec.ts` › A child’s day (OK-131) › AC1, AC4, AC6: Maya’s day: screen time agains **[pass]**<br>`child-day.spec.ts` › A child’s day (OK-131) › AC1: each app’s rule note and time, as the bo **[pass]**<br>`child-day.spec.ts` › A child’s day (OK-131) › AC2: Sam’s day: time against the budget and b **[pass]**<br>`child-day.spec.ts` › A child’s day (OK-131) › AC3: a day with nothing used **[pass]**<br>+3 more | UAT-30 (pass) |
| FR-34 | `device-requests.test.ts` (6): device-request.v1 (OK-122) › accepts every valid body of the shared fixture<br>`removal-attempt.test.ts` (13): OK-163b AC1 the removal_attempt alert kind › is an alert kind; its stored kinds <br>+1 file(s) | `device-request-reads.test.ts` (14): OK-160 AC1 today’s requests of the device’s child, newest first › lists open req<br>`device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh<br>+1 file(s) | `slice1-exit.spec.ts` › slice 1 exit: link and approve on /connect, a rule from Rules and +15  **[pass]**<br>`quality-gate.spec.ts` › Quality gate, ${lang === 'en' ? 'English' : 'French'} (OK-150a) › ${en **[pass]**<br>`today.spec.ts` › Today stays current and fails gently (OK-121 AC6, AC7) › the API fails **[pass]** | UAT-24 (pass), UAT-39 (pass), UAT-49 (pass) |
| FR-35 | `device-requests.test.ts` (6): device-request.v1 (OK-122) › accepts every valid body of the shared fixture<br>`api.rs` (19): heartbeat_answer_reads_used_elsewhere_and_ignores_a_malformed_one | `device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh | `today.spec.ts` › Today stays current and fails gently (OK-121 AC6, AC7) › the API fails **[pass]** | UAT-24 (pass), UAT-55 (pass) |
| FR-36 | `alerts.test.tsx` (4): the alerts list (OK-135) › is a region "Alerts" with the day’s heading "Earlier <br>`requests.test.tsx` (15): an open request (AC1, AC6) › reads "Maya asks for more time", "2 min ago · 25 mi<br>+6 file(s) | `alerts.test.ts` (1): OK-133 AC4 every read is shaped with the tier now (across the teen boundary) › t<br>`device-request-reads.test.ts` (14): OK-160 AC1 today’s requests of the device’s child, newest first › lists open req<br>+3 file(s) | `removal-review.spec.ts` › Review, then Allow (CCc-6) › Review opens the Allow sheet on the devic **[pass]**<br>`requests-alerts.spec.ts` › Unblock requests (OK-135 AC1, AC8) › "Leo asks to unblock scratch.mit. **[pass]**<br>`requests-alerts.spec.ts` › Unblock requests (OK-135 AC1, AC8) › Allow fails: "That didn’t work. N **[pass]**<br>`requests-alerts.spec.ts` › Unblock requests (OK-135 AC1, AC8) › Marc answered first (409): "${wor **[pass]**<br>+18 more | UAT-24 (pass), UAT-25 (pass), UAT-39 (pass), UAT-49 (pass), UAT-55 (pass) |
| FR-37 | `alerts.test.tsx` (4): the alerts list (OK-135) › is a region "Alerts" with the day’s heading "Earlier <br>`alerts.test.ts` (11): titles and bodies per kind (AC3) › a device that stopped checking in, and came b<br>+2 file(s) | `alerts.test.ts` (24): OK-133 AC2 a teen’s app limit is resolved from its revision to a category, never<br>`bell.test.ts` (10): OK-134 AC1 a new request or alert adds one to each parent’s bell, rebuilt from i<br>+1 file(s) | `bell.spec.ts` › keyboard only: Tab to the bell, Enter opens the list, Tab moves throug **[pass]**<br>`bell.spec.ts` › more than nine unread (${lang}) › the bell’s name contains its visible **[pass]**<br>`bell.spec.ts` › French › "Notifications, 1 non lues" and the shaped words (AC4) **[pass]**<br>`requests-alerts.spec.ts` › Unblock requests (OK-135 AC1, AC8) › "Leo asks to unblock scratch.mit. **[pass]**<br>+6 more | UAT-28 (pass), UAT-50 (pass) |
| FR-39 | `family-email-types.test.ts` (1): OK-159 AC2 familyEmail parameters › compile only without a free-text field | `bell.test.ts` (10): OK-134 AC1 a new request or alert adds one to each parent’s bell, rebuilt from i<br>`device-requests.test.ts` (19): OK-122 AC1 ask for more time › answers 201; expires at the child’s local midnigh<br>+4 file(s) | `bell.spec.ts` › keyboard only: Tab to the bell, Enter opens the list, Tab moves throug **[pass]**<br>`bell.spec.ts` › more than nine unread (${lang}) › the bell’s name contains its visible **[pass]**<br>`bell.spec.ts` › French › "Notifications, 1 non lues" and the shaped words (AC4) **[pass]** | UAT-17 (pass), UAT-18 (pass), UAT-20 (pass), UAT-24 (pass), UAT-28 (pass), UAT-33 (pass), UAT-50 (pass) |
| FR-42 | — | `alerts.test.ts` (24): OK-133 AC2 a teen’s app limit is resolved from its revision to a category, never<br>`usage-ingest.test.ts` (18): OK-116a AC1 a valid body for Maya (detail tier) › upserts the day per child, dev | — | UAT-03 (pass), UAT-06 (pass), UAT-08 (pass), UAT-27 (pass) |
| FR-43 | `activity.test.tsx` (5): ActivityDetailView (OK-137) › AC1, AC4, AC7: the tabs are a tablist reading exac<br>`activity.test.ts` (5): activity lines (OK-137) › AC1: a search engine says SafeSearch; a blocked site i<br>+1 file(s) | `child-activity.test.ts` (9): OK-136 AC1 an under-13’s activity › sites, apps and titles, sorted by minutes; t<br>`who-looked.test.ts` (7): OK-132 AC1 one row per viewer, surface and 10 minutes › three views of Maya’s da<br>+2 file(s) | `activity.spec.ts` › Under-13 activity (OK-137) › AC1, AC3, AC4, AC7: Maya’s websites, the  **[pass]**<br>`activity.spec.ts` › Under-13 activity (OK-137) › AC2: Today and 7 days both render, the se **[pass]**<br>`activity.spec.ts` › Under-13 activity (OK-137) › AC1: the board’s rows, from a mocked acti **[pass]**<br>`activity.spec.ts` › Under-13 activity (OK-137) › AC5, AC6: Leo (9) renders the same view,  **[pass]**<br>+2 more | UAT-30 (pass), UAT-53 (pass) |
| FR-44 | `teen-activity.test.tsx` (3): TeenActivityView (OK-138) › AC1, AC2, AC6: badge, intro, total, categories with <br>`teenActivity.test.ts` (5): teen activity (OK-138) › AC1: the badge and the line on what the parents see<br>+1 file(s) | `child-activity.test.ts` (9): OK-136 AC1 an under-13’s activity › sites, apps and titles, sorted by minutes; t<br>`who-looked.test.ts` (7): OK-132 AC1 one row per viewer, surface and 10 minutes › three views of Maya’s da<br>+2 file(s) | `isolation.spec.ts` › Another family’s child (OK-101a, OK-130 AC4, OK-136 AC6, OK-132 AC3) › **[pass]**<br>`teen-activity.spec.ts` › Teen activity (OK-138) › AC1, AC2, AC5, AC6: badge, the line on what i **[pass]**<br>`teen-activity.spec.ts` › Teen activity (OK-138) › AC3: no seeded app, site, title or blocked-ca **[pass]**<br>`teen-activity.spec.ts` › Teen activity (OK-138) › AC4: Maya in Québec after her switch reads “S **[pass]**<br>+1 more | UAT-30 (pass) |
| FR-45 | `activity.test.ts` (5): activity lines (OK-137) › AC1: a search engine says SafeSearch; a blocked site i<br>`alerts.test.ts` (11): OK-133 AC1 alert kinds and their data schemas, per tier › lists the kinds R1 cli<br>+2 file(s) | `device-limits.test.ts` (13): CR2b-5 per-device limits on the request routes › asks: 10 a minute per device, r<br>`device-parity.test.ts` (13): OK-139 AC1 each device mirror deep-equals the parents’ DTO for the same child an<br>+4 file(s) | — | UAT-28 (pass), UAT-29 (pass), UAT-30 (pass), UAT-43 (pass) |
| FR-47 | `child-settings.test.tsx` (6): the Family tab (AC1) › lists each child with initial, colour, name, age and devi<br>`childSettings.test.ts` (9): the Family tab rows (AC1) › age, the teen badge and the device count<br>+2 file(s) | `alerts.test.ts` (1): OK-133 the alerts list logs who looked (OK-132) › a parent reading alerts that n<br>`child-activity.test.ts` (9): OK-136 AC1 an under-13’s activity › sites, apps and titles, sorted by minutes; t<br>+3 file(s) | `child-settings.spec.ts` › The Family tab (OK-158 AC1) › each child with initial, name, age and d **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC2, AC7: edit and save with the keyboard: 2 **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC3: a birth year that makes Sam less privat **[pass]**<br>`child-settings.spec.ts` › Child settings (OK-158) › AC4, AC7: who looked: Ana’s look at Maya’s d **[pass]**<br>+6 more | UAT-43 (pass), UAT-56 (pass) |
| FR-48 | — | `batch1-exit.test.ts` (7): Batch 1 exit (§10.4) › 1. rules to the device channel: a parent PUT wakes a held<br>`seed-v2.test.ts` (7): OK-147 AC1 the states, through the real endpoints › requests: open, approved and<br>+2 file(s) | `slice1-exit.spec.ts` › slice 1 exit: link and approve on /connect, a rule from Rules and +15  **[pass]** | UAT-01 (pass), UAT-59 (pass) |
| FR-70 | — | `alerts.test.ts` (24): OK-133 AC2 a teen’s app limit is resolved from its revision to a category, never<br>`usage-ingest.test.ts` (18): OK-116a AC1 a valid body for Maya (detail tier) › upserts the day per child, dev | — | UAT-08 (pass) |
| FR-77 | `web-rules.test.tsx` (11): ListEditor (AC7: announces add and remove; errors linked) › is a list named by i<br>`webRules.test.ts` (13): sites (AC1, AC2, AC4) › normalises a pasted link to its domain (https://khanacad<br>+2 file(s) | `child-activity.test.ts` (9): OK-136 AC1 an under-13’s activity › sites, apps and titles, sorted by minutes; t<br>`db-guard.test.ts` (12): OK-105b AC1 teen detail is refused by the database › refuses Sam’s apps, sites, <br>+7 file(s) | `rules-protected.spec.ts` › Rules: protected resources › saving a block list with kidshelpphone.ca **[pass]**<br>`rules-web.spec.ts` › Rules: websites (OK-128 AC1–AC4, AC7) › a help line in the blocked sit **[pass]** | UAT-05 (pass), UAT-06 (pass), UAT-07 (pass), UAT-20 (pass), UAT-24 (pass), UAT-29 (pass), UAT-30 (pass), UAT-52 (pass), UAT-54 (pass) |
| FR-78 | `connect.test.tsx` (13): ApprovalForm (AC1) › asks to check the code on the screen in front of the parent<br>`connect.test.ts` (11): spokenCode (AC5: announced character by character) › spells the code with a spac<br>+1 file(s) | `device-link-attestation.test.ts` (14): OK-109a AC1 the agent opens a request › stores a hashed secret, the fingerprint <br>`device-links.test.ts` (1): device link requests › expires after five minutes (OK-109a)<br>+5 file(s) | `connect.spec.ts` › /connect approval (OK-109b) › approve a link code for Maya with the at **[pass]**<br>`connect.spec.ts` › /connect approval (OK-109b) › a code that expires while the page is op **[pass]**<br>`connect.spec.ts` › /connect approval (OK-109b) › no verified consent: 403 shows the conse **[pass]** | UAT-21 (pass), UAT-48 (pass) |
| FR-79 | `connect.test.tsx` (1): ApprovalOutcome (AC3, AC4) › consent missing (403): OK-146’s catalogue copy, nam<br>`consent.test.tsx` (8): the words per status (AC1–AC4) › none: confirm you’re the parent, with the metho<br>+1 file(s) | `consent.test.ts` (14): OK-108 the [VPC] routes › are every device route a family reaches, and link appr<br>`device-link-attestation.test.ts` (14): OK-109a AC1 the agent opens a request › stores a hashed secret, the fingerprint <br>+3 file(s) | `connect-consent.spec.ts` › Connect devices: consent states (OK-146) › none: "Confirm you’re Maya’ **[pass]**<br>`connect-consent.spec.ts` › Connect devices: consent states (OK-146) › pending: "We’re checking yo **[pass]**<br>`connect-consent.spec.ts` › Connect devices: consent states (OK-146) › ${status}: "We couldn’t con **[pass]**<br>`connect-consent.spec.ts` › Connect devices: consent states (OK-146) › verified (the seed): no con **[pass]**<br>+1 more | UAT-01 (pass), UAT-12 (pass), UAT-13 (pass), UAT-20 (pass), UAT-21 (pass), UAT-35 (pass), UAT-45 (pass) |
| FR-87 | `protection.test.tsx` (19): Sheet (design-system.md §2: HIG sheet) › is a modal dialog named by its title, w<br>`requests.test.tsx` (1): a removal request links to Allow removal (OK-164) › Review opens Protection; Not<br>+7 file(s) | `computer-move.test.ts` (8): CR2c-6 every link request carries the computer’s fingerprint › a link request wi<br>`family-devices.test.ts` (7): OK-164 GET /v1/family/devices › lists this family's children's devices only, by <br>+10 file(s) | `removal-protection.spec.ts` › Removal protection (OK-164) › turn on through "Confirm it’s you", allo **[pass]**<br>`removal-protection.spec.ts` › Removal protection (OK-164) › Rules › Removal protection shows the sum **[pass]**<br>`removal-review.spec.ts` › Review, then Allow (CCc-6) › Review opens the Allow sheet on the devic **[pass]** | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-37 (pass), UAT-38 (pending), UAT-49 (pass) |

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
| NFR-1 | **OK-102**, **OK-104**, **OK-116a** | 5 / 79 / 3 | built and tested (Batch 1) |
| NFR-2 | **OK-105a**, **OK-105b**, **OK-116b**, **OK-119**, **OK-138**, **OK-152** | 18 / 70 / 4 | built and tested (Batch 1 and Batch 2b) |
| NFR-3 | **OK-161**, **OK-132**, **OK-144a**, **OK-148** | 39 / 73 / 3 | built and tested (Batch 2 and Batch 2b) |
| NFR-4 | **OK-107**, **OK-159**, **OK-151** | 1 / 32 / 3 | built and tested (Batch 1 and Batch 2b) |
| NFR-5 | **OK-149**, **OK-150a** | 82 / 0 / 16 | built and tested (Batch 2) |
| NFR-6 | **OK-101a**, **OK-101b**, **OK-102**, **OK-103**, **OK-155** | 0 / 77 / 4 | built and tested (Batch 1 and Batch 2) |
| NFR-7 | **OK-111**, **OK-157**, **OK-113**, **OK-115a**, **OK-115b** | 200 / 104 / 1 | built and tested (Batch 1 and Batch 2) |
| NFR-8 | **OK-102** | 0 / 26 / 3 | built and tested (Batch 1) |
| NFR-9 | **OK-108**, **OK-109a**, **OK-112**, **OK-123**, **OK-132**, **OK-140**, **OK-142a**, **OK-142b**, **OK-144a**, **OK-158**, **OK-163a** | 203 / 323 / 15 | built and tested (Batch 1 and Batch 2 and slice 2g and Batch 2b) |
| NFR-10 | **OK-120**, **OK-153** | 1 / 26 / 0 | built and tested (Batch 1 and Batch 2b) |
| NFR-11 | **OK-156**, **OK-113**, **OK-115b**, **OK-122**, **OK-123**, **OK-160**, **OK-125**, **OK-126**, **OK-153** | 212 / 161 / 2 | built and tested (Batch 1 and Batch 2 and Batch 2b) |
| NFR-14 | **OK-115b**, **OK-121**, **OK-149** | 271 / 9 / 26 | built and tested (Batch 2) |
| NFR-15 | **OK-109b**, **OK-114**, **OK-121**, **OK-124**, **OK-131**, **OK-135**, **OK-137**, **OK-141**, **OK-144b**, **OK-158**, **OK-145**, **OK-149**, **OK-150a** | 311 / 34 / 101 | built and tested (Batch 2 and Batch 2b) |
| NFR-16 | **OK-107**, **OK-159**, **OK-109b**, **OK-157**, **OK-114**, **OK-121**, **OK-124**, **OK-127**, **OK-128**, **OK-129**, **OK-131**, **OK-135**, **OK-137**, **OK-141**, **OK-144b**, **OK-158**, **OK-145**, **OK-149**, **OK-150a** | 443 / 99 / 114 | built and tested (Batch 1 and Batch 2 and Batch 2b) |
| NFR-17 | **OK-108**, **OK-161**, **OK-146** | 10 / 55 / 5 | built and tested (Batch 1 and Batch 2 and Batch 2b) |
| NFR-18 | **OK-140**, OK-154 | 10 / 49 / 0 | partly built (Batch 2b) |
| NFR-21 | **OK-109b**, **OK-114**, **OK-121**, **OK-124**, **OK-134**, **OK-149**, **OK-162** | 258 / 31 / 60 | built and tested (Batch 2 and slice 2g and Batch 2b) |
| NFR-22 | **OK-162**, **OK-164**, **OK-114**, **OK-121**, **OK-124**, **OK-131**, **OK-135**, **OK-137**, **OK-141**, **OK-158**, **OK-145**, **OK-150a**, **OK-150b** | 313 / 36 / 90 | built and tested (Batch 2 and slice 2g and Batch 2b) |
| NFR-23 | **OK-105b**, **OK-151** | 0 / 34 / 0 | built and tested (Batch 1 and Batch 2b) |
| NFR-24 | **OK-118**, **OK-126**, **OK-150a** | 67 / 8 / 4 | built and tested (Batch 2) |
| NFR-25 | **OK-103**, **OK-104**, **OK-118** | 51 / 39 / 0 | built and tested (Batch 1 and Batch 2) |
| NFR-26 | **OK-139** | 35 / 39 / 0 | built and tested (Batch 2b) |

### E. Batch 1 story → tests

| Story | Unit | Integration | E2E | UAT |
|---|---|---|---|---|
| OK-101a | 0 | 15 | 1 | UAT-09, UAT-20 |
| OK-101b | 0 | 10 | 0 | UAT-09, UAT-20 |
| OK-102 | 0 | 26 | 3 | UAT-08, UAT-09, UAT-10, UAT-11, UAT-20 |
| OK-103 | 0 | 20 | 0 | UAT-09, UAT-20 |
| OK-104 | 5 | 11 | 0 | UAT-03, UAT-19, UAT-20 |
| OK-105a | 2 | 10 | 0 | UAT-02, UAT-04, UAT-20 |
| OK-105b | 0 | 23 | 0 | UAT-03, UAT-05, UAT-06, UAT-20 |
| OK-106 | 0 | 8 | 1 | UAT-05, UAT-07, UAT-20 |
| OK-107 | 0 | 11 | 3 | UAT-17, UAT-18, UAT-20 |
| OK-108 | 0 | 29 | 0 | UAT-01, UAT-12, UAT-13, UAT-20 |
| OK-112 | 23 | 29 | 1 | UAT-05, UAT-14, UAT-16, UAT-20, UAT-22 |
| OK-113 | 0 | 32 | 0 | UAT-04, UAT-07, UAT-14, UAT-15, UAT-20 |
| OK-115a | 37 | 3 | 0 | UAT-15, UAT-20, UAT-27 |
| OK-116a | 0 | 42 | 0 | UAT-08, UAT-20 |
| OK-116b | 0 | 11 | 0 | UAT-03, UAT-06, UAT-20 |
| OK-119 | 0 | 23 | 0 | UAT-01, UAT-06, UAT-20 |
| OK-120 | 1 | 13 | 0 | UAT-02, UAT-04, UAT-20, UAT-23 |
| OK-159 | 1 | 12 | 0 | UAT-17, UAT-18, UAT-20 |

### F. Stories built after Batch 1 (Batch 2, slice 2g and Batch 2b) → tests

The stories with their own section in `04-implementation-notes.md`. E2E: the tests that carry the story ID (the slice-1 exit spec included), with the desktop-chromium result from 05 §2. Rust tests count under unit (`src/`) or integration (`tests/`).

| Story | Built in | Unit | Integration | E2E [result] | UAT (dry-run result) |
|---|---|---|---|---|---|
| OK-109a | Batch 2 | 1 | 31 | 3 [pass] | UAT-21 (pass) |
| OK-109b | Batch 2 | 24 | 14 | 7 [fixme, pass] | UAT-21 (pass), UAT-41 (pass) |
| OK-110a | Batch 2 | 6 | 13 | 0 [—] | UAT-21 (pass) |
| OK-111 | Batch 2 | 28 | 67 | 0 [—] | UAT-21 (pass) |
| OK-114 | Batch 2 | 32 | 2 | 6 [pass] | UAT-22 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-115b | Batch 2 | 174 | 5 | 0 [—] | UAT-27 (pass), UAT-40 (pass) |
| OK-117 | Batch 2 | 85 | 8 | 0 [—] | UAT-27 (pass) |
| OK-118 | Batch 2 | 46 | 8 | 0 [—] | — |
| OK-121 | Batch 2 | 44 | 4 | 15 [pass, —] | UAT-23 (pass), UAT-24 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-122 | Batch 2 | 25 | 19 | 1 [pass] | UAT-24 (pass), UAT-39 (pass) |
| OK-123 | Batch 2 | 70 | 54 | 0 [—] | UAT-24 (pass), UAT-25 (pass), UAT-55 (pass) |
| OK-124 | Batch 2 | 41 | 0 | 14 [pass, —] | UAT-24 (pass), UAT-25 (pass), UAT-39 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-125 | Batch 2 | 107 | 4 | 0 [—] | UAT-24 (pass), UAT-25 (pass), UAT-39 (pass), UAT-41 (pass) |
| OK-126 | Batch 2 | 0 | 0 | 1 [pass] | UAT-24 (pass), UAT-27 (pass) |
| OK-149 | Batch 2 | 56 | 0 | 11 [pass] | UAT-26 (pass), UAT-41 (pass), UAT-42 (pass) |
| OK-150a | Batch 2 | 21 | 0 | 3 [pass] | UAT-23 (pass), UAT-41 (pass) |
| OK-155 | Batch 2 | 0 | 17 | 0 [—] | UAT-21 (pass) |
| OK-156 | Batch 2 | 25 | 55 | 0 [—] | UAT-27 (pass), UAT-40 (pass) |
| OK-157 | Batch 2 | 48 | 15 | 1 [pass] | UAT-21 (pass), UAT-27 (pass), UAT-41 (pass) |
| OK-160 | Batch 2 | 65 | 22 | 0 [—] | UAT-24 (pass), UAT-39 (pass) |
| OK-161 | Batch 2 | 0 | 26 | 0 [—] | — |
| OK-162 | slice 2g | 39 | 1 | 7 [pass] | UAT-33 (pass), UAT-36 (pass), UAT-37 (pass), UAT-42 (pass) |
| OK-163a | slice 2g | 91 | 85 | 0 [—] | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-34 (pass), UAT-35 (pass) |
| OK-164 | slice 2g | 46 | 15 | 2 [pass] | UAT-31 (pass), UAT-32 (pass), UAT-33 (pass), UAT-34 (pass), UAT-35 (pass), UAT-36 (pass), UAT-37 (pass), UAT-40 (pass), UAT-49 (pass) |
| OK-110b | Batch 2b | 0 | 28 | 0 [—] | UAT-46 (pass), UAT-48 (pass) |
| OK-127 | Batch 2b | 19 | 8 | 4 [pass] | UAT-54 (pass) |
| OK-128 | Batch 2b | 66 | 13 | 7 [pass] | UAT-54 (pass), UAT-55 (pass) |
| OK-129 | Batch 2b | 46 | 30 | 0 [—] | UAT-04 (FAIL step), UAT-29 (pass), UAT-53 (pass) |
| OK-130 | Batch 2b | 3 | 15 | 1 [pass] | UAT-30 (pass) |
| OK-131 | Batch 2b | 11 | 0 | 6 [pass] | UAT-30 (pass) |
| OK-132 | Batch 2b | 12 | 32 | 2 [pass] | UAT-43 (pass) |
| OK-133 | Batch 2b | 15 | 32 | 0 [—] | UAT-28 (pass) |
| OK-134 | Batch 2b | 10 | 10 | 3 [pass] | UAT-28 (pass), UAT-50 (pass) |
| OK-135 | Batch 2b | 15 | 1 | 7 [pass] | UAT-28 (pass), UAT-55 (pass) |
| OK-136 | Batch 2b | 3 | 26 | 1 [pass] | UAT-30 (pass), UAT-53 (pass) |
| OK-137 | Batch 2b | 10 | 0 | 5 [pass] | UAT-30 (pass) |
| OK-138 | Batch 2b | 8 | 0 | 4 [pass] | UAT-30 (pass) |
| OK-139 | Batch 2b | 35 | 39 | 0 [—] | UAT-28 (pass), UAT-29 (pass), UAT-30 (pass), UAT-43 (pass) |
| OK-140 | Batch 2b | 10 | 49 | 0 [—] | UAT-44 (pass), UAT-56 (pass) |
| OK-141 | Batch 2b | 18 | 0 | 8 [fixme, pass] | UAT-44 (pass) |
| OK-142a | Batch 2b | 45 | 36 | 0 [—] | UAT-46 (pass) |
| OK-142b | Batch 2b | 55 | 9 | 0 [—] | UAT-46 (pass) |
| OK-143 | Batch 2b | 36 | 6 | 0 [—] | UAT-46 (pass) |
| OK-144a | Batch 2b | 27 | 18 | 1 [pass] | UAT-47 (pass) |
| OK-144b | Batch 2b | 1 | 0 | 4 [pass] | UAT-47 (pass) |
| OK-145 | Batch 2b | 15 | 6 | 10 [fixme, pass] | UAT-45 (pass) |
| OK-146 | Batch 2b | 10 | 0 | 5 [pass] | UAT-45 (pass) |
| OK-147 | Batch 2b | 0 | 19 | 1 [pass] | UAT-28 (pass), UAT-45 (pass), UAT-53 (pass), UAT-59 (pass) |
| OK-148 | Batch 2b | 0 | 11 | 0 [—] | UAT-47 (pass), UAT-51 (pass) |
| OK-150b | Batch 2b | 4 | 0 | 2 [pass] | UAT-58 (pending) |
| OK-151 | Batch 2b | 0 | 11 | 0 [—] | UAT-57 (pass) |
| OK-152 | Batch 2b | 0 | 14 | 0 [—] | UAT-52 (pass) |
| OK-153 | Batch 2b | 0 | 13 | 0 [—] | UAT-60 (pending) |
| OK-158 | Batch 2b | 20 | 7 | 9 [pass] | UAT-29 (pass), UAT-43 (pass), UAT-46 (pass), UAT-56 (pass) |
| OK-163b | Batch 2b | 32 | 33 | 1 [pass] | UAT-49 (pass) |

### G. Coverage gaps (generated)

1. **PRD FRs with E1 work but no Epic-1 story** (E1 column not "—", not in stories §7.1, not stretch): FR-52 (E1: R1 visibility work is in FR-1 (E2).).
2. **Epic-1 FRs with no primary story:** none.
3. **Built stories with no unit or integration test and no passing e2e:** none.
4a. **Batch 2b stories with no e2e test carrying their ID** (12 of 31): OK-110b, OK-129, OK-133, OK-139, OK-140, OK-142a, OK-142b, OK-143, OK-148, OK-151, OK-152, OK-153.
4b. **Batch 2 stories with no e2e test carrying their ID** (11 of 21): OK-110a, OK-111, OK-115b, OK-117, OK-118, OK-123, OK-125, OK-155, OK-156, OK-160, OK-161.
4c. **slice 2g stories with no e2e test carrying their ID** (1 of 3): OK-163a.
5. **Stories built after Batch 1 with no UAT script naming them:** OK-118, OK-161.

Batch 2b stories found in the notes: 31 (OK-110b, OK-127, OK-128, OK-129, OK-130, OK-131, OK-132, OK-133, OK-134, OK-135, OK-136, OK-137, OK-138, OK-139, OK-140, OK-141, OK-142a, OK-142b, OK-143, OK-144a, OK-144b, OK-145, OK-146, OK-147, OK-148, OK-150b, OK-151, OK-152, OK-153, OK-158, OK-163b).
