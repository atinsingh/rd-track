# ADR-0016: Removal protection — a child can't remove Openkin without a parent, and always knows it

- **Status:** accepted (2026-11-02); **rev 1** (2026-11-02, after `01-prd-v1.4-review.md`); **rev 2** (2026-11-02: consent revocation turns protection off without ending the rules, ADR-0004); **rev 3** (2026-11-02, PRD v1.4.2, after `01-prd-v1.4-recheck.md`: release row (e), step-up on the protection toggle, the effective-state child line, no iOS `revokeAuthorization` on a lapse, trusted time, `removal-started` for a code removal, the macOS profile to verify in the lab, `REMOVAL_PROTECTION_DEFAULT`); **rev 4** (2026-11-02, PRD v1.4.3, two owner decisions after v1.4.2: **Android parity** (PRD Q-19 closed, yes) through device admin plus the FR-59 accessibility guard, with a narrow, recorded exception to the no-text-extraction rule; **protection for minors only, LQ-10 non-gating** (the owner accepts the legal risk); `REMOVAL_PROTECTION_DEFAULT` defaults to `on`). Supersedes the "no uninstall friction" clause of PRD FR-7 v1.3.1. Rev 1 applies the decisions in `01-prd-v1.4-resolutions.md` (V14-1 – V14-12, V14-17, V14-22, V14-25): release only on signed states, a lapse and `protection_until`; the desktop admin-password escape; Android as a speed bump plus an alert; Device Owner dropped; browser-policy scoping; iOS `revokeAuthorization` and no iOS code; a hardened parent code; `removal-started`; the LQ-10 counsel gate.
- **Date:** 2026-11-02
- **Deciders:** product owner (decision), engineering lead, trust-and-safety advisor. Rev 1 made counsel and PIA sign-off (PRD LQ-10) a gate on the E2 and E5 protection builds; **rev 4 removes that gate by owner decision (2026-11-02)**: LQ-10 is a non-blocking advisory (counsel review before launch in Québec, where teens 14+ have their own consent rights under Law 25), and the PIA records the decision.

## Context
Up to PRD v1.3.1, FR-7 said "tamper means an alert, not a trap": Openkin added no uninstall friction and used no device-admin features. A removal only raised an alert. The research put "kids bypass or uninstall them" among the top complaints about competitors (R§4 #1), and on 2026-11-02 the owner decided that a child must not be able to disable or remove the app.

Openkin's other safeguards still stand:
- it is always visible (FR-1);
- the child sees what the parent sees (FR-2);
- there is an abuse path (FR-9);
- it is for minors only (FR-3).

Protection must not undo any of them. Above all, it must not help an abuser keep Openkin on an adult's device (RK-15, arch R2-10), and it must not remove the escape of an adult who owns the computer (RK-15, arch S1).

## Decision drivers
- A child on a standard account can't remove or switch off Openkin alone, where the OS allows it to hold.
- The child can always see the protection, is told the truth about who can remove Openkin on that device, and can always ask a parent.
- The parent can always allow a removal, including when a computer or Android device is offline.
- Protection lifts by itself only on things a child can't forge: a verified signed state, a long stated lapse, or the 18th-birthday date in the signed rules. Never on a bare 401 (arch §6.6, R2-10).
- An adult with the computer's admin password can always remove Openkin.
- It must use only OS mechanisms that the app stores accept for a declared parental-control app. No exploits, no hiding, and no reading of screen text, except the narrow, recorded exception of rev 4 (Openkin's own label or package, on the system Settings and package-installer screens, on the device).
- Protection applies only to child profiles of a minor (FR-3 refuses 18+) and lifts at `protection_until` (rev 4: the owner's "only under age less 18").
- Protection is never absolute, so detection (FR-38) stays.

## Options considered
1. **Keep alert-only (status quo).** It's simple and store-safe, but it fails the owner's requirement.
2. **Protection through OS mechanisms, visible, with parent override and automatic release.** Per platform:
   - Windows and macOS: a service or daemon that holds the elevation for standard-account removals, and policy-forced store extensions scoped to the child's account;
   - Android: device admin with its deactivation warning and an immediate alert (rev 1: a speed bump plus an alert, not a lock); **rev 4: device admin plus the accessibility removal guard, for parity with the computers**;
   - iOS: Apple's Family Controls `.child` gate.
3. **MDM or Device Owner everywhere.** Strongest on paper, but it needs a factory reset and an EMM-registered or side-loaded DPC on Android (side-loading is a PRD non-goal), consumer MDM on iOS (a PRD non-goal) and enterprise enrolment on desktop. That's too heavy for families, and Apple doesn't allow consumer MDM for this.

## Decision
Option 2. **PRD FR-7 (SG)** covers visibility and release; **FR-7b (M)** covers the mechanisms below, which can be partial (rev 1).

**Per platform (PRD FR-7b):**
- **Windows:**
  - the `openkin` service runs as LocalSystem and service recovery restarts it; standard users already lack the right to stop it by default, so no custom service ACL is claimed (rev 1);
  - the program files are writable only by admins;
  - a removal from a **standard** account goes through the Openkin service, which holds the elevation, and needs a parent approval or code;
  - **an OS administrator can always uninstall with the admin password alone, with no parent code** (rev 1). The removal is reported as alert case (d), "Openkin was removed by an administrator of <device>", and the uninstaller links to "Report misuse";
  - browser policy is written to the **child's** user policy hive (`HKU\<child SID>\Software\Policies\…`), which only an admin or the SYSTEM service can write; parents' and siblings' accounts are not touched (rev 1). It force-installs the store-hosted extension only (Chrome Web Store and Edge Add-ons, FR-55), sets `BrowserGuestModeEnabled=false` and `BrowserAddPersonEnabled=false`, and disables InPrivate/Incognito (FR-81).
- **macOS:**
  - a LaunchDaemon (root) watches the per-user agent, and the app bundle in `/Applications` is root-owned;
  - a standard-account removal through the daemon needs a parent approval or code; an admin can uninstall with the admin password alone, reported as above (rev 1);
  - a configuration profile **user-scoped to the child's account**, installed with the admin's approval at setup, force-installs the store-hosted extension and turns off private windows (rev 1). Whether a standard user can remove it is **to verify in the lab** (an OK-220 acceptance criterion; rev 3, RC14-8); if they can, the path's outcome is "alert only" (FR-38 (b)). Setup shows macOS's "managed" notice and explains it to the parent and the child;
  - Safari can't be configured without MDM, so it stays closed as an unsupported browser (FR-81) until FR-55c.
- **Android (rev 4: parity with the computers; PRD Q-19 closed by the owner, 2026-11-02; rev 1's "speed bump plus an alert" is superseded):**
  - a child can't remove Openkin or turn off its device admin, accessibility service, usage access or VPN without a parent. The parent allows it with an in-app approval (a 10-minute window) or the one-time parent code typed on the device (FR-87);
  - Openkin's device admin: Android won't uninstall an active device admin, so it must be deactivated first. `DeviceAdminReceiver.onDisableRequested` returns a warning, and `onDisabled` and the permission-state heartbeat raise alert case (d) at once; these stay as the backstop;
  - **the removal guard**, part of FR-59's accessibility service: it detects a Settings or package-installer screen **about Openkin itself** by matching Openkin's own app label or package name in the accessibility nodes of those system screens only: `com.android.settings`, `com.google.android.packageinstaller` / `com.android.packageinstaller`, and the OEM equivalents listed in the device lab (Pixel, Samsung, Xiaomi). It covers them (device-admin deactivation, App info with Force stop and Uninstall, the uninstall prompt, and Openkin's accessibility, usage access and VPN switches) with the sheet **"Only a parent can remove Openkin"**, with **Ask a parent** and **Enter parent code**; each covered attempt sends `removal_attempt` (case (d));
  - **the narrow, recorded exception to FR-59, REC-6 and counsel R-7 ("no text extraction").** Its limits are part of this decision:
    - the only text compared is Openkin's own label or package name, and only on those system screens;
    - the comparison happens on the device;
    - nothing read is stored, logged or sent;
    - no other app's screen text is read (on any other package, or about any other app, the guard does nothing);
    - a code-review checklist item ("no text other than Openkin's label or package is read") and a unit test with fake accessibility trees enforce it;
  - **release rules are unchanged** (the table below: signed `ended` or `released`, a signed `removal_protection: 'off'`, the lapse, `protection_until` at 18). While protection is off, or inside an open removal window, the guard stands down;
  - **no Device Owner mode and no `DISALLOW_*` restrictions** (rev 1; option 3 stays rejected);
  - residual paths stay as listed, detected by silence and the permission heartbeat (FR-38 (a), (b); FR-61): safe mode, a factory reset, adb, and Developer options;
  - **Play policy (RK-19)** stays a risk: a Play pre-review before the R2 build; if Play refuses the guard, the fallback is rev 1's design (device admin, its warning and an immediate alert) and the Android child line falls back to "Your parent is told if Openkin is removed."
- **iOS:** Family Controls `.child` authorization. Deleting the app or turning off its Screen Time access needs approval from **a parent or guardian in Family Sharing**. The Can't remove screen is Apple's own prompt, plus an Openkin explanation with **Ask a parent only: there is no parent-code entry on iOS** (rev 1). The app calls `AuthorizationCenter.shared.revokeAuthorization` (iOS 16+) **only** on release rows (a) `ended`, (b) `released` and (d) `protection_until` (the 18th birthday); a device lab test confirms it works under `.child`, and if it needs guardian approval PRD RK-20 says so. **Never on the lapse (c)** (rev 3, RC14-4): revoking withdraws Openkin's Screen Time authority, so the shields would go and enforcement would stop. Apple's gate needs a Family Sharing child account, which Apple ties to a minor, so the abuse risk the lapse addresses is lower there. On a lapse the iOS app keeps the gate and shows the child "Ask a parent in Family Sharing to approve removing Openkin". Row (e) doesn't revoke either, for the same reason.

**What the child is told (FR-7; rev 3, RC14-3, RC14-6).** The line comes from the facts DTO and from the device's **effective** protection state, not from the platform and account type alone. Each device reports `protection: {state: 'on' | 'off' | 'unsupported', reason}` in its heartbeat; the server combines it with the signed `removal_protection`. An "only a parent" line is shown **only** when the state is `on`:
- a computer's standard account, state `on`: "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it.";
- an Android child, state `on` (rev 4): "Only a parent can remove Openkin.";
- an iOS child, state `on`: "Removing Openkin needs your parent's approval in Family Sharing." (after a lapse, or with protection off: "Ask a parent in Family Sharing to approve removing Openkin");
- every other case (protection off, consent revoked, a lapse, a build not yet installed or unsupported): "Your parent is told if Openkin is removed.";
- on an OS admin account, that line is followed by "An adult with this computer's admin password can remove Openkin."

**Parent override (FR-87):**
- **(a) Approval in the parent app.** The signed rules carry `removal_allowed_until` (≤ 10 minutes ahead) for that device only, with the approval's `issued_at`.
- **(b) A one-time parent code typed on the device** (desktop and Android). It's an 8-digit TOTP (RFC 6238, HMAC-SHA-256, 10-minute step) derived from a per-device `removal_secret`. Rev 1 hardening:
  - **only the current step is accepted**; with under 2 minutes left in a step, the parent app also shows the next step's code; (**v1.2 counsel, CC-4:** also the previous step in the first 120 s of a step and the next step in the last 120 s, see the implementation decisions below);
  - a code is accepted once (the device records the last accepted counter);
  - **lockout:** 5 wrong codes lock entry for 15 minutes, using a persisted failure counter and a **monotonic** lock (uptime plus the stored server time, keeping the highest timestamp ever seen), so a clock change or a reboot can't clear it;
  - **secret storage:** the secret is created at enrolment, stored encrypted on the server, and on the device only in the SYSTEM or root store (Windows DPAPI LocalMachine with an ACL for SYSTEM only; a macOS System keychain item owned by root) or in the Android Keystore; never in a per-user keyring. On desktop, enrolment for the secret runs in the service or daemon, not in the user-session app.
- **Both (rev 1):**
  - showing a code, approving a removal, or changing a device's removal protection (`PUT /v1/family/devices/:id/removal-protection`; rev 3, RC14-2) needs **step-up**: a fresh parent authentication within the last 5 minutes (password, passkey or MFA); otherwise 403 `step_up_required`. A protection change is audited and the co-parent is notified ("Removal protection was turned off on Leo's tablet");
  - each unlocks **one 10-minute removal window on that device only**;
  - **anti-replay:** the device rejects any approval or signed document older than the highest `issued_at` it has verified;
  - the code route returns the same code within a step (idempotent); every view is audited with the actor, and the co-parent gets "A removal code was viewed".

  The server never sends a code anywhere but the parent app.

**End state of an approved removal (rev 1).** When the device starts an approved uninstall, it calls `POST /v1/device/removal-started` within the approval window. The server marks the device `ended (removed_with_approval)` (the FR-20 path: revoke, retention) and closes its silence monitoring, so no false alert follows. If the call can't reach the server, the next silence alert says "<device> stopped checking in after you allowed its removal" and is marked informational. **A removal unlocked by a parent code** (rev 3, RC14-7) calls `removal-started {via: 'code', counter}`; the server verifies that the counter is an unused TOTP step of that device's secret and ends the device the same way. The server answers 409 only when there is neither an open approval nor a valid counter.

**Signed state:** `family-rules.v1` gains these fields:
- `removal_protection: 'on' | 'off'` (the parent can turn it off per device; set `'off'` by the server while consent is revoked or rejected, rev 2). A new device's value comes from the server flag `REMOVAL_PROTECTION_DEFAULT` (rev 3, RC14-9), which **defaults to `on`** (rev 4, owner decision 2026-11-02); enrolment always writes the flag's value, and the database column default `'off'` is only a safe fallback;
- `removal_allowed_until?: string`;
- `removal_secret_version: number`;
- `protection_until: string` (rev 1): the first day of the month of the child's 18th birthday;
- the lifecycle gains the state `released` (rev 1).

The contract stays at v1 because the fields are additive and optional, and verifiers ignore unknown fields. Old agents treat them as absent, which is the safe direction.

**Release (rev 1; row (e) and trusted time in rev 3).** Protection lifts **only** when the device verifies one of these (rows (a)–(d) need no parent step and no code):

| # | Trigger | Issued when | Device behaviour |
|---|---|---|---|
| (a) | Signed `lifecycle.state = 'ended'` | Child or device removed (FR-14, FR-20); aged out (FR-16b); approved removal (`removal-started`, FR-87) | Protection off at once, stops enforcing (arch §6.6), uninstall needs no code |
| (b) | Signed `lifecycle.state = 'released'` | **Only** on a misuse suspension (FR-9), issued before the suspension, as `ended` is issued before revocation | Protection off at once |
| (c) | Lapse | No server: the last verified document is past `not_after` (≤ 8 days, ADR-0008) plus a 7-day grace, so at most 15 days | Protection off locally; keeps enforcing the last rules (FR-56); shows "Openkin can now be removed: it hasn't reached your family's server for 15 days"; alerts when back online |
| (d) | `protection_until` reached | Carried in every signed rules document | Protection off locally on that date, even offline; FR-16b's server path still ends the profile |
| (e) | Signed `removal_protection: 'off'` (rev 3, RC14-1) | The parent's toggle (FR-87, with step-up); or set by the server while consent is `revoked` or `rejected` (ADR-0004, rev 2), when the server also refuses a toggle back to `'on'` | Protection off; **the rules keep enforcing**. On iOS no `revokeAuthorization`: Apple's gate stays |

**Consent revoked or rejected (rev 2).** ADR-0004 keeps devices enforcing after a revocation, so a chargeback doesn't free a child. Protection, however, lifts: the signed rules carry `removal_protection: 'off'`. Anyone can then remove Openkin, which covers an enrolment made with a fraudulent card. This is release row (e) (rev 3), and the server keeps `'off'` while consent stays revoked or rejected (ADR-0004 amendment, 2026-11-02).

**Never a release:**
- a bare `401 device_revoked` or a network failure: enforcement and protection stay as they are (arch §6.6, R2-10), because a child with a local proxy could forge them;
- incident containment (NFR-26, the global or `'*'` suspension): it issues a signed `paused` and stops sync only; it never issues `released`.

**Trusted time (rev 3, RC14-5).** Rows (c) and (d) are evaluated on trusted time, never on the wall clock: the highest verified `issued_at`, plus the monotonic uptime elapsed since that document was seen. The value is persisted, never decreases, and doesn't advance while the device is off. Moving the wall clock forward has no effect; a device that is often off lapses later than 15 calendar days (accepted, PRD RK-20).

**Implementation decisions (v1.2 code review, 2026-11-02; `04-code-review1-v1.2.md`, `04-code-review2-v1.2.md`).**
- Row (d) is final on the device: once trusted time reaches the earliest `protection_until` it has verified, a latch is persisted and no later document protects the device again. On the server `protection_until` is set when the child is created and only ever moves earlier (CR2v-1, RK-20).
- `protection_until` is compared at 00:00 UTC of that date, not in the child's timezone: west of UTC protection lifts a few hours before local midnight, which favours the young adult (CR2v-13, accepted).
- Row (c) lapses **at** `not_after` + 7 days, inclusive (CR1v-14).
- The parent code's TOTP step is that of `max(trusted time, wall clock)`: trusted time stands still while a device sleeps, so it alone would refuse the parent's current code after a night offline. The single use and the 5-try lockout stay on trusted time (CR1v-3, CR2v-2).
- An approval's window is bounded by the approval's own `issued_at` (`removal_allowed_issued_at`), never by a later document's (CR1v-5).
- An `ended`, `released` or `paused` device receives a lifecycle-only signed document: no rules, lists or budgets (CR2v-3, CR2v-6).
- During incident containment (`paused`) a parent can neither approve a removal nor show a code: containment is global and short, and the misuse path (FR-9) stays open. Accepted as is (CR2v-5).

**Implementation decisions (v1.2 code counsel, 2026-11-02; `04-code-counsel-v1.2.md` CC-1 – CC-5).**
- **CC-1, one signing clock:** `approved_at`, `removal_allowed_until` and `issued_at` come from the database clock in the signing transaction, `issued_at = max(db_now, approved_at)`; the signer refuses (503 `signer_clock_skew`, an error log and a counter) when its own clock is more than 60 s off the database's.
- **CC-2, the effective state:** the device reports `protection {state, reason}` in its heartbeat; the parent's list adds `effective` (`on`, `waiting`, `off`, `unsupported`), and "Protected" (parent) or "Only a parent…" (child) appears only for `on`.
- **CC-3, the default:** `REMOVAL_PROTECTION_DEFAULT` applies at enrolment only, with an audit row `removal_protection.default_applied`; a secret issued to an existing device never changes its protection; the variable is pinned to `on` in every deploy config.
- **CC-4, the code window:** the device accepts step N, N − 1 in the first 120 s of N and N + 1 in the last 120 s of N; single use (above the highest accepted counter) and the 5-try lockout are unchanged; the server shows and accepts the same window (shared vectors).
- **CC-5, one façade:** `RemovalGuard` (`rd-agent-core`) owns the call order (verify → trusted time → latch → state), verifies `not_after` on trusted time only, persists trusted time on `tick()`, stores a wrong code before returning, and keeps one atomic, versioned state file; every client runs `removal-scenarios.v1.json`.

On iOS, rows (a), (b) and (d) also call `revokeAuthorization`; rows (c) and (e) don't (rev 3, RC14-4). Each client has a lab test for each row, and a contract test asserts that a bare 401 leaves protection on; verifier fixtures assert that a wall clock moved forward 16 days, or past the 18th birthday, with no new document, releases nothing.

**Detection stays:**
- every blocked attempt (including one covered by the Android guard, rev 4), Android device-admin deactivation and admin uninstall sends a `removal_attempt` event, which becomes alert case (d) within 5 minutes; repeats within 24 hours are counted on the open alert (FR-38, rev 1), so "your parent can see that you tried" stays true;
- removal, reset and safe mode fall to the silence rule (case (a));
- on an OS admin account, the rules summary says protection can't hold (FR-82).

## Consequences
- **Positive:**
  - this closes the most common bypass on a standard-account computer and, with the guard (rev 4), on Android, and makes it visible everywhere else;
  - parents get one clear control ("Removal protection: On") and one clear request flow ("Leo asked to remove Openkin");
  - the child sees the same facts, and the line never claims more than the device holds;
  - an abuser can't keep protection on for more than 15 days without the server, and the adult who owns a computer can always remove it.
- **Negative:**
  - Android protection is never absolute (safe mode, factory reset, adb, Developer options), and the guard depends on OEM Settings layouts, so the lab's OEM list must be maintained (rev 4);
  - the guard is a narrow exception to the no-text-extraction rule (FR-59, REC-6, counsel R-7); its limits must hold in code review and in the fake-tree test (rev 4);
  - extra store review risk on Android, now larger with the guard (RK-19); the fallback if Play refuses is rev 1's design;
  - the owner accepts the legal risk of protection without counsel's sign-off (LQ-10 advisory, rev 4), notably for teens 14+ in Québec;
  - more installer work on desktop (per-user policy hives, user-scoped profiles, the service-held elevation);
  - step-up adds a sign-in when a parent approves a removal, shows a code or changes protection;
  - a parent who loses both their phone and the code can't remove Openkin on a standard account until they sign in again (support runbook), or until an admin uninstalls it;
  - stronger protection raises the stakes of misuse against adults (RK-20). That is mitigated by visibility, the release rules, the admin escape and the misuse form without an account.
- **Follow-ups:**
  - stories OK-163a, OK-163b and OK-164 (E1 API and screens; OK-163 was split in rev 3: OK-163a in Batch 2, OK-163b in Batch 2b), OK-220/OK-221 (desktop), OK-511 (Android), OK-807 (iOS);
  - rev 4: no legal gate on OK-220, OK-221 or OK-511, and `REMOVAL_PROTECTION_DEFAULT` defaults to `on`; counsel's LQ-10 review is a non-blocking advisory before launch in Québec;
  - rev 4: Q-19 answered yes by the owner; OK-511 builds the guard with its code-review item and fake-tree unit test, after the Play pre-review;
  - extend the bypass bounty D-5 to removal;
  - a Play pre-review before the R2 build;
  - an OEM lab matrix (Pixel, Samsung, Xiaomi) for the Android guard (the system packages and screens it covers), the device-admin warning and the alert;
  - update the PIA (the attempt alert is new data: event type and time only).

## Links
PRD FR-1, FR-2, FR-7, FR-7b, FR-9, FR-14, FR-16b, FR-20, FR-28, FR-34, FR-38, FR-55, FR-58, FR-59, FR-61, FR-79, FR-81, FR-82, FR-87, RK-15, RK-19, RK-20, Q-19, LQ-10, D-5; ADR-0003 (native child apps), ADR-0008 (signed rules delivery); architecture §6.6 (lifecycle), §6.7 (tamper) and §16 (v1.2 amendment, v1.2.1 release table, v1.2.2 row (e) and trusted time); ADR-0004 (consent); `01-prd-v1.4-review.md`, `01-prd-v1.4-resolutions.md`, `01-prd-v1.4-recheck.md`.
