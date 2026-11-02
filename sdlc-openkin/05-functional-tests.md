# 05 — Functional tests (Phase 5)

**Branch:** `sdlc/parent-web` · **Date:** 2026-11-02 · **Version:** v1.1 (v1.0: Batch 1; **v1.1: slice 2g, the removal protection and Apple HIG slice: OK-162, OK-163a, OK-164**, head `269b5d8` plus the working tree)
**Scope:** the parent web app as it stands after Batch 1 (§10 of `03-stories.md`, server-side) and slice 2g: the HIG tokens and shell (OK-162), the removal protection API (OK-163a) and its parent screens (OK-164). The other screens are still the pre-SDLC family app (`apps/web/src/app/(app)/family`); the E1 screens arrive in Batch 2 (OK-114, OK-121, OK-124, OK-109b, OK-149) and slices 2a–2f. Journeys that need those screens are written as `test.fixme`, from the stories' acceptance criteria, so the suite is ready.

Suite: `tests/e2e/` (Playwright 1.63, `@axe-core/playwright` 4.14). Native plan: `tests/native/README.md` (§4 there: removal protection on the native clients).

## 1. Result (last runs in this container)

### 1.0 Counsel and UAT fixes (v1.2; 2026-11-02)

Two full runs after the code counsel v1.2 and UAT fixes (`04-implementation-notes.md`, "Counsel and UAT fixes (v1.2)"), each with a full build, on a private database and ports (`E2E_DATABASE_URL=…/openkin_e2e_cc`, `E2E_API_PORT=4201`, `E2E_WEB_PORT=3201`): **run 1: 71 passed, 0 failed, 0 flaky, 43 skipped; run 2: 71 passed, 0 failed, 0 flaky, 43 skipped** (the same counts as §1.1 run 3; the skips are the 39 fixme plus the four desktop-only checks on the phones). `removal-protection.spec.ts` now also asserts the effective state (a device that hasn't confirmed reads "Waiting for <device> to confirm protection", then "Protected…" once it reports `on`, CC-2) and that Rules is the selected row or tab on `/family/protection` (DEF-UAT-2G-03), in the three projects.

**FLAKE-1 after the fix:** `--repeat-each 30` of "signing out ends the session" on `desktop-chromium`: **30 passed, 0 failed** (57 s). A control run in the same container with only the new flag check disabled also passed 30/30 this time, so the e2e repeat alone doesn't show the race; the unit test does, deterministically (§4.1).

### 1.1 Slice 2g (v1.1)

Three full runs, each with its own database and ports (`E2E_DATABASE_URL=…/openkin_e2e_p5`, `E2E_API_PORT=4191`, `E2E_WEB_PORT=3190`; see §3 on why not 4190). Runs 1 and 2 are the suite as committed; run 3 adds the four `hig.spec.ts` tests written in this phase (§2.2, gap G-1).

| Run | Project | Pass | Fail | Flaky | Fixme | Skipped by design | Time |
|---|---|---|---|---|---|---|---|
| 1 (full build) | `desktop-chromium` | 22 | 0 | 0 | 13 | — | 1.3 min (all projects) |
| | `iPhone 14` (emulated on Chromium) | 22 | 0 | 0 | 13 | — | |
| | `Pixel 7` | 22 | 0 | 0 | 13 | — | |
| 2 (full build) | `desktop-chromium` | 22 | 0 | 0 | 13 | — | 1.2 min |
| | `iPhone 14` | 22 | 0 | 0 | 13 | — | |
| | `Pixel 7` | 22 | 0 | 0 | 13 | — | |
| 3 (build reused, + 4 new tests) | `desktop-chromium` | 25 | 0 | 0 | 13 | — | 1.0 min |
| | `iPhone 14` | 23 | 0 | 0 | 13 | 2 (the 1024/1440 px checks are desktop only) | |
| | `Pixel 7` | 23 | 0 | 0 | 13 | 2 | |

Totals: runs 1 and 2 **66 passed, 0 failed, 0 flaky, 39 skipped (fixme)** each, the same as the implementer's last run after the review fixes (04 implementation notes, "Review fixes (v1.2)"). Run 3: **71 passed, 0 failed, 0 flaky, 43 skipped** (39 fixme plus the four desktop-only checks on the two phones).

The slice's own specs, per project, in every run: `hig.spec.ts` 4 of 4 (7 with run 3's additions on desktop, 5 on the phones), `removal-protection.spec.ts` 2 of 2, and the Settings axe check in `a11y.spec.ts`.

**The sign-out flake** ("signing out ends the session", seen once by the implementer) did not show in runs 1–3, but it **reproduces** when the test is repeated: `--repeat-each 30` on the three projects gave **4 failures in 90 runs, all on `desktop-chromium`** (4 of 30 there, 0 of 60 on the phones). It is FLAKE-1 in §4; the session does end every time.

### 1.2 Batch 1 (v1.0)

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
| 4 | Sign out (from the menu on phones): `/v1/me` → 401, `/family` needs sign-in again, Back shows no family data | `auth` › signing out ends the session | ✅ (flaky ×30: 4/30, FLAKE-1) | ✅ (×30: 30/30) | ✅ (×30: 30/30) |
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
| 7 | **Slice 2g, HIG shell (OK-162 AC7, NFR-21):** at ≥ 1024 px the Main navigation is the 260px sidebar, the tab list hidden, the selected row `tint.soft` with the tint label; on phones the tab bar Today · Rules · Connect · Account is fixed to the bottom, ≥ 49px, 44px tabs, marks the current tab, navigates, and hides under the open menu sheet | `hig` › wide screens get the 260px sidebar… | ✅ | ✅ | ✅ |
| 7 | HIG tokens, light (OK-162 AC1, AC2): body `rgb(242, 242, 247)` (`bg.grouped`), `--tint` `#b4460c`, the system font stack, no Figtree | `hig` › the page background is the grouped… | ✅ | ✅ | ✅ |
| 7 | No fake status bar or home indicator, no request to Google Fonts (OK-162 AC5, NFR-5) | `hig` › no fake status bar or home indicator… | ✅ | ✅ | ✅ |
| 7 | Settings opens with the "Account" inset grouped section (OK-162 AC3) | `hig` › Settings opens with the account… | ✅ | ✅ | ✅ |
| 7 | **(new in v1.1)** At 1024 px: the sidebar, no tab bar and **no horizontal scroll** on Today, Rules, Removal protection and Settings (OK-162 AC7) | `hig` › at 1024px: the 260px sidebar… | ✅ (run 3) | — (desktop only) | — (desktop only) |
| 7 | **(new in v1.1)** The same at 1440 px (OK-162 AC7) | `hig` › at 1440px: the 260px sidebar… | ✅ (run 3) | — (desktop only) | — (desktop only) |
| 7 | **(new in v1.1)** Dark mode (`prefers-color-scheme: dark`): body `#000000`, label white, `--tint` `#ff8a4c`; the filled "Sign in" button is ink `#0B0C0F` on `#FF8A4C`; the selected sidebar row is `#3A2015` with the dark tint (OK-162 AC1, AC8) | `hig` › dark mode: the dark grouped background… | ✅ (run 3) | ✅ (run 3) | ✅ (run 3) |
| 6 | axe, 0 serious or critical: **Settings** (inset grouped list, large title, the tab bar on phones; OK-162 AC3) | `a11y` › Settings | ✅ | ✅ | ✅ |
| 8 | **Slice 2g, removal protection (OK-164 AC1–AC3, AC5, AC7; FR-7, FR-87; NFR-21, NFR-22):** a parent whose sign-in is 10 minutes old (aged in the database) opens Removal protection; axe 0 serious; **turns protection on** for their family's computer: a confirmation that names the device, then **"Confirm it's you"** (a wrong password is refused in the sheet, "That isn't right. Try again.", still signed in; the right one closes it), "Removal protection is on for <device>."; **allows a removal for 10 minutes** (the allow option checked first, a filled bottom button) and sees "Removal allowed until hh:mm" in the sheet and on the page; **shows a one-time parent code**: `1234 5678` form, 8 digits, "Expires in mm:ss", not in the URL, `localStorage` or `sessionStorage`; **Cancel takes the code off the page**; axe on the step-up sheet, the Allow removal sheet and the code. Each project uses its own family's computer (Ana: Maya's MacBook; Marc: Sam's Windows laptop; Jin: Ada's laptop) | `removal-protection` › turn on through "Confirm it’s you"… | ✅ | ✅ | ✅ |
| 8 | Rules › Removal protection: the "Protection" section's row shows On, Off or "On for n of m devices" and opens `/family/protection` (OK-164 AC5) | `removal-protection` › Rules › Removal protection shows the summary… | ✅ | ✅ | ✅ |

To turn a fixme on: remove `.fixme` in the story's PR, then adjust the selectors to the built screen
(the copy is the story's, so it should already match).

### 2.1 Slice 2g coverage per story and acceptance criterion

Where each AC is proved: **E2E** (this suite), **API** (integration, real PostgreSQL), **Unit** (web, contracts, Rust `rd-agent-core`), **UAT** (06 scripts UAT-31 – UAT-38). Test counts are from `04-implementation-notes.md` (slice 2g sections and "Review fixes (v1.2)").

**OK-162, HIG tokens (NFR-22, NFR-21, ADR-0017)**

| AC | What | E2E | API / unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | Tokens from CSS custom properties, light and dark | `hig` › the page background… (light); › dark mode… (dark, new) | `tokens.test.ts` (15 light, the whole dark table, checked against design-system.md) | UAT-36 | ✅ |
| 2 | System font stack, no Figtree or cream | `hig` › the page background…; › no fake status bar… (no Google Fonts) | `no-legacy-brand.test.ts` | UAT-36 | ✅ |
| 3 | Inset grouped list, large title, tab bar; gallery story and axe | `hig` › Settings…; `a11y` › Settings | `hig.test.tsx` | UAT-36 | ✅ with a recorded deviation: no component gallery (axe runs on the pages; component axe → OK-150b) |
| 4 | Secondary text ≥ 4.5:1 on `bg.grouped` and `bg.cell` | axe colour-contrast on Today, Rules, Settings, Removal protection (light only) | `tokens.test.ts` (computed ratios, light and dark) | UAT-36 | ✅ |
| 5 | No fake status bar or home indicator | `hig` › no fake status bar… | `no-legacy-brand.test.ts` | UAT-36 | ✅ |
| 6 | Family email templates on the HIG tokens, EN and FR | — (email) | `email-hig.test.ts` (API) | UAT-33 step 6 (the console sink shows text only) | ✅ |
| 7 | ≥ 1024 px: the 260px sidebar, rows ≥ 44px, `tint.soft` selected row with `aria-current`; no horizontal scroll to 1440 px; Playwright at 1024 and 1440 | `hig` › wide screens… (1280); › at 1024px…, › at 1440px… (**new**) | `misc.test.ts` (`familyTabs`) | UAT-36 | ✅ (the 1024/1440 runs were the gap G-1, closed in this phase) |
| 8 | Dark filled buttons: ink `#0B0C0F` on `#FF8A4C` | `hig` › dark mode… (**new**) | `tokens.test.ts` (AC8 pair; a stylesheet scan forbids white on tint) | UAT-36 | ✅ (G-1) |

**OK-163a, removal protection API (FR-7, FR-7b, FR-87, FR-79; SG)** — server and Rust only; the e2e reaches it through OK-164's screens.

| AC | What | E2E | API / unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | Migrations 051 (+053): columns, lifecycle, approvals and events tables, FORCE RLS | — | `removal-protection.test.ts` AC1; migration lint | — | ✅ |
| 2 | `REMOVAL_PROTECTION_DEFAULT` (default `on`) at enrolment | (seeded devices start `on`) | `removal-protection.test.ts`, `seed.test.ts` | UAT-31 precondition | ✅ |
| 3 | 32-byte secret, returned once, never logged | — | `removal-protection.test.ts`, `log-scrubbing.test.ts` | UAT-33 step 5 | ✅ |
| 4 | Signed `removal_protection`, `removal_secret_version`, `protection_until` | — | contracts and API tests (month/year boundaries); Rust `family_rules.rs` | UAT-31 step 6 | ✅ |
| 5 | Step-up and approval: this device only, revision up, audit; stale → 403 `step_up_required`; other family 404; ended 409 | `removal-protection` › turn on through… (allow step) | `removal-protection.test.ts`, `step-up.test.ts` | UAT-32 | ✅ |
| 6 | Toggle with step-up, audit, co-parent notice; consent revoked → `off`, `{state:'on'}` → 403 `consent_required` | `removal-protection` › turn on through… (turn on) | `removal-protection.test.ts`, `family-devices.test.ts` | UAT-31, UAT-35 | ✅ (FR message missing on this route: DEF-UAT-2G-02) |
| 7 | Idempotent 8-digit code of the current step, next step in the last 2 min; audit; co-parent "A removal code was viewed"; never logged | `removal-protection` › … (code shown) | `removal-code.test.ts` (shared vectors), `removal-protection.test.ts` | UAT-33 | ✅ (iOS 409: no iOS device type yet, E8) |
| 8 | `removal-started` by approval or by code; ended `removed_with_approval` | — | `removal-protection.test.ts` (CR2v-4 code proof) | UAT-32 step 6, UAT-33 step 7 | ✅; the "no `device_silent` alert 31 min later" clause → **OK-207** (`test.todo`) |
| 9 | Release states and the shared verifier (ended, released, paused, row (e), lapse and `protection_until` on trusted time; a bare 401 keeps protection on) | — | 21 shared vectors read by TS and Rust; Rust `removal.rs`; API lifecycle-only document tests | UAT-35 (row (e)); native rows UAT-38 | ✅ server and Rust core; aging out → **OK-312**; device runtimes → OK-220, OK-511, OK-807 |
| 10 | `removal_attempt {kind}` stored with device and time | — | `removal-protection.test.ts` (events, window, rate limit) | UAT-34 | ✅; the alert is **OK-163b** |

**OK-164, removal protection screens (FR-7, FR-87, NFR-22)**

| AC | What | E2E | API / unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | Each device's protection state per platform; the admin and Android lines | `removal-protection` › turn on through… (page, line, Turn on) | `removal.test.ts` (each platform and state, EN/FR), `protection.test.tsx`, `family-devices.test.ts` | UAT-31, UAT-37 | ✅ for computers; iOS and Android rows are unit-tested only (no such devices yet) |
| 2 | Review from Requests → Allow removal sheet with the child's note; allow 10 min with expiry; code with countdown and next code; hidden on close | `removal-protection` › turn on through… (allow, code, close) | `protection.test.tsx` (`AllowRemovalView`) | UAT-32, UAT-33 | ✅ from the device page; **"Review" from Requests and the child's note wait for OK-163b and OK-124** |
| 3 | Step-up prompt; retry once; cancel does nothing | `removal-protection` (wrong then right password) | `removal.test.ts` (`runWithStepUp`), `step-up.test.ts` | UAT-31 | ✅ (password and TOTP; no passkeys yet) |
| 4 | No code on iOS | — | `removal.test.ts` (`canShowCode`), `protection.test.tsx` (iOS sheet) | UAT-38 (OK-807) | Unit only: no iOS device can be enrolled before E8 |
| 5 | Rules › Removal protection; per-device on/off with a confirmation naming the device; disabled with the reason while consent is revoked | `removal-protection` › Rules › Removal protection…; › turn on through… | `protection.test.tsx` (consent lock) | UAT-31, UAT-35 | ✅ (buttons, not a switch: recorded deviation) |
| 6 | Teen: no attempt kind named on any screen | — | `family-devices.test.ts` (no kind in the response), `protection.test.tsx` | UAT-34 | ✅ for these screens; the attempt alert's teen wording is OK-163b |
| 7 | EN and FR; axe; board checklist | axe on the page and both sheets (EN) | message catalogues (EN/FR keys), `removal.test.ts` (FR lines) | UAT-36, UAT-37 | ✅ EN e2e; FR by unit test only (gap G-3); board checklist by UAT-37 (OK-150b not built) |

### 2.2 Slice 2g gaps found in Phase 5

| # | Gap | Action |
|---|---|---|
| **G-1** | OK-162 AC7 says "Playwright at 1024 and 1440 px"; the suite ran only at the desktop project's 1280 px. AC1 and AC8 (dark mode) had unit tests on the token file but nothing on the rendered page. | **Closed in this phase:** three tests added to `tests/e2e/specs/hig.spec.ts` (at 1024px, at 1440px, dark mode). They pass on the first run (run 3). |
| G-2 | No e2e test turns protection **off**, or covers the consent lock on the page. | Covered by API tests and UAT-31 / UAT-35. Add an e2e with seed v2 (OK-147), which can seed a family with revoked consent. |
| G-3 | No e2e in French for the new screens (only unit tests of the FR catalogue). | Add the slice's pages to the `i18n` spec with OK-150a (EN/FR on every route). |
| G-4 | "Review" from Requests, the child's note, and the attempt alert (OK-164 AC2, OK-163b) | Wait for OK-163b and OK-124; "the attempt-alert E2E joins OK-164's specs" (OK-163b DoD). |
| G-5 | Real Safari and dark mode on a real iPhone | As in §5: no WebKit project yet. |
| G-6 | The native clients (OK-220, OK-221, OK-511, OK-807) are not built: no device enforces protection yet. | Test plan in `tests/native/README.md` §4; lab rows in UAT-38. |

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

**Running beside other sessions (v1.1).** Give each run its own database and ports, and keep the logs out of the tree:

```bash
E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_e2e_p5 E2E_API_PORT=4191 E2E_WEB_PORT=3190 \
E2E_LOG_DIR=/tmp/e2e-logs PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/e2e-logs/results.json \
  pnpm e2e --reporter=list,json --output=/tmp/e2e-logs/results
# Re-runs against the same API port can add E2E_SKIP_BUILD=1 (about 1 minute instead of 2).
```

**Don't use port 4190 (or another "bad port") for `E2E_API_PORT`.** 4190 (ManageSieve) is on the
WHATWG Fetch blocked-port list: Node's `fetch`, which the global setup uses to wait for `/healthz`,
fails at once with "bad port", so the setup times out after 120 s ("api did not answer") while the
API is in fact up (curl reaches it). Chromium blocks the same ports. Other blocked ports near the
defaults: 3659, 4045, 5060, 5061, 6000, 6566, 6665–6669, 6697. The first attempt of this phase hit it.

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

### 4.1 Slice 2g (v1.1)

No product bug failed a test in the three runs. The flake, and what the UAT dry-run found on the same screens and routes (06 scripts §4.2):

| ID | Severity | Where | What | Status / owner |
|---|---|---|---|---|
| **FLAKE-1** | Minor (test flake; a navigation race, no data exposed) | `apps/web/src/components/shell/AppShell.tsx` `signOut()` and `apps/web/src/lib/api.ts` `redirectForAuth()`; test `auth.spec.ts` › signing out ends the session | **Reproduced:** `--repeat-each 30` → 4 failures of 90, all on `desktop-chromium` (4/30; phones 60/60). Every failure is the same: `expect(page).toHaveURL(/\/login$/)` receives `/login?next=%2Ffamily`. **Mechanism:** `signOut()` awaits `POST /v1/auth/logout`, then (in `finally`) calls `window.location.assign('/login')`. A request the Today page already had in flight, or starts as the session ends (the API log of the repeat run has 15 `GET /v1/family/today` → 401, besides the test's own `/v1/me` checks), answers 401 `unauthenticated`; `request()` then calls `redirectForAuth()`, which assigns `/login?next=%2Ffamily`. Two navigations race, and when the second wins the URL keeps `?next=`. On desktop the Sign out button is in the always-open sidebar, so the click lands sooner after the page's own fetches than on phones, where the menu sheet must open first. **The session is ended in every run** (the failing step comes before the 401 check, and the redirect target is the sign-in page either way): the only effect is the `next` parameter, so after signing in again the parent lands on Today, which is where they were. | **Fixed (2026-11-02, counsel and UAT fixes v1.2).** `signOutAndLeave()` in `lib/api.ts` sets a "signing out" flag, then calls logout, then navigates to `/login` (in `finally`, so also when logout fails); `redirectForAuth()` is a no-op while the flag is set; `AppShell` calls it. The test keeps the strict `/\/login$/`. **Evidence:** unit test `src/lib/signout.test.ts` (red on the old logic moved as is: navigations `['/login', '/login?next=%2Ffamily']`, and a redirect while logout was pending; green: `['/login']` only; a plain 401 outside a sign-out still goes to `/login?next=%2Ffamily`); e2e `--repeat-each 30` on `desktop-chromium`: 30/30 (§1.0). |
| DEF-UAT-2G-01 | Major for OK-307 (no effect yet) | API: `consent_records` change → signed rules | Revoking consent (UAT-35, done with SQL as UAT-13 does) turns `removal_protection` to `off` in the next signed document, but **the rules revision does not change** (it stayed 0 for Ada's laptop through revoke and restore), so a held sync is not woken and a device that compares revisions may keep the old `on` document until something else bumps it. | **Fixed:** `recordConsent` and `setConsentStatus` (`modules/consent`) bump the family's revision (reason `consent`), which wakes held syncs; OK-307's route goes through them. Test `apps/api/test/removal-counsel-v12.test.ts` › DEF-UAT-2G-01: red (the held sync answered 304), green (200 at revision + 1, `off`; restored → + 2, `on`). |
| DEF-UAT-2G-02 | Minor (i18n) | `apps/api/src/modules/family/removal.ts:275` `consentRefusal(null, undefined)` | `PUT …/removal-protection {state:'on'}` while consent is revoked answers 403 `consent_required` **in English for `Accept-Language: fr-CA`**, and its text is the device-connection one ("No device can connect until we do."). The web page shows its own `rp.locked` line instead, so a parent never reads it. | **Fixed:** `message_key: 'error.removal_protection_consent_required'` ("Removal protection can't be turned on while your consent isn't confirmed.", FR), in the parent's language (their locale, else `Accept-Language`); the web maps the key to `rp.locked`. Tests: API › DEF-UAT-2G-02 (EN and fr-CA), web `removal.test.ts` › DEF-UAT-2G-02. |
| DEF-UAT-2G-03 | Minor (navigation) | `apps/web/src/lib/nav.ts` (`familyTabs`, longest path) | On `/family/protection` the selected sidebar row and tab is **Today** (the page sits under `/family`). The Protection board opens it from Connect devices and from Rules. | **Fixed:** `sectionPath()` in `lib/nav.ts` maps `/family/protection` to **Rules** (its "Protection" row lives there) for the sidebar and the tab bar. Tests: `misc.test.ts` › DEF-UAT-2G-03; e2e `removal-protection.spec.ts` (one visible `aria-current` link, "Rules", in the three projects). |

## 5. Gaps

- **E1 screens:** 13 tests per project (of 35 after slice 2g; 38 on desktop with the v1.1 additions) are fixme until Batch 2 and slices 2a–2f land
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

- **Slice 2g (v1.1):** §2.2 G-2 to G-6. The biggest is G-6: **no device enforces removal
  protection yet.** The server signs the fields and the parent can turn protection on, allow a
  removal and show a code, but the desktop service and daemon (OK-220, OK-221), the Android guard
  (OK-511) and the iOS release path (OK-807) are not built, so on a real child's device nothing is
  protected today. Until then the child-facing line must stay "Your parent is told if Openkin is
  removed." (FR-7, OK-129 effective state), and UAT-38 stays "pending build".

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
- **Removal protection on the native clients (slice 2g; v1.1):** `tests/native/README.md` §4. The
  shared release and parent-code vectors are read by every platform; a bare 401 never releases.
  - **Windows (OK-220, OK-221):** LocalSystem service with recovery and no custom ACL; standard-account
    removal through the service with an approval or a code; the admin escape (allowed, reported as case
    (d)); the secret under DPAPI LocalMachine for SYSTEM only; browser policy written to the child's
    `HKU\<SID>` hive only (force-installed store extension, Guest mode and new profiles off); release
    and code-entry tests on trusted time.
  - **macOS (OK-220, OK-221):** LaunchDaemon and root-owned bundle; the **profile lab** (can a standard
    user remove the user-scoped profile in Settings or with `profiles remove`? → "blocked" or "alert
    only", RC14-8) on macOS 14 and 15.
  - **Android (OK-511):** after the **RK-19 Play pre-review**; JVM tests of the guard over **fake
    accessibility trees** (fires on the listed system packages showing Openkin's label or package, in
    each locale; never on another app's page or on an unlisted package; returns a boolean and keeps,
    logs and sends no text); the **OEM lab** on Pixel, Samsung and Xiaomi (device-admin deactivation,
    Force stop, Uninstall, accessibility, usage access, VPN; approval and code let it through; residual
    paths alert through silence).
  - **iOS (OK-807):** the `AuthorizationCenter.revokeAuthorization` decision as a pure function with a
    fake: called only on signed `ended` and `released` and at `protection_until`, **never on the lapse**,
    on `removal_protection: 'off'`, on a bare 401 or on `paused`; no parent-code entry anywhere; a device
    lab under `.child` ("offline for 16 days → shields still applied").
