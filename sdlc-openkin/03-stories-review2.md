# 03 — Stories Review 2: testability and estimability

**Reviewer:** Stories Review 2 (complete-sdlc Phase 3) · **Date:** 2026-11-02
**Reviewed:** [03-stories.md](03-stories.md) v1 (Epic 1: OK-101 – OK-155, 55 stories, 244 points), with [02-architecture.md](02-architecture.md) v1.1 for context. The repository was checked to confirm that existing code is present: `apps/api`, `packages/contracts`, and the Rust agent in `agent/` (which already has `setup.rs` link/enroll and a heartbeat).
**Checklist:** review-checklists.md "Stories review 2". Each acceptance criterion must be measurable and specific enough to write a failing test from. Stories must meet INVEST. Estimates must be consistent and dependencies explicit and acyclic. The order must be buildable thin-first. EN/FR and accessibility criteria must be testable. Error states must be covered.
**Severity:** Critical = fix before Phase 4 starts on the affected stories · Major = should fix · Minor = nice to have.

## Summary

Most acceptance criteria are strong. They name status codes, error `code`s, row counts, time bounds, exact copy strings and automated checks (axe, catalogue parity, DOM tier tests, type-level tests). Most stories therefore support a failing test written first. The problems are structural:

- **Two dependency cycles:** OK-105 ↔ OK-106 and OK-140 ↔ OK-142.
- **Hidden forward dependencies** that a sprint cannot satisfy: OK-110 needs OK-133, OK-142 and OK-144; OK-125 needs OK-139.
- **Two pieces of slice-1 work have no owning story:**
  - the heartbeat API contract;
  - the agent's link/enroll changes (fingerprint, device key and key set).

  Without them the OK-126 slice exit cannot pass.
- **Six 8-point stories** should be split.
- **Several exit stories are under-estimated** and rely on staging or E4 infrastructure that they do not list as dependencies.

The sprint plan loads every sprint at 97–100 % with long serial chains inside single sprints. After the fixes below it is realistically 9–10 sprints, not 8.

## 1. Findings

| ID | Severity | Story | Finding | Fix |
|---|---|---|---|---|
| S2-1 | Critical | OK-105, OK-106 | **Cycle.** OK-105 AC4/AC5 (the trigger raises `protected_resource`, and builders omit protected domains) need the protected list. OK-106 depends on OK-105. Neither can be finished first. | Split OK-105 (see §2): OK-105a (tierAt and DTO unions) → OK-106 → OK-105b (migration 035 triggers and defence-in-depth omit). |
| S2-2 | Critical | OK-140, OK-142 | **Cycle and an untestable criterion.** OK-140 AC5 expects 202 `pending_change` "on a fingerprint with a recent tombstone", but OK-142 depends on OK-140. Also, creating a child involves no device and no fingerprint, so AC5 cannot be set up. | Delete OK-140 AC5. The tombstone rule already lives at link approval (OK-110 AC4). |
| S2-3 | Critical | OK-110 | **Forward dependencies.** OK-110 is planned for sprint 2, but AC2 needs the signed `ended` (OK-144, sprint 8) and the `device_reenrolled` alert (OK-133, sprint 6). AC4 needs `child_tombstones` and downgrade protection (OK-142/OK-144, sprint 8). It cannot pass in sprint 2. | Split. **OK-110a** (slice 1, 3 pts): AC1 409 `device_bound`, AC3 same-family `replaced_by` with the `max()` fold, AC5 fingerprint never returned. **OK-110b** (slice 2e, 3 pts, depends on OK-133, OK-142, OK-144): cross-family revoke and alerts (AC2) and the tombstone path (AC4). |
| S2-4 | Critical | (missing) | **Orphan dependency.** No story owns the `POST /v1/device/heartbeat` contract changes (`applied_policy_revision`, `revision_floor`, `extension_state`, `account_type`, `last_seen_at`, response `policy_revision`). The architecture §5.3 marks them "E1 contract". These stories depend on it: OK-115 AC4, OK-126 AC1 (the slice exit), OK-120 AC5, OK-133 AC6, OK-143 AC2, OK-145 AC3, OK-129 AC3/AC4 and OK-147. | Add **OK-156 Heartbeat `heartbeat.v1` API** (slice 1, 3 pts, depends on OK-111, OK-108). Its criteria: stores `last_seen_at` and `applied_policy_revision` in `policy_receipts`; returns `policy_revision`; rejects unknown keys with 400; 403 without consent; rate limit 2/min → 429. Make OK-126 and OK-120 depend on it. |
| S2-5 | Critical | (missing) / OK-115, OK-126 | **The agent's link and enroll client is not covered.** OK-109/OK-111 change the wire: `install_fingerprint`, `device_public_key`, the pinned `signing_keys` set and 410 `link_expired` handling, with the agent copy "This code expired. Start again on this computer." (OK-109 AC6). OK-115 covers only verify/sync. OK-126 AC1 ("Playwright links the agent") cannot run against today's `agent/crates/rd-agent/src/setup.rs`. | Add **OK-157 Rust agent: link and enroll with fingerprint and device key** (slice 1, 5 pts, depends on OK-109a, OK-111). Its criteria: the fingerprint uses the OS machine id per OS; the key pair is stored in the OS keyring; the key set is pinned on enroll; the 410 and deny messages render in EN/FR. Make OK-126 depend on it. |
| S2-6 | Critical | OK-125, OK-139 | **Forward dependency.** OK-125 AC2 (sprint 5) calls `GET /v1/device/requests`, but that endpoint is delivered in OK-139 (sprint 7). Slice 1 cannot close. | Move `GET /v1/device/requests` (own child, open and answered today, same builder as the parent list) into OK-123 as AC8 (+1 pt). OK-139 then only asserts parity for it. |
| S2-7 | Major | OK-101, OK-105, OK-109, OK-115, OK-116, OK-142 | These 8-point stories bundle 2–3 independently testable concerns (7–11 criteria each). They are hard to finish in one sprint and they hide risk. | Split as in §2. |
| S2-8 | Major | OK-144 | **Not testable within E1, and under-estimated.** AC2 asks the *agent* to stop enforcing, show "Openkin was turned off by your parent" and call `lifecycle-ack`, but no E1 agent story builds that. AC1 "deletion certificate ≤ 30 days" is FR-51 / OK-319 (E3). Erasure across every table, lifecycle states, the registry test, tombstones and a UI dialog add up to more than 5 points. | AC2 should become server-only: the payload carries `lifecycle.state='ended'`, and the ack endpoint revokes. Move the agent half to E2/OK-314. Replace "certificate" with an "`erasure_ledger` row with a certificate id"; issuing the certificate is OK-319. Split the dialog UI into OK-144b (2 pts). |
| S2-9 | Major | OK-143 | AC1 is a pending owner decision (Q-18), so the story is not Ready. AC4 ("shown again at each device sign-in") is device behaviour (E2) and cannot be tested in E1. | Mark it blocked until Q-18 is confirmed. Move AC4 to E2 (OK-203). The server-side AC2/AC3/AC5 stay, using a frozen clock. |
| S2-10 | Major | OK-126, OK-151, OK-153 | **Under-estimated against similar stories.** OK-118 (5) builds one CI job, while OK-126 (3) needs new Windows/macOS runners and a headless agent. OK-151 (3) adds Postgres parameter-group Terraform plus metrics and Terraform alarms with runbooks for seven metric families. OK-153 (3) needs a 10k-family generator, k6, Lighthouse CI and a 50-run propagation harness. | Re-estimate OK-126 → 5, OK-153 → 5, OK-151 → 5. Alternatively split out OK-151b "E1 alarms in Terraform" (2) as an E4 dependency. |
| S2-11 | Major | OK-151, OK-152, OK-153 | **Undeclared infrastructure dependencies.** OK-152 AC3 needs "a seeded violation in staging" and a Sev-1 alarm, which needs paging (OK-412). OK-153 runs k6 in staging. OK-151 AC2/AC4 need Terraform alarms and runbooks (E4). None of these list staging or E4 as a dependency. | Declare the dependencies on OK-402/OK-412 and on staging. Alternatively give each story a CI-testable criterion against Postgres in Testcontainers (for example: the job emits `privacy_check_violations=1` for a seeded row), and keep the staging check as a beta-gate item. |
| S2-12 | Major | OK-149, OK-114, OK-109 | **Hidden forward dependencies in criteria.** OK-149 ("Depends on: —", sprint 3) AC7 needs the bell, which is OK-134 in sprint 6. OK-109 AC5 renders "the consent state copy (OK-146)" from sprint 8, and AC3's other-parent notice is only visible through OK-134. | OK-149 AC7: render a header slot; OK-134 adds the bell. OK-109 AC5: assert 403 `consent_required` and the catalogue key only. AC3: assert the `notifications` row (template key, reference only), not the UI. |
| S2-13 | Major | OK-119, OK-113 | OK-119 posts usage "through `POST /v1/device/usage`", which needs device credentials (OK-111), but it lists only OK-108 and OK-116. OK-113 needs enrollment, so a server-only first batch cannot start without a fixture. | Add OK-111 to OK-119's dependencies. Add a test-only `fixtures.enrollDevice(child, testKeySet)` helper (in OK-101a's fixture factory) so API stories can be tested before link/enroll lands. |
| S2-14 | Major | OK-139 AC3, OK-145 AC4, OK-121 AC6, OK-138 AC5 | **Criteria that cannot fail a test as written:** <ul><li>OK-139: "exceeding the tray's normal pattern" has no threshold.</li><li>OK-145: "Connected within 10 s of the page polling on focus" mixes two triggers.</li><li>OK-121: "data refreshes" on focus has no bound or assertion.</li><li>OK-138: the "tips page" is built by no story.</li></ul> | <ul><li>OK-139: state the rule, e.g. "more than 10 reads/min sustained for 5 min writes one `data_access_log` row".</li><li>OK-145: "on focus the page refetches, and a device approved before focus shows Connected in the first response; while visible it polls every 5 s".</li><li>OK-121: "on `visibilitychange` → visible, one `GET /v1/family/today` is made and the new `time_left` renders".</li><li>OK-138: add a static tips page (EN/FR) to OK-138 (+1) or remove the link from E1.</li></ul> |
| S2-15 | Major | OK-150 | The quality gates arrive in sprint 7 and the dependency is vague ("screen stories built by sprint 7"). Regressions in sprints 4–6 go undetected. | Split. **OK-150a** (2 pts, sprint 4, with the first screen OK-114): the harness (axe in EN/FR × 3 projects, catalogue parity, DOM tier sweep) runs on every route in the router table, so new pages are covered when they merge. **OK-150b** (1 pt, exit): board checklists and screenshots. |
| S2-16 | Major | Sprint plan §8 | <ul><li>**Load:** every sprint is planned at 28–30 against an assumed velocity of 30 with no history and no buffer.</li><li>**Serial chains inside one sprint:** S3 OK-111→113→115 (18 pts serial); S4 OK-116→119→120 and 116→117→118; S5 OK-122→123→124/125→126 (21 pts serial, three of them Rust stories on the one Rust-fluent engineer the plan names as a risk).</li><li>**Shippable increments:** sprints 1–4 have no user-visible output. That is acceptable for foundations only if each sprint ends with a demonstrable API test suite.</li><li>**Length:** the plan is already "8 + a short 9th", not 8.</li></ul> | Plan at 24–26 points per sprint until velocity is measured. Start each sprint's chain head in the previous sprint (e.g. OK-122 in S4, OK-113 in S2). Move OK-127 out of S5. With the splits and the additions (S2-4, S2-5, S2-6, S2-10, OK-144b, OK-110a/b, OK-150a/b) E1 is about 262 points, or **10 sprints at 26**. State a "demo" exit for each foundation sprint (e.g. S1: isolation and tier suites green on CI). |
| S2-17 | Major | §8 note, O-5 | **Must share by points (PRD §9.1).** E1 has 132 Must points that are not safeguards. E2 (102) and E3 (93) one-liners carry no MoSCoW, apart from E3's Should/Could items, which total 18. Assuming all other E2/E3 lines are Must, R1 non-safeguard Musts are about (132 + 102 + 75) / (277 + 102 + 93) ≈ **65 %**, above the 60 % ceiling. Some E2/E3 items are safeguards, so the real figure is lower but cannot be computed yet. | Add MoSCoW and an (SG) mark to every E2/E3/E4 line, then recompute. Candidates to demote to Should: OK-213 Firefox, OK-214 Safari, OK-217 (already R1.x), OK-219. |
| S2-18 | Major | EN/FR criteria (most screen stories) | "EN and FR" can only fail through the catalogue parity check. FR copy is not given, so a story could pass with English text rendered under the FR locale through a fallback. | Add to the shared DoD: "Playwright run with `fr-CA`: 0 missing-key or fallback warnings; one date, one time and one duration on the page match the `fr-CA` formatter output (e.g. `4 h`, `20 h 30`)". Agent stories (OK-125, OK-157): a Rust unit test renders each new key in `fr` and asserts it differs from `en`. |
| S2-19 | Minor | Accessibility criteria | axe "0 serious/critical" is testable. "Full keyboard path", "visible focus" and the ≥ 44 px phone targets are automated in OK-121 only. | Add to the shared DoD: one keyboard-only Playwright test per screen for its primary task, and a bounding-box assertion (≥ 44 px on `iPhone 14`/`Pixel 7`) on primary actions. |
| S2-20 | Major | Error states: OK-117, OK-115, OK-127, OK-128, OK-130, OK-135, OK-141 | Missing error states: <ul><li>OK-117: no 401 `device_revoked`, 403 `consent_required`, 5xx or backoff.</li><li>OK-115: no test that a document signed by the `next` key in the pinned set is accepted (rotation).</li><li>OK-127/OK-128: no stale-save (409) or network-failure behaviour; OK-114's copy only applies there by implication.</li><li>OK-130: no `date` validation (future date, malformed → 400).</li><li>OK-135: no handling of Allow failing, or an unblock already answered by the other parent.</li><li>OK-141: no save failure.</li></ul> | Add one criterion to each. Alternatively, add a shared "edit form errors" criterion to the DoD (409 → reload copy; network → "That didn't work. Nothing changed." with edits kept), and list it in each screen story that writes. |
| S2-21 | Minor | OK-120 AC6, OK-123 AC7, OK-122 AC7 | Performance and latency criteria live in stories whose "done" cannot measure them (p95 at 10k families, p95 ≤ 60 s on a device). | Reword them as "verified in OK-153". Keep a functional proxy in each story (e.g. NOTIFY fires in the same transaction). |
| S2-22 | Minor | OK-122 AC4 | `allow_requests` off can only be set by a fixture in E1, because FR-28 is stretch item OK-175. | Note "set by fixture until OK-175". |
| S2-23 | Minor | OK-142 AC4 | "Who looked and what changed" lists profile changes, but OK-132 builds views only. | Add the profile-change item to OK-132's list DTO, or reword AC4 to assert an `audit_logs` row plus the device payload notice. |
| S2-24 | Minor | OK-114 AC1, OK-137 AC1 | Copy formats are inconsistent ("1h30" vs "1 h 30"). The tab names "Websites and Apps and social" differ from the board's "Websites \| YouTube \| Social". | Pick one duration format from the catalogue formatter. List the exact E1 tab labels and annotate the board. |
| S2-25 | Minor | §8 note | The plan says "25 of them deliver safeguards", but the index shows **23** stories marked (SG), totalling **112** points. | Correct the count. |
| S2-26 | Minor | OK-101 AC3 | The per-endpoint isolation tests need two seeded families in sprint 1, but seed v1 (OK-119) arrives in sprint 4. | OK-101a delivers a fixture factory (`makeFamily()`) that is reused by every later integration test. |

## 2. Stories to split

| Story (pts) | Split into | Notes |
|---|---|---|
| **OK-101** (8) | **101a** scope, roles, transaction-local scope, pooled-connection test, 404 body, isolation harness and fixture factory (AC1, AC2, AC3, AC6, AC7) — 5 · **101b** definer allow-list CI with owner and `search_path`; `SYSTEM_JOBS` runner (AC4, AC5) — 3 | 101b can follow 101a in the same or the next sprint. |
| **OK-105** (8) | **105a** `tierAt`, DTO unions, type-level test, query-log assertion, shared builder (AC1–AC3, AC6) — 5 · **105b** migration 035 triggers `teen_detail_forbidden` / `protected_resource` and the protected omit (AC4, AC5) — 3, depends on OK-106 | Removes cycle S2-1. |
| **OK-109** (8) | **109a** link API: create with a 10-min TTL, view with nonce, approve with attestation, deny, token once, 410, 403 consent, network-prefix flag in the view DTO (AC1, AC3–AC6, AC8, AC10) — 5 · **109b** `/connect` approval page: code announced, child picker, extra confirmation, EN/FR, keyboard, axe (AC2, AC7, AC9) — 3 | |
| **OK-115** (8) | **115a** `FamilyRulesDocument` parse, verify (current and next key), floor, store; CI-signed fixture (AC1–AC4) — 5 · **115b** sync loop, `x-ok-sig` signing, Track stop on 403 (AC5, AC6) — 3 | 115a needs no server and can start in batch 1. |
| **OK-116** (8) | **116a** contract, forbidden fields, idempotent upsert, date windows, category fill, consent (AC1–AC3, AC8, AC9, AC11) — 5 · **116b** (SG) tier filter, protected drop, videos flag, per-row savepoint and counter (AC4–AC7, AC10) — 3 | |
| **OK-142** (8) | **142a** pending change, tier hold, cancel, parent copy, immediate apply when the child stays teen or under-13 (AC1, AC2, AC5–AC7) — 5 · **142b** signed notice, ack endpoint, `profile.apply_pending` job (AC3, AC4) — 3 | OK-143 then depends on 142b. |
| OK-144 (5, under-estimated) | **144a** server erasure, `ended`, ack, revocation, registry test, tombstone — 5 · **144b** remove dialog (typed name, focus trap, Escape, EN/FR) — 2 | See S2-8. |
| OK-110 (5) | **110a** — 3 · **110b** — 3 | See S2-3. |
| OK-150 (3) | **150a** harness — 2 · **150b** board checklists — 1 | See S2-15. |

New stories: **OK-156** heartbeat API (3) and **OK-157** agent link/enroll (5).

## 3. Recommended first implementation batch

**Can a batch be built and tested now? Yes.** The repository already has the Fastify API with Postgres migrations through 030, `packages/contracts` and the Rust agent workspace. Every story below is server-side or Rust-core and can be tested with integration tests against a real Postgres plus `cargo test`. None of them needs a screen, a staging environment, E4 infrastructure or an open owner decision. The one blocker is the OK-105/OK-106 cycle, which the split removes.

**Batch 1: "API-level vertical slice plus the safeguards" (≈ 58 points, about 2 sprints)**

| # | Story | Pts | Proves |
|---|---|---|---|
| 1 | OK-101a fail-closed scope, roles, isolation harness and fixtures | 5 | No family sees another; `NO_SCOPE` reads 0 rows |
| 2 | OK-103 family-table migration lint | 3 | Every new table in this batch is RLS-forced |
| 3 | OK-104 ISO jurisdictions, `category_tier_from`, child CHECKs | 5 | Teen boundary (13, or 14 in `CA-QC`) |
| 4 | OK-105a `tierAt` and typed DTO unions | 5 | A teen DTO cannot carry apps or sites (compile-time) |
| 5 | OK-106 protected resources and 422 refusal | 3 | Help lines cannot be blocked |
| 6 | OK-105b database triggers | 3 | Detail and protected rows refused at the DB |
| 7 | OK-108 consent gate | 3 | No device data without VPC |
| 8 | OK-112 rules API: revision check, sub-field resolution | 5 | Rule saved, `policy_revision` bumped, 409 on stale |
| 9 | OK-113 signed `family-rules.v1` and sync long-poll | 5 | Change reaches the device channel ≤ 2 s |
| 10 | OK-115a Rust `FamilyRulesDocument` verifier | 5 | The real agent accepts the server's signature and rejects forgery or replay |
| 11 | OK-116a + OK-116b `usage.v1` ingestion | 8 | Strict contract; teen detail and protected data never stored |
| 12 | OK-119 seed v1 through ingestion | 3 | The Moreno family under production rules |
| 13 | OK-120 Today API, tier-shaped | 5 | Sam's card has no `top_apps` |

Use the test-only `enrollDevice` fixture (S2-13) for device credentials. Real link and enroll come in batch 2.

**Batch exit test (one CI job):**

- **Rules to agent:** a parent `PUT` of Maya's rules makes the held `sync` return the new revision within 2 s. The fetched signed document is verified by the Rust `rd-agent-core` test binary, and a one-byte change is rejected.
- **Tier filtering at ingestion:** `usage.v1` posted for Sam with apps and sites stores 0 detail rows.
- **Protected drop:** a `kidshelpphone.ca` visit for Maya stores 0 rows.
- **Today shaping:** `GET /v1/family/today` returns category cards for Sam and app cards for Maya.
- **Consent gate:** any device call without consent returns 403.
- **Isolation:** every endpoint called with another family's ids returns 404.

**Batch 2 (closes slice 1):**

- **Server:** OK-155, OK-102, OK-107, OK-109a/b, OK-110a, OK-111, OK-156, OK-123 (+device read).
- **Agent:** OK-157, OK-115b, OK-117, OK-125.
- **Contracts and checks:** OK-118, OK-101b, OK-150a.
- **Screens:** OK-149, OK-114, OK-121, OK-122, OK-124.
- **Slice exit:** OK-126.

## 4. Verdict

**Revise before full Phase 4: 6 Critical, 14 Major and 6 Minor findings.** The fixes are mechanical:

- remove two cycles (S2-1, S2-2);
- split OK-110 and move the device-requests read (S2-3, S2-6);
- add two missing stories, heartbeat (OK-156) and agent link/enroll (OK-157);
- split six 8-point stories;
- re-estimate three exit stories;
- re-plan at 24–26 points per sprint (about 10 sprints, not 8).

Acceptance-criterion quality is otherwise high and supports test-first development. **Batch 1 (§3) may start now** once OK-105 is split, because none of the other Critical findings touch it.
