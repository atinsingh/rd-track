# Code review 1 (code quality and tests): Epic 1 Batch 2b

**Scope:** `1bbad35..87bfb9e` (80 commits; `sdlc-openkin/` and `docs/` excluded from the diff: 283 files, about 28k lines). The stories are OK-128, OK-127, OK-145, OK-132, OK-133, OK-140, OK-144a and OK-151 (wave A); OK-129, OK-130, OK-136, OK-142a, OK-148, OK-134, OK-141, OK-135 and OK-146 (wave B); OK-139, OK-142b, OK-110b, OK-147, OK-152, OK-131, OK-137, OK-138 and OK-158 (wave C); OK-163b, OK-143, OK-153, OK-144b and OK-150b (wave D). The scope also covers the YouTube-titles ingestion fix, the bell a11y fix and the Track-nav cleanup.
**Reviewer:** Code Review 1, at the Phase 4 gate.
**Spec:** `03-stories.md` (the ACs and the §3.3 DoD), `01-prd.md` v1.4.3, `02-architecture.md` v1.2.7, and the `04-implementation-notes.md` sections headed "(Batch 2b, wave A/B/C/D)".
**Checklist:** `review-checklists.md`, code review 1. It asks for tests written first that cover every AC, the simplest code, no dead code, and handled errors and edge cases.

## How it was checked

- The suites ran in a scratch worktree at `87bfb9e`, after `pnpm install --frozen-lockfile`. The API suite used a private database (`openkin_cr1_2b`):

  | Suite | Result |
  |---|---|
  | API (`pnpm --filter @openkin/api test`) | **995 passed, 3 skipped, 2 todo** (96 files passed, 1 skipped) |
  | Contracts | **332 passed** (33 files) |
  | Web unit | **569 passed** (51 files) |
  | `cargo test -p rd-agent-core` (in the main checkout; `agent/` is unchanged between `87bfb9e` and its HEAD `42f53b3`) | **348 passed, 0 failed** (331 unit, plus 17 in the integration and contract-fixture binaries) |

- Playwright was not run, because it is run separately. I read the 21 new or changed e2e files for fixed waits, shared state without the `holdRules` or `holdRequests` locks, and dependence on order or on the time of day.
- Mutations were made one at a time in the scratch worktree. After each one, the tests that should catch it were run, and then the file was restored with `git checkout`. There were 45 valid mutants in all; the table is below.
- I reproduced three findings with a probe test file in the scratch tree (`zz-probe-cr1c.test.ts`), then deleted it. Those are CR1c-1, CR1c-2 and CR1c-4.
- The worktree was removed and the database dropped. The live tree has no change except this file.
- The builders' deviation claims were checked against the code (see the table after the findings).

## Findings

| ID | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| CR1c-1 | **Medium** | `apps/api/src/modules/alerts/index.ts:181-186` (`once24h`) | **A silence that reopens within 24 h keeps the old alert's data, so OK-163b AC3 (CC-8) is lost on that path.** Reproduced: Maya's MacBook goes silent at 13:00 (alert A, `data: {}`) and is back at 13:30 (A closed). Ana then allows its removal and the device uninstalls offline. The next silence, at 14:10, takes the "closed less than 24 h ago" branch and reopens A unchanged. The result: `data` is still `{}`, with no `after`; the item has no `informational: true`; the bell key is the plain `notify.alert.device_silent`; and **two more needs-attention emails are queued** (4 email jobs in all). AC3 says this silence is informational and never emailed. The same branch keeps an `extension_off` alert's old `browser` when a different browser turns its extension off. No test covers a reopen after the data changed. All the AC3 tests start from an empty `family_alerts`. | When reopening, merge the new event's data (`UPDATE … SET data = data \|\| $2`, validated through the writer's tier form), and work out `informational` from the merged data. Alternatively, write a new alert when the data differs. Add the probe as a test: a silence, back online, an approval, then a silence again within 24 h. It should read `after: 'removal_approval'`, be informational and queue no email. |
| CR1c-2 | **Medium** | `apps/api/src/modules/privacy/weekly-check.ts:42-43`, `:62-65` | **The weekly check counts every jurisdiction's protected resources, but storage protects only the child's own (`jurisdiction_chain`).** The ingestion filter (`protectedFor(q, [child.jurisdiction])`) and the database guards (039, 045) both refuse a protected domain or app for the **child's** chain only. The check's `PROTECTED_DOMAIN` and `PROTECTED_APP` match `protected_resources` with no jurisdiction. Reproduced: a French child (`FR`) visits `kidshelpphone.ca` (a `CA` entry). The guarded insert succeeds, which is correct for FR, and `runPrivacyCheck` returns `{violations: 1, protected_rows: 1}`. Today every protected entry is `CA`, so **any FR, US, GB or DE family whose child opens a Canadian help line raises `privacy_check_violations` above 0**, and that alarm is **Sev-1**. The test only plants a CA row for a CA child. | Join each row to its child's jurisdiction chain: `JOIN child_profiles c ON c.user_id = a.child_id … AND p.jurisdiction IN (SELECT jurisdiction_chain(c.jurisdiction))`. That is the guard's own predicate. Add the FR-child case as a test (0 violations), and a test for an FR entry seen by an FR child (1 violation). |
| CR1c-3 | **Medium** | `apps/api/src/modules/alerts/index.ts:300` | **Mutation survived (X1):** a teen's `limit_reached` dedupe key can be `…:app_limit:<app id>` instead of `…:app_limit:<category>`, and all 24 alerts tests still pass. That puts an app id into a category-tier child's `family_alerts` row, in `dedupe_key`. The 072 CHECK reads only `data`, and the weekly check (OK-152) reads only `data`, so nothing would catch it. It would also turn "one alert per category" into one per app. The notes claim the per-category dedupe as tested. | Add a teen case with two limited apps in the same category (for example two `games` apps). Assert one alert, and assert that `dedupe_key` holds no app id. Consider adding `dedupe_key` to the weekly check's alert-key count (`dedupe_key ~ '\.'` for a category child), or a CHECK on the column. |
| CR1c-4 | Low | `apps/api/src/modules/family/removal.ts:529-542` (`closeRemovalRequest`) | **"Review, then Allow" (CC-9) answers the `removal` request but leaves its bell notices unread.** Reproduced: after `POST …/removal-approvals {request_id}`, both parents' `removal_request` notifications still have `read_at IS NULL` (2 unread). `answerRequest` and `expireRequests` both call `resolveRequestNotices` (OK-134, CCb-4), and this third path to a closed request does not. The co-parent's bell keeps showing "Maya asks to remove Openkin" after Ana allowed it. Their `removal_request` email (unless already sent) still goes out, because the send skips only rows that were read. | Export `resolveRequestNotices` from `requests` and call it in `closeRemovalRequest`, or route the close through one shared "request closed" helper used by all three paths. Extend the CC-9 test to assert that no unread `time_request` notice is left. |
| CR1c-5 | Low | `apps/api/src/modules/privacy/weekly-check.ts:36`, `:68-70` | **Mutations survived (P3, P4).** Two of the check's rules are untested. (P3) The **pending-downgrade hold** branch: `least(category_tier_from, <pending requested date>)` → `coalesce(category_tier_from, …)` passes all 10 tests. A child held in the category tier by an open change (OK-142a, OK-110b's tombstone hold) whose detail rows leak would therefore go uncounted, and that hold is the case these stories add. (P4) The alert-key window: `a.created_at >= t.since_at` → `>= t.since_at + 30 days` passes. No test plants a forbidden alert key soon after a switch. | Add a held under-13 (a tombstone hold, or an open `{birth_year}` change on a teen) with a planted `usage_app_days` row: 1 violation. Add Zoe (switched 39 h ago) with an `extension_off` alert holding `browser`: 1 violation. |
| CR1c-6 | Low | `apps/api/src/modules/family/downgrade.ts:101`, `:108` | **Mutation survived (D1):** the job's per-family select can test `delivered_at <= now` instead of `effective_at <= now` and every test passes. The outer `due` query (`effective_at`) masks it, because each test family has only one held change. With two children held in one family, one effective and one only delivered, the mutant applies the second **as soon as it is delivered**, skipping the 7 days (FR-4, E14). The 101 trigger then refuses the later boundary, so the profile's birth year would change while its boundary would not. | Add a test with two held changes in one family, one past `effective_at` and one delivered yesterday. One run should apply exactly the first. |
| CR1c-7 | Low | `apps/api/src/modules/family/service.ts:270` | **Mutation survived (D4):** `localDate < boundary` → `<=` passes the downgrade and family-schema tests. An edit whose new boundary is **today** (the teen is still a teen today under the new values) would then be held as a downgrade. The boundary day is untested. | Add the edge case: Sam's edit puts his boundary on today's local date, and the response is 200 (applied, not held). |
| CR1c-8 | Low | `apps/api/src/modules/visibility/index.ts:249` | **Mutation survived (M3):** dropping the protected-list filter on blocked targets in `detail()` passes the activity, transparency and parity tests (35). The guards (045) and ingestion refuse such rows today, so this is the read side's backstop. It matters when a child's jurisdiction changes and the protected list grows over rows already stored, or when a resource is added to the list later. | Add a test that plants a blocked-attempt row with the guards off, for a domain that is protected now, and asserts the activity has no such site (as `privacy-weekly-check.test.ts`'s `plant` does). |
| CR1c-9 | Low | `apps/api/src/modules/family/erasure.ts:95` | **Mutation survived (E4b):** the erasure's `OR link = '/family/children/' \|\| $3` can match nothing and all 14 erasure tests pass. These rows are the device-category notices that `notify` redirects to the parents with the child's page as the link (`engine/notify.ts:84`), so a removed child's notices could outlive the child. | Have the erasure test write a device-category notice to the child (it lands on the parents with the child link), then assert that it is gone after the removal. |
| CR1c-10 | Low | `tests/e2e/specs/requests-alerts.spec.ts:127`; `tests/e2e/specs/child-settings.spec.ts:111` | **Two e2e assertions depend on the time of day.** The alerts test seeds alerts 100–300 s before `now()` and expects the "Earlier today" heading. The mocked who-looked line at `now − 5 min` expects the "today" form ("…day at 4:07 p.m."). Between 00:00 and 00:05 local time, both get the "yesterday" or dated form and fail. Neither fixes the page clock (`add-child.spec` does). | Fix the page clock (`page.clock.setFixedTime`) and seed times relative to it, or seed at local noon of today. |
| CR1c-11 | Low | `apps/api/src/modules/engine/family-bell.ts:21` | Dead code: `BELL_REF_TYPES` is exported and nothing reads it. | Remove it, or use it in `referents` instead of the two literal ref types. |

### Deviations recorded by the builders: assessment

| Deviation | Verdict |
|---|---|
| OK-128: "An older agent reads `block_adult` as all four, which only blocks more" | **Not accurate, but it has no effect yet.** With `block_adult: false` and gambling, malware or phishing still `true` (now possible on its own), an agent that knows only `block_adult` would block **less**. In practice no agent reads any of the four fields today (`rd-agent-core` only deserialises them), and the notes record the tier choice as agent-lane work. Correct the note. When the agent work lands, it should treat any of the four as true → Family tier until the agent reads all four. |
| OK-133: wording, producers, retention and teen-switch rewrite left to later stories | Acceptable. Each one is named, and the reads are shaped by the tier now (M1 killed). |
| OK-132: `child.edited` vs `family.child_updated`, and the device-read limit until OK-139 | Acceptable. The list reads both actions, and OK-139 now spends `spendDeviceRead` (L1–L4 killed). |
| OK-140: jurisdiction stored as the listed code (`CA-ON` → `CA`) | Acceptable for E1, with the follow-up migration named. |
| OK-140 finding: `device.link_approved` audit metadata keeps `device_name` past erasure | **Still open.** It is not fixed in this batch, and no story is named. The audit log is append-only for 1 year, and a device name such as "Maya laptop" is child data. Name a story, or stop writing the name into the audit row. |
| OK-142a: PATCH 202 also returns `child`; an applied tier edit supersedes an open downgrade | Acceptable, and tested (D5 killed). One effect to know about: an applied edit of only the jurisdiction quietly withdraws a held birth-year change, with no word to the parent beyond the banner going away. |
| OK-142b: `version` is the policy revision that first carried the notice | Acceptable. Delivery and acknowledgement agree (D3 and H3 killed). |
| OK-148: `erasure_ledger` and ended device rows not deleted yet; usage dates compared in UTC | Acceptable, with named owners (OK-404, E3). |
| OK-110b: the end happens at B's approval, before B's computer enrols | Acceptable as the AC words it. An approval that never enrols still ends A's device. Both families are told, so it is not silent. |
| OK-136 finding: titles stored by the jurisdiction's flag | **Fixed** in wave C (T1 killed). |
| OK-163b: a removal request counts toward the 10 a day and is never refused; lasts 24 h; CC-11 counters not in `E1_METRICS` | Acceptable, pending the owner's confirmation of CCb-5 as the notes say (Q3 killed). |
| OK-147: the bell badge over 9 | **Fixed** (bell a11y, wave D). |
| OK-152: tolerance of 24 h for a fresh switch; alert keys only after the switch | Acceptable as designed, but two of its rules are untested (CR1c-5), and its protected rule is wrong across jurisdictions (CR1c-2). |
| OK-144b: "about Maya" instead of "about her" | Acceptable. Openkin stores no gender. |
| OK-137, OK-138: the YouTube tab, the per-site device suffix and "Talk about it" absent | Acceptable. They are stretch stories (OK-180, OK-182). |

## Mutation results

Each mutant was applied alone in the scratch worktree, and the named tests were run (API files unless marked).

| # | Target | Mutation | Tests run | Result |
|---|---|---|---|---|
| M1 | Alert tier shaping (`visibility/index.ts`, `shapeAlert`) | Category tier keeps the detail keys | `alerts`, `removal-attempt` | **Killed** (2) |
| M2 | Downgrade hold (`tierAt`) | A pending change with `effective_at: null` no longer holds | `downgrade`, `downgrade-notice`, `reenrolment` | **Killed** (1) |
| M3 | Activity: protected blocked targets | Drop the shield filter on `blocked` | `child-activity`, `transparency`, `device-parity` | **Survived** (CR1c-8) |
| M4 | Teen day rules | Category `limits` carry an app id | `child-day`, `device-parity` | **Killed** (1) |
| E1 | Erasure registry | Remove `view_log` | `child-erasure` | **Killed** (2) |
| E2 | Erasure registry | Remove `device_read_minutes` | `child-erasure` | **Killed** (2) |
| E3 | Erasure registry | Remove `pending_profile_changes` | `child-erasure` | **Killed** (2) |
| E4b | Erasure: child-linked notices | The link condition matches nothing | `child-erasure` | **Survived** (CR1c-9) |
| E5 | Erasure: alert notices | Leave the alerts' bell rows | `child-erasure`, `bell` | **Killed** (1) |
| D1 | Apply job (`downgrade.ts:108`) | `effective_at <= now` → `delivered_at <= now` | `downgrade-notice`, `downgrade-unacknowledged`, `reenrolment` | **Survived** (CR1c-6) |
| D2 | Apply job | No `rd.downgrade_apply` override | `downgrade-notice`, `downgrade-unacknowledged` | **Killed** (2) |
| D3 | Delivery | Any heartbeat delivers, whatever its revision | `downgrade-notice` | **Killed** (1) |
| D4 | Hold decision (`service.ts:270`) | `<` → `<=` | `downgrade`, `family-schema` | **Survived** (CR1c-7) |
| D5 | Superseded downgrade | No audit of the withdrawal | `downgrade` | **Killed** (1) |
| R1 | Retention per-family rollback | Run each family's deletes without a transaction | `family-retention` | **Killed** (6) |
| A1 | Removal attempt count | No increment | `removal-attempt` | **Killed** (5) |
| A2 | Removal attempt window | 30 days instead of 24 h | `removal-attempt` | **Killed** (1) |
| A3 | Admin removal kept apart | Count admin and blocked attempts together | `removal-attempt` | **Killed** (2) |
| A4 | Teen removal alert shape (contracts) | Category keys keep `attempt` | contracts `removal-attempt`, `alerts` | **Killed** (1) |
| Q1 | First answer wins | Drop `status IN ('open','talking')` | `request-answers` | **Killed** (5) |
| Q2 | CC-9 close | Accept a request no longer open | `removal-attempt` | **Killed** (1) |
| Q3 | Removal request and the daily cap | Apply the cap to `removal` | `removal-attempt` | **Killed** (1) |
| Q4 | Answer resolves the bell | Skip `resolveRequestNotices` | `request-answers`, `bell` | **Killed** (1) |
| B1 | Re-enrolment | Never call `reboundComputer` | `reenrolment` | **Killed** (5) |
| B2 | Tombstone hold | Never hold | `reenrolment` | **Killed** (1) |
| L1 | Sustained reads | Trigger at the 10th read, not the 11th | `device-read-rate` | **Killed** (1) |
| L2 | Sustained reads | 3 prior minutes suffice | `device-read-rate` | **Killed** (2) |
| L3 | Read limit on `/v1/device/day` | Not spent | `device-read-rate`, `device-parity` | **Killed** (3) |
| L4 | Read bucket | 60 a minute | `device-read-rate`, `device-parity`, `device-request-reads` | **Killed** (1) |
| P1 | Weekly check: 24 h tolerance | None | `privacy-weekly-check` | **Killed** (1) |
| P2 | Weekly check: boundary day | `>=` → `>` | `privacy-weekly-check` | **Killed** (1) |
| P3 | Weekly check: pending hold | `least` → `coalesce` (hold ignored) | `privacy-weekly-check` | **Survived** (CR1c-5) |
| P4 | Weekly check: alert window | Alerts counted only 30 days after the switch | `privacy-weekly-check` | **Survived** (CR1c-5) |
| T1 | Ingestion titles flag | Always store titles | `youtube-titles-ingestion`, `usage-ingest`, `usage-filter` | **Killed** (2) |
| H1 | Heartbeat write throttle | 60 min instead of 5 | `heartbeat`, `perf-write-load`, `family-devices` | **Killed** (2) |
| H2 | Heartbeat write throttle | Ignore a pending `going_offline_at` | `heartbeat`, `perf-write-load` | **Killed** (1) |
| H3 | Downgrade delivery on heartbeat | Not called | `downgrade-notice`, `downgrade-unacknowledged` | **Killed** (6) |
| H4 | Silence closed by heartbeat | Not closed | `alerts`, `heartbeat` | **Killed** (1) |
| H5 | `used_elsewhere` | Count the device's own computer | `device-parity`, `heartbeat` | **Killed** (1) |
| X1 | Teen limit dedupe key | Key by app, not category | `alerts` | **Survived** (CR1c-3) |
| X2 | Activity titles | Shown whatever the child's flag | `child-activity`, `transparency` | **Killed** (1) |
| X3 | Teen tombstone at removal | Never written | `child-erasure`, `reenrolment` | **Killed** (3) |
| X4 | Lifecycle ack | Any state acknowledged | `child-erasure` | **Killed** (3) |
| X5 | One open removal request per device | Not checked | `removal-attempt` | **Killed** (1) |
| W1 | Web PATCH body (`lib/childSettings.ts`) | Send every field, not only the changed ones | web `childSettings`, `child-settings` | **Killed** (1) |

**Score:** 38 of 45 killed. The 7 survivors are reported as CR1c-3, CR1c-5 (two), CR1c-6, CR1c-7, CR1c-8 and CR1c-9. Two first attempts did not compile or run (E4 and R1 as first written) and were replaced by E4b and R1. Three probes (not mutations) reproduced CR1c-1, CR1c-2 and CR1c-4.

## Other observations (no action needed)

- The suites are broad, and most were plainly written first, as the notes' red counts show:
  - Two-family isolation runs on every new route.
  - The device mirrors are checked for parity with the parents' builders.
  - The erasure registry is a real schema scan.
  - Retention's per-family rollback is tested with a failing trigger.
  - The removal-attempt flow covers duplicates, unknown kinds and the teen form.
- The single-statement token bucket (OK-153) and the `rewrite` throttle on heartbeats are correct. Every field the UPDATE writes is in the `rewrite` condition (H1 and H2 killed).
- Moving `device_rate_buckets` and `device_leases` to UNLOGGED (112) is safe: they are referenced by nothing, and a crash empties them to the permissive-but-bounded side.
- `rd_computer_rebound` sets the `*` scope inside the definer function and restores it. An exception aborts the transaction, so the scope cannot leak.
- The new Rust types (`LifecycleAck`, `Acknowledgement`, `DeviceEventsRequest`, `UsedElsewhere`) have no caller in the agent yet. That is as OK-144a's notes say (the agent half is E2/E3 OK-314). The fixtures prove the wire shape only.
- The e2e specs that write shared rules or requests hold `holdRules` or `holdRequests`. I found no fixed waits in the new specs, apart from the slice-1 agent loop, which already had them.

## Verdict

**Passed. No Critical or High finding is open.**

Three Medium findings should be fixed in this batch, or moved to named stories before Batch 3 starts:
- **CR1c-1:** a reopened silence loses AC3's informational form and emails the parents. This is a reproduced OK-163b AC defect.
- **CR1c-2:** the weekly check will raise its **Sev-1** alarm for any non-Canadian family whose child opens a Canadian help line. This is reproduced, and it would page on-call for a false positive as soon as such a family exists.
- **CR1c-3:** the teen limit-alert dedupe key is unguarded against holding an app id. A one-test fix.

The Low findings are each one test (CR1c-5 to CR1c-9) or a small change (CR1c-4, CR1c-10, CR1c-11). The OK-140 finding about `device_name` in the audit log still needs an owner.


## Resolution (Batch 2b gate fixes, 2026-11-07)

Fixed in two parallel lanes, each finding test-first (red commit, then green), merged at `bc52dcd` on `sdlc/parent-web`. Details per finding: `04-implementation-notes.md`, "# Batch 2b gate fixes, lane 1" and "lane 2". Suites on the merge: API 1080 passed (3 opt-in perf skipped, 2 todo), contracts 344, web 583, Rust `rd-agent-core` 331 + integration, clippy and fmt clean; browser suites in the Phase 5 record.

| ID | Resolution | Proof or owner |
|---|---|---|
| CR1c-1 | **Fixed (lane 2).** A reopened alert takes the new event's data in the child's tier form: a silence after a removal approval or code is `after` + informational and is not emailed; an extension alert reopened for another browser names the new one. An informational silence that reopens as a real tamper case notifies then. | `54b72ef` red → `42b3d31` green. |
| CR1c-2 | **Fixed (lane 2).** The weekly check counts protected resources only in the child's own jurisdiction chain, the rule ingestion and the guards use. | `9697bca` red → `6ab944e` green (`privacy-weekly-check.test.ts`). |
| CR1c-3 | **Fixed (lane 2).** Migration 125 adds a CHECK that a teen's limit-alert dedupe key ends in a category; mutant X1 is killed by the writer test. | `9fdf33f` red → `24a22ce` green; e2e `ec9d0a8`. |
| CR1c-4 | **Fixed (lane 2)** with CR2c-7: closing a `removal` request by approval or code marks both parents' notices read. | `d106c06` red → `9b9c875` green. |
| CR1c-5 | **Fixed (test, lane 2).** The pending-downgrade hold rule and the alert-key window after a switch are tested; mutants P3 and P4 are killed. | `9697bca` → `6ab944e`. |
| CR1c-6 | **Fixed (test, lane 1).** Two held changes in one family; mutant D1 is killed (in the job's SELECT alone it is now equivalent: the definer re-checks `effective_at`). | `ccc250c`. |
| CR1c-7 | **Fixed (test, lane 1).** The boundary day of the hold decision is tested; mutant D4 is killed. | `ccc250c`. |
| CR1c-8 | **Fixed (test, lane 2).** The read-side protected-list filter on blocked targets is tested; mutant M3 fails it. | `bfaf022`. |
| CR1c-9 | **Fixed (test, lane 1).** The erasure's delete of notices linked to the child is tested; mutant E4b is killed. | `ccc250c`. |
| CR1c-10 | **Fixed (lane 2).** Both e2e tests pin the page clock to the time they seed from. | `18e34ce`. |
| CR1c-11 | **Fixed (lane 2).** `BELL_REF_TYPES` removed. | `5d5c8bc`. |
