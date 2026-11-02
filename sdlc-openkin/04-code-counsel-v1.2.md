# 04 — Code Counsel (Phase 4, v1.2): removal protection and the Apple HIG design system

**Scope.** Commits `61cfc09` (OK-162), `3b4f134` (OK-163a), `42f055d` (OK-164), `e35a9d7` (review fixes v1.2) and
`269b5d8` (owner decisions: Android parity, minors only, default `on`). Read against PRD v1.4.3 (FR-7, FR-7b, FR-38,
FR-59, FR-87, NFR-21, NFR-22, RK-19, RK-20, Q-19), ADR-0016 rev 4, ADR-0017, architecture §6.6 and §16, stories
OK-162, OK-163a, OK-163b, OK-164 and OK-511, and the resolution tables of `04-code-review1-v1.2.md` and
`04-code-review2-v1.2.md`. Those reviews covered correctness and AC coverage, so this note does not repeat them.

**Method.** I read the diffs, the Rust `removal` and `family_rules` modules, the server `family/removal.ts` and
`signedRules`, the contracts and the OK-164 screens. I ran `cargo test -p rd-agent-core` (222 unit + 3 fixture +
2 vector tests, all pass), the contracts suite (106 pass) and the web suite (160 pass). I changed no code.

**Where the risk is.** The server core is careful and well tested. The risk is in what is **not built yet**:
- no runtime wires the Rust pieces together. `TrustedClock`, `ProtectionLatch`, `RemovalCodeVerifier` and
  `FamilyRulesStore` are used only by tests, so the rules for wiring them are written nowhere;
- three clients (OK-221 desktop, OK-511 Android in Kotlin, OK-807 iOS in Swift) will each re-wire them;
- `REMOVAL_PROTECTION_DEFAULT=on` makes the parent screens claim a protection that no client enforces yet.

Several of the items below are irreversible on a device (trusted time never decreases and the latch never
unlatches), and that is why they are classed "fix now".

Labels: **Fix now** means before OK-220, OK-221 or OK-511 starts and before `on` reaches production. **Next story**
names the story that should absorb the item. **Consider** is optional.

---

## Fix now

### CC-1. One clock for everything the server signs
**Classification:** fix now.

**Reason.**
- **An approval can be silently dropped.** `approveRemoval` stamps `approved_at` with the API instance's
  `deps.now()`. `signedRules` stamps `issued_at` with the `deps.now()` of whichever instance serves the fetch.
  The Rust and TS release tables ignore an approval when `removal_allowed_issued_at > issued_at` (CR1v-5). The
  revision bump wakes the held long-poll within milliseconds. So if the serving instance's clock is a few hundred
  milliseconds behind the approving one, the device gets the approval and ignores it. No further wake follows,
  and the parent's sheet still says "Removal allowed until 22:10".
- **A server clock jump does lasting damage.** Trusted time is the highest verified `issued_at` and never
  decreases. One window in which a signer's clock is wrong (an NTP failure, or a VM restored with a clock months
  ahead) moves every device that fetches during it forward for good. Two things follow:
  - the code step is `max(trusted, wall)`, so the parent's codes are refused until real time catches up;
  - a child within that margin of 18 gets `ProtectionLatch.adult = true`, which never unlatches.

**Suggestion.**
- Take `approved_at`, `issued_at` and `server_time` from one source, the database (`SELECT now()` inside the
  signing transaction).
- As a belt and braces, sign `issued_at = max(now, approval.approved_at)`.
- Add a signer guard: refuse to sign (500 and a page to ops) when the app clock and the database clock differ by
  more than 60 s.
- Add a test with two `deps.now()` values 1 s apart, approval first: the device's release table must say
  `RemovalAllowed`.
- Record the guard in ADR-0016's "Implementation decisions".

### CC-2. "Protected" must mean the device has said so (effective state), especially now that the default is `on`
**Classification:** fix now.

**Reason.**
- `listFamilyDevices` derives `protection: 'protected'` from the **desired** `devices.removal_protection` alone.
  Migration 053 added `protection_state`, but nothing reads it.
- With the default flipped to `on`, every newly enrolled Windows or Mac device reads "Protected. Only a parent
  can remove Openkin from Leo's account." No desktop guard exists until OK-221, and an agent from before OK-163
  ignores the field.
- ADR-0016 says the child line appears **only** when the effective state is `on`. The parent side should keep the
  same rule. A transparency product that tells a parent "protected" when nothing protects is the worst failure
  mode here: the parent stops watching.
- The Android line `rp.detail.android` ("Android can't fully stop a removal") also contradicts ADR-0016 rev 4 and
  the reworked boards ("Leo's tablet: not protected yet").

**Suggestion.**
- Add `effective: 'on' | 'off' | 'unsupported' | 'unknown'` to `FamilyDeviceDTO` now, read from
  `protection_state`. NULL means `unknown`.
- Add a `DeviceProtection` value `pending`, which applies when desired is `on` and the effective state is not
  `on`. Its copy: "On — waiting for {device} to confirm. {name} can still remove Openkin until then."
- `removalProtectionSummary` counts only effective `on`. Offer "Show a one-time parent code" only once the device
  has confirmed (see CC-7).
- Replace the Android copy with the rev 4 wording, gated on the effective state, so that until OK-511 ships it
  reads "Not protected yet".
- This change is additive to the DTO and needs no device work. OK-129 then only has to fill the column.

### CC-3. The rollout of the default `on` should not touch existing devices, and should leave a trace
**Classification:** fix now.

**Reason.**
- `issueRemovalSecret` decides that a device is "new" from `removal_secret_version IS NULL` and then writes the
  flag's value. Every device enrolled before migration 051 has a NULL version and `off`. The first time anything
  issues it a secret flips it to `on` silently: an OK-111 re-enrolment, a backfill so that existing devices get
  parent codes, or a support script.
- That flip writes no audit row and sends no co-parent notice. A parent who asks "who turned this on?" has no
  answer, which breaks the audit trail AC6 builds for every other change.
- The code default changed from `off` to `on`, so any environment that never set the variable changes behaviour
  on its next deploy without a config diff.

**Suggestion.**
- Apply the default only in the enrolment `INSERT` path, and never in `issueRemovalSecret`, which only issues or
  rotates the secret.
- At enrolment, write `family.removal_protection_changed {from: null, to: <default>, reason: 'default'}` with a
  system actor, so the Protection screen and the history can say "On by default since <date>".
- Pin `REMOVAL_PROTECTION_DEFAULT` explicitly in every deploy config, and make `loadConfig` log the value it
  chose at startup.
- Add a test: a device from before 051 with `off`, given its first secret, stays `off`.
- If the owner wants existing devices on as well, ship that as a separate, announced migration: notify the
  parents, and update the child line only after the effective state is `on`.

### CC-4. Accept the neighbouring code step at the edges; "current step only" will fail parents at 10 pm
**Classification:** fix now (before OK-221 and OK-511 copy the verifier).

**Reason.**
- The device accepts only the step of `max(trusted, wall)`, but the server shows the next step's code in the last
  2 minutes and records it as valid.
- **Reading the code late.** The parent reads a code at 22:09:30 over the phone, and Leo types it at 22:10:15.
  The step has changed, so the code is `Wrong`.
- **Reading the next code early.** The parent reads "Next code, from 22:10" at 22:09:00. The device is still in
  the current step, so that code is `Wrong` too.
- **A slow device clock.** If the wall clock is 3 minutes slow and trusted time lags after a sleep, the device is
  still in the previous step. That happens for about 3 of every 10 minutes.
- Each of these failures counts towards the 5-try lockout, so a tired parent reading two codes twice locks the
  child out for 15 minutes.
- The server already tolerates this: a shown step's approval row stays valid until the end of its step plus
  10 minutes.

**Suggestion.**
- On the device, accept step N (the step of `max(trusted, wall)`), and also:
  - step N−1 during the first 120 s of step N;
  - step N+1 during the last 120 s of step N.
- A code is still accepted only once, through the `counter > last_counter` rule.
- The brute-force cost changes from 5 in 10⁸ to 15 in 10⁸ per lockout window, which is negligible.
- Add these boundary cases to `removal-code.v1.json` so that Rust, Kotlin and Swift share them.
- Update ADR-0016's "only the current step is accepted".
- Then simplify the sheet: show one code, with the line "If it says the code is wrong, use this one: ····" only in
  the last 2 minutes.

### CC-5. One device-side façade, and scenario vectors, before any client wires the pieces
**Classification:** fix now (a Rust API and a fixture, no runtime yet).

**Reason.** Every client must get the following right, and none of it is enforced by an API today:
- **The clock passed to verification.** `FamilyRulesStore::apply(env, now)` refuses a document with
  `now > not_after`. If a runtime passes the wall clock, a child who moves the clock forward by a year makes every
  fresh document `Expired`. Sync looks healthy, but the device never takes a new document. Trusted time then
  advances on uptime alone, and row (c) releases protection after about 15 days of uptime **while the device is
  online**. This is a release the child can forge, and nobody is alerted. Counsel F7 of Batch 1 asked for trusted
  time here; it is still a caller's choice.
- **The order of calls on each document:** `observe_issued_at`, then `latch.observe`, then persist the latch and
  the trusted time.
- **When to persist.** If trusted time is stored only when a document arrives, uptime is lost at every reboot. A
  laptop that reboots daily then never lapses, which is the RK-20 escape the lapse exists for.
- **Recording a wrong code.** `CodeEntryState` must be persisted before the result is shown. Otherwise, on Android,
  killing the process after each wrong try avoids the lockout. It also has no `File*` store, unlike the other
  three pieces.
- **Four separate files written at different times.** A crash between the writes leaves them inconsistent.

**Suggestion.**
- Add `RemovalGuard` to `rd-agent-core`. It owns the clock, the latch, the verifier and the store, keeps them in
  one state file written atomically and versioned (`"v": 1`), and exposes:
  - `on_envelope(env, mono)`, which verifies on **trusted** time;
  - `state(mono)`;
  - `verify_code(code, mono, wall)`;
  - `tick(mono)`, a periodic persist.
- Make `FamilyRulesStore::apply` take a `TrustedClock`, or make it `pub(crate)`, so that the wall clock can't be
  passed in.
- Add a scenario fixture, `removal-scenarios.v1.json`. Each scenario is a sequence of events (document at mono t,
  sleep, reboot, wall clock set to x, code typed) with the expected state after each step. Include "wall clock +1
  year, online for 16 days: still `on`".
- The Kotlin and Swift ports run the same file.
- Have the heartbeat report `clock_skew_s` (wall − `server_time`) and `applied_revision`, and have the server
  alert when a heartbeating device's applied revision lags by more than 24 h (CC-11).

---

## Next story

### CC-6. The device events contract: make it tolerant and idempotent before OK-221 sends events
**Classification:** next story (OK-163b), and a hard prerequisite for OK-221 and OK-511 sending events.

**Reason.**
- `deviceEventsRequest` is a `strictObject` with a closed `kind` enum. When a client adds a kind (a new Android
  switch, a macOS profile removal), the server returns 400 for the **whole batch**. A device that retries then
  loses every case (d) alert in that batch. That is the one signal FR-38 promises a parent.
- There is no `event_id`, so OK-163b's "count on the open alert" double-counts retries (CR1v-15, deferred). Adding
  the field after clients ship breaks those clients against older servers, since the schema is strict.

**Suggestion.**
- Add an optional `event_id` (a UUID made on the device) now, with a partial unique index on
  `(device_id, event_id)` and `ON CONFLICT DO NOTHING`.
- Return a result per event (`accepted`, `duplicate` or `ignored`).
- Store an unknown `kind` as `other` (or accept and drop it) instead of refusing the batch.
- Debounce on the device as well: at most one event per kind per 10 minutes. The Android guard fires on every
  window change, and the server limit is 30 a minute.

### CC-7. Backup, restore and reinstall: the device's secret and state must not be cloned, and loss must be visible
**Classification:** next story (OK-111 for the server route; OK-221 and OK-511 for the clients).

**Reason.**
- **A restored clone.** A system image or Migration Assistant restore can copy the credential and the removal
  secret onto a second machine, so two devices share one id.
- **A lost secret.** Android Auto Backup can restore the encrypted blob without its Keystore key, which is not
  backed up. The device then has no secret, but the server still has one. `parent_code` is computed from the
  **server's** `has_secret`, so the parent is offered a code that can never work.
- **A reinstall that keeps the credential.** It wipes the latch, the trusted time and the code state (including
  the lockout). That is safe on its own, because the server re-derives the latch, but it is invisible.
- **A rotated secret.** `removal_secret_version` is signed, but nothing on the device compares it with the local
  version.

**Suggestion.**
- On the device:
  - compare the signed `removal_secret_version` with the local one. On a mismatch or a missing secret, disable
    code entry and show "Ask a parent to allow it in the app" (the approval path);
  - report `removal_secret_version` and a random `state_epoch` (generated when the state file is created) in the
    heartbeat.
- On the server:
  - offer a code only when the heartbeat's version matches;
  - treat a change of `state_epoch` as a reset (an informational alert);
  - treat two epochs alternating on one id as a clone (ops).
- Add a device-authenticated `POST /v1/device/removal-secret` that rotates the secret when it is lost.
- Make the storage non-migratable on each platform:
  - Windows: DPAPI LocalMachine;
  - macOS: a System keychain item, with a lab check of Migration Assistant;
  - Android: `allowBackup` and `dataExtractionRules` exclusions for the state and the blob.

### CC-8. An offline code removal never closes on the server
**Classification:** next story (OK-163b and OK-207).

**Reason.**
- The parent code exists for an offline device, but `removal-started {via:'code'}` needs the server. A device
  that accepts a code offline and uninstalls never ends.
- The server then sees silence. OK-163b AC3 makes silence after an **approval** informational, but not silence
  after a **code view**. So the parent who handed over the code gets an alarming "stopped checking in" alert
  hours later.

**Suggestion.**
- The agent tries `removal-started` with a short retry (about 30 s) before it uninstalls, and leaves a last-gasp
  record for the uninstaller to send if it can.
- The silence sweep treats a device that goes silent within the window of a shown, unused code as informational:
  "{device} stopped checking in after you showed a parent code".
- Add this to OK-163b AC3 and to the OK-207 `test.todo`.

### CC-9. Shape the parent API for OK-163b now: link requests, preselect the method, notify on approval
**Classification:** next story (OK-163b). Every change is additive.

**Reason.**
- `POST …/removal-approvals` takes no body, and `device_removal_approvals.request_id` is never set. The `requestId`
  passed to `audit` is the HTTP request id, not the child's request. OK-163b's "Review, then Allow" needs to close
  the child's `removal` request in the same transaction.
- At 10 pm the parent must choose between "Allow for 10 minutes" and "Show a one-time parent code" with no hint as
  to which one works. The approval works only if the device is online, and the DTO doesn't say whether it is.
- A code view notifies the co-parent, but an approval, which is the stronger action, does not.

**Suggestion.**
- Accept an optional `{request_id}` on both the approval route and the code route. Close the request and audit
  the link atomically.
- Add `last_seen_at` (or `online: boolean`) to `FamilyDeviceDTO`, and preselect from it. For example: "Leo's
  laptop was last online 2 days ago, so use a code."
- Send `removal_approved` as a co-parent notice, using the same template family as the other notices, with no
  child data in the email.

### CC-10. Step-up and the code sheet on a phone PWA
**Classification:** next story (the OK-164 follow-up, with the auth epic for passkeys).

**Reason.**
- **Typing on a phone.** Step-up is a password, plus a TOTP for MFA accounts. At 10 pm on a phone that means
  typing a password and then switching apps for the authenticator. AC3 says "password, passkey or MFA", but the
  contract has no passkey.
- **The code can be lost.** The code is held only in component state, which is right. But on iOS a standalone PWA
  is often reloaded after the parent switches to Phone or Messages to pass the code on. Re-showing the code then
  writes another audit row, sends **another co-parent notice and email**, and needs step-up again after 5 minutes.
- **The countdown uses the phone's clock.** It compares the server's `expires_at` with the phone's `Date.now()`,
  so a phone with a skewed clock shows a wrong countdown.

**Suggestion.**
- Make WebAuthn user verification (a platform passkey, so Face ID or a fingerprint) a step-up method.
- Add a read-only `autocomplete="username"` field next to the password so that iOS AutoFill picks the right
  keychain entry.
- Coalesce co-parent notices to one per device per step. Keep auditing every view.
- Return `server_now` in the code response, and run the countdown on the offset.
- Add a Playwright check on the iPhone 14 profile that the Confirm button stays reachable while the keyboard is
  open. The sheet uses `100dvh`, which doesn't shrink for the iOS keyboard.

### CC-11. Metrics and alerts ops needs before the default reaches families
**Classification:** next story (OK-163b for the counters; the E4 ops story for dashboards and paging).

**Reason.** Most failures here are silent: a dropped approval (CC-1), refused codes (CC-4), a forged lapse (CC-5)
and a promise of protection that isn't enforced (CC-2). Today nothing counts any of them.

**Suggestion.**
- **Counters:**
  - `step_up_total{result}` and `step_up_required_total{route}`, which measure the friction;
  - `removal_approvals_total` and `removal_code_views_total`;
  - `removal_started_total{via,result}`;
  - `device_events_total{kind,result}` and the events 429s;
  - `lifecycle_documents_total{state}`;
  - the devices by `lifecycle_state`.
- **Gauges:**
  - devices whose desired state is `on` but whose effective state is not, by platform and agent version;
  - devices with `applied_revision` more than 24 h behind while they heartbeat;
  - the distribution of `clock_skew_s`;
  - code lockouts reported by heartbeats.
- **Pages:**
  - the signer clock guard (CC-1) tripping;
  - any device reporting trusted time ahead of server time;
  - a spike in `removal_started{result="denied", via="code"}`, which means probing or a verifier bug after a
    release;
  - any device latched `adult` before its `protection_until`, which should never happen;
  - `containIncident` being called.
- Log scrubbing exists already. Keep these metric labels free of ids.

### CC-12. Agent updates and downgrades are a removal path
**Classification:** next story (OK-220 and OK-221; Android in OK-511).

**Reason.**
- **Updates look like removals.** An MSI major upgrade, or a macOS package replace, is an uninstall followed by
  an install. The guard must tell its own update from a removal, without a code and without a `removal_attempt`.
- **The state must survive.** If the state lives under the install directory, an update wipes the latch and the
  lockout.
- **Downgrades are a bypass.** If the service installs any correctly signed package, a child can feed it an older
  signed build from before OK-163, which ignores `removal_protection`.

**Suggestion.**
- Keep the state under ProgramData, `/Library/Application Support` or the Android app's no-backup directory.
- The service refuses a package version lower than the installed one.
- Add an optional signed `min_agent_version`, so that the server can mark older agents as `unsupported`.
- Add a lab test: an update with protection `on` produces no event and keeps the lockout state.

### CC-13. Give the Android guard a boundary that code review and a test can actually hold
**Classification:** next story (OK-511).

**Reason.** The FR-59 exception is well written in ADR-0016 rev 4. But it sits inside an accessibility service
that also observes other packages for other features. Nothing in the design stops a later change from reading
more text "while we're here". It's also not stated where the label comes from: Openkin's label differs by system
locale, and the app's own locale may differ again.

**Suggestion.**
- Put the matcher in a separate pure-Kotlin module with no Android dependency:
  `fun isAboutOpenkin(pkg: String, nodes: Sequence<NodeView>, needles: Set<String>): Boolean`. `NodeView` exposes
  only `text` and `contentDescription`.
- The service checks the package allow-list **before** it touches a node. A lint rule (a custom Android Lint
  check, or Detekt `ForbiddenMethodCall`) bans `AccessibilityNodeInfo.getText` and `getContentDescription` outside
  that module.
- Build the needles from the package name and `PackageManager.getApplicationLabel` under the **system** locale,
  plus each shipped locale.
- Stop at the first match, and bound the traversal by depth and node count, to avoid ANRs on deep Settings trees.
- The fake-tree test (AC3) runs on the JVM, together with CC-5's scenario vectors for the Kotlin verifier.
- Add a server-side switch, keyed to the reported `unsupported` state, for the Play fallback (RK-19), so that
  turning the guard off needs no client release.

---

## Consider

### CC-14. Let a parent cancel an approval
**Classification:** consider.

**Reason.** A mis-tap on "Allow for 10 minutes" can't be undone. The window stays open for 10 minutes.

**Suggestion.** Add `DELETE …/removal-approvals/current` with step-up. It sets `expires_at = now`, bumps the
revision and is audited. The sheet's "Removal allowed until 22:10" then gets a "Stop allowing" link.

### CC-15. Use clocks that keep counting through sleep
**Classification:** consider (decide in the CC-5 façade).

**Reason.** `Instant` stops during suspend on Linux and macOS, but Android's `elapsedRealtime` keeps counting.
Windows needs a lab check. Trusted time therefore lags real time differently on each platform. That lag is what
forced the `max(trusted, wall)` fix, and it also delays the RK-20 lapse on laptops that sleep. A child can't forge
time counted during suspend, so counting it costs nothing.

**Suggestion.** Make the monotonic source a trait with these implementations:
- Linux: `CLOCK_BOOTTIME`;
- macOS: `mach_continuous_time`;
- Android: `elapsedRealtime`;
- Windows: whichever source the lab confirms.

Reset the anchor at boot, as `restore` already does. Record the choice in ADR-0016's "Trusted time" section.

### CC-16. Design system: a small guard for later screens
**Classification:** consider.

**Reason.** OK-162 is clean (no web fonts; contrast is computed in tests; both reviews' token findings are fixed).
The next risk is that later screens bring back raw colours.

**Suggestion.** Extend `no-legacy-brand.test.ts` so that it fails on any hex colour in a `*.module.css` outside
`tokens.css`. The palette is then enforced as tokens, not just checked for its retired values.

---

## Verdict

**Pass with conditions.** The server core, the release table, the step-up rules and the HIG re-base are sound and
well tested. The two reviews' fixes hold, and the suites are green.

Five items must land before any client starts (OK-220, OK-221, OK-511) and before `REMOVAL_PROTECTION_DEFAULT=on`
reaches real families:
- CC-1, one signing clock: a lagging instance drops approvals, and a clock jump does lasting damage on devices;
- CC-2, effective state on the parent screens: today "Protected" is claimed with nothing enforcing it;
- CC-3, a default-on rollout that is explicit and audited, and never flips existing devices;
- CC-4, ±1 code step at the edges of a step;
- CC-5, a `RemovalGuard` façade that verifies on trusted time, with shared scenario vectors.

Each one is small now. Each one is expensive once three native clients have copied the wiring. CC-6 to CC-13 belong
to the named stories. CC-6 (the events contract) must land in OK-163b before OK-221 sends its first event.

---

## Resolution (2026-11-02)

The five "fix now" items are fixed, each test first (the red run recorded in `04-implementation-notes.md`, "Counsel and UAT fixes (v1.2)"). Not committed; the lead commits. CC-6 to CC-13 are recorded under their stories in `03-stories.md` (v1.2.5); CC-14 to CC-16 stay "consider".

| ID | Disposition | Where / proving test |
|---|---|---|
| CC-1 | **Fixed** | `apps/api/src/modules/family/clock.ts` (`signingNow`: the database's `clock_timestamp()` in the signing transaction; > 60 s off → 503 `signer_clock_skew`, an error log line, `signer_clock_skew_total{route}`); used by `signedRules` (with `issued_at = max(db_now, approved_at)`), the approval, the code route and `removal-started`. Tests: `removal-counsel-v12.test.ts` › CC-1 (two instances ±500 ms → the device's release table says `removal_allowed`; max with a later approval; the 60 s guard both ways with the log and the counter; the real database clock). ADR-0016 implementation decisions; arch §16.1 v1.2.5. |
| CC-2 | **Fixed** | `heartbeatRequest.protection {state, reason}` → `devices.protection_state`; `FamilyDeviceDTO.effective` (`on`, `waiting`, `off`, `unsupported`; `effectiveProtection`); the web line "Waiting for {device} to confirm protection…", the `unsupported` line, the Android parity line; `childProtectionLine` for OK-129 and the native apps. Tests: API › CC-2 (heartbeat, each effective value); contracts › CC-2; web `removal.test.ts` › CC-2; e2e `removal-protection.spec.ts` (waiting → protected after the device reports). Deviation: the code row and the Rules summary still follow the switch (CC-7 gates the code). |
| CC-3 | **Fixed** | `enrolFamilyDevice` (default + audit `removal_protection.default_applied`, system actor) in the enrolment route, the seed and the fixture; `issueRemovalSecret` no longer touches `removal_protection`. Pinned `on` in `infra/terraform/modules/app-stack/main.tf`, `.github/workflows/ci.yml` (api, batch1-exit, web-e2e), `tests/e2e/global-setup.ts`, `apps/api/.env.example` (already); logged at startup. Tests: API › CC-3 (a pre-051 device gets a secret and stays `off`, also on rotation; the enrolment's audit row). |
| CC-4 | **Fixed** | Rust `accepted_counters` and `RemovalCodeVerifier::verify` (±1 step at the 120-s edges, single use, lockout unchanged); TS `acceptedCodeCounters` / `showsNextCode`; the server shows the next code at ≤ 120 s left and keeps a shown step's row until step + 120 s + 10 min. Shared vectors `removal-code.v1.json` gain `edge_seconds`, `acceptance` (8) and `verify` (10), run by Rust (`removal_vectors.rs`), contracts and `apps/api` (`removal-code.test.ts`). ADR-0016 updated. Not done: the sheet's simplification (one code plus "If it says the code is wrong, use this one") is left to the OK-164 follow-up. |
| CC-5 | **Fixed** | `rd-agent-core/src/removal_guard.rs`: `RemovalGuard` (`open`, `on_envelope`, `state`, `verify_code`, `tick`), `GuardState` `"v": 1` in one atomic file (`FileGuardState`), `FamilyRulesStore::apply` takes a `TrustedNow` (callers updated). Scenario vectors `removal-scenarios.v1.json` (9 scenarios) run by `tests/removal_scenarios.rs`; four mutants (no persist before the code result, no persist on tick, `not_after` not on trusted time, no trusted time in the file) each fail it. Not done: the heartbeat's `clock_skew_s` and `applied_revision` alert (CC-11, OK-207/OK-151). |
| CC-6 | Next story | OK-163b (noted; a prerequisite for OK-221 and OK-511 events) |
| CC-7 | Next story | OK-111 (the server route), OK-220, OK-221, OK-511 (noted) |
| CC-8 | Next story | OK-163b, OK-207 (noted) |
| CC-9 | Next story | OK-163b (noted) |
| CC-10 | Next story | OK-164 follow-up, with the auth epic (noted) |
| CC-11 | Next story | OK-163b (counters), OK-151 and the E4 ops story (gauges and pages) (noted) |
| CC-12 | Next story | OK-220, OK-221, OK-511 (noted) |
| CC-13 | Next story | OK-511 (noted) |
| CC-14 – CC-16 | Consider | Unchanged; CC-15's monotonic source is for the native ports of `RemovalGuard` (noted under OK-511). |

The slice 2g UAT findings fixed with these: DEF-UAT-2G-01 (consent → revision bump), DEF-UAT-2G-02 (the toggle's 403, localised and about consent), DEF-UAT-2G-03 (Rules selected on Removal protection) and FLAKE-1 (sign-out); see `05-functional-tests.md` §4.1 and `06-uat-scripts.md` §4.2.
