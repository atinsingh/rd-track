# ADR-0016: Removal protection — a child can't remove Openkin without a parent, and always knows it

- **Status:** accepted (2026-11-02). Supersedes the "no uninstall friction" clause of PRD FR-7 v1.3.1.
- **Date:** 2026-11-02
- **Deciders:** product owner (decision), engineering lead, trust-and-safety advisor

## Context
Up to PRD v1.3.1, FR-7 said "tamper means an alert, not a trap": Openkin added no uninstall friction and used no device-admin features. A removal only raised an alert. The research put "kids bypass or uninstall them" among the top complaints about competitors (R§4 #1), and on 2026-11-02 the owner decided that a child must not be able to disable or remove the app.

Openkin's other safeguards still stand:
- it is always visible (FR-1);
- the child sees what the parent sees (FR-2);
- there is an abuse path (FR-9);
- it is for minors only (FR-3).

Protection must not undo any of them. Above all, it must not help an abuser keep Openkin on an adult's device (RK-15, arch R2-10).

## Decision drivers
- A child on a standard account can't remove or switch off Openkin alone.
- The child can always see the protection, and can always ask a parent.
- The parent can always allow a removal, including when the device is offline.
- Protection lifts by itself when a device is ended, revoked or suspended.
- It must use only OS mechanisms that the app stores accept for a declared parental-control app. No exploits, and no hiding.
- Protection is never absolute, so detection (FR-38) stays.

## Options considered
1. **Keep alert-only (status quo).** It's simple and store-safe, but it fails the owner's requirement.
2. **Protection through OS mechanisms, visible, with parent override and automatic release.** Per platform:
   - Windows and macOS: a service or daemon plus an elevated uninstaller, and policy-forced browser extensions;
   - Android: device admin plus an accessibility guard (Device Owner when set up fresh);
   - iOS: Apple's Family Controls `.child` gate.
3. **MDM or Device Owner everywhere.** Strongest on paper, but it needs a factory reset on Android, consumer MDM on iOS (a PRD non-goal) and enterprise enrolment on desktop. That's too heavy for families, and Apple doesn't allow consumer MDM for this.

## Decision
Option 2.

**Per platform (PRD FR-7b):**
- **Windows:**
  - the `openkin` service runs as LocalSystem, and its service ACL denies Stop/Delete to the child's account;
  - service recovery restarts it;
  - the program files are writable only by admins;
  - the uninstaller needs elevation **and** a parent approval or code;
  - Chrome and Edge get the extension through HKLM `ExtensionInstallForcelist`, and InPrivate/Incognito is disabled by policy (FR-81).
- **macOS:**
  - a LaunchDaemon (root) watches the per-user agent, and the app bundle in `/Applications` is root-owned;
  - removal needs the admin password and a parent approval or code;
  - a configuration profile that the parent approves at setup force-installs the extension and turns off private windows.
- **Android:**
  - Openkin's device admin: Android won't uninstall an active device admin, so the guard's job is to stop the deactivation;
  - the accessibility service of FR-59 also recognises Openkin's own uninstall, device-admin, accessibility, usage-access and VPN settings screens, by package and window class only (it never reads text), and covers them with the "Only a parent can remove Openkin" sheet;
  - on a phone set up fresh, Device Owner provisioning (QR at setup) uses `setUninstallBlocked` and the `DISALLOW_*` restrictions instead.
- **iOS:** Family Controls `.child` authorization. Apple requires the Family Sharing organiser's approval to delete the app or revoke its Screen Time access. Openkin adds nothing and explains the gate to the child.

**Parent override (FR-87):**
- **(a) Approval in the parent app.** The signed rules carry `removal_allowed_until` (a timestamp ≤ 10 minutes ahead) for that device only.
- **(b) A one-time parent code typed on the device.** It's an 8-digit TOTP (RFC 6238, SHA-256, 10-minute step) derived from a per-device `removal_secret`:
  - the secret is created at enrolment, stored encrypted on the server and in the device's protected store (root or SYSTEM, Android Keystore);
  - a code is accepted once (the device keeps the last-used counter);
  - 5 wrong codes lock entry for 15 minutes.

  The parent app shows a fresh code on demand. The server never sends it anywhere else.

**Signed state:** `family-rules.v1` gains three fields:
- `removal_protection: 'on' | 'off'` (the parent can turn it off per device);
- `removal_allowed_until?: string`;
- `removal_secret_version: number`.

The contract stays at v1 because the fields are additive and optional, and verifiers ignore unknown fields. Old agents treat them as absent, which is the safe direction.

**Release:**
- the device stops protecting at once when it verifies `lifecycle.state = 'ended'`, gets `401 device_revoked`, or has its credential suspended (FR-9);
- the uninstaller then needs no code;
- this is the same contract as arch R2-10.

**Detection stays:**
- every blocked attempt sends a `removal_attempt` event, which becomes alert case (d) within 5 minutes;
- removal, reset and safe mode fall to the silence rule (case (a));
- on an OS admin account, the rules summary says protection can't hold (FR-82).

## Consequences
- **Positive:**
  - this closes the most common bypass;
  - parents get one clear control ("Removal protection: On") and one clear request flow ("Leo asked to remove Openkin");
  - the child sees the same facts.
- **Negative:**
  - extra store review risk on Android (RK-19);
  - more installer work on desktop (a service ACL, profiles, policies);
  - a parent who loses both their phone and the code can't remove Openkin until they sign in again (support runbook);
  - stronger protection raises the stakes of misuse against adults (RK-20). That is mitigated by visibility, release on revocation, and the misuse form without an account.
- **Follow-ups:**
  - stories OK-163/OK-164 (E1 API and screens), OK-220/OK-221 (desktop), OK-511 (Android), OK-807 (iOS copy);
  - extend the bypass bounty D-5 to removal;
  - a Play pre-review before the R2 build;
  - update the PIA (protection is a processing-free feature, but the attempt alert is new data: event type and time only).

## Links
PRD FR-1, FR-2, FR-7, FR-7b, FR-9, FR-14, FR-16b, FR-20, FR-38, FR-58, FR-59, FR-82, FR-87, RK-15, RK-19, RK-20, D-5; ADR-0003 (native child apps), ADR-0008 (signed rules delivery); architecture §6.6 (lifecycle), §6.7 (tamper) and §16 (v1.2 amendment).
