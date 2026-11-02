# 04 — Code review 2 (v1.2): OK-162 and OK-163a

**Scope:** commit `61cfc09` (OK-162, the Apple HIG tokens in `apps/web` and the email templates) and commit `3b4f134` (OK-163a, the removal-protection server core: migrations 051 and 052, TOTP parent codes, step-up, the signed-rule fields, release states, device routes, and the Rust `removal` module).
**Against:** ADR-0016 (rev 3), ADR-0014, ADR-0008; `02-architecture.md` §5.1, §6.6, §8 and §16.1; PRD FR-7, FR-7b, FR-87, FR-39, FR-20, RK-20, NFR-5, NFR-6 and NFR-9; the OK-162 and OK-163a sections of `04-implementation-notes.md`, including their deviations.
**Reviewer:** Code review 2 (complete-sdlc Phase 4; `references/review-checklists.md`, "Code review 2").
**Method:**
- I read both diffs and the code around them.
- I ran the suites at `3b4f134`, exported to a scratch directory and pointed at a separate Postgres database: another agent was running tests against the shared `openkin_test` database, and its uncommitted OK-164 work is in the working tree. Results:
  - API (`vitest run`): **479 passed (57 files)**;
  - contracts: **96 passed**;
  - Rust `rd-agent-core`: **209 unit tests plus 2 fixture and 2 vector tests passed**.
- A first run against the shared database failed (46 files) only because the two runs collided: `function "test_guard_raise" already exists`. That run tells us nothing about the code.
- I changed no repository file. The probe database and the export have been removed.

## Summary

**OK-162 is clean.**
- `next/font/google` is gone, and so is every Google Fonts URL.
- The web app and the emails use system font stacks only, so nothing is fetched from a third party (NFR-5).
- The emails keep their content, `familyEmail()`, the frozen family guard and the "Openkin"-only eyebrow, so FR-39 holds.
- I found one Low maintainability point.

**OK-163a matches the architecture closely.**
- **Tenancy:** both new tables have FORCE RLS, the `tenant_isolation` policy and composite foreign keys to `devices`.
- **Definer functions:** `rd_auth_session` and `rd_auth_device` are re-created owned by `rd_system`, with `search_path` pinned and the same grants. The definer allow-list test (AC1 and AC2) passes.
- **Audiences:** every new route is `family`, and the snapshot has been reviewed.
- **Ownership before step-up:** each parent route checks ownership first (404) and step-up second (403).
- **Secrets:**
  - The secret is sealed with AES-256-GCM at rest, kept out of exports and never returned or logged.
  - Audit rows hold the step counters, never the code.
  - The server never compares a code, so no server route can be used to brute-force one.
  - The Rust verifier compares in constant time and locks out on trusted time.
- **`released`** is written only by `suspendForMisuse`. Incident containment writes `paused`, never `released`.
- **Bare 401:** a bare 401 is not an input to the release table (TS and Rust are the same function and run the same shared vectors).
- **Old agents:** the pre-OK-163 Rust struct has no `deny_unknown_fields`, so it still verifies the new documents.
- **Migrations:** the CHECKs go in `NOT VALID` and 052 validates them. Every column added has a constant default, so no table is rewritten.

Three defects need fixing before any client enforces protection or `REMOVAL_PROTECTION_DEFAULT` becomes `on`.
- **CR2v-1:** a parent can push `protection_until` past the child's real 18th birthday by editing the birth date, and the device protects again. This lets protection be used against an adult (RK-20).
- **CR2v-2:** the device checks the parent code against *trusted* time. Trusted time stops while the device is off or asleep, so after any offline sleep, the parent's correct code fails, and counts towards the lockout. That is exactly the case the code exists for.
- **CR2v-3:** a device whose credential is revoked without a signed `ended` (child removed, device revoked; and in practice `paused`) has no release path the parent can use. The code and approval routes refuse it (409), and the server can't deliver an `ended`. The child is locked for up to 15 days.

Severity counts: **Critical 0 · High 3 · Medium 4 · Low 6.**

## Findings

| ID | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| CR2v-1 | **High** | `apps/api/src/modules/family/service.ts:177-181` (`updateChild`), `:650` (`protection_until`); `agent/crates/rd-agent-core/src/removal.rs:116-120` | **RK-20: protection can be extended onto an adult.**<br>• **Server.** `protection_until` is computed on every fetch from the current `birth_year` and `birth_month`. `updateChild` lets the parent change them to any date that still makes a minor (`assertMinor` checks only the *new* date), with no rule that the date may only move earlier. A parent can therefore move a 17-year-old's birth year forward by several years, and protection then runs past the real 18th birthday. The same edit works *after* the 18th birthday: there is no aged-out lock yet, FR-16b's path is not built, and the device is still `active`.<br>• **Device.** The device reads `protection_until` from the newest verified document, without latching. A device that row (d) already released goes back to protected when a later document carries a later date.<br>• **Precedent.** 047 already makes the teen boundary monotonic for the same reason, but nothing does this for protection. | **Server.** Make `protection_until` monotonic, as 047 does for `category_tier_from`: store it on `child_profiles` through a trigger, let an edit move it earlier only, and freeze it once reached. Audit birth-date edits with the old and new `protection_until`.<br>**Device.** In `removal.rs`, persist a latch: once (d) is reached on trusted time, a later document can't protect the device again, and the device keeps the earliest `protection_until` it has verified.<br>**Tests.** Add an API test (edit the birth date to a younger one: `protection_until` does not move later) and a shared vector ("released by (d), then a newer document with a later `protection_until` → still off"). |
| CR2v-2 | **High** | `agent/crates/rd-agent-core/src/removal.rs:316-327` (`verify`: `code_counter(trusted_now)`) | **Offline parent codes fail after any sleep or power-off.** `RemovalCodeVerifier::verify` takes the TOTP step from *trusted* time. Trusted time is the highest verified `issued_at` plus monotonic time, and RC14-5 defines it so that it **does not advance while the device is off**. On Linux and macOS, `Instant` also excludes suspend.<br>• **Effect.** On a laptop that slept or was turned off since its last sync, trusted time lags real time by hours. It is never in the parent's current 10-minute step, so a correct code is refused as `Wrong`. Five such tries lock entry for 15 minutes.<br>• **When this happens.** Offline (FR-87 (2), "for when it is offline") is exactly when this lag exists, and the server's `removal-started {via:'code'}` cannot help.<br>• **Spec.** ADR-0016 and RC14-5 put only rows (c) and (d) on trusted time. The code's step is not one of them. | Take the step from the **wall clock**, bounded below by trusted time: `counter = code_counter(max(wall_now, trusted_now))`, and keep "counter > `last_counter`" (single use) and the lockout on trusted time.<br>Moving the wall clock gains a child nothing: a code still has to match the secret, and an earlier step is already refused by `last_counter` and the floor.<br>Add tests: a correct code after 8 h asleep and offline is accepted; a wall clock moved back does not reopen a used step. Add a vector to `removal-code.v1.json`. |
| CR2v-3 | **High** | `apps/api/src/modules/family/removal.ts:102-106` (`assertNotEnded`); `modules/org/service.ts:162` (`endAccess`, used by `removeChild`); `modules/devices/service.ts:206` (`revokeDevice`); `modules/auth/service.ts:225`; `modules/family/service.ts:593, 611` | **A revoked device with protection on has no release a parent can use.**<br>• **FR-7 (a).** A signed `ended` should follow when a child or device is removed (FR-14, FR-20). But `removeChild`, through `endAccess`, and `revokeDevice` only set `credential_status = 'revoked'`, and `lifecycle_state` stays `active`. The implementation notes record this as "their stories".<br>• **The device.** `authenticateDevice` then returns `revoked` (bare 401). For a removed child it does so anyway, because `user_status` is no longer `active`. `signedRules` also needs an active child user and a `child_profiles` row, which `removeChild` deletes. So even a stored `ended` could not be delivered.<br>• **The parent.** The new `assertNotEnded` refuses an approval *and* the code view for any device whose credential is not `active` (409 `device_ended`).<br>• **Result.** The device stays protected until the lapse (≤ 15 days) and the parent cannot override it. The same holds during incident containment (CR2v-5).<br>• **Why High now.** The parent toggle can already sign `removal_protection: 'on'`, so the first client build would inherit this. | **Choose one, before OK-220 or OK-221, or before turning the default `on`:**<br>(a) Make `endAccess` and `revokeDevice` (for family devices) set `lifecycle_state = 'ended'` with a reason and `lifecycle_at`. Serve `family-rules` under `lifecycleDelivery` as a **lifecycle-only** signed document (the `lifecycle` payload type already exists in `SIGNED_PAYLOAD_TYPES`), which needs neither an active child user nor a child profile.<br>(b) At least allow `removal-code` for a device whose credential is not active but which is not `ended` or `released`, since the code is offline by design.<br>Add tests: remove a child → the device's next `family-rules` is a signed `ended`; revoke a device → the same. |
| CR2v-4 | Medium | `apps/api/src/modules/family/removal.ts:225-233` (`removalStarted`, `via:'code'`); `packages/contracts/src/removal-protection.ts` (`removalStartedRequest`) | **The server ends a device on a code nobody proved was entered.** `removal-started {via:'code', counter}` succeeds as soon as *a parent viewed* that step's code. The device sends no proof of the code.<br>• **The gap.** Any holder of the device credential can turn a code view the parent never handed over into a server-signed `ended`, which releases protection. Examples: a parent who opens the code screen and then decides not to give the code, or the "next" step shown with < 2 minutes left.<br>• **Spec.** FR-87 says the server "verifies that the counter is an unused TOTP step of that device's secret". The implementation is stricter on *shown*, but has no possession check at all.<br>• **Exposure.** The credential lives in the SYSTEM or root store, so this needs a compromised agent. | Require a proof in the request: `proof = HMAC-SHA-256(removal_secret, "removal-started" ‖ device_id ‖ counter)`, or the 8-digit code itself, which is single-use and goes over TLS. The server recomputes it from the sealed secret and compares it with `crypto.timingSafeEqual`.<br>Keep the "shown" and "unused" checks. Add a shared vector for the proof and a test: shown counter with a wrong proof → 409. |
| CR2v-5 | Medium | `apps/api/src/modules/family/removal.ts:296-323` (`containIncident`), `:102-106` | **During incident containment the parent can't let a removal happen.** A `paused` device has a suspended credential: `paused` never releases, and `assertNotEnded` refuses approvals and code views. After the 7-day delivery window the device sees a bare 401 until the lapse. ADR-0016 and §6.6 say containment keeps protection, but not that it removes the parent's override. It also has no resume path (out of scope here, but nothing un-pauses a device). | Decide in ADR-0016 or §6.6. My recommendation: allow `removal-code` (offline, local secret) for `paused` devices, keep approvals refused (they need delivery), and document the un-pause path (E4). |
| CR2v-6 | Medium | `apps/api/src/modules/family/service.ts:604-651` (`signedRules` under `lifecycleDelivery`) | **Data minimisation for an ended, released or paused device.** For 7 days after its credential ends, the device still receives the full `family-rules` document: every rule, the adults' names, the protected list and the budget. It only needs the signed lifecycle. | Under `lifecycleDelivery`, with a credential that is not active, sign a `lifecycle` document (state, reason, `issued_at`, `not_after`, `device_id`) instead of the full rules. This also solves CR2v-3's delivery problem. |
| CR2v-7 | Medium | `apps/api/src/modules/auth/identity.ts:108` (`startUserSession`, invite acceptance); `modules/signup/service.ts:108` (`startSession`) | **Step-up freshness is missing on two sign-in paths.**<br>• **Where it is set.** `authenticated_at` is set at password login (`createSession`), MFA verify, MFA enrolment confirm and recovery-code use. It is not set when a session is refreshed (there is no refresh path). That part is correct.<br>• **Where it is not.** It is *not* set when a parent accepts an invite or signs up, both of which prove who the person is. The session fails closed (`step_up_required`), and there is no re-authentication route yet (the notes' deviation, for OK-164). So a newly invited co-parent can't show a code without signing out and back in.<br>• **SSO.** Any future SSO sign-in path must remember to set it too. | Set `authenticated_at` in **one** session-creation helper, which `startUserSession`, `startSession` and `createSession` all call, so no future sign-in path can forget it.<br>Add tests for invite acceptance and signup. Track the "confirm it's you" route in OK-164. |
| CR2v-8 | Low | `apps/api/src/modules/family/removal.ts:48-64`; `src/lib/crypto.ts:66-78` | **The sealed secret is not bound to its device, and the key is shared.**<br>• **No binding.** The removal secret is sealed with the same `APP_ENCRYPTION_KEY` as every other at-rest secret, without AAD. A sealed blob copied to another device's row (by a database writer) decrypts fine.<br>• **No key version.** There is no key id or version in `v1.iv.tag.ct`, so rotating the key re-encrypts everything at once. | Derive a subkey with HKDF from `APP_ENCRYPTION_KEY` and the label `openkin/removal-secret/v1`. Pass `device_id ‖ removal_secret_version` as GCM AAD. Add a key id to the sealed format. |
| CR2v-9 | Low | `apps/api/src/modules/family/removal.ts:249-260`; `family-routes.ts` (`/v1/device/events`) | **The events route is unthrottled.** Each request can add 50 rows, with no per-device rate limit or de-duplication, so a looping or stolen credential can grow `device_removal_events` without bound. | Add a per-device rate limit. Optionally de-duplicate on `(device_id, kind, at)` with a unique index and `ON CONFLICT DO NOTHING`. |
| CR2v-10 | Low | `apps/api/src/modules/family/removal.ts:108-124` | **The co-parent notice uses generic copy.** It is built from the `account_security` template, with the raw `kind` as its title and body. Family rows store catalogue keys only, so FR-39 holds. But PRD FR-87's copy ("A removal code was viewed", "Removal protection was turned off on Leo's tablet") has no catalogue key yet: the bell shows the generic security text. | Add catalogue keys for `removal_code_viewed` and `removal_protection_off`, in EN and FR, for the in-app bell (the email stays generic). Test the rendered bell text. |
| CR2v-11 | Low | `apps/api/src/db/migrations/051_removal_protection.sql:54` | **`approved_by` has a single-column foreign key.** `approved_by uuid REFERENCES users (id)` does not include the organization. It matches the 030 and 043 actor columns, and the code always writes `actor.userId`, so I see no cross-family path. | Optional: make it composite, `(organization_id, approved_by) → users (organization_id, id)` with `ON DELETE SET NULL (approved_by)` (PG 15+), in line with ADR-0014. |
| CR2v-12 | Low | `apps/api/src/email/templates.ts` (OK-162, `page()`) | **`page()` trusts its callers to escape.** Its `footer` and `inner` parameters take ready-made HTML. Every current caller escapes, but a future one that forgets would inject HTML into an email. | Have `page()` take plain text for `footer` and escape it there, or type the HTML parameters as a branded `SafeHtml`. |
| CR2v-13 | Low | `agent/crates/rd-agent-core/src/removal.rs:116-118`; `packages/contracts/src/removal-protection.ts` (`protectionState`) | **`protection_until` is compared at 00:00 UTC**, which the notes record as a deviation. In a timezone west of UTC, protection lifts a few hours before local midnight. TS and Rust agree, so the contract is consistent. | Accept, or carry the child's timezone offset. Either way, record the decision in ADR-0016. |

## Checklist answers

**Tenancy (ADR-0014, NFR-6).**
- The new tables have FORCE RLS, `rd_org_visible`, and composite foreign keys to `devices` with `ON DELETE CASCADE`.
- Device-side queries filter by `device_id` under the device's own scope.
- Parent routes run `assertFamily`, then select the device by organization and child role, and return 404 for another family's device. There is a two-family test for each route.
- The definer functions are re-created owned by `rd_system`, with `search_path = pg_catalog, public`, `REVOKE … FROM PUBLIC`, and the same grants. They are still on the allow-list, and the pg_proc equality test passes.
- `family.incident_containment` is registered for `modules/family/removal.ts` only.

**Secrets.**
- The secret is 32 random bytes, sealed as AES-256-GCM with `APP_ENCRYPTION_KEY`.
- It is returned only by `issueRemovalSecret`, which only the test fixture calls until OK-111.
- It is dropped from exports.
- It is never in audit rows (counters only), and no request or response body is logged; the log-scrubbing test covers this.
- **Brute force:**
  - Code route: the server never accepts a code, so there is nothing to brute-force there, and code views are limited to 10 per minute per session (the rate-limit hook runs after authentication).
  - Device route: `removal-started` takes a counter, not a code (see CR2v-4 for the opposite risk).
  - Device: the 5-try, 15-minute lockout is on trusted time.
- Comparisons are constant-time in Rust (`same_code`); the server has none.

**Step-up.**
- Every parent route checks ownership, then step-up, then writes. API tokens are refused.
- `authenticated_at` is set at sign-in, MFA verify, MFA enrolment and recovery-code use. It is never set on a refresh, because no refresh path exists.
- An MFA-pending session is blocked by the `mfa_required` gate before it reaches step-up.
- Gaps: CR2v-7.

**Release safety.**
- A forged document fails Ed25519 with a pinned key, and a replayed one fails the revision floor and `issued_at` (ADR-0008, unchanged).
- `removal_allowed_until` is honoured only within `issued_at + 10 min`, and only on that device's own document, which is checked by `device_id`.
- `released` is written only by `suspendForMisuse`, before the suspension (the audit order is tested).
- A bare 401 or `paused` releases nothing (shared vectors).
- `ended` is consistent for an approved removal: served for 7 days, `family-rules` only, every other route 401, tested. It is inconsistent for child or device removal: CR2v-3.

**Abuse (RK-20).** Protection applies to child devices only, and `protection_until` is always signed. But CR2v-1 lets a parent extend it past 18.

**Contract compatibility.**
- The new fields are optional within v1. The old Rust struct ignores unknown fields, and the old fixture still verifies.
- TS `protectionState` and Rust `ProtectionView::state` agree row for row, and both run `removal-protection.v1.json` (17 cases) and `removal-code.v1.json` (RFC 6238 SHA-256).

**Migrations.**
- `ADD COLUMN` uses constant defaults or none (catalogue-only), the CHECKs are `NOT VALID`, and 052 validates them with no transaction and `SHARE UPDATE EXCLUSIVE`.
- The credential-status CHECK is dropped and re-added in the same transaction.
- The rollback is written in the header and is reversible.

**OK-162.**
- **FR-39:** the content is unchanged, `familyEmail` keeps the "Openkin" eyebrow, and the guard and the privacy tests stay green.
- **NFR-5:** there is no `next/font`, no Google Fonts URL, and no `http(s)` URL in the web CSS. The email fonts are local stacks only. The scan and e2e tests ban third-party font requests.

## Deviations (OK-163a notes)

| Deviation | Verdict |
|---|---|
| A document without `removal_protection` counts as off (`not_configured`) | Accepted. The server always sends the field, and old documents carry no secret version. |
| `protection_until` at 00:00 UTC | Accepted, to be recorded in the ADR (CR2v-13). |
| The FR-20 path here is only the credential revoke; child or device removal and aged-out don't issue `ended` | **Not accepted as-is**: with this story's `assertNotEnded`, it leaves no release path (CR2v-3). It must be fixed before protection is enforced by any client. |
| No step-up re-authentication route (OK-164) | Accepted. Fix CR2v-7 alongside it. |
| Lifecycle columns and `suspended` added beyond the brief | Accepted. They are needed and match §6.6. |
| `TrustedClock` anchored on `issued_at` | Accepted for rows (c) and (d). It must not drive the code's step (CR2v-2). |
| `issueRemovalSecret` only in the fixture until OK-111 | Accepted, with the `TODO(OK-111)` in place. |

## Verdict

**OK-162: pass.** CR2v-12 is optional.

**OK-163a: changes requested.** Merge can go ahead, because no client enforces protection yet: the Rust module is not wired into the runtime and the default is `off`. Three conditions block the protection builds (OK-220, OK-221 and OK-511) and any switch of `REMOVAL_PROTECTION_DEFAULT` to `on`.

- **Before the client builds or the default switch:**
  - fix **CR2v-1**: a monotonic `protection_until` and a device latch;
  - fix **CR2v-2**: the code's step on the wall clock, bounded by trusted time;
  - fix **CR2v-3**: a signed `ended` on child or device removal, delivered without an active child profile, or a code view allowed for revoked devices. Each fix needs its tests and shared vectors.
- **Before the beta:**
  - CR2v-4: a possession proof on `removal-started {via:'code'}`;
  - CR2v-5: an ADR decision on the override during containment;
  - CR2v-6: a lifecycle-only document;
  - CR2v-7: one session helper that sets `authenticated_at`.
- **Lows:** as convenient.

## Resolution (2026-11-02, implementer; commit pending — the lead commits)

Every fix was test first (red on the code as it stood, then green). Decisions are the lead's; details in `04-implementation-notes.md`, "Review fixes (v1.2)". API tests are in `apps/api/test/removal-protection.test.ts` unless another file is named.

| Finding | Resolution | Test that proves it |
|---|---|---|
| CR2v-1 (High) | **Fixed (commit pending).** **Server:** migration 053 adds `child_profiles.protection_until`, set by a trigger when the child is created and on every edit `least(stored, newly computed)` (the 047 pattern), so it never moves later; signed rules read `least(stored, computed, device copy)`. **Device:** `ProtectionLatch` keeps the earliest verified `protection_until` and latches once trusted time reaches it; `FileProtectionLatch` persists it and never unlatches (a store is merged). | API `CR2v-1 protection_until never moves later` (red: the date moved to 2032 → green; also a device enrolled after the edit, and an earlier date wins for good). Rust `once_protection_until_is_reached_a_later_document_cannot_protect_again`, `the_device_keeps_the_earliest_protection_until_it_has_verified`, `the_latch_is_persisted_and_never_unlatched` (3 red → green). |
| CR2v-2 (High) | **Fixed** (= CR1v-3): the step from `max(trusted, wall)`, single use and lockout on trusted time. | Rust `after_8_hours_asleep_the_parents_current_code_is_accepted` (red → green), `a_wall_clock_moved_back_below_trusted_time_reopens_no_used_step`, `the_lockout_stays_on_trusted_time_whatever_the_wall_clock_says`. |
| CR2v-3 (High) | **Fixed.** Option (a). `endFamilyDevices` sets `lifecycle_state = 'ended'` (reasons `child_removed`, `device_removed`) with `lifecycle_at` and the device's `protection_until`, in the same statement as the revoke, for family devices only; `endAccess` (child removal) and `revokeDevice` call it before any other revoke; `removal-started` already ended the device. `authenticateDevice` serves the delivery route without an active user; `signedRules` signs a lifecycle-only document without an active child or profile. Aging out calls the same helper when OK-312 builds it. | API `CR2v-3 / CR2v-6 … removing a child` and `… revoking a device` (red → green: the next fetch is a signed lifecycle-only `ended` and `protectionState` is off; other routes 401; family-rules 401 after 7 days); `family-rules-sync.test.ts › a removed child’s device gets a CI-signed lifecycle-only ended` writes `family-rules-ended.v1.json`, and Rust `family_rules_fixture.rs › a_removed_childs_device_verifies_the_signed_lifecycle_only_ended_and_protection_is_off` maps it to `Off(Ended)`; `family.test.ts › removes a child for good` updated. |
| CR2v-4 | **Fixed.** `removal-started {via:'code', counter, code}`: the server recomputes the code from the sealed secret for that counter, compares with `crypto.timingSafeEqual`, only for a shown step in its window above the last used counter. A refusal is 409 with a `denied` audit row (counter only, never the code), written outside the rolled-back transaction. | `CR2v-4 …` (4 tests: no code → 400; wrong code → 409 + denied audit, then the right code works; a shown code after its window (M3); `via:'approval'` with only a code row (M4); another device's secret); contracts `removal-started takes … the code itself`. |
| CR2v-5 | **Accepted** (lead): during incident containment (`paused`) a parent can't approve a removal or show a code. Containment is global and short, and the misuse path (FR-9) exists. Recorded in ADR-0016 ("Implementation decisions (v1.2 code review)"). | — |
| CR2v-6 | **Fixed.** `ended`, `released` and `paused` devices get the lifecycle-only document (`familyRulesLifecycleV1`): lifecycle, `removal_protection`, `removal_secret_version`, `protection_until` and the envelope header only; same signer and payload type. Rust: `rules`, `child`, `resolver`, `bonus` are optional; a document without rules verifies only in those three states; `FamilyRulesStore::rules_in_force` keeps the last rules for `paused`. | API `… released and paused devices get the lifecycle-only document too` (paused keeps `on`), `… an approved removal`; the "no rules, lists, budgets, names or ids" check in the child-removal test; contracts `v1.2 review: the lifecycle-only document` (3 tests); Rust `a_lifecycle_only_ended_document_verifies_and_releases_protection`, `a_lifecycle_only_paused_document_keeps_the_last_rules_and_protection`, `a_document_without_rules_is_refused_unless_it_ends_releases_or_pauses`. |
| CR2v-7 | **Fixed.** `startUserSession` (invite acceptance) and the signup `startSession` go through `createSession`, which sets `authenticated_at`; a correct current password (password or email change) refreshes it; nothing on a plain request does. | `step-up.test.ts › CR2v-7 …` (invite acceptance, signup, password change refreshes and `/v1/me` doesn't; 3 red → green). |
| CR2v-8 | **Deferred to OK-111** (over the ~10-line bar): an HKDF subkey, `device_id ‖ version` as AAD and a key id change the sealed format and need a re-seal; OK-111 (the family enrolment) owns the secret's lifecycle. | — |
| CR2v-9 | **Fixed in part.** Per-device rate limit on `POST /v1/device/events` (`DEVICE_EVENTS_RATE_LIMIT_PER_MINUTE`, default 30). De-duplication **deferred to OK-163b** (with CR1v-15). | `CR2v-9 the device events route is limited per device` (429 for that device only). |
| CR2v-10 | **Fixed** (= CR1v-4). | `CR1v-4 / CR2v-10 the co-parent notices`. |
| CR2v-11 | **Accepted.** A composite `(organization_id, approved_by)` FK needs a unique key on `users (organization_id, id)`, which doesn't exist; adding one to that populated table takes the two-step `CONCURRENTLY` form. The code always writes `actor.userId` under RLS, as for the 030 and 043 actor columns. | — |
| CR2v-12 | **Fixed.** The frame moved to `src/email/frame.ts`: `page()` escapes `footer` itself and accepts `inner` only as `SafeHtml`, built by the `html` tag (each interpolated value escaped), and throws at run time otherwise; every caller was converted. | `email-hig.test.ts › CR2v-12 page() never trusts its callers to escape`; the email suites (`email-hig`, `commerce`, family email tests) unchanged and green. |
| CR2v-13 | **Accepted**, recorded in ADR-0016 (00:00 UTC favours the young adult). | — |
