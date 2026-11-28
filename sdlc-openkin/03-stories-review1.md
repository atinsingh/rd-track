# 03 — Stories Review 1: completeness and traceability

**Reviewed:** [03-stories.md](03-stories.md) v1, against [01-prd.md](01-prd.md) v1.3, [02-architecture.md](02-architecture.md) v1.1, [02-adrs/](02-adrs/) 0001–0015 and [02-arch-recheck.md](02-arch-recheck.md). · **Date:** 2026-11-02
**Checklist:** `references/review-checklists.md` "Stories review 1": every FR maps to at least one story, there are no orphan stories, and the epics cover the MVP journeys end to end. The run also asked for four checks: the four recheck carry-overs, and the four safety-critical rules, each with an explicit story and tests.
**Severity:** Critical (fix before Phase 4), Major (should fix), Minor (nice to have).

## Method

I checked the documents with a script as well as by reading them.

1. I parsed every `| FR-n |` and `| NFR-n |` row of the PRD and read its **E1** column. Every FR or NFR whose E1 cell is not "—" is in scope for Epic 1, plus the stretch items.
2. I parsed the "Traces to" line of the 56 full stories (OK-101 to OK-155, and OK-401) and compared it in both directions with the §7.1 (FR), §7.2 (NFR) and §7.3 (ADR) tables.
3. I checked the one-line backlogs for E2 to E9 for a trace on each row.
4. I re-added the points: the index holds 55 stories and 244 points, which matches each story header and every sprint row.
5. I read each story's acceptance criteria against the four carry-overs and the four safety rules.

**Headline result:**
- **Coverage:** every PRD FR has an epic. Every core E1 FR has a primary story. Every story traces to an FR, NFR or ADR, so there are **no orphan stories**. All 15 ADRs are mapped.
- **Gaps:** they are in the E1 cells that the stories did not carry over. These are FR-1 "API (schema)", FR-47 "parent display", FR-2 "parents can preview", FR-14 "edit", NFR-5, NFR-8 and NFR-18. There are also gaps in the recheck items that Phase 3 was meant to absorb: RC-7, RC-10, and the PRD v1.3.1 patch.

---

## 1. Findings

| ID | Sev | Location | Finding | Fix |
|---|---|---|---|---|
| S1-1 | **Critical** | OK-107 AC5; OK-144 AC1; recheck RC-10 | **The "no child data in email" test covers notification emails only.** OK-144 AC1 issues a deletion certificate, and the recheck found that `certificateEmail` puts the organisation's name, which is the family name, in the subject (`templates.ts:136`). FR-39 forbids the family name in any email. This E1 story therefore opens a known leak path in a safeguard, and the safeguard's own test cannot catch it. The recheck sent RC-10 to the Phase 3 backlog, and the stories dropped it. | OK-107 AC5: render **every email a family org can receive**, not only notification kinds. That means the certificate, the consent status emails, and the E3 account emails once they exist. Route `certificateEmail` for family orgs through a `FAMILY_EMAIL_TEMPLATES` key (`deletion_certificate`) with no organisation name. Add OK-144 AC: "the certificate email passes the family-email privacy test". |
| S1-2 | Major | OK-103 AC1 vs OK-144 AC1; recheck RC-7 | **The keep-list records would be cascade-deleted.** OK-103 requires every table with `child_id` to have a composite FK to `child_profiles … ON DELETE CASCADE`. OK-144 keeps the consent records, attestations and acknowledgements, which must last for the account plus 3 years. If `eraseChild` deletes the `child_profiles` row, the cascade deletes the legal evidence. RC-7 is not tracked anywhere. | Choose one rule and write it into both stories. Either `eraseChild` keeps a de-identified `child_profiles` row, or keep-list tables use `ON DELETE NO ACTION` or `SET NULL` and the OK-103 lint allows that for keep-list tables. Add to OK-144: "after erasure, Maya's `device_attestations` and `child_acknowledgements` rows remain (integration test)". |
| S1-3 | Major | OK-132, OK-142 AC6, OK-144 AC7, OK-149 AC1; PRD FR-2, FR-14, FR-47 | **No story builds the child settings screen or the "Family" tab.** Several parts of it appear only as notes or loose criteria in other stories: the "Design: child settings" notes in OK-132, OK-142 and OK-144, and the tab in the OK-149 bar. As a result, several E1 cells have API only:<br>• FR-47, whose E1 cell includes the *parent display* of "who looked". OK-132 tests only the endpoint.<br>• FR-2, which says "parents can preview" the child's home screen. OK-129 AC6 is API only.<br>• FR-14, which covers *editing* a child (name, colour, language, timezone). Only the downgrade edit, OK-142, is storied.<br>The P2 step 6 and P4 step 3 journeys need these screens. | Add **OK-156 Family tab and child settings screen** (about 5 pts, slice 2e). It should hold the children list, edit-child fields (PATCH, with a `child.edited` audit row), "Who looked" (90 days, from OK-132), "Preview what <Name> sees" (from OK-129 AC6, under-13 and teen variants), the pending-downgrade banner (OK-142 AC6), and Remove (OK-144 AC7). Add EN/FR, axe, and a DOM tier test for Sam. Map FR-2, FR-14 and FR-47 to it in §7.1. |
| S1-4 | Major | §7.1; OK-113, OK-118; PRD FR-1 | **The E1 deliverable of FR-1 (SG) has no criterion.** The PRD's E1 cell says "API (schema)", and the acceptance hint says "Contract and policy schemas contain no hide or stealth field (schema test)". No story has this test: a grep for *stealth*, *hide* and *hidden* finds nothing. §7.1 lists FR-1 as "supporting only". | Add an AC to OK-118: "the exported JSON Schemas for every family contract and the policy resolver contain no property matching `/hid(e\|den)\|stealth\|invisible\|rename\|app_name\|icon/` (CI test)". List FR-1 with OK-118 as its E1 primary. |
| S1-5 | Major | OK-113 AC2 vs PRD FR-1, P1 step 4 | **FR-1 and the architecture disagree on emails in the device notices.** PRD FR-1 says each notice names the account holders "(name and email)", and P1 shows "Ana Moreno (ana@…)". Architecture §5.3 and OK-113 AC2 remove emails from the signed payload ("names only, no email", counsel §4.6). The recheck did not flag this. OK-201 in E2 will be written against one of the two. | Record the decision in §9 (O-9). Patch PRD FR-1 and P1 in v1.3.1 to "name only". If an email is still wanted for the at-risk-adult persona, deliver it through a separate, unsigned display endpoint. State the outcome in OK-201. |
| S1-6 | Major | OK-109 Notes, OK-144 Notes, §9 O-1 and O-3; recheck §6 conditions | **The recheck's PRD condition was not met, and one decision reverses the architecture without an owner.**<br>• The recheck asked for PRD v1.3.1 (RC-3, RC-4) "before the E1 story for FR-14/FR-18 is written". The stories were written against v1.3 and raise the patches only in their definition of done. PRD FR-14 and FR-20 still say "→ 401" immediately, and UAT (Phase 6) derives its scripts from the PRD.<br>• OK-109 picks **10 min** for the link-code TTL. This reverses the 5 min that architecture review 2 (R2-8) set as a phishing mitigation in threat S5. The architecture follow-up exists only as a definition-of-done line, so until it lands the stories contradict architecture v1.1. | Before sprint 2, when OK-109 starts:<br>• Issue **PRD v1.3.1** covering FR-14 and FR-20 (signed `ended`, then 401, or 401 after 7 days), FR-4 and E14 (N-5 / Q-18), the FR-9 gate (N-4), and FR-1 (S1-5).<br>• Issue **architecture v1.1.1**: TTL 10 min in §3.3, §4.2, §6.2 and §8.2 S5, with the residual-risk line updated and the architecture-review-2 owner's sign-off recorded.<br>Name these as tasks with an owner, not as definition-of-done notes. |
| S1-7 | Major | §7.2 NFR-5; shared DoD; OK-149 | **NFR-5 has no testable criterion.** §7.2 cites "shared DoD (no third-party SDK on parent pages)", but the shared DoD (items 1 to 8) contains no such item. It also cites OK-149, but OK-149 does not trace NFR-5 and has no matching AC. | Add to OK-150 (or OK-149): "a CI dependency allow-list for `apps/web`, and a Playwright network test on every E1 page asserting requests go only to Openkin's own origins". Add NFR-5 to that story's "Traces to" line. |
| S1-8 | Major | §7.2 (missing row); PRD NFR-18 E1 cell "✔ (age split, FR, defaults)" | **NFR-18 is missing from §7.2.** Only OK-154 and OK-401 trace it. The age split (OK-104) and French (NFR-16) are covered implicitly. The **s.9.1 privacy-by-default** settings are not tested in any E1 story: email on only for requests and tamper alerts, YouTube titles off unless the flag, web push off, and "who looked" always on. | Add a §7.2 row for NFR-18 covering OK-104, OK-140, OK-116 AC7 and OK-132. Add an AC to OK-140: "a new child and family have these defaults: location off, push off, `youtube_titles` per jurisdiction flag (off by default), email only for `new_request` and `needs_attention`; 'who looked' cannot be turned off (no API field)". |
| S1-9 | Minor | §7.2 (missing row); PRD NFR-8 E1 cell "✔ (controls)" | NFR-8 is not mapped for E1. The PRD rate limit on auth (10/min per IP) and the ASVS session controls on the routes E1 adds have no E1 criterion. Only OK-322 (E3) and OK-402 (E4) trace NFR-8. | Add a §7.2 row. Either add an AC to OK-102 (auth rate limit, and session cookie flags checked by a route test), or state that the E1 part is inherited from Track auth and covered by an existing test, citing that test. |
| S1-10 | Minor | §7.1; PRD FR-7, FR-8, FR-70 E1 cells | Three E1 cells are not mapped as the PRD states them. FR-7 ("API") has no E1 story. FR-70 ("API (contract)": FR-42 accepts the iOS event shape) is only in OK-803 (E8). FR-8 (E1 "✔") is listed as supporting, although OK-148 delivers it. | FR-7: map it to OK-129 by adding the fact "An adult with this computer's admin password can remove Openkin" to the facts, or patch the PRD cell to "—". FR-70: add an AC to OK-116 that `usage.v1` accepts totals-only threshold events, or patch the PRD cell. FR-8: list OK-148 as primary. |
| S1-11 | Minor | OK-401 AC2 vs OK-101 AC2 | OK-401 makes `rd_org_visible('*')` true for a new role, `rd_incident`. OK-101 AC2 and ADR-0014 say `'*'` is true **only** for `rd_system`, and the OK-101 test would fail once OK-401 lands. Neither story cross-references the other. | Add to OK-401: "amends OK-101's predicate and test; ADR-0014 updated". Alternatively, keep `rd_system` as the only `'*'` role and grant `rd_incident` SELECT through a definer function on the allow-list. |
| S1-12 | Minor | OK-111 AC5, OK-113 AC5 vs OK-144 AC2–4, OK-110 AC2 | Revocation has two meanings. OK-111 and OK-113 say a revoked credential gets 401 within 60 s. OK-144 says that after removal the credential stays valid for `family-rules` and `lifecycle-ack` until the ack or 7 days. No story says which paths are immediate and which send `ended` first: removal, re-enrolment, misuse suspension (FR-9) and consent revocation. | Add a short table to OK-111 Notes: removal and re-enrolment send `ended` first; misuse suspension and credential compromise give an immediate 401. Reference it from OK-144 and OK-308. |
| S1-13 | Minor | §9 O-8; recheck RC-5, RC-8, RC-9, RC-10; arch §3.3 | O-8 says the recheck minors are folded in, but it lists only RC-6 and RC-11. RC-5 is resolved by OK-101's list. The rest are untracked:<br>• RC-8: the stale text in ADR-0008.<br>• RC-9: the push-reach and per-channel latency metrics, which are missing from OK-151 AC4.<br>• RC-10, second half: the trigger `RAISE` messages must carry codes only (OK-105 AC4).<br>• The architecture's E1 item "`tableCsv` refuses family tables" has no story. | Add RC-9 metrics to OK-151 AC4. Add "messages carry the code only; no domain or app in the text" to OK-105 AC4. Add the `tableCsv` refusal to OK-144 or OK-105 with a test. Add RC-8 to OK-403's definition of done. List all of RC-5 to RC-11 in O-8. |
| S1-14 | Minor | OK-106 AC1; OK-122 AC5 | **Crisis and health sites:** the OK-106 seed lists only help lines and 811. FR-77 also names "vetted sexual-health and LGBTQ+ youth sites", so the health category is never exercised by a test. Separately, OK-122 accepts an `unblock_site` request whose target is a protected domain. The request would be stored and shown to the parent. It is unlikely, because protected sites are never blocked, but nothing on the server stops it. | Seed at least one sexual-health and one LGBTQ+ youth site per jurisdiction, and use one in the OK-116 AC6 drop test. Add to OK-122: "a protected target → 422 `protected_resource`, 0 rows". |
| S1-15 | Minor | OK-144, OK-140, OK-108; NFR-9 | NFR-9 lists child remove, child edit and consent records among the audited actions. OK-144 has no `child.removed` audit criterion, there is no edit audit outside OK-142, and consent-record creation is not audited in OK-108. | Add an `audit_logs` criterion to each: `child.removed` (written before erasure, actor and child id only), `child.edited` (field names only, in S1-3's story) and `consent.recorded`. |
| S1-16 | Minor | OK-152 | The weekly privacy query reads every family, but the story does not register it as a `SYSTEM_JOBS` entry, so under OK-101 it would see 0 rows. OK-148 does state its scope. | Add: "registered `SYSTEM_JOBS` entry `privacy.weekly_check`, runs under `withSystemScope`; test with two families". |
| S1-17 | Minor | §7.1, §7.2, §7.3 (script output) | The script found that the matrices disagree with the stories' "Traces to" lines:<br>• **Listed but not traced:** FR-4 → OK-105; FR-14 → OK-148; FR-79 → OK-116 and OK-139; NFR-5 → OK-149; NFR-22 → OK-138.<br>• **Traced but not listed:** OK-101 → FR-5; OK-115 → FR-21; OK-119 → FR-77; NFR-16 → OK-121, OK-124, OK-131, OK-135, OK-137, OK-145, OK-149; NFR-14 → OK-121; NFR-6 → OK-401; ADR-0006 → OK-116, OK-120.<br>The epic table also writes "NFR-1–NFR-6 … NFR-14–NFR-16" but omits NFR-7, NFR-11 and NFR-17, which §7.2 maps. | Regenerate §7 from the "Traces to" lines (the script is easy to keep in `scripts/`), or fix each row by hand. Align the §2 E1 NFR cell with §7.2. |

**Count:** 1 Critical, 7 Major, 9 Minor.

---

## 2. Coverage

### 2.1 Epic-1 FRs (every PRD row whose E1 cell is not "—")

| FR | PRD E1 cell | Primary stories | Status |
|---|---|---|---|
| FR-1 (SG) | API (schema) | — (only OK-113 supporting) | **Gap: S1-4, S1-5** |
| FR-2 (SG) | rework | OK-129, OK-139 | API covered; parent preview UI missing (S1-3) |
| FR-3 (SG) | built | OK-140 AC3 | ✔ regression |
| FR-4 (SG) | ✔ downgrade | OK-142, OK-143 | ✔ (PRD patch pending, S1-6) |
| FR-5 (SG) | ✔ | OK-105 + 13 supporting | ✔ |
| FR-6 (SG) | ✔ | OK-116, OK-102 | ✔ |
| FR-7 (SG) | API | — | Gap / PRD cell (S1-10) |
| FR-8 (SG) | ✔ | OK-148 (listed as supporting) | ✔ (classification, S1-10) |
| FR-9 (SG) | — (E3); carried N-4 | OK-154 → OK-308 | ✔ |
| FR-13 | ✔ | OK-140, OK-141 | ✔ |
| FR-14 | rework | OK-144 | Remove ✔; edit missing (S1-3); PRD hint (S1-6) |
| FR-15 | — (E3; screens reachable) | OK-141 AC6, OK-145 AC5; E3 OK-302 | ✔ |
| FR-17 | ✔ | OK-145 | ✔ |
| FR-18 | rework | OK-109, OK-110, OK-111 | ✔ (TTL decision, S1-6) |
| FR-21, FR-22 | ✔ | OK-112, OK-114 | ✔ |
| FR-23 | ✔ | OK-127 | ✔ |
| FR-25, FR-26 | ✔ | OK-128 (+OK-112) | ✔ |
| FR-29 | API built; agent client | OK-113, OK-115 | ✔ |
| FR-30 | ✔ | OK-129 | ✔ |
| FR-31 | ✔ | OK-120, OK-121 | ✔ |
| FR-32 | ✔ | OK-130, OK-131 | ✔ |
| FR-34, FR-35 | API | OK-122 (+OK-125, OK-135) | ✔ |
| FR-36 | ✔ | OK-123, OK-124, OK-135 | ✔ |
| FR-37 | ✔ | OK-133, OK-135 | ✔ |
| FR-39 | API (guard) | OK-107 | ✔ for notifications; **all-email scope gap (S1-1)** |
| FR-42 | ✔ | OK-116 | ✔ |
| FR-43, FR-44 | ✔ | OK-136, OK-137, OK-138 | ✔ |
| FR-45 | ✔ API + parity | OK-139 | ✔ |
| FR-47 | ✔ API, logging, **parent display** | OK-132 | API ✔; display missing (S1-3) |
| FR-48 | ✔ enabler | OK-119, OK-147 | ✔ |
| FR-70 | API (contract) | — (E8 OK-803) | Gap / PRD cell (S1-10) |
| FR-77 (SG) | ✔ | OK-105, OK-106 + 6 supporting | ✔ (seed breadth, S1-14) |
| FR-78 (SG) | ✔ | OK-109, OK-110 | ✔ |
| FR-79 | ✔ gate | OK-108, OK-146 | ✔ |
| FR-82 | renders seeded state | OK-129 AC4, OK-133, OK-147 | ✔ |
| Stretch: FR-23b, FR-24, FR-26b, FR-27, FR-28, FR-31b, FR-32b, FR-33, FR-37b, FR-43b, FR-46 | ✔ if time | OK-171 – OK-181 | ✔ one each |

**Non-E1 FRs:** each of FR-10 to FR-86 appears in an E2 to E9 backlog row, and every backlog row carries an FR or NFR trace. FR-52 is retired. **No PRD FR lacks an epic.**

### 2.2 Epic-1 NFRs (PRD E1 cell ✔)

| NFR | Stories | Status |
|---|---|---|
| NFR-1, NFR-2, NFR-3, NFR-4 | OK-102/104/116; OK-105/116/138/152; OK-144/148/132; OK-107/151 | ✔ |
| NFR-5 | — (DoD item does not exist) | **Gap: S1-7** |
| NFR-6 | OK-101, OK-102, OK-103, OK-155 (+OK-401) | ✔ |
| NFR-7 | OK-111, OK-113, OK-115 | ✔ |
| NFR-8 | — in E1 (OK-322 E3, OK-402 E4) | Gap: S1-9 |
| NFR-9 | OK-109, OK-112, OK-123, OK-132, OK-140, OK-142 | Partial: S1-15 |
| NFR-10, NFR-11 | OK-120, OK-153; OK-113/122/123/125/126/153 | ✔ |
| NFR-14 | OK-115, OK-149 | ✔ |
| NFR-15, NFR-16, NFR-21, NFR-22 | screen stories, OK-149, OK-150 | ✔ |
| NFR-17 | OK-108, OK-146 | ✔ |
| NFR-18 | — in §7.2 | **Gap: S1-8** |
| NFR-23 | OK-151 | ✔ (RC-9 metrics, S1-13) |
| NFR-24, NFR-25 | OK-118, OK-126, OK-150; OK-103, OK-104, OK-118 | ✔ |
| NFR-26 (E3 in PRD) | OK-139 writer, OK-401 | ✔ |

### 2.3 ADRs

All 15 ADRs map to at least one story. ADR-0010 maps to OK-606 and ADR-0015 to OK-401. The only gaps are two omitted rows for ADR-0006 (S1-17).

### 2.4 MVP journeys (R1 = E1 + E2 + E3 + beta gate)

| Journey | Covered by | Status |
|---|---|---|
| P1 Onboarding | OK-301 (signup, E3) → OK-140/141 → OK-305/306 + OK-108/146 → OK-109/110/111 → OK-201, OK-211 (E2) → OK-114/127/128/129 | ✔ end to end across epics. In E1 the family defaults in step 5 come from the seed. |
| P2 Daily check and request | OK-122 → OK-107/134 → OK-120/121 → OK-123/124 → OK-125 → OK-130/131 → OK-132 | ✔ (the "who looked" parent display needs S1-3) |
| P3 Rules for one child | OK-112, OK-114, OK-127, OK-128, OK-129, OK-113/115 | ✔ |
| P4 Activity | OK-136, OK-137, OK-138, OK-132 | ✔ (YouTube tab is stretch OK-180) |
| C1 Under-13 | OK-203, OK-202, OK-205 (E2), OK-125, OK-208 | ✔ |
| T1 Turning teen | `tierAt` (OK-105) + OK-311 (E3) | ✔ |
| T2 Teen proposes (Should) | OK-215 | ✔ |
| T3 Location (R2) | OK-601 – OK-606 | ✔ (R2) |
| E1 Tamper | OK-133 AC6, OK-155, OK-207, OK-209, OK-210 | ✔ |
| E2 Aged out (Should) | OK-312 | ✔ |
| E4 Offline | OK-206, OK-115 AC5, OK-125 AC3, OK-149 AC4 | ✔ |
| E5–E16 | E5 OK-140/OK-308; E7 OK-112/123; E8 OK-144; E9 OK-146; E10 OK-321; E11 OK-322; E12 OK-309; E13 OK-109; E14 OK-142/143; E15 OK-110; E16 OK-110 | ✔ |

### 2.5 Recheck carry-overs

| Item | Story | Status |
|---|---|---|
| RC-3 Link-code expiry | OK-109 (10 min, AC1 and AC6; E13 copy) | Present. The decision reverses arch R2-8, and the PRD and architecture patches are not done (**S1-6**). |
| RC-4 Signed `ended`, then 401 | OK-144 AC2–4; OK-314; OK-110 AC2 | Present and testable (frozen clock). The PRD hint is not patched (**S1-6**); revocation semantics differ between stories (**S1-12**). |
| RC-1 Public-route writes | OK-155 (rule, a two-family test per writer, CI enumeration of public writers); OK-303 reuses it | ✔ Present, slice 0. |
| RC-2 Breach-query role | OK-401 (`rd_incident`, two-person approval, logged, used in the drill, grant test) | ✔ Present. The predicate conflicts with OK-101 (**S1-11**). |
| Other minors RC-5 – RC-11 | RC-5 OK-101; RC-6 OK-101; RC-11 OK-103 | RC-7 **missing (S1-2)**; RC-10 **missing (S1-1, S1-13)**; RC-8 and RC-9 missing (S1-13) |

### 2.6 Safety-critical rules

| Rule | Explicit story | Tests in the acceptance criteria | Status |
|---|---|---|---|
| **Teens see categories everywhere** | OK-105 (SG) | Type-level test for no detail fields; query-log assertion; DB trigger `teen_detail_forbidden`; boundary tests. Ingestion stores 0 rows (OK-116 AC4, OK-142 AC2). Contract and DOM tests on Today, the child's day, Activity and alerts (OK-120/121/130/131/133/136/138). DOM sweep on every page (OK-150 AC3). Weekly production query (OK-152). | ✔ Strong. Exports (E3) depend on the `tableCsv` refusal (S1-13). |
| **Crisis and health sites excluded** | OK-106 (SG) | 422 on block-list save (OK-106 AC3, OK-128 AC3). Ingestion drop with 0 rows (OK-116 AC6). DB trigger (OK-105 AC4). Read-side omission (OK-105 AC5, OK-136 AC4). Seed assertions (OK-119, OK-147). Summary line (OK-129 AC5). Signed list in the payload (OK-113). | ✔. Health-site seed and protected request targets are open (S1-14). |
| **No child data in email** | OK-107 (SG) | Template enum; DB CHECK; send path never reads title or body; refusal metric; EN/FR render test with a seeded-name grep. | **Partial: the certificate and other emails are outside the test (S1-1, Critical).** |
| **Fail-closed tenancy** | OK-101 (SG), with OK-102, OK-103 and OK-155 | `NO_SCOPE` gives 0 rows on every family table. `'*'` works only for `rd_system`. Isolation tests per endpoint are generated from the route table. Pooled-connection reset. Definer allow-list with owner and `search_path`. Job registry with a two-family test. Route × audience status table. Migration lint. Public writers each have an isolation test. | ✔ Strong. The OK-401 predicate needs reconciling (S1-11), and OK-152 has no scope (S1-16). |

---

## 3. Verdict

**Not yet passed. Revise, then pass without a full re-review.**

The structure is sound:
- Every FR has an epic, and every core E1 FR has a primary story.
- There are no orphan stories, and every ADR is mapped.
- The MVP journeys run end to end across E1 to E3 and the beta gate.
- Three of the four safety rules have strong, explicit, tested stories.
- All four recheck carry-overs are present as stories.

**One Critical blocks Phase 4:**
- **S1-1:** widen OK-107's email-privacy test to every family email, and fix the certificate email that OK-144 creates.

**Conditions** (Major; close before the stories they touch enter a sprint):
- **S1-6:** issue PRD v1.3.1 and architecture v1.1.1 before sprint 2.
- **S1-2:** before OK-103, in sprint 1.
- **S1-4** and **S1-5:** before OK-113 and OK-118.
- **S1-3:** add the child settings story before sprint 8.
- **S1-7** and **S1-8:** before E1 exit.

The Minors can be handled when §7 is regenerated. Once S1-1 and the edits for the Majors are in v1.1, a spot check of those edits is enough. Review 2 (testability and estimability) can run in parallel. The S1-3 story will add about 5 points to the 244 committed.
