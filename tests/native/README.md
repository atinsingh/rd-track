# Native functional tests (plan and skeletons)

Playwright (`tests/e2e`) covers the parent web app on desktop and on **mobile web** (iPhone 14 and
Pixel 7 emulation). It does not drive native apps. The child apps need their own tools:

| App | Status in the plan | Tool | Runs where |
|---|---|---|---|
| Child computer app (Tauri, `agent/crates/rd-agent-desktop`) | E2 (R1) | Playwright against the popover UI with a **stubbed Tauri bridge**; `cargo test` for the Rust side; `scripts/e2e-agent.sh` for agent ↔ API | CI (Linux), headless |
| Android child app | E5 (R2) | **Espresso** (in-app UI) + **Appium** or **Mobilewright** (cross-app: system permission screens, the overlay over another app) | CI on an Android emulator (API 34, x86_64) |
| iOS child app | E8 (R3) | **XCUITest** | Simulator for the UI; **a real device** for Family Controls (see below) |

None of these apps has screens in Batch 1 or 2, so the skeletons below are not wired into CI yet.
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
