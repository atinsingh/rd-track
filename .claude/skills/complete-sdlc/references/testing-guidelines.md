# Testing guidelines

## TDD
- Red → Green → Refactor, one acceptance criterion at a time.
- Unit tests cover pure logic; integration tests cover API routes against a real DB; avoid mocks for the database.
- Name tests after behaviour ("refuses a teen's site list").

## Playwright (web)
- Put specs in `tests/e2e/`, one per critical journey.
- Projects: `desktop-chromium`, plus mobile emulation `iPhone 14` and `Pixel 7` from `devices`.
- Use role/label selectors, never CSS classes; seed data per test; run in CI headless.
- Check accessibility with axe on key pages where available.

## Native mobile
- Playwright covers mobile web only.
- Android: Espresso for unit/UI, plus Appium or Mobilewright for cross-app flows. Run on emulators in CI.
- iOS: XCUITest. Family Controls and Screen Time need real devices; document manual steps.

## UAT
- Scripts are derived from acceptance criteria, each with a role, preconditions, steps, expected result and pass/fail.
- Run in staging with seeded families; sign-off table per epic.
