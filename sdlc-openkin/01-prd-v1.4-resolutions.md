# PRD v1.4 review: decisions for each finding

The resolution decisions for every finding in [`01-prd-v1.4-review.md`](01-prd-v1.4-review.md), taken by the SDLC lead (Claude, fully autonomous mode). They are applied in PRD v1.4.1, ADR-0016 rev 1, ADR-0017 rev 1, architecture v1.2.1, stories v1.2.1 and `docs/design/design-system.md` rev 1. Questions that only the owner or counsel can answer are recorded as Q-19 and LQ-10, each with a default.

## Critical

**V14-1. Release happens only on a signed state, never on a bare 401.**
- Protection lifts only when the device verifies one of these signed documents:
  - **(a)** a signed `lifecycle.state = 'ended'` (child or device removed, aged out, approved removal);
  - **(b)** a new signed `lifecycle.state = 'released'`, issued on a **misuse suspension** (FR-9) and only that kind;
  - **(c)** a lapse (V14-2).
- A bare `401 device_revoked` keeps enforcement and protection as they are, per arch §6.6 and R2-10.
- **Incident containment** suspension (NFR-26, the global or `'*'` kind) never issues `released`: it stops sync only.
- The server issues `released` before it suspends a device for misuse, just as it issues `ended` before revoking.

**V14-2. Release gaps are closed.**
- **(1) Offline, or an abuser blocks the API.** Protection lapses with the rules. When the last verified document is past `not_after` (≤ 8 days, ADR-0008) plus a 7-day grace period, the device turns protection off locally. It keeps enforcing the last rules as FR-56 requires, shows the child "Openkin can now be removed: it hasn't reached your family's server for 15 days", and alerts when it is back online. The maximum time an abuser can keep protection on an offline device is therefore 15 days, and the device owner can always use the misuse form from another device.
- **(2) Consent revoked or rejected** (FR-79). *Amended while applying:* ADR-0004 deliberately keeps devices enforcing, so a chargeback doesn't free a child. The rules therefore continue, but with `removal_protection: 'off'`, so Openkin can be removed without a parent and nobody is trapped (for example after an enrolment with a fraudulent card).
- **(3) Turning 18 works on the device too.** The signed rules carry `protection_until` = the first day of the month of the 18th birthday. On that date the device lifts protection locally, even with no server. FR-16b's server path is kept.
- **(4) A parent-approved removal has an end state.** When the device starts an approved uninstall, it calls `POST /v1/device/removal-started` within the approval window. The server then marks the device `ended (removed_with_approval)` and closes its silence monitoring, so there is no false alert (V14-12). If the call can't reach the server, the next silence alert says "Leo's tablet stopped checking in after you allowed its removal" and is marked informational.

**V14-3. On desktop, the OS admin password alone is enough to remove Openkin.**
- An adult with the computer's admin password can always uninstall it, with no parent code. This preserves the RK-15 and arch S1 escape for the person who owns the computer.
- Protection holds against a **standard** account. A standard-account removal goes through the Openkin service (which holds the elevation) and needs a parent approval or code. The uninstall by an admin is reported (case (d), worded "Openkin was removed by an administrator of Maya's MacBook").
- The child surfaces state this honestly (V14-4).

## Major

**V14-4. Protection is not a safeguard, and its copy changes with the device's state.**
- FR-7 (SG) is narrowed to **visibility and release**: never hidden, the child is always told the truth about who can remove Openkin, and the V14-1 and V14-2 release rules. These are all testable on every platform.
- FR-7b (M) is the protection itself, which can be partial.
- The child line depends on the state:
  - **Standard account, protected:** "Only a parent can remove Openkin."
  - **Admin account:** "An adult with this computer's admin password can remove Openkin" (keep OK-129 AC4).
  - **Android without the guard:** "Your parent is told if Openkin is removed."
  - **iOS:** "Removing Openkin needs your parent's approval in Family Sharing."
- FR-1 and FR-2 carry the line by reference.

**V14-5. On Android, the guard reads no text by default.**
- Android protection in R2 is:
  - device admin, which must be deactivated before uninstall;
  - the `onDisableRequested` warning, "Only a parent should turn this off. Your parent will be told.";
  - an immediate alert for case (d) (`DeviceAdminReceiver.onDisabled` and the permission-state heartbeat);
  - the "Ask a parent" request flow.
- A guard that recognises Openkin's own Settings pages would need on-device matching of the Openkin label, which breaks FR-59, REC-6 and counsel R-7. It is **not** built until the owner and counsel decide. **Q-19** has the default "no text reading" and **LQ-10** covers the counsel review. The PRD says plainly that Android protection is a speed bump plus an alert, not a lock.

**V14-6. The remaining Android gaps are listed as residual risks**, all detected by FR-38 and FR-61:
- App info (Force stop and Uninstall after deactivation);
- turning off the notification and location permissions;
- battery optimisation;
- Developer options and adb;
- safe mode.

OK-511 gains the release test of §16.1 (signed `ended` and `released`, lapse, 18).

**V14-7. Device Owner is dropped.** It needs a factory reset and an EMM or side-loaded DPC, which is a non-goal, and it contradicts the ADR's own option 3. No `DISALLOW_*` restrictions are used.

**V14-8. Browser policy is scoped and its caveats are stated.**
- **Windows:** policies are written to the **child's** user policy hive (`HKU\<child SID>\Software\Policies\…`). Only an admin or the SYSTEM service can write there, and parents' accounts are not touched. Force-install covers store-hosted extensions only (the Chrome Web Store and Edge Add-ons), which FR-55 already requires. Guest mode (`BrowserGuestModeEnabled=false`) and adding profiles (`BrowserAddPersonEnabled=false`) are disabled.
- **macOS:** the configuration profile is **user-scoped** to the child's account. It is installed with the admin's approval at setup and is removable only with admin rights.
- **Safari** can't be configured without MDM, so it stays under FR-81 (closed as an unsupported browser) until FR-55c.
- The service-ACL claim is removed; default service rights already deny Stop to standard users.

**V14-9. iOS.**
- Release calls `AuthorizationCenter.shared.revokeAuthorization` on `ended`, `released`, a lapse and turning 18.
- Approval comes from "a parent or guardian in Family Sharing".
- On iOS the Can't remove screen is Apple's own prompt, plus an Openkin explanation with "Ask a parent" only. There is **no parent-code entry on iOS**.

**V14-10. The parent code is hardened.**
- **Lockout:** it uses a persisted failure counter and a **monotonic** lock (uptime plus the stored server time, with the highest timestamp ever seen), so a clock change can't clear it.
- **Step-up:** showing a code or approving a removal needs a fresh parent authentication within the last 5 minutes (password, passkey or MFA).
- **Secret storage:** the secret lives only in the SYSTEM or root store (Windows DPAPI LocalMachine with an ACL for SYSTEM only; a macOS System keychain item owned by root) or in the Android Keystore. It is never in a per-user keyring.
- **Window:** only the **current** 10-minute step is accepted. With under 2 minutes left in a step, the parent app shows the next step's code too.
- **What a code unlocks:** one 10-minute removal window on that device only, exactly like an approval.
- **Anti-replay:** approvals carry `issued_at`. The device rejects any approval or document older than the highest `issued_at` it has verified, and records the last accepted code counter.
- **V14-25:**
  - the code route returns the same code within a step (idempotent);
  - every view is audited with the actor;
  - the co-parent gets an "A removal code was viewed" notice.

**V14-11. Stale statements are fixed:**
- OK-129 AC4 is kept as the admin-account line (it is correct under V14-3);
- arch §6.6 line 716 is updated to the release states;
- arch §8.2 T1 is updated;
- README lines 27–28 and `docs/plan.md` lines 83–85 are updated;
- FR-1 and FR-2 reference the protection line;
- OK-149 AC6 now points to the HIG tokens;
- arch C1 and the brief summary describe the HIG look.

**V14-12.** Fixed by V14-2 (4).

**V14-13. Totals are corrected:**
- E2 is 115;
- §1 and §9 say 287 points;
- R1 Must and SG points are recomputed;
- §3.2 gains a 2g row and the sprint plan lists OK-162 to OK-164 (OK-162 and OK-163 in Batch 2, OK-164 in Batch 2b);
- traceability is regenerated after the E1 column is fixed for FR-7, FR-87 and FR-22.

**V14-14.** The canvas copies in `docs/design/screens/` were restyled in commit 3a417c8, which the review read mid-change. `apps/web` tokens and the email templates move to the HIG tokens in OK-162, which gains an AC for the email templates.

**V14-15. Contrast is fixed:**
- the tint ratio is corrected to 5.49:1 (and 4.92:1 on `bg.grouped`);
- dark-mode filled buttons use **ink text** on `#FF8A4C`;
- the low-time progress fill uses the tint plus the text label "Almost out", not the lamp;
- badge dots use the tint (`#B4460C`, 5.49:1). The lamp is decorative only, always next to a text label, and never the only signal.

**V14-16. NFR-21 and the HIG agree.**
- On phones, primary actions are bottom buttons, which the HIG allows and NFR-21 requires.
- The nav-bar confirm in sheets is optional and must never be the only way to confirm.
- At 1024 px and wider, the PWA uses a HIG sidebar (the iPadOS/macOS source list, 260 px), which the spec now defines.

**V14-17. A counsel gate is added.** **LQ-10**: counsel and the PIA sign off on removal protection (Québec consent from 14, REC-7, R-7) **before the E2 and E5 protection builds** (OK-220, OK-221, OK-511). The server side (OK-163) can be built first because it only stores state and issues signed documents.

## Minor
- **V14-18:** Android uses Material-standard switches, back navigation and dialogs inside the HIG layout and tokens, and Windows uses Fluent controls. This is stated in design-system.md §0.
- **V14-19:** production bundles a self-hosted, subset Inter, with no Google Fonts request.
- **V14-20:** covered in V14-15.
- **V14-21:** the status bar and home indicator are canvas-only and never appear in the PWA or native builds.
- **V14-22:** the FR-38 acceptance adds case (d). Repeats within 24 h are counted on the open alert, and the child's "your parent can see that you tried" stays true because the count is visible.
- **V14-23:** `removal` requests are exempt from the FR-28 toggle and the one-open limit. There is at most one open `removal` request per device.
- **V14-24:** the PRD status line quotes this verdict and the recheck.
- **V14-25:** covered in V14-10.

## New owner and counsel questions
- **Q-19:** Should the Android guard match Openkin's label on Settings screens (on device, never stored or sent) so that it can cover deactivation? **Default: no.** Android stays a speed bump plus an alert. This blocks nothing in E1.
- **LQ-10:** counsel and PIA sign-off on removal protection. It gates OK-220, OK-221 and OK-511.

## Owner decisions 2026-11-02 (after v1.4.2)

The owner, in conversation on 2026-11-02, after PRD v1.4.2: *"Android should have parity, parent can control the removal and only under age less 18 kids should be subjected to avoid lawyer part."* Applied in PRD v1.4.3, architecture v1.2.4, ADR-0016 rev 4, stories v1.2.4 and design-system.md rev 3. These supersede the Q-19 default and the LQ-10 gate recorded above under V14-5, V14-17 and "New owner and counsel questions"; that text is kept as history.

**Q-19 = yes: Android parity.**
- Android removal protection works like the computers': a child can't remove Openkin or turn off its device admin, accessibility service, usage access or VPN without a parent. The parent allows it with an in-app approval (10 minutes) or the one-time parent code typed on the device (FR-87).
- **Mechanism:** Openkin's device admin plus the accessibility guard of FR-59. The guard detects Settings or package-installer screens about **Openkin itself** by matching Openkin's own app label or package name in the accessibility nodes of those system screens (`com.android.settings`, `com.google.android.packageinstaller` / `com.android.packageinstaller`, and the OEM equivalents listed in the device lab), and covers them with the sheet "Only a parent can remove Openkin" (Ask a parent / Enter parent code).
- **A narrow, recorded exception** to FR-59, REC-6 and counsel R-7 ("no text extraction"): the only text compared is Openkin's own label or package, and only on those system screens; the comparison happens on the device; nothing read is stored, logged or sent; no other app's screen text is read; a code-review checklist item and a unit test with fake accessibility trees enforce it.
- **Release rules are unchanged** (signed `ended`/`released`, `removal_protection: 'off'`, the lapse, `protection_until` at 18). While protection is off, the guard stands down.
- **Residual paths stay as listed** (safe mode, factory reset, adb, Developer options), detected by silence and the permission heartbeat.
- **Device Owner stays dropped.**
- **RK-19 (Play policy) stays a risk:** a Play pre-review before the R2 build; if Play refuses, the fallback is the v1.4.2 design (device admin, its warning, an immediate alert).
- Q-19 is closed in the PRD's owner-questions table.

**Protection applies only to children under 18, and LQ-10 no longer gates.**
- Removal protection applies only to child profiles of a minor (FR-3 already refuses 18+). It lifts at `protection_until` (the first day of the month of the 18th birthday), which is built and monotonic.
- The owner accepts the legal risk: LQ-10 is no longer a gate on OK-220, OK-221 and OK-511, or on turning protection on.
- LQ-10 stays as a **non-blocking advisory**: counsel review of removal protection before launch in Québec, where teens 14+ have their own consent rights under Law 25; non-blocking by owner decision 2026-11-02. Play policy stays RK-19.
- `REMOVAL_PROTECTION_DEFAULT` now defaults to **`on`** for new devices (`apps/api/src/config.ts`, `apps/api/.env.example`). The database column default stays `'off'`; enrolment always writes the flag's value, so the column default is only a safe fallback.
