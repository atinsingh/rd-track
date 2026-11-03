# Code review 1 (code quality and tests): Epic 1 Batch 2

**Scope:** `7e34339..7d12b29` (55 commits; `sdlc-openkin/` and `docs/` excluded from the diff). The stories are OK-155, OK-109a, OK-110a, OK-111, OK-149, OK-156, OK-122, OK-157, OK-115b, OK-109b, OK-114, OK-150a, OK-123, OK-160, OK-161, OK-117, OK-118, OK-121, OK-124, OK-125 and OK-126.
**Reviewer:** Code Review 1, at the Phase 4 gate.
**Spec:** `03-stories.md` (the ACs and the §3.3 DoD), `01-prd.md`, `02-architecture.md`, and the `04-implementation-notes.md` sections after "# OK-163a".
**Checklist:** `review-checklists.md`, code review 1. It asks for tests written first that cover every AC, the simplest code, no dead code, and handled errors and edge cases.

## How it was checked

- The suites ran in a scratch worktree at `7d12b29` with a private database (`openkin_cr1b`), after `pnpm install --frozen-lockfile`:

  | Suite | Result |
  |---|---|
  | API (`pnpm --filter @openkin/api test`) | **700 passed, 2 todo** (69 files) |
  | Contracts | **197 passed** (21 files) |
  | Web | **368 passed** (28 files) |
  | `cargo test --workspace` (`CARGO_TARGET_DIR=agent/target`) | **383 passed, 0 failed** |

- Playwright (`pnpm e2e`, `e2e:slice1`) was not re-run here. I read the specs for flaky patterns only.
- Mutations were made one at a time in the scratch worktree. After each one, the tests that should catch it were run, and then the file was restored.
- One probe test was written in the scratch tree to reproduce CR1b-1, then deleted. The live tree has no change except this file.

## Findings

| ID | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| CR1b-1 | **High** | `apps/api/src/modules/devices/links.ts:208-215`; `apps/api/src/modules/devices/service.ts:111-155` | **One device, one child (OK-110a AC1, an SG story) is checked only at approval, against *enrolled* devices.** Take two link requests from the same computer, approve one for Maya, and, before it enrols, approve the other for Leo. Both approvals pass and both enrol, so one computer then has **active devices for two children**. A probe test in the scratch tree reproduced this: `children with an active device on one computer: expected 2 to be 1`. Enrolment does not re-check the rule, and no database constraint backs it. The fold then groups the two rows under different children, so the rule RK-15 protects against is broken. | (1) Re-check at enrolment, in the same transaction. Refuse when an active device with this fingerprint HMAC belongs to another child of the org, and lock on the fingerprint, for example with `pg_advisory_xact_lock(hashtext(hmac))`. (2) At approval, also refuse when an approved, unexpired link request with the same HMAC names another child. (3) Add a partial unique index as the backstop: `(organization_id, install_fingerprint_hmac) WHERE credential_status = 'active'`, and revoke the replaced row *before* inserting the new one. (4) Make the probe above a test. |
| CR1b-2 | **High** | `.github/workflows/ci.yml` (slice-1 job); OK-126 notes "Gaps" | **OK-126 AC5 is unmet, and so is AC1's nightly Windows/macOS half.** The notes record them as gaps, but they are acceptance criteria of a Must story, and they are the only end-to-end proof of OK-157 AC2's keyring path (`KeychainCredentialStore`, feature `keychain`). That path compiles under clippy and is never run in CI. A gap here is not an acceptable deviation. | Either build the nightly `schedule:` matrix on `windows-latest` and `macos-latest`, with Postgres installed on the runner and a headless agent that uses the keychain feature, or have the owner formally move AC5 and the nightly half of AC1 to a named follow-up story before the gate closes. Until then, OK-126 is not Done. |
| CR1b-3 | Medium | `agent/crates/rd-agent-core/src/family_agent.rs:766-771`; `packages/contracts/src/heartbeat.ts:62`; `family_agent.rs:360` | **One 400 `validation_failed` on `heartbeat.v1` switches the agent to the legacy heartbeat shape for good,** and a family organisation's route never accepts that shape (`agent-routes.ts:111` always parses `heartbeat.v1`). Every later heartbeat then fails until the agent restarts: `last_seen_at`, the applied revision and protection stop updating, and the device reads as offline to the parents. The skew is reported unclamped, and the schema caps it at ±1e9 s, so a child can set the clock about 32 years ahead to trigger this on purpose. | Clamp `clock_skew_s` to the schema's range on the agent. Fall back to the legacy shape only when the server proves it is pre-OK-156 (an explicit `unsupported_schema`, or a probe), never on a generic `validation_failed`. Retry `heartbeat.v1` periodically. Add a test that a 400 on one heartbeat does not change the shape of the next. |
| CR1b-4 | Medium | `apps/api/test/request-answers.test.ts:170-177` (code: `apps/api/src/modules/requests/index.ts:255`) | **Mutation survived (M2):** the bonus `local_date` can be computed in **UTC** instead of the child's timezone and all 27 OK-123 tests still pass. The "23:50 → 00:05" test answers at 04:05Z, which is the 27th in both Toronto and UTC. OK-123 AC1, the child's local date, is therefore untested. | Add a case where the UTC date and the local date differ. For example, answer at 21:00 Toronto (01:00Z the next day) and assert the bonus lands on the Toronto date. |
| CR1b-5 | Medium | `agent/crates/rd-agent-core/src/family_requests.rs:717` | **Mutation survived (R6b):** if the request queue's `prune` is never called from the loop (`flush`), every Rust test still passes, workspace-wide. Only `RequestStore::prune` is unit-tested. The 7-day drop (FR-56) is not tested as the loop runs it. | Add a desk-level test: queue a request, move the clock forward 7 days and 1 s with the server unreachable, run `run_due`, and assert the queue is empty and nothing was POSTed. |
| CR1b-6 | Medium | `agent/crates/rd-agent-core/src/family_requests.rs:269-300`; `packages/contracts/src/device-requests.ts` | **Replays of the offline queue are unsafe.** The builder reported this; it is still open. (a) `device-request.v1` has no idempotency key, so a 201 lost in transit is re-sent, and for `unblock_site` that creates a duplicate request and a duplicate notification to both parents. (b) A queued `more_time` carries no `asked_at` or `local_date`, so a request asked days ago offline arrives today and an approval credits **today's** bonus. | Add `client_request_id` (minor 1; a unique index on `(device_id, client_request_id)` that returns the original 201) and `asked_local_date`. The server, or the agent before sending, then drops a `more_time` from a past local day. |
| CR1b-7 | Medium | `apps/api/src/modules/visibility/index.ts:126`, `:146`, `:243` | **The reinstall fold (OK-110a AC2) covers only total screen time.** Category and app minutes still `sum()` across the old and new device rows. After a reinstall on the same day, Maya's top apps ("Minecraft 1 h 10") and Sam's category ranking on Today count twice, while `time_left` is right. | Apply the same fingerprint-grouped `max()` per `(child, local_date, category)` and per `(child, local_date, app_id)`, or one `FOLDED_*` view per table, and extend `one-device-one-child.test.ts` to category and app minutes. |
| CR1b-8 | Medium | OK-118 notes "Deviations" (AC1, AC2) | **OK-118 AC2 is only partly met.** Fixtures are validated by zod, never by the **exported JSON Schema**, so a bug in the exporter (`json-schema.ts`) that loosens or drops a constraint would pass CI. The breaking-change check compares the export with itself. AC1's link and enrol bodies have no shared fixture and no Rust check. | Validate each registry fixture with a JSON Schema validator against the exported file. Ajv is a dev dependency of contracts only. Add `link-request` and `enroll` fixtures to the registry on both sides. |
| CR1b-9 | Medium | OK-114 notes (AC1, AC4) | **Two OK-114 ACs are not met as worded, and the tests were changed to match the code.** AC1: the tabs read "Sam, Maya, Leo"; the AC says "Maya, Leo, Sam", and the test asserts the API's order. AC4: the stale-save copy says "…Reload to see the latest." instead of "…Reload to see Marc's changes." | Order children by a stable creation sequence on the server, or stagger `created_at` in the seed, and assert the AC's order. Add `updated_by_name` to the 409 details and use the AC's copy. Or have the owner amend the ACs explicitly. |
| CR1b-10 | Low | `agent/crates/rd-agent-core/src/family_agent.rs:419`, `:449` | The request desk ages its queue on the **wall clock** (`self.clock.wall()`), not trusted time. Setting the clock back keeps queued requests forever, and setting it forward drops them. OK-115b AC6 asks for trusted time for time-based decisions. | Pass `self.trusted_now()`, falling back to the wall clock only before the first anchor. |
| CR1b-11 | Low | `apps/api/src/modules/devices/heartbeat.ts:118-124` | `observePropagation` marks **every** unobserved save with `revision <= applied` as observed, but `one()` returns an arbitrary row (no `ORDER BY`). With two saves before a device catches up, only one histogram sample is recorded, from either save. OK-156 AC2 says once *per save*. | Use `RETURNING saved_at` with `many()` and observe each row, or record only the latest save and mark the earlier ones as superseded. Add a test with two saves. |
| CR1b-12 | Low | `agent/crates/rd-agent-core/src/family_usage.rs:1211` | `stale_snapshot` is acknowledged as if stored ("a newer snapshot follows"). If `usage.sqlite` is lost while the credential survives, the `seq` restarts at 1. Today's day is then refused as stale until the agent passes the server's stored `seq`, and that day's minutes after the loss are not shown. | When a `stale_snapshot` arrives for a day whose local version is ahead, raise the local `seq` above the server's. That needs the server to return its stored `seq` in `rejected_days`, which is additive. Or seed `seq` from the server at start. |
| CR1b-13 | Low | `apps/api/src/modules/requests/index.ts:348` | Most unanswered requests expire at exactly local midnight, so `(expires_at AT TIME ZONE tz)::date = today` includes every request from **yesterday** that went unanswered. The child's device lists them all day as today's "Not answered". | Use `expires_at > start_of_local_today` (strictly after the midnight instant), or compare against the request's `local_date`. |
| CR1b-14 | Low | `apps/api/src/modules/devices/service.ts:93` | Enrolment checks the code's expiry with `deps.now()` (the app clock), while link expiry uses `dbNow` (the database clock, per CC-1). The two clocks can disagree at the 5-minute edge. | Use `dbNow(deps, q)` in `enroll`. |
| CR1b-15 | Low | `tests/e2e/specs/today.spec.ts:290`; `tests/e2e/requests.ts:19-59` | Flaky patterns. The test that a visibility change makes exactly one fetch waits a fixed `waitForTimeout(500)` before asserting `calls === 1`. The three Playwright projects write real requests and bonuses into one seeded database and coordinate with an advisory lock. `openRequest` expires *any* open request of the child, so a new spec that forgets the lock races silently, and Maya's bonus grows with every run. | Wait for network idle, or assert with `expect.poll` over a bounded window. Give the requests specs a per-test child from `makeFamily()`, as DoD item 1 asks, instead of the seeded Maya. |
| CR1b-16 | Low | commits `aa2f1e6`, `1d72477`, `981bd63`, `992b6ba`, `4cbd79d`, `e7f7d8c`, `1710aea`, `ba07d58` | TDD evidence: for OK-155, OK-109a, OK-110a, OK-111, OK-157, OK-115b and OK-117, tests and code landed in **one commit**. The red runs are only claimed in the notes. OK-122, OK-123, OK-160, OK-161, OK-114, OK-121, OK-124 and OK-125 do have separate red commits. The notes also record two slips: OK-111's contract helpers came before their tests, and OK-164's E2E came after its components. | Process: commit the red tests separately (the web and later server stories already do). No code change. |
| CR1b-17 | Low | OK-109a notes | AC5 names the catalogue key `consent.required`; the code keeps `error.consent_required`. | Amend the AC, or alias the key. |

### Deviations recorded by the builders: assessment

| Deviation | Verdict |
|---|---|
| OK-126 AC5 and the nightly Windows/macOS part of AC1 not built | **Unmet AC.** See CR1b-2. |
| OK-118 AC2: fixtures checked by zod, not by the exported schema; AC1: no link or enrol fixtures | **Partly unmet.** See CR1b-8. |
| OK-118 AC5: no release-job check | Acceptable for now: there is no release job to fail. Track it to E2. |
| OK-114 AC1 tab order and AC4 copy | **Unmet as worded.** See CR1b-9. |
| OK-125: Rust queue has no idempotency key and no `asked_at` | **Defect, not a deviation.** See CR1b-6. |
| OK-125 AC1: the tray sends without a note (the CLI has `--note`) | Acceptable. The core API carries the note, and the popover is E2 (OK-202). |
| OK-111: devices without a key are not asked to sign | Acceptable. Family enrolment requires a key (422 otherwise). Only Track agents and the Batch 1 fixture are keyless. Retire the fixture path in E2. |
| OK-117: categories are all `other` (no signed map); Linux counts only with `--simulate`; no idle subtraction | Acceptable for slice 1. All three are recorded with owners in E2. |
| OK-122: the limit of 10 a day is a count per local day, not the §5.3 token bucket | Acceptable. It matches AC2 exactly. |
| OK-123: no notice to the other parent on an answer | Acceptable. The AC asks only for the 409. |
| OK-149: a 5xx shows the error state, not the stale Today | Acceptable for E1. Arch §11 should be reconciled in OK-153. |
| OK-156: no `rules_stale`, `rules_replay` or `key_rotation` | Acceptable. These are E2 and E4. |
| OK-110a: the reinstall revokes the old row without a signed `ended` | Acceptable, with OK-110b. |
| OK-161 AC5: retention at closure + 3 years | Acceptable. It is a `todo` in OK-148. The note about the missing FK to `organizations` must reach OK-148. |
| OK-160: no 30-a-minute read limit | Acceptable. It belongs to OK-139. |

## Mutation results

Each mutant was applied alone in the scratch worktree, and the tests named were run.

| # | Target | Mutation | Tests run | Result |
|---|---|---|---|---|
| M1 | First answer wins (`requests/index.ts:224`) | Drop `AND status IN ('open','talking')` from the conditional UPDATE | `request-answers.test.ts` | **Killed** (5 failed) |
| M2 | Bonus `local_date` (`requests/index.ts:255`) | `localDateOf(now, tz)` → `localDateOf(now, 'UTC')` | `request-answers.test.ts` | **Survived**: 27/27 pass (CR1b-4) |
| M3 | ETag 304 (`family-routes.ts:141`) | Remove the `If-None-Match` → 304 line | `device-request-reads.test.ts` | **Killed** (2 failed) |
| R3 | ETag sent by the agent (`api.rs:1307`) | Send the ETag under another header name | `cargo test -p rd-agent-core family_requests` | **Killed** (2 failed) |
| M4 | Teen omission on Today, server (`visibility/index.ts:385`) | Category tier keeps `note` and `target` | `today.test.ts` | **Killed** (2 failed) |
| W4 | Teen note on Today, web (`lib/today.ts:67`) | Show the note for every tier | `lib/today.test.ts`, `today.test.tsx` | **Killed** (1 failed) |
| W4b | Teen target on Today, web (`lib/today.ts:29`) | Show the target for every tier | same | **Killed** (1 failed) |
| R5 | `seq` monotonic (`family_usage.rs:698`) | `next = 1` always | `cargo test … family_usage` | **Killed** (3 failed) |
| R6a | Offline queue: 7-day drop (`family_requests.rs:37`) | `QUEUE_RETENTION_DAYS = 70` | `cargo test … family_requests` | **Killed** (1 failed) |
| R6b | Offline queue: drop applied by the loop (`family_requests.rs:717`) | `flush` never calls `prune` | `cargo test --workspace` | **Survived**: all pass (CR1b-5) |
| M7a | Link code lifetime (`links.ts:35`) | `LINK_TTL_MIN = 6` | `device-link-attestation`, `device-links` | **Killed** (5 failed) |
| M7b | Link expiry check (`links.ts:100`) | `expired()` always false | same | **Killed** (3 failed) |
| M8 | Fold: one device, one child (`visibility/index.ts:110`) | `max(t.minutes)` → `sum(t.minutes)` | `one-device-one-child`, `today` | **Killed** (1 failed) |
| M8b | Reinstall `replaced_by` (`devices/service.ts:151`) | Never mark the old row | `one-device-one-child` | **Killed** (1 failed) |
| M8c | `device_bound` at approval (`links.ts:215`) | Remove the 409 | `one-device-one-child` | **Killed** (1 failed) |
| M9a | Heartbeat trigger, server (`heartbeat.ts:46`) | `state_change` shares the interval bucket | `heartbeat.test.ts` | **Killed** (2 failed) |
| R9 | Heartbeat trigger, agent (`family_agent.rs:665`) | A new revision does not set `state_change` | `cargo test … family_agent` | **Killed** (2 failed) |

**Score:** 15 of 17 killed. The two survivors are CR1b-4 and CR1b-5. A further probe (not a mutation) reproduced CR1b-1.

## Other observations (no action needed)

- The suites are strong overall:
  - The first-answer-wins path is tested with real concurrent answers, including approve against not-now.
  - The DST edge of `requestExpiresAt` is tested (Toronto, 1 Nov 2026).
  - The answer's `NOTIFY child_inbox` is tested with a held sync.
  - Notes and targets are tested to stay out of logs, and two-family isolation is tested on the new routes.
- The answer path keeps an earlier fault fixed: a request's open-past-expiry status reads `expired` before the job runs, on both the parents' side and the device's.
- The Postgres token bucket (`limits.ts`) gives a token back on rollback, which is correct. A caller holding the bucket row lock for the whole heartbeat transaction is acceptable at 2 a minute.

## Verdict

**Changes requested. Not passed.**

The batch is well tested and most deviations are acceptable. Two items block the gate:
- **CR1b-1:** a reproducible bypass of OK-110a's one-device-one-child invariant, which belongs to an SG story.
- **CR1b-2:** OK-126 AC5 (and AC1's nightly half) is unbuilt and recorded as a "gap" instead of being descoped by the owner.

Fix CR1b-1 with an enrolment-time check, a unique index and a regression test. Then either build or formally descope CR1b-2. The Medium findings (CR1b-3 to CR1b-9) should be fixed in this batch or moved to named stories. CR1b-4 and CR1b-5 are one test each.

## Resolution (Batch 2 review fixes, 2026-11-03)

Server, web and contract side, with the contract decisions D1–D4 shared with the agent fixes (`04-implementation-notes.md`, "Batch 2 review fixes (server/web)"). The agent halves are fixed in the parallel Rust batch from the same decisions. Red tests were committed before each fix.

| ID | Resolution | Proof or owner |
|---|---|---|
| CR1b-1 | **Fixed.** Approval and enrolment lock the computer (`pg_advisory_xact_lock` on the fingerprint HMAC); approval also refuses an approved, unexpired request or an unused collected code for another child; enrolment re-checks and refuses with 409 `device_bound` (the code stays unused); a reinstall revokes the old row before the new one is written; migration 069 adds the partial unique index `devices_one_active_per_fingerprint` (CONCURRENTLY). | `one-device-one-child.test.ts` "CR1b-1 one computer, one child, before either request enrols" (5 tests: Maya then Leo, a collected code, two approvals at once, the enrolment re-check, the index). Red 5/5 → green. |
| CR1b-2 | **Deferred** to the new story **OK-126b**, "Nightly Windows/macOS slice run with the OS keyring against a hosted test API" (E2/E4 hardening). OK-126 AC1 (nightly half) and AC5 now point to it. | `03-stories.md` OK-126, OK-126b. |
| CR1b-3 | **Fixed, server side (D4).** The server picks the heartbeat bucket from what changed (applied revision, protection, extension state, account type), whatever `trigger` says; `clock_skew_s` is any finite number on the wire and is stored clamped to ±365 days (`devices.clock_skew_s`, 070), never a 400. The agent's sticky legacy fallback is the Rust batch's. | `device-limits.test.ts` "D4 the server picks the heartbeat bucket" (6 tests). |
| CR1b-4 | **Fixed (test).** The bonus date at 20:30 in Toronto in winter (01:30Z next day) is the child's date. Mutant M2 (`localDateOf(now, 'UTC')`) is now killed. | `request-answers.test.ts` "CR1b-4: the bonus is the child’s local date, not UTC’s". |
| CR1b-5 | **Agent side**, the parallel Rust batch (desk-level prune test). | Rust review-fix batch. |
| CR1b-6 | **Fixed, server and contract (D2, D3).** `device-request.v1` minor 1: optional `client_request_id` (a repeat from the same device within 7 days answers the original 201, same id, nothing stored or notified) and `local_date` (a `more_time` from an earlier local day is 422 `request_stale`). Fixture cases added. The agent sends them in the Rust batch. | `device-limits.test.ts` "D2 …" (4 tests), "D3 …" (3 tests); `device-request.v1.json` valid and invalid cases. |
| CR1b-7 | **Fixed.** `FOLDED_CATEGORIES` and `FOLDED_APPS` fold a reinstalled computer with max() per (child, local date, category or app), on Today, the day and the activity builders. | `one-device-one-child.test.ts` "CR1b-7 …" (3 tests; red 110→70, 70→50, 75→55). |
| CR1b-8 | **Fixed.** Every `cases` fixture (and the signed family-rules payloads) is validated with Ajv against the exported JSON Schema; an invalid case JSON Schema can't express is marked `refinement` and must then pass the export. New `link-request.v1.json` and `enroll.v1.json` fixtures, registered on both sides, with strict Rust types in `contract_fixtures.rs`. The check found one exporter gap: `usage.v1` minutes (a `preprocess` clamp) exported stricter than zod reads; now a `transform`. Ajv is a dev dependency of contracts only (the web dependency allow-list covers `apps/web` only). | `contract-fixtures.test.ts` "every fixture through the exported JSON Schema (Ajv)"; `contract_fixtures.rs` `what_the_agent_sends_to_link_and_enrol_is_what_the_contract_takes`. |
| CR1b-9 | **Fixed.** Children are listed by creation sequence (`created_at, user_id`); the seed and the fixture stamp each child with `clock_timestamp()`. `FamilyRulesDTO.updated_by_name` and the stale 409's `details.updated_by_name` (first name); the page reads "…Reload to see Marc’s changes." AC1's order and AC4's copy are asserted as worded. | `seed.test.ts` (order on children, family, Today); `rules-api.test.ts` "CR1b-9 …"; web `rules.test.ts` `staleSaver`, `rules.test.tsx` SaveProblem; `tests/e2e/specs/rules.spec.ts` AC1, AC4. |
| CR1b-10 | Agent side (trusted time for the request desk): the Rust batch, else OK-206. | Rust review-fix batch / OK-206. |
| CR1b-11 | **Deferred** to OK-153 (the NFR-11 p95 harness): one sample per save. | OK-153. |
| CR1b-12 | **Deferred** to OK-206 (offline and recovery): `seq` recovery after a lost `usage.sqlite`. | OK-206. |
| CR1b-13 | **Deferred** to OK-139 (device mirrors): yesterday's expired requests on the device's "Not answered". | OK-139. |
| CR1b-14 | **Deferred** to OK-110b (enrolment changes): `dbNow` for the code's expiry at enrolment. | OK-110b. |
| CR1b-15 | **Deferred** to OK-147 (seed v2): per-test children for the requests specs; the fixed wait in `today.spec`. | OK-147. |
| CR1b-16 | **Accepted** (process). This batch commits each red test before its fix. | Commit history. |
| CR1b-17 | **Deferred** to the owner: amend OK-109a AC5 to `error.consent_required`, or alias the key. | OK-109a. |
