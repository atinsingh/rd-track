# Native functional tests (plan and skeletons)

Playwright (`tests/e2e`) covers the parent web app on desktop and on **mobile web** (iPhone 14 and
Pixel 7 emulation). It does not drive native apps. The child apps need their own tools:

| App | Status in the plan | Tool | Runs where |
|---|---|---|---|
| Child computer app (Tauri, `agent/crates/rd-agent-desktop`) | E2 (R1) | Playwright against the popover UI with a **stubbed Tauri bridge**; `cargo test` for the Rust side; `scripts/e2e-agent.sh` for agent ↔ API | CI (Linux), headless |
| Android child app | E5 (R2) | **Espresso** (in-app UI) + **Appium** or **Mobilewright** (cross-app: system permission screens, the overlay over another app) | CI on an Android emulator (API 34, x86_64) |
| iOS child app | E8 (R3) | **XCUITest** | Simulator for the UI; **a real device** for Family Controls (see below) |

None of these apps has screens in Batch 1 or 2, so the skeletons below are not wired into CI yet.
**Batch 2 (slice 1) did ship the computer agent's family side headless:** the CLI (`rd-agent login`,
`run`, `ask`, `status`) and a minimal tray menu. Their journeys are already tested end to end on
Linux; §1.1 says how, what is still manual (the tray, Windows and macOS) and the nightly
Windows/macOS run that OK-126b adds (§5).
Removal protection on each of them (slice 2g: OK-220, OK-221, OK-511, OK-807) has its own plan in §4.
Each names the stories it will prove. The rules every native test follows are the web suite's:
select by accessibility label or role, never by view id or class; one seeded family (the Morenos);
EN and FR.

---

## 1. Child computer app (Tauri): the stubbed-bridge approach

The popover UI (`agent/crates/rd-agent-desktop/ui/public`) is plain DOM and talks to Rust only
through `window.__TAURI__.core.invoke` (allow-listed commands) and the `view` event. Tests serve
`ui/public` as static files, install a fake `__TAURI__` before the page loads, and assert on what
the child sees. Rust behaviour stays covered by `cargo test` (`rd-agent-core`) and the real
agent ↔ API path by `scripts/e2e-agent.sh`.

```ts
// tests/native/desktop/popover.spec.ts (skeleton; add a `desktop-popover` project with a
// webServer serving agent/crates/rd-agent-desktop/ui/public)
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const listeners: Record<string, ((e: { payload: unknown }) => void)[]> = {};
    const calls: { cmd: string; args?: unknown }[] = [];
    // The view the Rust side would send: what the child's parent sees (FR-10, "What my parent can see").
    const view = { tray: 'idle', banners: [], family: { child: 'Maya', left_minutes: 25, budget_minutes: 120 } };
    (window as any).__calls = calls;
    (window as any).__emit = (event: string, payload: unknown) => listeners[event]?.forEach((f) => f({ payload }));
    (window as any).__TAURI__ = {
      core: { invoke: async (cmd: string, args?: unknown) => { calls.push({ cmd, args }); return view; } },
      event: { listen: async (event: string, cb: any) => { (listeners[event] ??= []).push(cb); return () => {}; } },
    };
  });
});

test.fixme('E2 time-up: the child sees why, and can ask for more time (OK-125)', async ({ page }) => {
  await page.goto('/index.html');
  await page.evaluate(() => (window as any).__emit('view', { tray: 'locked', reason: 'budget' /* … */ }));
  await expect(page.getByRole('heading', { name: 'Time’s up for today' })).toBeVisible();
  await page.getByRole('button', { name: 'Ask for more time' }).click();
  expect(await page.evaluate(() => (window as any).__calls.map((c: any) => c.cmd))).toContain('ask_more_time');
});
```

Not covered by this approach (manual or OS-level, E2): the lock screen over other apps, the
tray icon being present (principle 1, "always visible"), and installer and uninstall flows.
Those go in the UAT scripts (Phase 6) per OS.

### 1.1 The agent's family journeys today: the CLI and the tray (Batch 2, slice 1)

Batch 2 built the family half of the Rust agent with no child UI (that is E2: OK-202, OK-203):
link and enrol with a device key (OK-157), the signed sync loop and heartbeat (OK-115b, OK-156),
the minimal `usage.v1` producer (OK-117) and asking for more time (OK-125). Each CLI journey is
covered at three levels; the tray only by unit tests and UAT.

| Journey (story, AC) | Command (CLI) or tray item | Rust unit / integration | Real API, headless (Linux CI) | Manual (UAT) |
|---|---|---|---|---|
| Link: a code and the approve page (OK-157 AC1) | `rd-agent login --server <api>`: prints "Your browser will show the code ABCD-EFGH — check they match, then confirm." and the `/connect` URL, then polls | `setup.rs` (fingerprint sent), `machine_id.rs` (per OS, stubbed source) | `scripts/e2e-agent.sh` family phase (approval through the API); `slice1-exit.spec.ts` step 1–2 (approval on `/connect` in Chromium) | UAT-21 steps 1–4 |
| Enrol with its own key, pinned key set (OK-157 AC2, AC4; OK-111) | `login` finishes with "Connected device …"; `status --json` → `enrolled: true`; `secrets/device_key` `0600` (Linux file store) | `setup.rs`, `device_key.rs` (node:crypto vectors), `api.rs` (`x-ok-sig` on every call) | both (key file mode, the device row keyed and Maya's) | UAT-21 step 4 |
| Expired and refused codes (OK-157 AC3) | `login` prints "This code expired. Start again on this computer." / "Your parent refused this computer. Nothing was connected." (FR for a fr-CA child) | `setup.rs`, `i18n.rs` | — | UAT-21 steps 6–7 |
| Sync, heartbeat, a rule applied ≤ 60 s (OK-115b AC1–AC6, OK-156, OK-126 AC1) | `rd-agent run --simulate [--foreground-app <id>]` (Linux needs `--simulate`; Windows and macOS read the real foreground app); `status` | `family_agent/tests.rs` (fake clock, scripted server), `tests/family_sync.rs` (real HTTP stub that checks every signature) | `e2e-agent.sh` (revision 0 → 1 in ~250 ms); `slice1-exit.spec.ts` step 4 (save on the Rules screen → agent and heartbeat) | UAT-27 |
| A tampered cached document is refused (OK-115a, OK-115b) | edit `family-rules.json`, restart `run` | `family_rules.rs`, `removal_guard` restore | Batch 1 exit (Rust verifier) | UAT-27 step 3 |
| Usage (OK-117) | `run` counts whole minutes of the foreground app and uploads every 5 min and on stop | `family_usage/tests.rs` | `e2e-agent.sh` (0 rejected); `slice1-exit.spec.ts` step 7 (Today's time left moves) | UAT-27 step 4 |
| Ask for more time, see the answer (OK-125 AC1, AC2, AC4–AC6) | `rd-agent ask --minutes 15\|30\|60 [--note …] [--json]` (exit 0 sent or queued, 2 refused, 3 revoked); `status` prints "Today: 120 min + 15 min bonus = 135 min" and "Requests: Your parent said yes: +15 min · +15 min from Ana" | `family_requests/tests.rs`, `family_agent/tests.rs`, `tests/family_sync.rs` | `e2e-agent.sh` step 5 (answer through the API); `slice1-exit.spec.ts` steps 5–6 (answer on the Requests screen) | UAT-24, UAT-25 |
| Ask offline: queued, sent once on reconnect (OK-125 AC3; D2 `client_request_id`, D3 `local_date`) | `ask` while the API is unreachable → `queued` "You're offline. Your rules still apply. Your request will be sent when you're back online." | `family_requests/tests.rs` (queue, 7-day drop, backoff, stale day), `tests/family_sync.rs` | — (not in the headless runs) | UAT-39 |
| Protection reported truthfully (CCb-1) | `status` → `protection unsupported (policy on)` | `ccb1_*` in `family_agent` | `e2e-agent.sh` (`db_protection=unsupported`); `slice1-exit.spec.ts` step 4 (the Protection row) | UAT-40 |
| **Tray**: "Ask for 15 / 30 / 60 more minutes", the answer as the tooltip (OK-125 AC1, minimal) | `rd-agent-desktop` menu on a family device | compiles and passes clippy; not run under a display | — | **Manual on Windows and macOS** (add to UAT-24 when a tester has a desktop build); the AskMore popover with a note is E2 (OK-202) |

How to run the headless journeys:

```bash
cargo build -p rd-agent                                         # agent/target/debug/rd-agent
PGPASSWORD=rd E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_e2e_agent E2E_PORT=4451 ./scripts/e2e-agent.sh
E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_slice1 E2E_API_PORT=4441 E2E_WEB_PORT=3441 pnpm e2e:slice1
# By hand against your own API (UAT §2.0): one data directory per simulated computer
A=$(mktemp -d); rd-agent login --server http://127.0.0.1:4441 --data-dir $A
rd-agent run --simulate --foreground-app com.mojang.minecraft --data-dir $A    # leave running
rd-agent ask --minutes 15 --note "Finishing my build" --json --data-dir $A
rd-agent status --data-dir $A
```

**Limits of the Linux runs.** One machine has one machine id, so every simulated computer on it has
the same install fingerprint: a second `login` from the same machine, approved for another child,
is refused 409 `device_bound` (OK-110a, by design). To connect a second child's computer, use a
second machine or VM. The Linux runs use the `0600` file credential store; the OS keychain path
(Keychain, Credential Manager; the `keychain` feature, which the tray build turns on) is run by
nothing yet: that is OK-126b (§5).


---

## 2. Android child app (E5)

### Espresso: in-app screens

```kotlin
// android/app/src/androidTest/java/app/openkin/child/PermissionsScreenTest.kt
@RunWith(AndroidJUnit4::class)
class PermissionsScreenTest {
  @get:Rule val rule = ActivityScenarioRule(SetupActivity::class.java)

  @Test fun listsEveryPermissionWithWhyInPlainWords() {
    // PRD principle 1: always visible; the child sees what each permission is for.
    onView(withText(R.string.perm_usage_access_title)).check(matches(isDisplayed()))
    onView(withText(R.string.perm_notifications_title)).check(matches(isDisplayed()))
    onView(withContentDescription(R.string.perm_usage_access_grant)).perform(click())
    intended(hasAction(Settings.ACTION_USAGE_ACCESS_SETTINGS))
  }

  @Test fun persistentNotificationIsShownOnceEnrolled() { /* FR no-stealth: the ongoing notification exists */ }
}
```

### Appium or Mobilewright: across apps and system UI

The permissions grant (Usage access, Accessibility, Display over other apps) and the time-up
overlay over another app are outside the app's own process, so Espresso can't drive them.

```ts
// tests/native/android/time-up.spec.ts (Appium + WebdriverIO; Mobilewright reads the same way)
describe('time-up overlay (E5)', () => {
  it('grants Usage access from the permissions screen', async () => {
    await $('~Allow usage access').click();                       // accessibility id
    await $('android=new UiSelector().text("Openkin")').click();  // system Settings list
    await $('android=new UiSelector().className("android.widget.Switch")').click();
    await driver.back();
    await expect($('~Usage access: on')).toBeDisplayed();
  });

  it('shows the time-up overlay over another app, with Ask for more time', async () => {
    // Seed: Maya's budget used up (API fixture), then open a non-allowed app.
    await driver.activateApp('com.android.chrome');
    await expect($('~Time’s up for today')).toBeDisplayed();
    await $('~Ask for more time').click();
    await expect($('~Asked. Your parent will see it.')).toBeDisplayed();
  });

  it('calls still work during time-up (PRD: calls are never blocked)', async () => { /* open dialer */ });
});
```

CI: `reactivecircus/android-emulator-runner` (API 34, `google_apis`), Appium 2 with the
UiAutomator2 driver; run Espresso with `./gradlew connectedCheck` in the same job.

---

## 3. iOS child app (E8): XCUITest

Apple's Screen Time APIs (`FamilyControls`, `ManagedSettings`, `DeviceActivity`) do not work in
the Simulator, and the authorization prompt is system UI. Plan:

- **Simulator, in CI:** everything that does not touch Family Controls (onboarding, "What my parent
  can see", EN/FR, Dynamic Type, VoiceOver labels) with XCUITest, the authorization center
  replaced by a protocol and a fake.
- **Real device, manual or a device farm:** the authorization flow and shields. Needs the Family
  Controls (Distribution) entitlement on the provisioning profile; request it early (README).

```swift
// ios/OpenkinChildUITests/FamilyControlsAuthorizationTests.swift
final class FamilyControlsAuthorizationTests: XCTestCase {
  func testParentApprovesFamilyControlsOnDevice() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] != nil,
                  "Family Controls needs a real device")
    let app = XCUIApplication()
    app.launchArguments = ["-uitest-seed", "morenos-maya"]
    app.launch()
    app.buttons["Turn on Screen Time for Openkin"].tap()

    // The system sheet belongs to Springboard, not the app.
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let allow = springboard.buttons["Continue"]
    XCTAssertTrue(allow.waitForExistence(timeout: 10))
    allow.tap()
    // The parent authenticates with their Apple ID on the child's device (manual on a farm).

    XCTAssertTrue(app.staticTexts["Openkin can now apply your family’s rules"].waitForExistence(timeout: 30))
  }

  func testWhatMyParentCanSeeIsTheHomeScreen() throws { /* principle 2; runs on the Simulator */ }
}
```

Manual steps for the device run (Phase 6 UAT): a supervised test device signed in to a child
Apple ID in a Family Sharing group; install the TestFlight build; run the scheme
`OpenkinChildUITests` on the device; record the result in the UAT sign-off table.

---

## 4. Removal protection on the native clients (OK-220, OK-221, OK-511, OK-807)

Slice 2g built the server side (OK-163a) and the parent's screens (OK-164); the device side is
**not built yet**. These are the tests each native story must ship with (PRD FR-7, FR-7b, FR-87;
ADR-0016 rev 4; stories v1.2.4 backlog rows). Two rules apply to all of them:

- **One release table, one code algorithm.** Every client reads the shared vectors in
  `agent/crates/rd-agent-core/tests/fixtures/removal-protection.v1.json` (21 release cases: `ended`,
  `released`, `paused`, row (e) `removal_protection: 'off'`, the lapse at `not_after` + 7 days,
  `protection_until`, the approval window bounded by `removal_allowed_issued_at`) and
  `removal-code.v1.json` (TOTP, HMAC-SHA-256, 8 digits, 600-s step, plus RFC 6238 appendix B). The
  Rust core already passes them (`tests/removal_vectors.rs`); the Kotlin and Swift ports add a test
  that loads the same files, so a changed vector fails every platform at once (OK-118).
- **A bare 401 never releases.** Each platform has a test that answers `401 device_revoked` (and a
  network failure, and a proxy returning an unsigned body) and asserts that protection stays on.

| Story | Platform | Unit / CI | Lab (real devices or VMs, recorded in UAT-38) | Status |
|---|---|---|---|---|
| OK-220 | Windows, macOS | Rust service and daemon tests; release tests; policy writer tests | Windows 11 standard + admin accounts; macOS 14/15 standard + admin; user-scoped profile removal | Pending build (E2) |
| OK-221 | Windows, macOS (tray UI) | Code entry, lockout, anti-replay; the protection line from the effective state | Same VMs | Pending build (E2) |
| OK-511 | Android | Fake accessibility-tree guard tests (JVM); release tests; code entry | OEM lab: Pixel, Samsung, Xiaomi | Pending build (E5); **RK-19 Play pre-review first** |
| OK-807 | iOS | The `revokeAuthorization` decision as a pure function with a fake `AuthorizationCenter` | Real device, child account in Family Sharing | Pending build (E8) |

### 4.1 Windows: the service and the browser policy (OK-220, OK-221)

**Unit and integration (CI, `windows-latest`):**

- **Service:** the installer registers a LocalSystem service with recovery actions (restart on 1st,
  2nd and later failures); the test reads the configuration back with `QueryServiceConfig2` and
  asserts **no custom service ACL** (FR-7b: Openkin adds no ACL claim). A standard-user test account
  calling `ControlService(SERVICE_CONTROL_STOP)` gets `ERROR_ACCESS_DENIED`.
- **Removal through the service:** a standard-account uninstall request with no approval → refused
  and one `removal_attempt {kind:'uninstall'}` event; with a verified document carrying
  `removal_allowed_until` in the future → allowed, and `POST /v1/device/removal-started
  {via:'approval'}` is sent before the files go; with a parent code → `{via:'code', counter, code}`.
- **Admin escape:** an elevated (admin) uninstall with no code succeeds, sends
  `removal_attempt {kind:'admin_uninstall'}` when it can, and shows the "Report misuse" link (FR-9).
  This is a test that the protection does **not** hold, and it must never be "fixed".
- **Secret storage:** the removal secret is DPAPI `LocalMachine` with an ACL for SYSTEM only; the
  test opens it as the child's account and expects `ERROR_ACCESS_DENIED`; it is never in
  `HKCU` or a user's credential vault.
- **Browser policy:** the writer is given a child SID and writes under
  `HKU\<child SID>\Software\Policies\Google\Chrome` and `…\Microsoft\Edge` only:
  `ExtensionInstallForcelist` (store-hosted IDs only, the Chrome Web Store and Edge Add-ons update
  URLs), `BrowserGuestModeEnabled=0`, `BrowserAddPersonEnabled=0`, `IncognitoModeAvailability=1`
  (`InPrivateModeAvailability=1`). The test asserts that **no key is written under `HKLM`** or under
  a parent's hive, and that a side-loaded (non-store) extension ID is refused.
- **Release tests** (from the shared vectors, run against the service's state machine): signed
  `ended` and `released` lift protection; a signed `removal_protection:'off'` lifts it while the
  rules keep enforcing; the lapse lifts it at `not_after` + 7 days and `protection_until` lifts it,
  both on **trusted time**; moving the Windows clock forward 16 days, or past the 18th birthday,
  with no new document releases nothing; a bare 401 keeps it on.
- **Code entry (OK-221):** current step only, single use, 5 wrong → a 15-minute lock that survives a
  clock change and a reboot (persisted counter, monotonic lock); a code shown before a document with
  a higher `issued_at` is refused (anti-replay).

**Lab (manual, recorded in UAT-38):** a Windows 11 VM with one admin and one standard child
account: stop the service from Task Manager and `sc stop` as the child (refused, alert ≤ 5 min);
uninstall from Settings › Apps as the child (refused, the guard sheet with Ask a parent / Enter
parent code); the same as the admin (allowed, case (d) alert "Openkin was removed by an
administrator of <device>"); remove the extension from `edge://extensions` and `chrome://extensions`
as the child (greyed out, "Installed by your organisation"); open a Guest window (refused).

### 4.2 macOS: the daemon and the profile lab (OK-220, OK-221)

**Unit and integration (CI, `macos-latest`):** the LaunchDaemon plist is root-owned with
`KeepAlive`; the app bundle is root-owned and not writable by the child; the secret is a System
keychain item readable by root only; the same removal, admin-escape, release and code-entry tests
as Windows, driven through the daemon's XPC interface with a fake API.

**Profile lab (OK-220 lab AC, RC14-8):** the result decides whether that path is "blocked" or
"alert only" (FR-38 (b)), and it must be recorded before OK-220 closes.

| # | On macOS 14 and 15, child = standard user | Record |
|---|---|---|
| 1 | Install the **user-scoped** configuration profile for the child's account with the admin's approval at setup | The "managed" notice shows; setup explains it to the parent and to the child |
| 2 | As the child: System Settings › Privacy & Security › Profiles › select the Openkin profile › Remove (−) | Blocked (admin password asked) → **blocked**; removed → path is **alert only**, and the heartbeat reports `protection.state` accordingly |
| 3 | As the child: `profiles remove -identifier <id>` in Terminal | Same as row 2 |
| 4 | After rows 2–3, is the store extension still force-installed in Chrome and Edge? | Yes / No |
| 5 | Safari | Closed as an unsupported browser (FR-81) |
| 6 | As the admin: remove the profile and drag Openkin to the Bin | Allowed; case (d) alert |

### 4.3 Android: the guard's fake-accessibility-tree tests and the OEM lab (OK-511)

**Before any build: the RK-19 Google Play pre-review.** The device-admin and accessibility
declarations, with the guard, go to Play's pre-review first. If Play refuses the guard, the build
ships device admin plus warning plus alert and reports `protection.state: 'unsupported'`; the tests
below for the guard are then dropped and the "alert only" tests kept.

**JVM unit tests (CI; Robolectric or plain JUnit over a node interface).** The guard's matcher is
a pure function over a small tree interface, so it is tested without a device:

```kotlin
// android/app/src/test/java/app/openkin/child/guard/RemovalGuardMatcherTest.kt
class RemovalGuardMatcherTest {
  private val listed = listOf("com.android.settings", "com.google.android.packageinstaller",
                              "com.android.packageinstaller") // + the lab's OEM packages
  private fun tree(pkg: String, vararg texts: String) = FakeNode(pkg, texts.map { FakeNode(pkg, text = it) })

  @Test fun firesOnOpenkinsDeviceAdminPageInEveryShippedLocale() {
    for (label in listOf("Openkin")) // each shipped locale's app label
      assertTrue(RemovalGuard.matches(tree("com.android.settings", "Device admin app", label)))
  }
  @Test fun firesOnOpenkinsPackageName() =
    assertTrue(RemovalGuard.matches(tree("com.google.android.packageinstaller", "app.openkin.child")))
  @Test fun doesNotFireOnAListedPackageAboutAnotherApp() =
    assertFalse(RemovalGuard.matches(tree("com.android.settings", "Uninstall", "Minecraft")))
  @Test fun doesNotFireOnAnUnlistedPackageShowingOpenkinsLabel() =
    assertFalse(RemovalGuard.matches(tree("com.whatsapp", "Openkin")))
  @Test fun returnsABooleanOnlyAndKeepsNoText() {
    val log = RecordingLogger(); val events = RecordingEvents()
    RemovalGuard(log, events).onTree(tree("com.android.settings", "Uninstall", "Openkin", "secret note"))
    assertEquals(listOf(RemovalAttempt(kind = "uninstall")), events.sent)   // kind and time only
    assertTrue(log.lines.none { "secret note" in it || "Openkin" in it })  // nothing read is logged
  }
}
```

Also in CI: the release tests from the shared vectors (moving the Android date forward releases
nothing), a signed `removal_protection:'off'` makes the guard stand down while the rules keep
enforcing, a bare 401 keeps it on, code entry (current step, single use, 5 tries → 15-minute
monotonic lock that survives a reboot), and a code removal calls `removal-started {via:'code',
counter, code}`. The **code-review checklist item** (OK-511 AC4) is part of the PR template.

**OEM lab (Appium + UiAutomator2, on real devices: Pixel, Samsung, Xiaomi):** each row is run on
each device and recorded in UAT-38. Pass = the guard sheet "Only a parent can remove Openkin"
covers the screen, `removal_attempt` reaches the API, and the parent is alerted ≤ 5 min.

| # | Path (as the child) |
|---|---|
| 1 | Settings › Security › Device admin apps › Openkin › Deactivate |
| 2 | Settings › Apps › Openkin › Force stop |
| 3 | Settings › Apps › Openkin › Uninstall, and long-press the icon › Uninstall (the package installer prompt) |
| 4 | Settings › Accessibility › Openkin › off |
| 5 | Settings › Special app access › Usage access › Openkin › off |
| 6 | Settings › Network › VPN › Openkin › Disconnect / Forget |
| 7 | With a parent approval (10 min) or a valid code: rows 1 and 3 go through, and `removal-started` is received |
| 8 | Residual paths (safe mode, factory reset, `adb uninstall`, Developer options): not blocked; the alert comes through silence and the permission heartbeat (FR-38, FR-61) |

### 4.4 iOS: the `revokeAuthorization` path (OK-807)

On iOS the removal gate is Apple's (a parent or guardian in Family Sharing approves); Openkin has
**no parent-code entry**. The only Openkin decision is when to call
`AuthorizationCenter.shared.revokeAuthorization`, which also stops enforcement, so it is tested
as a pure function with a fake authorization center:

```swift
// ios/OpenkinChildTests/ReleaseDecisionTests.swift (Simulator, CI)
final class ReleaseDecisionTests: XCTestCase {
  let center = FakeAuthorizationCenter()          // records revokeAuthorization calls
  func testRevokesOnSignedEndedAndReleased() {
    for state in ["ended", "released"] {
      Release.apply(doc(lifecycle: state), trustedNow: t0, center: center)
      XCTAssertEqual(center.revokeCalls, 1); center.reset()
    }
  }
  func testRevokesAtProtectionUntil() { /* trusted now ≥ protection_until → 1 call */ }
  func testNeverRevokesOnTheLapse() {             // RC14-4: revoking would stop enforcement
    Release.apply(doc(notAfter: t0), trustedNow: t0 + 16 * day, center: center)
    XCTAssertEqual(center.revokeCalls, 0)
    XCTAssertEqual(Release.childLine, "Ask a parent in Family Sharing to approve removing Openkin")
  }
  func testNeverRevokesOnProtectionOffOrABare401OrPaused() { /* 0 calls each */ }
  func testAWallClockMovedForwardReleasesNothing() { /* trusted time, shared vectors */ }
}
```

**Device lab (real device, `.child` authorization, recorded in UAT-38):** the notice "Removing
Openkin needs your parent's approval in Family Sharing"; deleting the app prompts the Family
Sharing approval; Can't remove offers Ask a parent only (no code field anywhere); offline for 16
days → shields still applied and no revoke; a signed `ended` → the authorization is revoked and the
app can be deleted without a prompt.

---

## 5. OK-126b: the nightly Windows and macOS slice run (E2/E4 hardening; backlog)

OK-126's exit job runs on Linux with the file credential store. Its nightly Windows and macOS
half (AC1) and the OS keyring path (AC5) were moved to **OK-126b** by the Batch 2 review (CR1b-2);
the code counsel adds CCb-14 (timeouts, a child time zone ≥ 1 h from local midnight, build the
agent once, and an order check: the agent at HEAD against the server at the previous release tag).
**Status: not built.** What it must ship:

| # | Check | How |
|---|---|---|
| 1 | The agent built with `--features keychain` on `windows-latest` and `macos-latest` (the tray build already does) | `cargo build -p rd-agent --features keychain` |
| 2 | Link → approve → enrol, with the device key in the **OS keychain** (Keychain, Credential Manager), not a file | after `login`: no `secrets/device_key` file in the data directory; the key readable through the keyring API by the service account only (Windows: `cmdkey /list`; macOS: `security find-generic-password -s openkin…`) |
| 3 | A rule saved through the API applied ≤ 60 s and reported by the heartbeat | the same polls as `e2e-agent.sh` (`family-status.json`, then `GET` the device as the parent) |
| 4 | `ask` → answered +15 through the API → the agent shows it and its signed budget grows ≤ 60 s | as `e2e-agent.sh` step 5 |
| 5 | A failure names the step and its timings | one step per job step; the timings written as an artifact |
| 6 | Order check (CCb-3): the agent at HEAD against the server at the previous release tag | a second job against that tag's hosted API |

Runners have no service containers on Windows and macOS, so the run goes against a **hosted test
API** (a staging-like stack with seeded families and a test-only approve route or a parent session
from a secret), not a local Postgres. Skeleton:

```yaml
# .github/workflows/nightly-slice.yml (skeleton for OK-126b; not committed)
on: { schedule: [{ cron: '17 7 * * *' }], workflow_dispatch: {} }
jobs:
  slice:
    strategy: { fail-fast: false, matrix: { os: [windows-latest, macos-latest] } }
    runs-on: ${{ matrix.os }}
    timeout-minutes: 30
    env: { OPENKIN_TEST_API: ${{ secrets.OPENKIN_TEST_API }}, OPENKIN_TEST_PARENT: ${{ secrets.OPENKIN_TEST_PARENT }} }
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - run: cargo build -p rd-agent --features keychain
        working-directory: agent
      - run: node scripts/nightly-slice.mjs   # link, approve (API), enrol, rule ≤ 60 s, ask → +15 ≤ 60 s; timings.json
      - uses: actions/upload-artifact@v4
        if: always()
        with: { name: nightly-slice-${{ matrix.os }}, path: .out/nightly-slice }
```

Manual equivalent until it exists: UAT-21, UAT-24 and UAT-27 on a Windows 11 and a macOS 14/15
machine with a tray build (checklist §6, "Windows / macOS" column).
