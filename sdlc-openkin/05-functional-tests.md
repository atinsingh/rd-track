# 05 — Functional tests (Phase 5)

**Branch:** `sdlc/parent-web` · **Date:** 2026-11-02 · **Scope:** the parent web app as it stands
after Batch 1 (§10 of `03-stories.md`, server-side). The current screens are the pre-SDLC family
app (`apps/web/src/app/(app)/family`); the E1 screens arrive in Batch 2 (OK-114, OK-121, OK-124,
OK-109b, OK-149) and slices 2a–2f. Journeys that need those screens are written now as `test.fixme`,
from the stories' acceptance criteria, so the suite is ready.

Suite: `tests/e2e/` (Playwright 1.63, `@axe-core/playwright` 4.14). Native plan: `tests/native/README.md`.

## 1. Result (last run in this container)

Per project: **28 tests: 15 pass, 0 fail, 13 fixme.** The same on all three projects, on two full
runs in a row (45 pass, 0 fail, 0 flaky, 39 fixme each). The 4 failures of the first run were the
product bugs BUG-1 to BUG-3 (§4), now fixed; each failing spec was run red, then green on all three projects.

| Project | Pass | Fail | Fixme |
|---|---|---|---|
| `desktop-chromium` | 15 | 0 | 13 |
| `iPhone 14` (emulated on Chromium) | 15 | 0 | 13 |
| `Pixel 7` | 15 | 0 | 13 |

First run, before the fixes: 11 pass, 4 fail, 13 fixme per project (`--repeat-each=2`: 66 pass,
24 fail, 0 flaky).

## 2. Coverage matrix

PRD journeys (`01-prd.md` §4) and stories. ✅ pass · ❌ fail (product bug, §4) · ⏸ fixme (screen not built yet). (fixed BUG-n): failed on the first run, passes since the fix.

| # | Journey (PRD / story) | Spec › test | desktop-chromium | iPhone 14 | Pixel 7 |
|---|---|---|---|---|---|
| 1 | P2.2 Ana signs in, sees Today: one card per child; Sam (teen) has the Teen badge and no app, site or blocked target anywhere on the page (FR-5, OK-120) | `today` › one card per child… | ✅ | ✅ | ✅ |
| 1 | Today data behind the screen: `top_apps` for Maya, a category card with no `top_apps` and no seeded string for Sam (OK-120 AC1/AC3) | `today` › the Today data… | ✅ | ✅ | ✅ |
| 1 | Maya's card lists ≤ 3 apps with time; Sam's card lists categories; `role="meter"` (OK-121 AC1–3) | `today` › OK-121 | ⏸ | ⏸ | ⏸ |
| 2 | Saving `kidshelpphone.ca/chat` in "Sites that aren't allowed" → 422 `protected_resource`, the alert "This is a help line. Openkin keeps help lines open for every child.", edits kept, nothing saved after reload (FR-77, OK-106, OK-112 AC5) | `rules-protected` | ✅ | ✅ | ✅ |
| 3 | A parent session on Track API routes (`/v1/projects`, `/v1/teams`, `/v1/me/sessions`) → 403 `not_available` (RK-9, OK-102 AC2) | `track-routes` › the API answers 403 | ✅ | ✅ | ✅ |
| 3 | A family parent opening a Track page (`/timesheets`, `/projects`, `/team`) lands on /family | `track-routes` › opening a Track page | ✅ (fixed BUG-1) | ✅ (fixed BUG-1) | ✅ (fixed BUG-1) |
| 4 | Signed out: `/family`, `/family/rules`, `/me/settings` → `/login?next=…`, and back to that page after sign-in | `auth` › opening … signed out (×3) | ✅ | ✅ | ✅ |
| 4 | A wrong password is refused, no session (E11) | `auth` › a wrong password | ✅ | ✅ | ✅ |
| 4 | Sign out (from the menu on phones): `/v1/me` → 401, `/family` needs sign-in again, Back shows no family data | `auth` › signing out ends the session | ✅ | ✅ | ✅ |
| 5 | fr-CA browser: sign-in and Today in French ("Connexion", the description, "Ado", "Ajouter un enfant", nav "Aujourd'hui", "Se déconnecter"); no English left, no raw key (NFR-16) | `i18n` › render in French | ✅ | ✅ | ✅ |
| 5 | The page declares its language (`<html lang="fr…">`) | `i18n` › declares its language | ✅ (fixed BUG-2) | ✅ (fixed BUG-2) | ✅ (fixed BUG-2) |
| 5 | Durations in the fr-CA format ("3 h 30", not "3h 30m") (shared DoD 4, OK-121 AC8) | `i18n` › OK-121 AC8 | ⏸ | ⏸ | ⏸ |
| 6 | axe (WCAG 2.0/2.1/2.2 A+AA tags), 0 serious or critical: **Today** | `a11y` › Today | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) |
| 6 | … **Rules** | `a11y` › Rules | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) |
| 6 | … **Sign-in** | `a11y` › Sign-in | ✅ | ✅ | ✅ |
| P3 | Rules tabs Everyone/Maya/Leo/Sam; a Maya override, "Maya differs", Reset to family (OK-114 AC1–2) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P3 | Stale save → "These rules changed since you opened them…" + Reload (OK-114 AC4, DoD 8) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P2.5 | A child's day, under 13: apps with rule notes (OK-131 AC1) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P2.5 | A child's day, teen: categories only, DOM tier test (OK-131 AC2) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P2.3 | Requests: answer Maya's time request +15 min (OK-124 AC1–2, AC6) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P2 | Requests: Leo's unblock request → Allow (OK-135 AC1) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| — | Activity, under 13: tabs Websites \| Apps and social, footer (OK-137) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| — | Activity, teen: by category, blocked count only, no seeded string (OK-138) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P1.3 | Add a child: Québec hint, Continue → Step 2 of 3 (OK-141) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P1.4 | Connect devices: four options with status in the name (OK-145) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |
| P1.4 | `/connect` approval for Maya, keyboard only (OK-109b) | `batch2.fixme` | ⏸ | ⏸ | ⏸ |

To turn a fixme on: remove `.fixme` in the story's PR, then adjust the selectors to the built screen
(the copy is the story's, so it should already match).

## 3. How to run

### Locally

Requirements: Node 22, pnpm 10, a PostgreSQL 16 that `postgres://rd:rd@localhost:5432` reaches (the
README's `docker compose -f infra/docker-compose.yml up -d` works), and Playwright's Chromium.

```bash
pnpm install
pnpm exec playwright install chromium     # once; skip if PLAYWRIGHT_BROWSERS_PATH already has it
pnpm e2e                                  # all three projects
pnpm e2e --project=desktop-chromium       # one project
pnpm e2e tests/e2e/specs/today.spec.ts    # one spec
pnpm e2e:report                           # the HTML report (CI writes it; add --reporter=html locally)
```

The global setup (`tests/e2e/global-setup.ts`):

1. drops and re-creates `openkin_e2e` (`E2E_DATABASE_URL`; it refuses a database name without "e2e");
2. runs `apps/api/src/seed.ts` (migrations, the Morenos and the Lees, a week of usage through the real ingestion route);
3. starts the API on 4100 (`MFA_REQUIRED_FOR_ADMINS=false`, `STORAGE=memory`, sign-in rate limit raised to 1000/min because every test signs in through the form);
4. builds the web app and starts it on 3100 with `/v1/*` proxied to that API, then stops both at the end.

Logs are in `tests/e2e/.out/*.log`. Variables: `E2E_DATABASE_URL`, `E2E_API_PORT`, `E2E_WEB_PORT`,
`E2E_WEB_MODE=dev` (use `next dev` instead of the production build), `E2E_SKIP_BUILD=1` (reuse the
last build; it must have been built with the same `E2E_API_PORT`, since the proxy target is baked
in), `E2E_REUSE_SERVERS=1` (start nothing; point `E2E_BASE_URL` at your own servers),
`E2E_CHROMIUM_PATH` (another Chromium binary, e.g. `/opt/pw-browsers/chromium`).

**Why the production build by default:** `next dev` compiles each route on first request, which is
slow and made the three projects race; it also blocks its HMR socket for `127.0.0.1` (`allowedDevOrigins`).

**Why all three projects run on Chromium:** `devices['iPhone 14']` defaults to WebKit. The config
keeps its viewport, touch, scale factor and user agent and runs it on Chromium, so CI needs one
browser. Real Safari rendering is a gap (§5).

### In CI

`.github/workflows/ci.yml`, job **`web-e2e` — "Parent web E2E (Playwright)"**: a Postgres 16 service,
`pnpm install`, `pnpm exec playwright install --with-deps chromium`, `pnpm e2e` (`CI=true`: 2 workers,
1 retry, `forbidOnly`, list + HTML + GitHub reporters, a trace on the retry). The report, failure
screenshots and server logs are uploaded as the `web-e2e-report` artifact.

It is **blocking**: `continue-on-error` was removed once BUG-1 to BUG-3 were fixed and the whole
suite (non-fixme) was green twice in a row. Still to do in the repository settings: add the job to
the required checks on `main`.

## 4. Bugs found

All three are **fixed** (2026-11-02), each with its e2e spec red then green on the three projects and a
unit test. The server-side rules the journeys touch (protected resources, Track 403, teen
category-only on Today) all hold.

| ID | Status | Fix | Unit test |
|---|---|---|---|
| BUG-1 | **Fixed** | `app/(app)/[...rest]/page.tsx` (any URL no page matches calls `notFound()` inside the signed-in layout) and `app/(app)/not-found.tsx` (the not-found page inside the shell). The shell's redirect is now `sendsFamilyHome()` in `lib/nav.ts`: a family on any non-family path goes to `/family`; anyone else sees the not-found page. ESLint's Pages Router rule `no-html-link-for-pages` is off (the catch-all makes it flag every internal `<a>`). | `misc.test.ts` › sends a family to /family |
| BUG-2 | **Fixed** | `useDocumentLang()` / `<DocumentLang />` in the root layout set `<html lang>` to the effective locale (`fr-CA`, `en-US`, …) in an effect, after hydration, the same way `useLocale` switches from the server's default; `<html suppressHydrationWarning>`. `setLocale` no longer writes the DOM during MeProvider's render. | `locale.test.ts` › writes the locale on `<html lang>` |
| BUG-3 | **Fixed** | Brand link: `shell.home` is "Openkin Family, home" / "Openkin Family, accueil" (contains the visible "FAMILY"). "Jump to…" button: the redundant `aria-label` is dropped, so its name is its visible text; the shortcut stays in `aria-keyshortcuts` (with an `aria-label`, axe also counted the visible "Ctrl K"). The palette dialog's name is "Jump to…, a page or child". | `locale.test.ts` › accessible names contain the visible label |

As found:

| ID | Severity | Where | What | Expected | Owner story |
|---|---|---|---|---|---|
| BUG-1 | Minor | `apps/web/src/app/not-found.tsx`, `components/shell/AppShell.tsx:55` | A family parent opening a Track URL (`/timesheets`, `/projects`, `/team`) gets the generic "This page doesn't exist" page, outside the shell. The shell's "workforce pages send a family home" redirect never runs, because the Track pages were removed (`docs/origin.md`), so Next.js answers 404 before the `(app)` layout. The API side is correct (403 `not_available`). | Lands on `/family` (or a "Not available for families" page with a link to Today). E.g. a catch-all `(app)/[...rest]/page.tsx` that sends a family to `/family` and everyone else to the not-found page. | OK-149 (shell) |
| BUG-2 | Major (WCAG 3.1.1) | `apps/web/src/lib/locale.ts:13` | With a French locale, the page renders in French but `<html lang="en">` stays: `current` is initialised from the browser at module load without setting `document.documentElement.lang`, and `setLocale` only sets it on a change. Screen readers read French text with English pronunciation. | `lang="fr-CA"` whenever the page renders in French (set it when the locale is first resolved, and in `MeProvider`). | OK-150a (EN/FR harness) |
| BUG-3 | Major (WCAG 2.5.3, axe `label-content-name-mismatch`, serious) | `components/shell/AppShell.tsx:107` and the "Jump to…" button | On every signed-in page: the brand link's name is "Openkin, home" while its visible text is "FAMILY"; the search button's name is "Jump to a page, person or project" while it shows "Jump to…". Voice-control users can't say what they see. | The accessible name starts with the visible text (e.g. "Jump to…, a page or child"; brand "Openkin Family, home"), or the visible text is `aria-hidden` and not presented as the label. | OK-149 / OK-150a |

Observed, not filed as bugs (they are Batch 2 work already in the stories):

- Today shows no app list for Maya and no categories for Sam (the pre-SDLC card shows the budget,
  routine and devices only). OK-121 AC2–3. The API already returns them (journey 1, second test).
- Durations are "3h 30m" in French as well as English; the DoD asks for the catalogue formatter
  ("3 h 30"). OK-121 AC8, OK-114 AC1.
- The routine name "Bedtime" shows in English in French ("Bedtime jusqu'à 07 h 00"): it is the
  seed's data, not a catalogue string; seed v2 (OK-147) should name routines per the family's language.

## 5. Gaps

- **E1 screens:** 13 of 28 tests per project are fixme until Batch 2 and slices 2a–2f land
  (§2). The DoD items that come with them are not in the suite yet: keyboard-only primary task per
  screen, 44 × 44 px targets on the phone projects (NFR-21), `:focus-visible`, screenshot per board,
  the 409 and network-failure cases (DoD 8), and the `visibilitychange` refetch (OK-121 AC6).
- **Child's side:** "What my parent can see" (FR-2) and parity with the parent's view (OK-139) are
  native/desktop surfaces; see `tests/native/README.md`.
- **Real browsers:** WebKit/Safari and Firefox are not run (one browser in CI and in this container).
  Add a `webkit` project for iPhone once CI installs it; the parents' main device is a phone.
- **Real end-to-end with the agent:** a rule saved in the web app reaching a real agent (OK-126) is
  covered by `scripts/e2e-agent.sh` at the API level, not from the screen.
- **Seed v1 only:** no open requests, alerts or consent states in the seed, so Requests, alerts and
  Connect devices consent states need seed v2 (OK-147).
- **Email:** not checked from the UI (the every-family-email privacy test covers it at the API level).
- **Data isolation from the UI:** the Lees' ids are not tried from the Morenos' screens; the API
  isolation suite (OK-101a, 404 per route) covers it.

## 6. Native plan

`tests/native/README.md` has the plan and skeletons:

- **Child computer app (Tauri, E2):** Playwright against the popover UI (`ui/public`) with a stubbed
  `window.__TAURI__` (`invoke` records calls, `listen` lets the test emit `view`), plus `cargo test`
  and `scripts/e2e-agent.sh`. The lock screen and tray presence are manual UAT per OS.
- **Android child app (E5):** Espresso for in-app screens (the permissions screen); Appium (UiAutomator2)
  or Mobilewright for system Settings grants and the time-up overlay over another app; CI on an
  API 34 emulator.
- **iOS child app (E8):** XCUITest on the Simulator for everything except Family Controls; the
  authorization flow (a Springboard sheet) and shields on a **real device** with the Family
  Controls (Distribution) entitlement, run manually or on a device farm and recorded in UAT.
