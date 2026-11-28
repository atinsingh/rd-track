# Code review 1 (code quality and tests): OK-162 and OK-163a

**Gate:** Phase 4, Batch 2 · **Reviewer:** Code Review 1 (quality and tests) · **Date:** 2026-11-02
**Scope:** commit `61cfc09` (OK-162, the Apple HIG tokens in the web app and family emails) and commit `3b4f134` (OK-163a, the removal-protection server core, contracts and the Rust shared verifier).
**Spec:** `03-stories.md` (OK-162, OK-163a), PRD FR-7, FR-7b and FR-87, ADR-0016, architecture §6.6 and §16.1, `docs/design/design-system.md` (rev 2), and `04-implementation-notes.md` (the OK-162 and OK-163a sections).
**Checklist:** `review-checklists.md` › Code review 1: tests first and covering every AC; the simplest code, with no dead code; errors and edge cases handled; clear naming.

## How the review was run

The working tree has another agent's uncommitted OK-164 changes, and the API tests drop and re-create the shared database `openkin_test`. Running the suites there gave 43 failed files. The failures came from the concurrent work and the shared database, not from these commits. So each commit was exported with `git archive 3b4f134` into a scratch directory. Its own `packages/contracts` was linked in place of the live one, and the API suite ran against a private database (`openkin_review`). Every mutation was made in that scratch copy, never in the repository.

| Suite (at `3b4f134`, which contains `61cfc09`) | Result |
|---|---|
| `@openkin/api` (`vitest run`, private DB) | **479 passed (57 files)** |
| `@openkin/contracts` | **96 passed (13 files)** |
| `@openkin/web` | **111 passed (10 files)** |
| `cargo test -p rd-agent-core` | **209 unit + 2 fixture + 2 vector, all passed** |
| E2E (`hig.spec.ts`, `a11y.spec.ts`) | not re-run (needs the running stack); the notes report 60 passed / 0 failed |

### Mutation probes (scratch copy only, each reverted)

| # | Mutation | Caught? |
|---|---|---|
| M1 | `authenticateDevice`: lifecycle delivery without the state check | caught in effect: a Track-revoked device has `lifecycle_at` NULL, so it still gets 401 (the remaining clause is redundant, not tested on its own) |
| M2 | `recordDeviceEvents`: drop the 31-day **past** bound | **survived** |
| M3 | `removalStarted {via:'code'}`: drop `expires_at > now` on the code row | **survived** |
| M4 | `removalStarted {via:'approval'}`: drop `via = 'app'` (a shown code's row would count as an approval) | **survived** |
| M5 | Rust `TrustedClock::observe_issued_at`: compare against `anchor` instead of `now(mono)`, so trusted time can go **back** | **survived** |
| M6 | web `tokens.css`: dark `--on-tint` → `#ffffff` (white on `#FF8A4C`, 2.34:1) | **survived** |

The other key rules are each caught by a test: step-up at exactly 5 minutes, the approval for this device only, consent revoked forcing `off`, the revision bump, the release-table vectors, the code being single use, the lockout, the trusted-time file only moving forward, and `released` coming before `suspended`. The tests are mostly real and specific. The gaps are listed below.

## Findings

| ID | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| CR1v-1 | **High** | `apps/api/src/db/migrations/051_removal_protection.sql` (whole file); `apps/api/test/removal-protection.test.ts:75` | **OK-163a AC1 is not met, and the miss is not declared.** AC1 (and arch §16.1 "Data model") requires `devices.protection_state` (`on`/`off`/`unsupported`) and `protection_reason`. They store the heartbeat's `protection` field (RC14-3), and OK-129's effective-state AC depends on them. Migration 051 adds neither column, and nothing in the repo refers to them. The AC1 test was written to the implementation rather than to the AC, so it is green. | Add both columns to 051 (or to a new 053 if 051 has been applied anywhere), with `CHECK (protection_state IN ('on','off','unsupported'))` `NOT VALID` and validated in 052/053. Extend the AC1 test to assert them. |
| CR1v-2 | **High** | `apps/api/src/modules/family/removal.ts:197`; `apps/api/test/removal-protection.test.ts:339` | **Wrong error contract for AC6 (RC14-1).** The story AC6, the arch §16.1 route table and the §6.6 consent row all say that `PUT …/removal-protection {state:'on'}` while consent is revoked or rejected → **403 `consent_required`** (the existing gated code, with its EN/FR message). The code returns **409 `consent_not_verified`**, which is a new code with no i18n key, and the test asserts the wrong value. The notes record this as a decision, not as a deviation. OK-164 builds on this route. | Throw `new AppError(403, 'consent_required', …, { message_key: 'error.consent_required' })` (or the existing helper) and fix the test. |
| CR1v-3 | **High** | `agent/crates/rd-agent-core/src/removal.rs:324` | **The shared code verifier will refuse valid parent codes after a sleep or power-off.** `verify` takes the TOTP step from `trusted_now`. Trusted time stops while the device is off, and on Linux and macOS the monotonic clock also stops during sleep. It only jumps forward when a new document's `issued_at` arrives, and a long-poll that ends in 304 brings no new document. After one night asleep, trusted time is hours behind, so the code the parent sees (the server's real current step) is `Wrong` and counts towards the 5-try lockout. FR-87 (b) codes, which exist for offline use, would fail in the common case. The spec puts only rows (c) and (d) and the **lockout** on trusted time, not the code's step. Kotlin and Swift are meant to copy this verifier. | Compute the step from `max(trusted_now, wall_now)`. Moving the wall clock forward gains a child nothing without the secret, and moving it back is floored by trusted time and `last_counter`, so no old code can be replayed. Keep the lockout on trusted time. Add a test: trusted time lagging by 8 h with the wall clock correct, and the current code is accepted. |
| CR1v-4 | Medium | `apps/api/src/modules/family/removal.ts:109-123`, `:201` | **Co-parent notices do not meet AC6 or AC7.** (a) AC6 asks for a notice when protection is turned **on** too ("…turned on…"), but only `off` notifies, and no test checks `on`. (b) Both notices use the generic `account_security` template (`notify.family.account_security.title`), so the bell cannot say "A removal code was viewed" or "Removal protection was turned off on <device>". A co-parent cannot tell a code view from a password change. (c) `title: kind, body: kind` are dead arguments for a family organization and look like copy. | Add catalogue keys and email templates `removal_code_viewed` and `removal_protection_changed` (in-app text with the device name, email text generic as OK-107 requires). Notify on both directions, and test the `on` case and the rendered EN/FR text. |
| CR1v-5 | Medium | `apps/api/src/modules/family/service.ts:648`; `packages/contracts/src/family-device.ts` | **AC5 says the signed rules carry "the approval's `issued_at`".** Arch §16.1 says `approved_at` is "the `issued_at` sent to the device". The payload carries only `removal_allowed_until`, and the verifier bounds the window by the **document's** `issued_at`. The window cannot be stretched, because the server sets `until = approved_at + 10 min`. But the device cannot apply the anti-replay rule ("rejects any approval older than the highest `issued_at` it has verified"), and the AC field is missing. The test (`p.issued_at == approved_at`) passes only because the clock is frozen. | Add `removal_approved_at` (optional ISO) next to `removal_allowed_until`, check `until ≤ approved_at + 10 min` in TS and Rust, and add a vector where the document is issued 5 minutes after the approval. Or record a spec change that drops the field. |
| CR1v-6 | Medium | `apps/api/src/modules/family/removal.ts:221`, `:228`; `apps/api/test/removal-protection.test.ts:385-458` | **The safety rules of `removal-started` are only partly tested** (M3 and M4 survived). Nothing checks that (a) a code row whose window has passed is refused, or that (b) `{via:'approval'}` ignores rows that are `via:'code'`. Without these rules, a tampered agent could use a code a parent viewed days ago, or one that was only shown, to end the device silently as "removed with approval", which also suppresses the silence alert. | Add two tests: a code shown, the clock moved past `(counter+1)·600 s + 10 min`, `{via:'code', counter}` → 409; and a code shown with no app approval, `{via:'approval'}` → 409. |
| CR1v-7 | Medium | `agent/crates/rd-agent-core/src/removal.rs:169`, tests `:417-447` | **"Trusted time never decreases" is not fully tested** (M5 survived). The tests cover a document older than the anchor and one newer than now. They do not cover a document whose `issued_at` falls between the anchor and the current trusted now, the one case where a wrong comparison moves time back. | Add that case: anchor `t0`, 1 h elapsed, observe `t0 + 30 min`, and `now()` is still `t0 + 1 h`. |
| CR1v-8 | Medium | `apps/web/src/styles/tokens.test.ts:146-160`; `apps/web/src/app/login/login.module.css:147`, `:154` | **OK-162 AC8 is untested and broken on one page.** AC8 says "the AC4 token check includes this pair" (ink `#0B0C0F` on `#FF8A4C`), but no test reads the dark `--on-tint` (M6 survived). Separately, `.primaryLink` (used on `/email-change`) hard-codes `color: #fff` on `var(--action-red)`, which is white on `#FF8A4C` in dark mode (2.34:1), and on hover white on `#FFA574`. That is the "never white" case AC8 forbids. | Add `--on-tint` to `SPEC_LIGHT` and `SPEC_DARK`, and test `contrast(on-tint, tint) ≥ 4.5` in both modes. Use `var(--on-tint)` in `.primaryLink`. Add a lint or scan test: no literal `#fff`/`white` text in a rule whose background is the tint or `--action-red`. |
| CR1v-9 | Medium | `apps/web/src/components/shell/shell.module.css:232-237` | **OK-162 AC7 deviation, not declared.** The spec (design-system.md §1 Layout, AC7) says the selected sidebar row is `tint.soft` with the tint glyph and label. The code fills it with the solid tint and `--on-tint` text. The notes describe this ("filled with the tint") without calling it a deviation, and the e2e checks only `aria-current`. | Use `background: var(--tint-soft); color: var(--tint)`. Assert the computed background in `hig.spec.ts` at 1024 px. |
| CR1v-10 | Medium | `apps/web/src/app/layout.tsx:6-7`; `apps/web/src/styles/tokens.css` (`--font-ui`) | **Self-hosted Inter is missing.** design-system.md rev 1 (Type) says "production bundles a self-hosted, subset Inter and makes no Google Fonts request", and OK-149 AC6 says "the system font stack with a self-hosted Inter". The build removes all web fonts and names Inter only as an *installed* font, so Windows, Android and Linux show Segoe UI or Roboto. The NFR-5 part (no third-party fetch) is met. The Inter part is not, and it is not listed as a deviation. | Bundle a subset Inter `woff2` from `public/fonts` with `@font-face` (`font-display: swap`), and keep the scan test's ban on Google URLs. Or record the decision as a spec change with the design owner. |
| CR1v-11 | Medium | `apps/api/test/fixtures/index.ts:153-156`; `apps/api/src/modules/devices/service.ts:100` | **AC2 and AC3 are proven only through a test fixture** (declared: OK-111 is not built). `issueRemovalSecret` is called only by the fixture `enrollDevice`. No production route issues a secret, applies `REMOVAL_PROTECTION_DEFAULT` or returns the secret once. Every real family device therefore signs `removal_secret_version: 0` and the column default `off`. That is acceptable while LQ-10 holds the default at `off`, but the wiring and its "returned once, never again" test are unowned. | Make "enrolment calls `issueRemovalSecret` in its transaction and returns the secret once (route test plus log scrub)" an explicit AC of OK-111, and track it in the Batch 2 hand-off. |
| CR1v-12 | Medium | `apps/api/test/removal-protection.test.ts` (AC8, AC9) | **Declared, but untracked AC gaps.** AC8: "with a frozen clock no `device_silent` alert is written 31 min later" has no test (there is no silence sweep yet). AC9: "child or device removal, or aged out → next `family-rules` is a signed `ended`" is not built. Both are noted as "their stories", but no story ID or blocking condition is recorded. | Name the owning stories (OK-144a, OK-314, FR-16b, and the silence sweep) in the notes and the trace table. Add a `test.todo` for each, so they show in the suite. |
| CR1v-13 | Low | `apps/web/src/styles/tokens.test.ts:31-42` | The spec↔test check only works one way. design-system.md rev 2 added dark `success`, `tint.pressed`, `on-tint`, `lamp` and `label.tertiary`, but `SPEC_DARK` still holds the 10 earlier rows, so the AC1 test does not check them. | Read the dark table rows from the doc (or assert that the count of `SPEC_DARK` keys equals the table's rows), and add the five rev 2 values. |
| CR1v-14 | Low | `agent/crates/rd-agent-core/src/removal.rs:121`; `packages/contracts/src/removal-protection.ts` (`protectionState`) | The lapse uses `>` (protection is still on at exactly `not_after + 7 d`), but `protection_until` uses `>=`. AC9 says protection turns off **at** `not_after + 7 days`. TS, Rust and the vectors agree with each other, so this is a spec mismatch, not a drift between platforms. | Use `>=` in both, and update the "exactly" vector, or note the boundary in §16.1. |
| CR1v-15 | Low | `apps/api/src/modules/family/removal.ts:253`, `:256-258` | The 31-day **past** bound on device events is untested (M2 survived). The events route has no idempotency key, so a device that retries a batch after a network error stores it twice, and OK-163b's "count on the open alert" will over-count. | Test an event 32 days old → 400. Add a client `event_id` (unique per device) or dedupe on `(device_id, kind, at)` before OK-163b. |
| CR1v-16 | Low | `apps/api/src/modules/auth/identity.ts:108`; `apps/api/src/modules/signup/service.ts:108` | Sessions started by accepting an invite (which sets a password) and by signup verification have NULL `authenticated_at`, so they are never fresh. This fails closed, but a newly invited co-parent cannot approve a removal until they sign in again, and there is no step-up route yet (declared). | Decide for each path (invite acceptance proves the password, so it is fresh; an email link alone is not) and test it. OK-164's step-up route closes the rest. |
| CR1v-17 | Low | `apps/api/test/removal-protection.test.ts` (`is rate-limited per session`) | The 429 test uses one session from one IP, so it would also pass with IP keying. It does not prove that the limit is per session. | Add a second session from the same IP that still gets 200 after the first is limited. |
| CR1v-18 | Low | `apps/api/test/removal-protection.test.ts:114, 141, 186, 227, 317, 385` | The `describe` labels do not match the story's AC numbers: "AC2 secret" is AC3, "AC3 signed fields" is AC4, "AC4 approval" is AC5, "AC5 code" is AC7, "AC9 removal-started" is AC8 and "AC10 release states" is AC9. This makes the AC-to-test trace unreliable. | Renumber them to the v1.2.2 ACs. |
| CR1v-19 | Low | git history (`61cfc09`, `3b4f134`) | TDD is shown by the notes' red→green counts (credible and specific), but each story is still one commit with its tests and code, although CR1-13 asked for a `test:` commit before the `feat:` commit from Batch 2. | From OK-163b and OK-164, commit the red tests first, or attach the red-run output. |
| CR1v-20 | Low | `apps/api/src/modules/family/removal.ts:80`, `:119-120`; `test/removal-protection.test.ts` (misuse audit order) | Dead or misleading code: `DeviceRow.os` is selected but never read (the iOS 409 is deferred), and `title`/`body` are dropped for families. The "released before suspended" test compares audit row ids within **one** transaction, which proves the order of statements, not that the device sees `released` before suspension. The real guarantee is lifecycle delivery to a suspended credential, which is tested. | Drop `os` until E8, or keep it with the TODO. Reword the test's intent, or assert the guarantee directly (already done). |
| CR1v-21 | Low | `apps/web/src/components/hig/hig.test.tsx` | OK-162 AC3 ("a story in the component gallery and an axe pass" for each component) is replaced by render tests plus page-level axe (declared: there is no gallery). That is acceptable for now, but there is no component-level axe. | Add `vitest-axe` (or `axe-core` on jsdom) over the three components' render output. |
| CR1v-22 | Low | `apps/web/src/styles/tokens.css` (`--hatch-offline`, `--hatch-permission`) | These hatch patterns keep light values (`#f2f2f7`) in dark mode, so pale stripes show on dark cells. | Override them in the dark block. |

**Counts:** 0 Critical, 3 High, 9 Medium, 10 Low.

## AC coverage summary

**OK-162:**
- AC1 met; the test misses the rev 2 rows (CR1v-13).
- AC2 met for the "no Figtree, no cream" grep; the self-hosted Inter is missing (CR1v-10).
- AC3 met in part (declared, CR1v-21).
- AC4 met.
- AC5 met (scan test and e2e).
- AC6 met (44 email tests).
- AC7 met in part (selected-row style, CR1v-9).
- AC8 is not tested, and one page breaks it (CR1v-8).

**OK-163a:**
- AC1 met in part (CR1v-1).
- AC2 and AC3 are met only through the fixture (CR1v-11).
- AC4 met.
- AC5 met, except the approval's `issued_at` (CR1v-5).
- AC6 met in part (CR1v-2, CR1v-4).
- AC7 met: idempotent, `next` at 119 s/120 s, audit without the code, co-parent only. The text is generic (CR1v-4), and iOS 409 is deferred (declared).
- AC8 met for approval and code, with test gaps (CR1v-6); the silence clause is untested (CR1v-12).
- AC9: release states, `paused` never `released`, row (e) and the shared vectors are met. Removal and aged-out `ended` are not built (CR1v-12), and the verifier's code step is wrong (CR1v-3).
- AC10 met (CR1v-15).
- DoD: the two-family 404 on every new parent route is tested, and the isolation and batch1-exit sweeps are extended.

Edge cases checked and found correct:
- TOTP step boundaries: the step's end, and `next` at < 120 s.
- Idempotence within a step: `ON CONFLICT DO NOTHING`, the same code every time.
- Concurrent approvals and `removal-started`: serialized by `FOR UPDATE` on the device, and the second call gets 409 or 401.
- Expiry of an approval, both in the signed rules and at `removal-started`.
- Consent revoked forces `off` while the lifecycle stays `active`.
- An ended device gets `family-rules` only, for 7 days, then 401.
- `paused` never releases.
- Release precedence: `ended`/`released` first, then the signed `off`, then `protection_until`, then the lapse, then the approval window.

## Verdict

**Changes requested (pass with conditions).** There is no Critical finding. The three Highs must be fixed before OK-164 and OK-163b build on this work:
- CR1v-1: add the heartbeat protection columns of AC1;
- CR1v-2: return 403 `consent_required` from the toggle;
- CR1v-3: take the code verifier's step from `max(trusted, wall)`, with a test.

Before the Batch 2 exit, also fix the Medium test gaps CR1v-6, CR1v-7 and CR1v-8, which are safety and AC tests whose mutants survived, together with CR1v-4 and CR1v-5. The rest can follow in the next stories. The code is otherwise clean: the transactions are tight, ownership is checked before step-up and before any write, nothing is logged, and the shared TS and Rust vectors are a good pattern.

## Resolution (2026-11-02, implementer; commit pending — the lead commits)

Every fix was test first: the test was written, run red on the code as it stood, then the code was fixed. Decisions are the lead's (see `04-implementation-notes.md`, "Review fixes (v1.2)"). Tests below are in `apps/api/test/removal-protection.test.ts` unless another file is named.

| Finding | Resolution | Test that proves it |
|---|---|---|
| CR1v-1 (High) | **Fixed (commit pending).** Migration 053 adds `devices.protection_state text CHECK (… IN ('on','off','unsupported'))` and `protection_reason text`, no default (NULL = not reported yet), CHECKs `NOT VALID`, validated in 054. OK-129 fills them. | `OK-163a AC1 … devices gain the removal columns` now asserts both columns (type, nullable, no default, CHECK). Red: `protection_state` undefined → green. |
| CR1v-2 (High) | **Fixed.** `{state:'on'}` while consent is revoked or rejected → 403 `consent_required` (`consentRefusal`, `message_key: error.consent_required`). The web page catches it, says `rp.locked` and reloads. | `AC9 release states › consent revoked or rejected …` (red 409 → green 403); web `src/lib/removal.test.ts › CR1v-2 …` (`isConsentLocked`, red: not a function → green). |
| CR1v-3 (High) | **Fixed.** Rust `RemovalCodeVerifier::verify(code, trusted_now, wall_now)` takes the step of `max(trusted, wall)`; single use and the 5-try / 15-min lockout stay on trusted time. | `removal.rs › after_8_hours_asleep_the_parents_current_code_is_accepted` (red with the trusted-time step → green); `a_wall_clock_moved_back_below_trusted_time_reopens_no_used_step`; `the_lockout_stays_on_trusted_time_whatever_the_wall_clock_says`. |
| CR1v-4 | **Fixed.** New registry templates `removal_protection_changed` and `removal_code_viewed` (sendable, notification; EN and FR; email generic, no names). Both on and off notify; the bell rows are `notify.family.removal_protection_changed.on|off.*` ("Removal protection was turned off for a device"). Migration 053 widens the `email_template` CHECK and the family guard's key pattern. | `CR1v-4 / CR2v-10 the co-parent notices` (2 tests: on and off rows; bell text EN; emails carry no name, device or id); `family-email-guard`, `family-email-privacy` and `email-hig` cover the two new templates in EN and FR. |
| CR1v-5 | **Fixed.** Signed rules carry `removal_allowed_issued_at`; TS `protectionState` and Rust `ProtectionView::state` bound the window by it and ignore an approval later than its document. | `CR1v-5 the signed rules carry the approval’s issued_at`; 3 new shared vectors in `removal-protection.v1.json`; Rust `an_approval_is_bounded_by_its_own_issued_at_not_the_documents`; Rust `carries_the_approvals_own_issued_at`. |
| CR1v-6 | **Fixed.** | `CR2v-4 … a shown code after its window is refused (mutant M3)`; `… via approval never accepts a shown code’s row (mutant M4)`. |
| CR1v-7 | **Fixed.** | Rust `trusted_time_does_not_move_back_for_a_document_between_the_anchor_and_now` — mutant M5 re-applied: this test fails; restored. |
| CR1v-8 | **Fixed.** `.primaryLink` and its hover use `var(--on-tint)`. | `apps/web/src/styles/tokens.test.ts › OK-162 AC8: text on a filled tint button …` (mutant M6 re-applied: 2 tests fail; restored) and `OK-162 AC8: no white text on the tint` (a scan of every stylesheet; red on `login.module.css .primaryLink`, `.primaryLink:hover` → green). |
| CR1v-9 | **Fixed.** The selected sidebar row is `background: var(--tint-soft); color: var(--tint)`. | `tokens.test.ts › OK-162 AC7: the selected sidebar row` (red → green); e2e `hig.spec.ts` asserts the computed background `rgb(251, 234, 223)` and colour `rgb(180, 70, 12)` at ≥ 1024 px. |
| CR1v-10 | **Accepted (lead's decision): no bundled Inter.** `docs/design/design-system.md` Type now says "Production uses the system stack only; Inter is used only if it is installed locally", and its "bundles a self-hosted, subset Inter" clause was removed. **Note:** OK-149 AC6 in `03-stories.md` still says "the system font stack with a self-hosted Inter"; it does not already allow this and needs a one-line amendment (left for the lead). | Existing `no-legacy-brand.test.ts` (no Google font URL) and the token font test. |
| CR1v-11 | **Fixed.** Today's `POST /v1/devices/enroll` calls `issueRemovalSecret` in its transaction for a family child's device and returns `removal_secret {secret_b64, version}` once (contract `EnrollResponse.removal_secret`). | `OK-163a AC3 production enrolment returns the removal secret once` (2 tests: the secret matches the parent's code; a second enrol is 401; no family-rules or parent response holds it; a business device gets none). |
| CR1v-12 | AC9: **fixed** by the lifecycle-only `ended` (CR2v-3). AC8 "no `device_silent` 31 min later": **deferred to OK-207** (the silence sweep), named in `03-stories.md` OK-163a AC8, and a `test.todo` in this file. | `CR2v-3 / CR2v-6 …` (4 tests); `it.todo('OK-163a AC8 … (OK-207)')`. |
| CR1v-13 | **Fixed.** `SPEC_DARK` has the 5 rev 2 rows; a test checks that the dark table has no row the test doesn't check. | `tokens.test.ts › the dark table has no row this test does not check`. |
| CR1v-14 | **Fixed.** The lapse is inclusive (`>=`) in TS and Rust; the "exactly" vector now releases, and a "one second before" vector holds. | Vectors `(c) at not_after + 7 days exactly …`; Rust `the_lapse_releases_at_exactly_not_after_plus_7_days`. |
| CR1v-15 | **Fixed in part.** The past bound is now 7 days and the future 5 minutes, answered 422 `event_time_out_of_range` (mutant M2's bound is tested). **Deferred to OK-163b:** de-duplication (`event_id` or a unique `(device_id, kind, at)`), since it changes the device contract and OK-163b owns the alert count. | `AC10 … refuses … a time out of the window` (32 d, 7 d + 1 s, 1 h ahead, 5 min + 1 s → 422; 7 d − 1 s and exactly 5 min → 200). |
| CR1v-16 | **Fixed** (= CR2v-7). | See CR2v-7 in `04-code-review2-v1.2.md`. |
| CR1v-17 | **Fixed.** | `CR1v-17 the code route is limited per session, not per address`. |
| CR1v-18 | **Fixed.** `describe` labels renumbered to the v1.2.2 ACs. | — |
| CR1v-19 | **Accepted.** The lead commits; this round's red → green evidence is recorded per finding here and in the notes. | — |
| CR1v-20 | **Fixed.** `DeviceRow.os` dropped; the notices' `title`/`body` are documented as never stored for a family; the audit-order test says what it proves. | — |
| CR1v-21 | **Deferred** (over the ~10-line bar): a component-level axe needs jsdom and an axe harness in `apps/web` (new tooling). Page-level axe in Playwright covers the components meanwhile; to be picked up with OK-150b (board checklists). | — |
| CR1v-22 | **Fixed.** Dark values for `--hatch-paused`, `--hatch-offline`, `--hatch-permission`. | `tokens.test.ts › CR1v-22: the hatch patterns have dark values` (red 3 → green). |
