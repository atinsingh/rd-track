# 04 — Code review 1 (code quality and tests), Batch 1

**Scope:** `git diff 2641ab6..HEAD` on `sdlc/parent-web`: Batch 1, 18 stories (stories §10.2) plus the §10.4 exit test.
**Checklist:** `references/review-checklists.md` "Code review 1": tests first and covering every AC; simplest code, no dead code; errors, edge cases and naming.
**Reviewer:** Code Review 1. No code was changed.

## Suites (run by the reviewer)

| Suite | Command | Result |
|---|---|---|
| API (real Postgres 16) | `cd apps/api && TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_test npx vitest run` | **340 passed, 49 files** (224 s) |
| Contracts | `cd packages/contracts && npx vitest run` | **61 passed** |
| Rust | `cd agent && cargo test -p rd-agent-core` | **186 unit + 2 integration passed** (the exit-envelope test is a no-op without `OPENKIN_EXIT_ENVELOPE`, as designed) |

All three suites are green and the counts match the implementation notes.

## Verdict

**Not ready to close Batch 1: 1 Critical finding.** The batch is careful and mostly well tested. The four safety rules each have real tests that go through the API. The fixtures, generated route tests and lints are good work. But one input path gets past both the crisis/health exclusion and the never-collect-URLs rule (CR1-1). It must be fixed and tested before Review 2 signs off. The three Majors should be fixed in this batch, or explicitly given to a named Batch 2 story.

## Findings

| ID | Severity | Location | Finding | Fix |
|---|---|---|---|---|
| CR1-1 | **Critical** | `packages/contracts/src/family-device.ts:91`; `apps/api/src/modules/usage/index.ts:85`; `apps/api/src/db/migrations/039_detail_guard.sql` (probe match); `apps/api/src/modules/visibility/index.ts:158` | `usage.v1` `blocked[].target` is any string of up to 253 characters. Unlike `sites[].domain`, it is not held to `REGISTRABLE_DOMAIN`, so for `kind:'site'` it can hold a URL, path, query, port or trailing dot. Take an under-13 child's device that posts `{kind:'site', target:'kidshelpphone.ca/chat'}` (or `https://kidshelpphone.ca`, `kidshelpphone.ca.`, `kidshelpphone.ca:443`). (1) `isProtectedDomain` does not match it, because it checks only equality and the `.`-suffix. (2) The trigger's `probe = p.domain OR probe LIKE '%.'‖p.domain` does not match either. (3) The detail builders' defence-in-depth filter uses the same `isProtectedDomain`. So the help-line attempt is **stored and shown to the parent**. The row also stores a URL path, which FR-6/NFR-1 say is never collected, and OK-116a AC3 ("a `domain` containing `/ ? #` → 400 `forbidden_field`") does not cover it. The rule says the database refuses this "even if the server code has a bug", and here neither the API nor the database does. No test posts a non-canonical blocked target. | In the contract: for `kind:'site'`, `target` must match `REGISTRABLE_DOMAIN` (lower case, no `/ ? # :`, no trailing dot). Map a target with `/ ? #` to `forbidden_field` in `parseUsage`, exactly as for `domain`. For `kind:'app'`, keep the app-id shape. Add a `CHECK` on `blocked_attempts.target` (`'*'` or registrable domain or app-id shape). Add tests in `usage-ingest.test.ts` (400 `forbidden_field` for each of the four shapes, 0 rows), in `db-guard.test.ts` (the trigger or CHECK refuses a raw insert of `kidshelpphone.ca/chat`) and in `usage-filter.test.ts`. |
| CR1-2 | Major | `apps/api/src/modules/family/service.ts:582` → `:596` (`signedRulesForDevice`) | The signed payload reads the rules (`rulesForChild`) and later the revision (`revisionOf`) through `pool`, and each query is its own transaction. A save committed between the two signs **revision N+1 over revision N's rules**. The agent then raises its floor to N+1. Each later fetch of N+1 has new bytes (new `issued_at`), and OK-115a's "equal revision ⇒ identical bytes" rule refuses them. So the child keeps the stale rules until the next save. No test covers the race. | Build the payload in one `withTx` at `REPEATABLE READ`: rules, grants, revision, adults and protected list from one snapshot. At the least, read the revision **first**: a revision older than the rules is safe, because the next sync fetches again. Add a unit test with a recording `Queryable` that asserts one transaction. |
| CR1-3 | Major | `agent/crates/rd-agent-core/src/family_rules.rs:439–446` (`verify_family_rules`) | `not_after` is trusted as signed. Nothing checks `not_after − issued_at ≤ 8 d` or limits how long a retired key's documents are accepted. Suppose a retired key, the one rotation exists to stop trusting, is compromised. It can sign a document with `issued_at` just before `retired_at` and `not_after` in 2099, and the agent accepts it as long as the revision is at or above the floor. A rotation then gives no protection. AC3's "accepted until its `not_after`" holds only if `not_after` is bounded. | Reject any document whose `not_after − issued_at` exceeds `RULES_VALID` (8 d, plus a small skew allowance). For a retired key, also require `now ≤ retired_at + 8 d`. Add the two unit tests. |
| CR1-4 | Major | `family_rules.rs:517–525` with `service.ts:597` (`issued_at = now`) | The two halves of Batch 1 do not work together for a family that changes nothing for 8 days. The server re-signs the same revision with a new `issued_at`. The agent refuses equal-revision bytes that differ (`ReplayMismatch`), so it can never renew `not_after`, and **every quiet device becomes stale on day 8** while it is online. The notes record this as a Batch 2 decision (hand-off item 4), but the Batch 1 exit test and Batch 2's OK-115b depend on it, and no test shows the failure. | Choose the fix now and record it in ADR-0008. Option (a): the server stores and serves the signed bytes for each `(device, revision)` until `not_after − 1 d`, then bumps the revision. Option (b): a daily `revision` bump job. Add a test (Node and Rust) that fetches the same revision twice across a day and expects it to be accepted or refreshed. If it is deferred, name the story (OK-115b or OK-156) and add it to its ACs. |
| CR1-5 | Minor | `apps/api/src/modules/protected/index.ts:53–55` | `isProtectedApp` compares case-sensitively, while the trigger lowercases both sides. A protected app id that differs only in case passes the API filter and is then refused by the trigger. It is still dropped, but it is counted as `db_trigger_violations_total` (a paging alarm) instead of `ingest_dropped_total{protected}`. | Compare lowercased in `isProtectedApp`, as `isProtectedDomain` does. |
| CR1-6 | Minor | `apps/api/src/modules/family/sync.ts:114–141`, `:44` | The one-concurrent-sync slot is freed only when the hold ends. A device that drops the connection and reconnects gets 429 for up to 25 s. `ChangeBus` handles `error` but not `end`, and waiters are not woken when the LISTEN connection is lost. | Free the slot and cancel the waiter on `req.raw.on('close')`. On `end` or `error`, wake every waiter so it re-reads the revision. |
| CR1-7 | Minor | `apps/api/src/db/migrations/039_detail_guard.sql:38` | The trigger uses the database clock `now()` and the API uses `deps.now()`. They can disagree near a boundary, and tests that move the API clock have to avoid boundaries. This is recorded in the notes. | Acceptable for production. Add a comment in `tierAt` and keep guard tests away from boundaries, as they are now. |
| CR1-8 | Minor | `apps/api/src/modules/family/service.ts:481` vs `visibility/index.ts:67` | `familyToday` builds `TierChild` itself, with `pending_downgrade: null`, instead of going through `childForTier`. OK-142a will have to change two places, and the one it misses would show a teen's apps during a pending downgrade. | Add `childrenForTier(q, ids)` in `visibility` (one query) and use it from `familyToday`. |
| CR1-9 | Minor | `apps/api/test/isolation.test.ts:29–33, 77` (and the exit test step 6) | The generated isolation test fills **path** parameters only. Another family's id sent in a **body** is not tested, for example Ana approving her own link request with the Lees' `child_id`. The "changed nothing" check reads only the child's `display_name`. | Add body-id cases for `approve` (`child_id`) and for any route that takes ids in the body. Snapshot more of family B (rules version, devices, notifications) before and after. |
| CR1-10 | Minor | `apps/api/test/screenshots-authz.test.ts:137–139` | The append-only assertions now run as `rd_system`. They still prove the trigger fires, but no longer that the API role's `UPDATE` is refused. `rd_app` DELETE is covered in `definers-system-jobs.test.ts`; `rd_app` UPDATE is not covered anywhere. | Add an `rd_app` connection, scoped to the org, that tries `UPDATE audit_logs` on an existing row and expects `append-only`. |
| CR1-11 | Minor | `apps/api/src/seed/families.ts:252–267` | `assertSeedPrivacy` checks only the Morenos' scope and only domains. It does not check protected `app_id`s, or the Lees. | Run the check under `withSystemScope('seed.dev')` across both families and include `usage_app_days.app_id` and app-kind `blocked_attempts`. |
| CR1-12 | Minor | `apps/api/test/family-rules-sync.test.ts` (AC7) | The fixture test **writes** the fixture when it is missing, so the Node side cannot fail on a deleted fixture. Only the Rust test catches that. | Write the fixture only when `UPDATE_FIXTURES=1`; otherwise fail if it is missing. |
| CR1-13 | Minor | Git history and `04-implementation-notes.md` | The red-then-green evidence is in the notes only, because each story is one commit with its tests and code. The exit test, OK-119's first red run, OK-116b AC4–AC5 and three OK-102 tests were green on their first run (characterization tests, as the notes say honestly). | From Batch 2, commit the failing test before the code (`test:` then `feat:`), or attach the red run's output to the notes. |
| CR1-14 | Minor | `apps/api` errors (OK-112 AC4, OK-104 AC6, OK-140) | The schema-failure code is `validation_failed`, but the stories and architecture §5.1 say `validation`. Tests assert the code that was implemented. | Decide once (hand-off item 9). Update the architecture document or rename the code, then change the tests. |
| CR1-15 | Minor | `test/family-email-types.test.ts`, `visibility-types.test.ts`, `today-types.test.ts` | Their runtime assertions are always true. They protect anything only because the `node` CI job runs `tsc` over `test/`. The `batch1-exit` job does not typecheck. | Add `pnpm --filter api typecheck` to `batch1-exit`, or use `vitest --typecheck` for these files. |
| CR1-16 | Minor | `apps/api/src/modules/usage/index.ts:63` (`inWindow`) | A video `started_at` more than 10 minutes in the future rejects the **whole day**, before the tier filter runs. A teen's day is lost because of a video that would have been dropped anyway. | Check `started_at` after `filterDay`, or drop only that video. |
| CR1-17 | Minor | OK-120 AC2, OK-113 AC6 | Two ACs are only partly met, as recorded in the notes. There is no re-enrolment `max()` fold, because `devices.replaced_by` comes with OK-110a. The sync limit is per process, not shared. | Copy both items into the ACs of OK-110a and of the shared device limiter, so they are not lost. |

**Counts:** Critical 1 (CR1-1), Major 3 (CR1-2, CR1-3, CR1-4), Minor 13 (CR1-5 to CR1-17).

### Safety assertions in existing tests changed by this batch

All changed existing tests were checked: `commerce`, `engine`, `family`, `ingestion`, `insights-webhooks`, `platform`, `policy-billing-workflows`, `screenshot-blur`, `screenshots-authz`, `lifecycle`, `person-data`, `work`, `tenancy`, `isolation`, `migration-lint`, `contracts/family`, and the `usage-ingest` leak check.

- **None was weakened in substance.** Most changes move setup and assertion queries from `env.deps.pool` (which used to run in `'*'`) to `env.sys`. That is needed under fail-closed tenancy and does not change what is asserted.
- **Stronger:**
  - `family.test.ts`: a child's password is now refused by the database. A family notice without a template now throws. A teen's Today card asserts no `top_apps`.
  - `commerce.test.ts`: non-disclosure is checked by comparing response bodies.
- **Replaced, with the guarantee moved:** `family.test.ts` "gives the child's computer its rules". It no longer checks that `/v1/device/policy` has screenshots off; the route is now 403 for families, and the resolver guard is tested in `audiences.test.ts` AC4.
- **Wider exception list, but justified:** `engine.test.ts` adds `data_access_log` to the tables without RLS. It is a global table with no `rd_app` grant, and the lint asserts that.
- **Narrower in role coverage:** `screenshots-authz` "append-only" now runs as `rd_system` (CR1-10).
- **Looser, as the story intends:** `contracts/family.test.ts` now accepts a document with only `web.block_adult` (sub-field resolution, OK-112). An unknown key is still refused.
- **Correct fix for a flaky check:** `usage-ingest`'s leak check now excludes `request_id`.

## Acceptance-criteria coverage (§10.2)

*real* means a test asserts the criterion through the real path, and it would fail if the feature broke. *weak* means the test passes for the wrong reason or covers only part of the criterion. *missing* means no test.

| Story | AC | Test (file › test) | Verdict |
|---|---|---|---|
| OK-101a | 1 | `tenancy.test.ts` › outside any scope / NO_SCOPE every family table 0 rows; no-auth request sees none | real |
| OK-101a | 2 | `tenancy.test.ts` › `'*'` 0 rows for rd_app/rd_platform, all for rd_system; withSystemScope counted | real |
| OK-101a | 3 | `isolation.test.ts` › generated from route table, 404 for every family/shared id route | real (path ids only, CR1-9) |
| OK-101a | 4 | `tenancy.test.ts` › pooled connection carries nothing; unauth request after Ana's sees 0 | real |
| OK-101a | 5 | `tenancy.test.ts` › error envelope only, no stack or row | real |
| OK-101a | 6 | `tenancy.test.ts` › makeFamily / enrollDevice; both refuse in production | real |
| OK-101b | 1 | `definers-system-jobs.test.ts` › definer set equals allow-list | real |
| OK-101b | 2 | same › owned by rd_system, pins search_path | real |
| OK-101b | 3 | same › unregistered org-less job fails, logged, touches no rows | real |
| OK-101b | 4 | same › registry job per-family scope; billing.lifecycle two families | real |
| OK-101b | 5 | same › lint passes on tree; fails unregistered/computed/wrong-file reason | real |
| OK-102 | 1 | `audiences.test.ts` › route without audience stops startup, naming it | real |
| OK-102 | 2 | `audiences.test.ts` › route × auth × org-kind table (file snapshot) | real |
| OK-102 | 3 | `audiences.test.ts` › family device on Track routes 403, 0 rows | real |
| OK-102 | 4 | `audiences.test.ts` › resolver never enables screenshots/domains/titles for family | real (re-checked red by removing guard) |
| OK-102 | 5 | `audiences.test.ts` › new child tracking off; can still connect | real |
| OK-102 | 6 | `audiences.test.ts` › 403 not_available + catalogue key EN/FR | real |
| OK-102 | 7 | `audiences.test.ts` › 11th sign-in 429; cookie flags + rotation; CSRF 403 | real (characterization, CR1-13) |
| OK-103 | 1 | `migration-lint.test.ts` › fails child_id table without isolation; passes complete; policy must be rd_org_visible; keep-list rule | real |
| OK-103 | 2 | same › global tables + rd_app grants; data_access_log readers; erase does not cascade | real |
| OK-103 | 3 | same › family A org + family B child refused by FK | real |
| OK-103 | 4 | same › message names table and missing item | real |
| OK-104 | 1 | `family-schema.test.ts` › jurisdiction_rules seeded, chains; ISO CHECK + FK | real |
| OK-104 | 2 | same › NZ → ZZ; FR → EU → ZZ | real |
| OK-104 | 3 | same + `contracts/jurisdiction.test.ts` › 2028-05-01 / 2027-05-01; Dec→Jan; DST | real |
| OK-104 | 4 | same › CHECK forbids password/tracking; migration cleans old children (pre-036 scratch DB) | real |
| OK-104 | 5 | same › child locale/timezone; data_region `ca` | real |
| OK-104 | 6 | same › `ca-qc` rejected by CHECK, `QC` by FK | real (deviation: FK, not CHECK, for `QC`) |
| OK-105a | 1 | `visibility.test.ts` › T−1/T/T+1 for Sam, Maya, Leo; local midnight; pending downgrade (stub) | real |
| OK-105a | 2 | `visibility-types.test.ts` › DeepKeys per category variant (tsc) | real (relies on tsc in CI, CR1-15) |
| OK-105a | 3 | `visibility.test.ts` › query-log: category builders read the three tables only | real |
| OK-105a | 4 | `visibility.test.ts` › AC4 calls `shapeActivity` twice and checks arity | **weak**: passes even if a device endpoint used another builder; real parity is OK-139 |
| OK-106 | 1 | `protected.test.ts` › CA/CA-QC lines, sexual-health, LGBTQ+, EN/FR, reviewed | real |
| OK-106 | 2 | same › list for children's jurisdictions in parent's language | real |
| OK-106 | 3 | same › 422 for kidshelpphone.ca and subdomain, nothing saved; ordinary list saves; one check | real |
| OK-106 | 4 | same › rd_app INSERT/UPDATE/DELETE denied | real |
| OK-105b | 1 | `db-guard.test.ts` › Sam's apps/sites/videos/targets refused; update refused | real |
| OK-105b | 2 | same › help line, subdomain, blocked attempt refused for Maya | real (non-canonical targets not covered, CR1-1) |
| OK-105b | 3 | same › MESSAGE is exactly the code; DETAIL/HINT empty; counter | real |
| OK-105b | 4 | same › detail builder omits stored protected row | real |
| OK-105b | 5 | same › tableCsv refuses family tables and child_id tables | real |
| OK-107 | 1 | `family-notifications.test.ts` › throws without template/ref; stores keys only; DB refuses text | real |
| OK-107 | 2 | same › renders only the template in parent's language; job never reads title/body (source check) | real |
| OK-107 | 3 | same › row without template → email_refused, counter, nothing sent | real |
| OK-107 | 4 | same › "Openkin" sender/footer, generic link, no uuid | real |
| OK-107 | 5 | `integration/family-email-privacy.test.ts` › every notification template, Moreno, EN/FR, 0 matches | real |
| OK-107 | 6 | `family-notifications.test.ts` › plain-text part, `lang`, "Open Openkin" | real |
| OK-159 | 1 | `family-email-guard.test.ts` › registry is every key; E3/E7 reserved unsendable | real |
| OK-159 | 2 | same + `family-email-types.test.ts` › guard refuses non-familyEmail (copy, padded address); type has no free text | real |
| OK-159 | 3 | same › family purge → deletion_certificate, no org/child name, no certificate text | real |
| OK-159 | 4 | same › password reset for a family parent sends nothing; 202 identical | real |
| OK-159 | 5 | `integration/family-email-privacy.test.ts` › every sendable key EN/FR, subject/text/HTML/From/Reply-To/tags | real |
| OK-159 | 6 | `family-email-guard.test.ts` › every exported builder refused for family; registry EN/FR copy | real |
| OK-108 | 1 | `consent.test.ts` › every [VPC] route 403, counter, 0 rows (none/pending/rejected/revoked) | real |
| OK-108 | 2 | same › heartbeat, family-rules, approval pass (sync and usage pass in their own files) | real |
| OK-108 | 3 | same › pending/rejected/revoked behave as none | real |
| OK-108 | 4 | same › `GET /v1/family` consent status + methods | real |
| OK-108 | 5 | same › seeded refused in production unless counsel flag | real |
| OK-108 | 6 | same › consent.recorded / status_changed, actor/method/status only | real |
| OK-108 | 7 | same › code + catalogue key EN/FR | real |
| OK-112 | 1 | `rules-api.test.ts` › document, resolved, sub-field sources, grants, version | real |
| OK-112 | 2 | same › save bumps version and revision, real LISTEN hears NOTIFY, audit field names only | real |
| OK-112 | 3 | same › stale version 409, nothing changes (Ana and Marc) | real |
| OK-112 | 4 | same › budget out of range / non-integer → 400, paths only | real (code is `validation_failed`, CR1-14) |
| OK-112 | 5 | same › app both blocked and allowed 422; protected domain 422 | real |
| OK-112 | 6 | `contracts/rules-resolver.test.ts` + API › Saturday from Maya, rest from family | real |
| OK-112 | 7 | same › active grant unioned; document unchanged; revoked and other child excluded | real |
| OK-113 | 1 | `family-rules-sync.test.ts` › envelope verified with CI key, strict zod, all fields | real |
| OK-113 | 2 | same › adults names only; no other child; teen tier | real |
| OK-113 | 3 | same › held sync returns new revision < 2 s; 304 at hold end; immediate when behind | real |
| OK-113 | 4 | same › child_inbox wakes without revision; ignores other family/child | real |
| OK-113 | 5 | same › revoked 401; no consent 403 | real |
| OK-113 | 6 | same › second concurrent sync 429 | **weak**: per-process only (CR1-17) |
| OK-113 | 7 | same › fixture written/checked; Rust `family_rules_fixture.rs` | real (Node side regenerates if missing, CR1-12) |
| OK-115a | 1 | `family_rules.rs` › parses v1 without user/project/settings; ignores minor additions | real |
| OK-115a | 2 | same › unknown key, altered byte, wrong type, unknown major, other device, past not_after; keeps last good | real |
| OK-115a | 3 | same › next key accepted; rotation; old key until not_after; rotation needs current | real (but `not_after` unbounded, CR1-3) |
| OK-115a | 4 | same › below floor rejected; equal only with identical bytes; floor survives restart | real (design gap CR1-4) |
| OK-115a | 5 | same › stores newer, raises floor, reports applied revision | real |
| OK-115a | 6 | `tests/family_rules_fixture.rs` › CI-signed fixture verifies; 1-byte change rejected | real |
| OK-116a | 1 | `usage-ingest.test.ts` › upsert per child/device/date, all six tables, response shape | real |
| OK-116a | 2 | same › replay: counts unchanged, values replaced; devices kept apart | real |
| OK-116a | 3 | same › 8 forbidden cases → 400 paths only; every device POST route refuses the set | **weak**: `blocked[].target` URL accepted (CR1-1) |
| OK-116a | 4 | same › >8 days, after local today, future start; per-day rejection; 10-min tolerance | real (200 with `rejected_days`, a recorded deviation) |
| OK-116a | 5 | same › category from category_map, else `other` | real |
| OK-116a | 6 | same › totals-only iOS body stored | real |
| OK-116a | 7 | same › no consent 403, 0 rows | real |
| OK-116b | 1 | `usage-filter.test.ts` › Sam 0 detail rows incl. back-dated day; `*` counts; trigger never fired | real |
| OK-116b | 2 | same › teen limit event with app_id/domain 400; under-13 accepted | real |
| OK-116b | 3 | same › help line, sexual-health, LGBTQ+ (+ subdomains) dropped, counter +6, not echoed | real (canonical domains only, CR1-1) |
| OK-116b | 4 | same › titles flag off drops, on stores ≤ 200 | real (characterization) |
| OK-116b | 5 | same › test-only trigger raise drops one row, rest stored, counter | real (characterization) |
| OK-119 | 1 | `seed.test.ts` › Morenos, ages, jurisdictions, consent, two computers; 7 days through the route | real |
| OK-119 | 2 | same › Sam 0 detail, 0 protected; seed check fails on planted row | real (check scope narrow, CR1-11) |
| OK-119 | 3 | same › second family exists and is invisible (404) | real |
| OK-119 | 4 | same › second run, same counts | real |
| OK-120 | 1 | `today.test.ts` › date, family name, tier-shaped cards, budget override | real |
| OK-120 | 2 | same › two devices 50+30 vs 120 → 40 | **weak**: no re-enrolment `max()` fold (CR1-17) |
| OK-120 | 3 | same + `today-types.test.ts` › no `top_apps`, no seeded app string; type check not vacuous | real |
| OK-120 | 4 | same › Leo `no_devices` | real |
| OK-120 | 5 | same › +9 min online, +11 min offline with last_seen | real |
| OK-120 | 6 | same › ≤ 6 queries, five children = two children = Morenos | real |
| §10.4 | 1–6 | `integration/batch1-exit.test.ts` steps 1–6 + Rust `verifies_the_exit_test_envelope` | real |
| §10.4 | 7 | same, step 7 | **weak** on its own: it calls `familyEmail()` with no child data to leak. The real data path is covered by `family-email-privacy.test.ts`, which the CI job also runs. |

**Summary:** 102 story criteria: 98 real, 4 weak, 0 missing. The weak ones are:

- OK-105a AC4
- OK-113 AC6
- OK-116a AC3
- OK-120 AC2

The 7 exit-test steps: 6 real, 1 weak (step 7).

Two more criteria, OK-105b AC2 and OK-116b AC3, are counted as real but hold only for canonical input. Both depend on CR1-1.

## What is good

- Fail-closed tenancy is enforced in the database (`rd_org_visible`, three roles). It is backed by isolation, audience and consent tests generated from the route table, so a new route inherits a test or fails CI.
- The teen rule is in one place. `tierAt` reads `category_tier_from`, which a trigger maintains, and the type-level DTO tests and the query-log assertion guard the category builders.
- The ingestion filter runs before any SQL. The guard trigger is a real second line, with a savepoint per row and the RAISE carrying only the code.
- The family email guard is enforced at the sender, using a WeakSet and frozen messages, and the parameter type has no free text.
- The implementation notes are candid about deviations, characterization tests and the work handed to Batch 2.
