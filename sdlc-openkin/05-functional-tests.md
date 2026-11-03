# 05 — Functional tests (Phase 5)

**Branch:** `sdlc/parent-web` · **Date:** 2026-11-03 · **Version:** v1.2 (v1.0: Batch 1; v1.1: slice 2g, the removal protection and Apple HIG slice: OK-162, OK-163a, OK-164, head `269b5d8` plus the working tree; **v1.2: Batch 2, slice 1 closed, head `13c0667`**: §1.0a, §2, §2.3, §2.4, §3 "The slice-1 exit and the agent ↔ API end to end", §4.2, §5)
**Scope (v1.2):** Batch 2 built the slice-1 loop: link and enrol with device keys (OK-155, OK-109a, OK-110a, OK-111), the PWA shell (OK-149), the heartbeat (OK-156), requests and answers (OK-122, OK-123, OK-160, OK-161), the Rust agent's link, enrol and sync (OK-157, OK-115b), usage (OK-117), the contract gate (OK-118) and ask (OK-125), the Rules, Today, Connect and Requests screens (OK-114, OK-121, OK-109b, OK-124), the quality harness (OK-150a) and the slice exit (OK-126), then the review and counsel fixes. The e2e journeys written ahead as `test.fixme` for those screens are now real tests; six fixmes remain, for later slices. Three suites prove it: the parent web suite (`pnpm e2e`), the slice-1 exit with the real agent (`pnpm e2e:slice1`) and the agent ↔ API run (`scripts/e2e-agent.sh`).
**Scope (v1.0–v1.1):** the parent web app as it stands after Batch 1 (§10 of `03-stories.md`, server-side) and slice 2g: the HIG tokens and shell (OK-162), the removal protection API (OK-163a) and its parent screens (OK-164). The other screens are still the pre-SDLC family app (`apps/web/src/app/(app)/family`); the E1 screens arrive in Batch 2 (OK-114, OK-121, OK-124, OK-109b, OK-149) and slices 2a–2f. Journeys that need those screens are written as `test.fixme`, from the stories' acceptance criteria, so the suite is ready.

Suite: `tests/e2e/` (Playwright 1.63, `@axe-core/playwright` 4.14): `specs/` for `pnpm e2e`, `slice1/` for `pnpm e2e:slice1`. Native plan: `tests/native/README.md` (§1.1 there: the agent's CLI and tray journeys; §4: removal protection on the native clients; §5: OK-126b).

## 1. Result (last runs in this container)

### 1.0a Batch 2, slice 1 closed (v1.2; 2026-11-03, head `13c0667`)

Phase 5 for Batch 2 at `13c0667` (the review fixes, the counsel and its three "fix now" fixes included). Each suite ran on its own fresh database and ports, created for this run, in one container, one suite at a time (the parent web suite and the slice-1 exit share `apps/web/.next`):

| Suite | Database | Ports (API / web) |
|---|---|---|
| `pnpm e2e` (twice) | `openkin_e2e_p5b2` | 4431 / 3431 |
| `pnpm e2e:slice1` (twice) | `openkin_slice1_p5b2` | 4441 / 3441 |
| `./scripts/e2e-agent.sh` (once, `PGPASSWORD=rd`) | `openkin_e2e_agent_p5b2` | 4451 / — |

**`pnpm e2e`, the parent web suite (three projects; each run with a full `next build`).** 140 tests per project (420 in all); no retries locally.

| Run | Project | Pass | Fail | Flaky | Skipped | Of which fixme | Of which by design | Time |
|---|---|---|---|---|---|---|---|---|
| 1 | `desktop-chromium` | **132** | 0 | 0 | 8 | 6 | 2 (the two phone-only checks: Today's Answer and the Requests sheet in the bottom 40 %) | 4.5 min (all projects, with the build) |
| | `iPhone 14` (emulated on Chromium) | **131** | 0 | 0 | 9 | 6 | 3 (`hig` at 1024 and 1440 px, `pwa` no-horizontal-scroll: desktop resizes) | |
| | `Pixel 7` | **131** | 0 | 0 | 9 | 6 | 3 | |
| 2 | `desktop-chromium` | **132** | 0 | 0 | 8 | 6 | 2 | 4.6 min |
| | `iPhone 14` | **131** | 0 | 0 | 9 | 6 | 3 | |
| | `Pixel 7` | **131** | 0 | 0 | 9 | 6 | 3 | |

Totals: **394 passed, 0 failed, 0 flaky, 26 skipped, twice** (the same counts as the lead's counsel-fix run, `04-implementation-notes.md` "Batch 2 counsel fixes"). The skips: 18 `test.fixme` journeys (6 per project, `batch2.fixme.spec.ts`: a child's day ×2, Activity ×2, Add a child, Connect devices, all later slices) and 8 project-specific checks.

Per spec, per project (both runs identical): `quality-gate` 63 (27 routes × EN and FR, plus 9 teen-sweep paths), `today` 10 / 11 / 11, `requests` 11 / 12 / 12, `pwa` 12 / 11 / 11, `hig` 7 / 5 / 5, `rules` 6, `connect` 6, `auth` 5, `a11y` 4, `i18n` 3, `removal-protection` 2, `track-routes` 2, `rules-protected` 1 (desktop / iPhone 14 / Pixel 7 where they differ).

**`pnpm e2e:slice1`, the slice-1 exit (OK-126; desktop Chromium, the real `rd-agent`, the API and the worker; no retry).**

| Run | Result | Wall (incl. web build) | Test | Link → code shown | Approve on `/connect` (keyboard) | Enrol after approve | Rule: save → agent applied | Rule: save → heartbeat reports it | Ask (`rd-agent ask`) | Answer +15 → agent shows it | Stop → usage uploaded | Stop → Today shows it |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| a | **1 passed** | 83 s | 1.1 min | 109 ms | 1.84 s | 117 ms | **297 ms** | **316 ms** | 39 ms | **174 ms** | 55 ms | 129 ms |
| b | **1 passed** | 82 s | 1.1 min | 107 ms | 1.75 s | 203 ms | **290 ms** | **312 ms** | 61 ms | **186 ms** | 110 ms | 175 ms |

The bound is 60 s for each of the bold timings (OK-126 AC1, AC2); both runs are about 200 times inside it. About 63 s of each run is step 7's wait: the agent counts whole minutes of the foreground app. Step 4 also asserted the counsel's CCb-1 (the agent reports `unsupported`, `platform_guard_missing`, policy `on`; the device row `unsupported`; Protection reads "Not supported on this computer yet."). Timings are written to `tests/e2e/.out/slice1/timings.json` (here under the run's `E2E_LOG_DIR`).

**`./scripts/e2e-agent.sh`, the real agent ↔ the real API (no browser), once: `E2E Track OK`, `E2E Family OK`, `E2E OK`** (223 s, of which 150 s is the simulated Track session).

| Phase | Line the script printed | Checks |
|---|---|---|
| Track | `sessions=1 buckets=4 tracked_seconds=149 app_usage=2 screenshots=1 rejected=0 pending=0` | one stopped session, buckets, tracked ≤ wall clock, a blurred screenshot, nothing rejected or pending |
| Family: link, enrol, rules | `revision 0 -> 1 in 233 ms; protection=unsupported policy=on stale=false guard=ok db_revision=2 db_protection=unsupported key+fingerprint=1 401s=0 track_events=0` | `rd-agent login` + approval through the API with the nonce and the attestation, enrolment with its own key, every call signed (0 × 401), the long-poll wakes on a rules PUT (≤ 5 s), the removal guard fed, CCb-1's `unsupported` on both sides, no Track event from a family device |
| Family: ask → answer (OK-125) | `ask: code=sent … again=request_open parent_sees=open/15/Finishing my build answer_in=396ms latest=approved detail="+15 min from Ana" bonus=15 effective_budget 120 -> 135 db_bonus=15 db_status=approved` | the second ask refused, the parent's list shows it, the answer reaches the agent in **396 ms**, the signed bonus +15 |
| Family: usage (OK-117) | `usage: seq=1 accepted_days=1 rejected_days=0 rejected_items=0 dropped=0 pending=0 db_days=1 db_minutes=1 db_app_rows=1 db_category_rows=1 4xx=0` | the day accepted, nothing rejected or dropped |


**Flakes:** none. No test failed, retried or changed result across the five runs. FLAKE-1 (the sign-out race, §4.1) stayed fixed: `auth` › signing out ends the session passed 6 of 6 (two runs × three projects).

### 1.0 Slice 2g counsel and UAT fixes (code v1.2; 2026-11-02)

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

PRD journeys (`01-prd.md` §4) and stories. ✅ pass · ❌ fail (product bug, §4) · ⏸ fixme (screen not built yet) · — not run in that project by design. (fixed BUG-n): failed on the first run, passes since the fix. **v1.2 (Batch 2):** the matrix lists the suite as it stands at `13c0667`; the Batch 2 fixmes that the screens turned on are now real rows (Today, Rules, Requests, `/connect`), the old pre-SDLC Today rows are replaced by OK-121's, and the slice-1 exit is the last row. Results: both runs of 05 §1.0a (identical).

| # | Journey (PRD / story) | Spec › test | desktop-chromium | iPhone 14 | Pixel 7 |
|---|---|---|---|---|---|
| 1 | **P2.2 Today (OK-121 AC1, AC2, AC8):** the date and "The Morenos"; Maya's card: "12 · … online", time left, `role="meter"` with its text, up to three apps with time | `today` › header, then Maya’s under-13 card… | ✅ | ✅ | ✅ |
| 1 | Sam (teen) shows categories only; no seeded app, site or title anywhere in the DOM (OK-121 AC3, FR-5) | `today` › Sam (a teen) sees categories only… | ✅ | ✅ | ✅ |
| 1 | Leo: "No devices yet. Add Leo's computer to see today here." with Connect devices (OK-121 AC5) | `today` › Leo has no devices… | ✅ | ✅ | ✅ |
| 1 | A child's name opens their day | `today` › a child’s name opens their day | ✅ | ✅ | ✅ |
| 1 | Today in fr-CA: date, durations ("1 h 30"), meter text, no missing key (OK-121 AC8) | `today` › the date, the durations and the meter text follow fr-CA… | ✅ | ✅ | ✅ |
| 1 | The request banner "Maya asks for 15 more minutes" with the note; Answer opens Requests on it (OK-121 AC4) | `today` › "Maya asks for 15 more minutes"… | ✅ | ✅ | ✅ |
| 1 | Answer ≥ 44 px and in the bottom 40 % of 360×780 (NFR-21, OK-121 AC8) | `today` › Answer is at least 44 px… | — (phone check) | ✅ | ✅ |
| 1 | Keyboard only to Answer, focus visible | `today` › keyboard only: Tab to Answer… | ✅ | ✅ | ✅ |
| 1 | Board screenshot attached (DoD 6) | `today` › screenshot for the board checklist… | ✅ | ✅ | ✅ |
| 1 | Hidden → visible: exactly one `GET /v1/family/today`, the new time left without a reload (OK-121 AC6) | `today` › hidden then visible… | ✅ | ✅ | ✅ |
| 1 | The API fails: "That didn't work. Try again in a moment." + Retry (OK-121 AC7) | `today` › the API fails… | ✅ | ✅ | ✅ |
| 2 | Saving `kidshelpphone.ca/chat` in "Sites that aren't allowed" → 422 `protected_resource`, the alert "This is a help line. Openkin keeps help lines open for every child.", edits kept, nothing saved after reload (FR-77, OK-106, OK-112 AC5) | `rules-protected` | ✅ | ✅ | ✅ |
| 3 | A parent session on Track API routes (`/v1/projects`, `/v1/teams`, `/v1/me/sessions`) → 403 `not_available` (RK-9, OK-102 AC2) | `track-routes` › the API answers 403 | ✅ | ✅ | ✅ |
| 3 | A family parent opening a Track page (`/timesheets`, `/projects`, `/team`) lands on /family | `track-routes` › opening a Track page | ✅ (fixed BUG-1) | ✅ (fixed BUG-1) | ✅ (fixed BUG-1) |
| 4 | Signed out: `/family`, `/family/rules`, `/me/settings` → `/login?next=…`, and back to that page after sign-in | `auth` › opening … signed out (×3) | ✅ | ✅ | ✅ |
| 4 | A wrong password is refused, no session (E11) | `auth` › a wrong password | ✅ | ✅ | ✅ |
| 4 | Sign out (from the menu on phones): `/v1/me` → 401, `/family` needs sign-in again, Back shows no family data | `auth` › signing out ends the session | ✅ (FLAKE-1 fixed, §4.1) | ✅ | ✅ |
| 5 | fr-CA browser: sign-in and Today in French; no English left, no raw key (NFR-16) | `i18n` › the sign-in and Today pages render in French | ✅ | ✅ | ✅ |
| 5 | The page declares its language (`<html lang="fr…">`) | `i18n` › the page declares its language | ✅ (fixed BUG-2) | ✅ (fixed BUG-2) | ✅ (fixed BUG-2) |
| 5 | Durations in the fr-CA format ("1 h 30", "25 min") (OK-121 AC8; a fixme until Batch 2) | `i18n` › OK-121 AC8 | ✅ | ✅ | ✅ |
| 6 | axe (WCAG 2.0/2.1/2.2 A+AA tags), 0 serious or critical: **Today** | `a11y` › Today | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) |
| 6 | … **Rules** | `a11y` › Rules | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) | ✅ (fixed BUG-3) |
| 6 | … **Sign-in** | `a11y` › Sign-in | ✅ | ✅ | ✅ |
| 6 | … **Settings** (inset grouped list, large title, the tab bar on phones; OK-162 AC3) | `a11y` › Settings | ✅ | ✅ | ✅ |
| P3 | **Rules (OK-114 AC1–AC3):** tabs per child; Maya's Saturday, "Maya differs", "No limit", Reset to family; persisted after a reload; axe | `rules` › tabs per child… | ✅ | ✅ | ✅ |
| P3 | Keyboard only: arrows, Home, End between tabs; set and reset a day; ≥ 44 px on phones (OK-114 AC7) | `rules` › keyboard only: arrow keys between tabs… | ✅ | ✅ | ✅ |
| P3 | Stale save: Marc saved first → the reload prompt naming him; nothing overwritten (OK-114 AC4) | `rules` › a stale save… | ✅ | ✅ | ✅ |
| P3 | Network failure and a 503: "That didn't work…", the edits kept (OK-114 AC5) | `rules` › the network fails… | ✅ | ✅ | ✅ |
| P3 | Sam's tab: the same editor (OK-114 AC8) | `rules` › Sam’s budget editor… | ✅ | ✅ | ✅ |
| P3 | Rules in French (OK-114 AC6) | `rules` › labels, weekdays and durations… | ✅ | ✅ | ✅ |
| P1.4 | **`/connect` (OK-109b):** approve a code for Maya with the attestation, keyboard only, axe before and after; the token call then hands out the code once (AC1, AC3, AC5) | `connect` › approve a link code for Maya… | ✅ | ✅ | ✅ |
| P1.4 | Another network: Approve waits for "I'm in front of it" (AC2) | `connect` › on another network… | ✅ | ✅ | ✅ |
| P1.4 | "This isn't my child's computer" → refused, nothing connected (AC4) | `connect` › "This isn’t my child’s computer"… | ✅ | ✅ | ✅ |
| P1.4 | A code that expires while open → "This code expired. Start again on Maya's computer." (AC3) | `connect` › a code that expires while the page is open… | ✅ | ✅ | ✅ |
| P1.4 | No verified consent → the consent copy (AC3) | `connect` › no verified consent… | ✅ | ✅ | ✅ |
| P1.4 | `/connect` in French, no missing key, axe (AC5) | `connect` › the page reads in French… | ✅ | ✅ | ✅ |
| P2.3 | **Requests (OK-124):** Maya's request from Today's Answer, +15 with a note: "You said yes: +15 min", the row in the database, back on Today the banner is gone and the bonus counted (AC1, AC2, AC6) | `requests` › Maya’s request from Today’s Answer… | ✅ | ✅ | ✅ |
| P2.3 | Two parents at once: Marc +30 first, Ana's +15 → "Marc already answered: +30 min", Marc's 30 kept (AC3; OK-123 AC2) | `requests` › two parents at once… | ✅ | ✅ | ✅ |
| P2.3 | Expired while open: 410 → "Not answered", "This request expired before you answered.", then under Earlier (AC4, AC7) | `requests` › a request that expires while open… | ✅ | ✅ | ✅ |
| P2.3 | Network failure: the buttons stay, the note is kept (AC5) | `requests` › a network failure… | ✅ | ✅ | ✅ |
| P2.3 | Not now with no note: the body is the decision only | `requests` › Not now, with no note… | ✅ | ✅ | ✅ |
| P2.3 | Keyboard only; ≥ 44 px on phones (AC6) | `requests` › keyboard only: Tab to +15 min… | ✅ | ✅ | ✅ |
| P2.3 | Phones: the answers in a bottom sheet, in the bottom 40 % of 360×780 (NFR-21) | `requests` › on a phone the answers are filled bottom buttons… | — (phone check) | ✅ | ✅ |
| P2.3 | Offline nothing can be answered; back online it can (OK-149) | `requests` › offline, nothing can be answered… | ✅ | ✅ | ✅ |
| P2 | A teen's own request as asked (PRD §5.9): Sam's site and note, Allow and Not now | `requests` › a teen’s own request shows as asked… | ✅ | ✅ | ✅ |
| P2.3 | axe with the answers in view (DoD 5) | `requests` › axe: 0 serious or critical… | ✅ | ✅ | ✅ |
| P2.3 | The board screenshot attached (DoD 6) | `requests` › screenshot for the board checklist… | ✅ | ✅ | ✅ |
| P2.3 | Requests in fr-CA: copy, durations, no missing key, axe (AC6) | `requests` › the card, the answers and the note in fr-CA… | ✅ | ✅ | ✅ |
| 9 | **PWA (OK-149 AC3):** the manifest is valid and linked, icons from the lamp mark (CDP manifest parse: no errors) | `pwa` › the manifest is valid… | ✅ | ✅ | ✅ |
| 9 | A service worker controls the app | `pwa` › a service worker controls the app | ✅ | ✅ | ✅ |
| 9 | Today · Rules · Places · Family: the tab bar on phones, the sidebar at ≥ 1024 px; Places "Coming soon" (AC1, AC2) | `pwa` › Today · Rules · Places · Family in the tab bar… | ✅ | ✅ | ✅ |
| 9 | The header: the family name and the notification slot (AC7) | `pwa` › the header shows the family name… | ✅ | ✅ | ✅ |
| 9 | No horizontal scroll at 360, 390, 768, 1023, 1024, 1280, 1440 px on Today, Places, Family (NFR-21) | `pwa` › no horizontal scroll from 360 to 1440 px… | ✅ | — (desktop resizes) | — (desktop resizes) |
| 9 | Offline: the cached Today, "You're offline. Showing Today as of …", "Connect to the internet to change rules.", no enabled control, axe 0 serious (AC4) | `pwa` › offline, reopening shows the cached Today… | ✅ | ✅ | ✅ |
| 9 | Another family page opened offline lands on the cached Today | `pwa` › another family page opened offline… | ✅ | ✅ | ✅ |
| 9 | Rules: going offline disables Save with the reason; online enables it (AC4) | `pwa` › when the network drops on Rules… | ✅ | ✅ | ✅ |
| 9 | Only `/v1/family/today` is cached (AC5) | `pwa` › only Today is cached from the API | ✅ | ✅ | ✅ |
| 9 | After sign-out `caches.keys()` is empty and offline shows no family data (AC5) | `pwa` › after sign-out the cache is empty… | ✅ | ✅ | ✅ |
| 9 | Own origins only, worker and manifest included (NFR-5) | `pwa` › the app, its worker and its manifest… | ✅ | ✅ | ✅ |
| 9 | axe on Places and Family | `pwa` › Places and Family have no serious… | ✅ | ✅ | ✅ |
| 10 | **Quality gate (OK-150a AC1, AC2, AC4):** every route in the router table (27), in EN and in FR: axe 0 serious/critical, no `[i18n]` warning or raw key, `lang`, own origins only (54 per project) | `quality-gate` › axe, catalogue and own origins only | ✅ 54/54 | ✅ 54/54 | ✅ 54/54 |
| 10 | Teen DOM sweep on the 9 paths that can show Sam, Requests with his own request excepted (OK-150a AC3, FR-5) | `quality-gate` › shows none of Sam’s seeded detail | ✅ 9/9 | ✅ 9/9 | ✅ 9/9 |
| P2.5 | A child's day, under 13: apps with rule notes (OK-131 AC1) | `batch2.fixme` › under-13: Maya’s day… | ⏸ | ⏸ | ⏸ |
| P2.5 | A child's day, teen: categories only, DOM tier test (OK-131 AC2) | `batch2.fixme` › teen: Sam’s day… | ⏸ | ⏸ | ⏸ |
| — | Activity, under 13: tabs Websites \| Apps and social, footer (OK-137) | `batch2.fixme` › under-13: Maya’s activity… | ⏸ | ⏸ | ⏸ |
| — | Activity, teen: by category, blocked count only, no seeded string (OK-138) | `batch2.fixme` › teen: Sam’s activity… | ⏸ | ⏸ | ⏸ |
| P1.3 | Add a child: Québec hint, Continue → Step 2 of 3 (OK-141) | `batch2.fixme` › Québec hint… | ⏸ | ⏸ | ⏸ |
| P1.4 | Connect devices: four options with status in the name (OK-145) | `batch2.fixme` › four device options… | ⏸ | ⏸ | ⏸ |
| 7 | **Slice 2g, HIG shell (OK-162 AC7, NFR-21):** at ≥ 1024 px the Main navigation is the 260px sidebar, the tab list hidden, the selected row `tint.soft` with the tint label; on phones the tab bar Today · Rules · Places · Family is fixed to the bottom, ≥ 49px, 44px tabs, marks the current tab, navigates, and hides under the open menu sheet | `hig` › wide screens get the 260px sidebar… | ✅ | ✅ | ✅ |
| 7 | HIG tokens, light (OK-162 AC1, AC2): body `rgb(242, 242, 247)` (`bg.grouped`), `--tint` `#b4460c`, the system font stack, no Figtree | `hig` › the page background is the grouped… | ✅ | ✅ | ✅ |
| 7 | No fake status bar or home indicator, no request to Google Fonts (OK-162 AC5, NFR-5) | `hig` › no fake status bar or home indicator… | ✅ | ✅ | ✅ |
| 7 | Settings opens with the "Account" inset grouped section (OK-162 AC3) | `hig` › Settings opens with the account… | ✅ | ✅ | ✅ |
| 7 | At 1024 px: the sidebar, no tab bar and **no horizontal scroll** on Today, Rules, Removal protection and Settings (OK-162 AC7) | `hig` › at 1024px: the 260px sidebar… | ✅ | — (desktop only) | — (desktop only) |
| 7 | The same at 1440 px (OK-162 AC7) | `hig` › at 1440px: the 260px sidebar… | ✅ | — (desktop only) | — (desktop only) |
| 7 | Dark mode (`prefers-color-scheme: dark`): body `#000000`, label white, `--tint` `#ff8a4c`; the filled "Sign in" button is ink `#0B0C0F` on `#FF8A4C`; the selected sidebar row is `#3A2015` with the dark tint (OK-162 AC1, AC8) | `hig` › dark mode: the dark grouped background… | ✅ | ✅ | ✅ |
| 8 | **Slice 2g, removal protection (OK-164 AC1–AC3, AC5, AC7; FR-7, FR-87; NFR-21, NFR-22):** a parent whose sign-in is 10 minutes old opens Removal protection; turns protection on through "Confirm it's you" (a wrong password refused in the sheet); allows a removal for 10 minutes; shows a one-time 8-digit parent code that is gone when the sheet closes and never in the URL or web storage; axe on the page and both sheets | `removal-protection` › turn on through "Confirm it’s you"… | ✅ | ✅ | ✅ |
| 8 | Rules › Removal protection: the "Protection" row shows On, Off or "On for n of m devices" and opens `/family/protection`, which selects Rules (OK-164 AC5, DEF-UAT-2G-03) | `removal-protection` › Rules › Removal protection shows the summary… | ✅ | ✅ | ✅ |
| S1 | **Slice-1 exit (OK-126 AC1–AC4), `pnpm e2e:slice1`:** the real `rd-agent` links (`login`), Ana approves on `/connect` keyboard only, the agent enrols with its own key (`0600`); a budget saved on Rules is applied by the agent and reported by its heartbeat ≤ 60 s; the agent reports protection `unsupported` and Protection reads "Not supported on this computer yet." (CCb-1); `rd-agent ask` 15 → +15 on Requests → the agent shows the yes and its signed budget grows by 15 ≤ 60 s; the agent stops and uploads; Today's time left follows after a focus refresh | `slice1-exit` › slice 1 exit: link and approve on /connect… | ✅ (runs a, b) | — (desktop only) | — (desktop only) |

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

### 2.3 Batch 2 (slice 1) coverage per story and acceptance criterion (v1.2)

Where each AC is proved: **E2E** (`pnpm e2e`, three projects), **S1** (the slice-1 exit, `pnpm e2e:slice1`, desktop Chromium with the real agent), **A↔A** (`scripts/e2e-agent.sh`, the real agent against the real API, no browser), **API** (integration, real PostgreSQL), **Unit** (web, contracts, Rust), **UAT** (06 scripts; dry-run in 06 §4.3). Test counts are from `04-implementation-notes.md` (the story sections, "Batch 2 review fixes" and "Batch 2 counsel fixes").

#### Screens

**OK-149, PWA shell, navigation and offline Today (NFR-14, NFR-21, NFR-5)**

| AC | What | E2E | Unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | Tab bar Today · Rules · Places · Family on phones, the sidebar at ≥ 1024 px; no horizontal scroll 360–1440 px | `pwa` › Today · Rules · Places · Family…; › no horizontal scroll from 360 to 1440 px (desktop project resizes); `hig` › wide screens… | `misc.test.ts` (`familyTabs`), `hig.test.tsx` | UAT-26, UAT-42 | ✅ |
| 2 | Places "Coming soon" | `pwa` › Today · Rules · Places · Family… | `offline.test.tsx` | UAT-26 | ✅ |
| 3 | Installable, lamp icons | `pwa` › the manifest is valid… (CDP `Page.getAppManifest`: no errors); › a service worker controls the app | `manifest.test.ts` | UAT-26 | ✅; a Lighthouse CI run → OK-153 |
| 4 | Offline: the cached Today, "You're offline. Showing Today as of 16:05.", every write disabled with "Connect to the internet to change rules." | `pwa` › offline, reopening shows the cached Today…; › another family page opened offline…; › when the network drops on Rules…; `requests` › offline, nothing can be answered… | `sw.test.ts`, `offline.test.ts`, `offline.test.tsx` | UAT-26, UAT-41 (FR) | ✅; the FR wording is an owner item (DEF-UAT-B2-02) |
| 5 | Only Today is cached; cleared at sign-out | `pwa` › only Today is cached from the API; › after sign-out the cache is empty… | `sw.test.ts` (401 forgets it, CR2b-10) | UAT-26 | ✅ |
| 6 | HIG tokens, contrast | `hig` (7 on desktop); axe colour-contrast on every route (`quality-gate`) | `tokens.test.ts` | UAT-36 (2g) | ✅ |
| 7 | Family name and the notification slot in the header | `pwa` › the header shows the family name… | `offline.test.tsx` | UAT-26 | ✅ |

**OK-109b, `/connect` approval (FR-18, FR-78; NFR-15, NFR-16, NFR-21)**

| AC | What | E2E | Unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | "Is this code ABCD-EFGH? Only approve if it is on the screen in front of you.", the picker, the statement | `connect` › approve a link code for Maya…; S1 step 2 (the code the real agent printed) | `connect.test.tsx` (11) | UAT-21 | ✅ |
| 2 | Another network: "Are you sitting in front of it?" before Approve | `connect` › on another network… | `connect.test.ts` | UAT-21 step 3 (needs a second network; covered by e2e) | ✅ |
| 3 | Connected; 410 "This code expired. Start again on Maya's computer."; 403 consent copy | `connect` › approve…; › a code that expires…; › no verified consent… | `connect.test.ts` | UAT-21 steps 4, 6 | ✅ |
| 4 | "This isn't my child's computer" → "Refused. Nothing was connected." | `connect` › "This isn’t my child’s computer"… | `connect.test.tsx` | UAT-21 step 7 | ✅ |
| 5 | EN and FR; the code spelled out; keyboard only; axe | `connect` › approve… (keyboard only, axe before and after); › the page reads in French…; S1 step 2 (keyboard only) | `connect.test.ts` (spoken code) | UAT-21, UAT-41 | ✅ |

**OK-114, Rules (thin) (FR-21, FR-22)**

| AC | What | E2E | Unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | Tabs Everyone · Maya · Leo · Sam (creation order since CR1b-9), Mon–Sun bars in the catalogue format | `rules` › tabs per child… | `rules.test.ts` (19), `rules.test.tsx` (14) | UAT-22 | ✅ |
| 2 | Saturday 4 h for Maya: "Saved. Maya's devices will use the new rules within a minute.", "Maya differs", Reset to family | `rules` › tabs per child…; S1 step 4 (today's weekday, then the agent) | `rules.test.ts` | UAT-22 | ✅ |
| 3 | "No limit" | `rules` › tabs per child… | `rules.test.ts` | UAT-22 | ✅ |
| 4 | Stale save names who saved ("…Reload to see Marc's changes.") | `rules` › a stale save (Marc saved first)… | `rules.test.ts` (`staleSaver`), API (`updated_by_name`, CR1b-9) | UAT-22 | ✅ (the name since CR1b-9) |
| 5 | Network failure keeps the edits | `rules` › the network fails… | `rules.test.ts` | UAT-22 | ✅ |
| 6 | FR | `rules` › labels, weekdays and durations… | `rules.test.ts` (FR durations) | UAT-41 | ✅ |
| 7 | `tablist` with arrows, text values, the badge announced, ≥ 44 px on phones, axe | `rules` › keyboard only…; `a11y` › Rules | `rules.test.tsx` | UAT-22, UAT-42 | ✅ |
| 8 | Sam's tab: the same editor | `rules` › Sam’s budget editor… | `rules.test.tsx` | UAT-22 | ✅ |

**OK-121, Today (FR-31, FR-5)**

| AC | What | E2E | Unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | Date, "The Morenos", one card per child: initial and colour, "12 · MacBook online", "25 min left of 3 h", a meter | `today` › header, then Maya’s under-13 card… | `today.test.ts`, `today.test.tsx` | UAT-23 | ✅ (the age from the server since the OK-121 follow-up) |
| 2 | Under-13: up to three apps with time | `today` › header, then Maya’s… | `today.test.ts` | UAT-23 | ✅ |
| 3 | Teen: categories only; DOM tier test | `today` › Sam (a teen) sees categories only…; `quality-gate` › teen sweep on `/family` | `today.test.tsx`, API type test (`OpenRequestCategoryDTO`) | UAT-23 (SG) | ✅ |
| 4 | Banner "Maya asks for 15 more minutes", the note, Answer → Requests on it | `today` › "Maya asks for 15 more minutes"…; `requests` › Maya’s request from Today’s Answer… | `today.test.ts` | UAT-24 | ✅ |
| 5 | No devices: "No devices yet. Add Leo's computer to see today here." | `today` › Leo has no devices… | `today.test.tsx` | UAT-23 | ✅ |
| 6 | Hidden → visible: one GET, new time left | `today` › hidden then visible…; S1 step 7 (after the agent's usage) | `today.test.ts` (`onBecameVisible`) | UAT-23 | ✅ |
| 7 | API fails: "That didn't work. Try again in a moment." + Retry | `today` › the API fails… | `today.test.tsx` | UAT-23 | ✅ |
| 8 | EN/FR (fr-CA durations); meter `aria-valuetext`; banner landmark; Answer ≥ 44 px in the bottom 40 % at 360×780 | `today` › the date, the durations and the meter text follow fr-CA…; › Answer is at least 44 px… (phones); › keyboard only…; `i18n` › OK-121 AC8 | `today.test.ts` | UAT-41, UAT-42 | ✅ |

**OK-124, Requests (FR-36)**

| AC | What | E2E | Unit | UAT | Status |
|---|---|---|---|---|---|
| 1 | "Maya asks for more time", "2 min ago · 25 min left today", the note, +15 / +30 / +60 / Not now, the note field | `requests` › Maya’s request from Today’s Answer… | `requests.test.ts` (26), `requests.test.tsx` (15) | UAT-24 | ✅ |
| 2 | +15 → "You said yes: +15 min"; the Today banner goes | `requests` › Maya’s request…; S1 step 6 (and the real agent's +15) | `requests.test.ts` | UAT-24 | ✅ |
| 3 | Marc first → "Marc already answered: +30 min" | `requests` › two parents at once… | `requests.test.ts` (`outcomeOfError`, first name) | UAT-25 | ✅ |
| 4 | Expired: "Not answered", no buttons | `requests` › a request that expires while open… | `requests.test.ts` | UAT-25 | ✅ |
| 5 | Network failure: the buttons stay | `requests` › a network failure… | `requests.test.tsx` | — (e2e only; mocked) | ✅ |
| 6 | EN/FR, the labelled group, the live region, the counter, axe | `requests` › keyboard only…; › axe…; › the card, the answers and the note in fr-CA… | `requests.test.tsx` | UAT-24, UAT-41 | ✅ |
| 7 | 410 while open → "This request expired before you answered." | `requests` › a request that expires while open… | `requests.test.ts` | UAT-25 | ✅ |
| (NFR-21) | Phones answer in a bottom sheet, the buttons in the bottom 40 % | `requests` › on a phone the answers are filled bottom buttons… (phones) | — | UAT-42 | ✅ |

**OK-150a, the quality gate on every route (NFR-15, NFR-16, NFR-5, FR-5)**

| AC | What | E2E | Unit | Status |
|---|---|---|---|---|
| 1 | Every route in the router table, EN and FR, three projects, axe 0 serious/critical | `quality-gate`: 27 routes × 2 languages per project (54) | `routes.test.ts` (the table equals the pages) | ✅ 162/162 per run |
| 2 | Catalogue parity (web and server), 0 `[i18n]` warnings in fr-CA | `quality-gate` (each route) | `catalogues.test.ts` | ✅ |
| 3 | Teen DOM sweep on every route that can show Sam (his own request excepted on Requests) | `quality-gate` › 9 sweep paths per project | `routes.test.ts` (`teenOwnRequests` only on Requests) | ✅ 27/27 per run |
| 4 | Own origins only; the dependency allow-list | `quality-gate` (each route); `pwa` › the app, its worker and its manifest… | `dependencies.test.ts` | ✅ |

**OK-126, the slice-1 exit (FR-21, FR-29, FR-36, NFR-11, NFR-24)**

| AC | What | Where | Status |
|---|---|---|---|
| 1 | Link → approve on `/connect` → enrol → a rule saved on Rules: the heartbeat reports the revision ≤ 60 s (Linux) | S1 steps 1–4; A↔A (through the API) | ✅ Linux; **the nightly Windows/macOS half → OK-126b** (gap G-B2-1) |
| 2 | Ask 15, +15 on Requests: the agent shows the yes and the new time left ≤ 60 s | S1 steps 5–6; A↔A step 5 | ✅ |
| 3 | Usage uploaded → Today's new time left after a focus refresh | S1 step 7 | ✅ |
| 4 | A failing step names itself and its timings | `test.step` per step, `timings.json`; checked by fault injection (04 notes) | ✅ |
| 5 | ~~The OS keyring path on the nightly runs~~ | **Moved to OK-126b** (CR1b-2) | Backlog (§2.4) |

#### Server and contracts

| Story | ACs and where each is proved | UAT | Status |
|---|---|---|---|
| **OK-155** write path for public routes | AC2 one `public-write:` test per writer, family B byte-for-byte unchanged; AC3 410/404, nothing written; AC4 RLS fail-closed 500 with no detail; AC5 the registry equals the routes — API `public-writes.test.ts` (17) | UAT-21 (enrol is a public write) | ✅ |
| **OK-109a** link API with the attestation | AC1–AC8 API `device-link-attestation.test.ts` (16: HMAC fingerprint, /24 prefix, 5-min TTL frozen at 4:59/5:01, nonce, attestation 422, consent 403, one code, deny 403); E2E `connect`; S1 | UAT-21 | ✅; the AC5 key name is an owner item (CR1b-17) |
| **OK-110a** one device, one child | AC1 409 `device_bound` EN/FR, and the approval/enrol race (CR1b-1, advisory lock + partial unique index 069); AC2 the reinstall fold (Today counts 30, not 50; apps and categories folded too, CR1b-7); AC3 no fingerprint in any response — API `one-device-one-child.test.ts`, `device-auth-hardening.test.ts` | UAT-21 step 5 | ✅ |
| **OK-111** enrolment with a device key | AC1 key set current + next; AC2 `x-ok-sig` (±5 min, path, method, body); AC3 410, 429; AC4 android/ios; AC5 revoked → 401 at once — API `device-enrolment.test.ts` (21), contracts `device-signature.test.ts` (10); D1 refusals carry `server_time` and a `Date` (CR2b-1) | UAT-21 step 4 | ✅; desktop key binding is a recorded deviation (CR2b-6 → OK-220, OK-221) |
| **OK-156** heartbeat.v1 | AC1–AC6 API `heartbeat.test.ts` (16 + D4 bucket picked by the server, skew clamp), contracts `heartbeat.test.ts`; two API tasks share the Postgres buckets (AC6); `protection-min-version.test.ts` (CCb-1) | UAT-27, UAT-40 | ✅ |
| **OK-122** device requests | AC1–AC8 API `device-requests.test.ts` (19) and `device-limits.test.ts` (D2 `client_request_id`, D3 `local_date`/`request_stale`, CCb-3 minor rule); contracts `device-requests.test.ts` | UAT-24, UAT-39 | ✅ |
| **OK-123** answer a request | AC1–AC7 API `request-answers.test.ts` (27: five parallel races per round, expiry at 00:20, `child_inbox`, 410) | UAT-24, UAT-25 | ✅ |
| **OK-160** the device reads its requests | AC1–AC4 API `device-request-reads.test.ts` (14: own child only, 404 otherwise, ETag/304, `answer_to_device_seconds`) | UAT-24 step 6 | ✅ |
| **OK-161** keep-list records never cascade-deleted | AC1–AC4 API `keep-list.test.ts` (11); AC5 retention → OK-148 (`todo`) | — (DB) | ✅ (AC5 deferred) |
| **OK-118** zod ↔ Rust contracts, no stealth | Registry `contracts.json`; TS `contract-fixtures.test.ts` (Ajv against the exported JSON Schema since CR1b-8; the CCb-3 minor rule) and Rust `tests/contract_fixtures.rs` (8); `no-stealth.test.ts` (51 schemas) | — (CI) | ✅; AC5 (release-job check) → E2 (no release job yet) |

#### Rust agent

| Story | ACs and where each is proved | UAT | Status |
|---|---|---|---|
| **OK-157** link and enrol | AC1 fingerprint per OS (`machine_id.rs`, stubbed sources); AC2 key in the store, `0600` on Linux (`setup.rs`; S1 asserts the mode); AC3 expired and refused messages (`setup.rs`, `i18n.rs`); AC4 every device call signed (`api.rs`, node:crypto vectors in `device_key.rs`); AC5 FR strings — A↔A, S1 | UAT-21 | ✅ Linux file store; **the keychain path is never run** (OK-126b) |
| **OK-115b** sync loop, signed calls, Track stop | AC1–AC6 `family_agent/tests.rs` (scripted server, fake clock), `tests/family_sync.rs` (real HTTP, every signature checked, the D1 clock lockout test), `runtime/tests.rs` (Track stop); A↔A (revision 0 → 1 in ~250 ms); S1 step 4 | UAT-27 | ✅ |
| **OK-117** usage.v1 producer | AC1–AC5 `family_usage/tests.rs` (16), `family_agent/tests.rs` (7); A↔A (0 rejected days, items or 400s); S1 step 7 | UAT-27 step 4 | ✅ (Linux counts only with `--simulate`) |
| **OK-125** ask and show the answer | AC1 `rd-agent ask` and the tray menu (minimal); AC2 the answer with the ETag, the budget only from the signed bonus; AC3 the offline queue (D2, D3, 7-day drop, CCb-2 bounded day); AC4–AC6 refusals with their words, never queued — `family_requests/tests.rs` (23), `family_agent/tests.rs`, `tests/family_sync.rs`; A↔A step 5; S1 steps 5–6 | UAT-24, UAT-25, UAT-39 | ✅ CLI; the tray is compiled, not run under a display (manual, `tests/native/README.md` §1.1) |

### 2.4 Batch 2 gaps (v1.2)

| # | Gap | Action / owner |
|---|---|---|
| **G-B2-1** | **OK-126b: no nightly Windows or macOS run, and the OS keychain path (OK-157 AC2, the `keychain` feature) is never executed.** The exit job runs on Linux with the `0600` file store. | Backlog OK-126b (E2/E4 hardening, 5 points): plan and skeleton in `tests/native/README.md` §5. Until then, UAT-21, UAT-24 and UAT-27 on a Windows 11 and a macOS machine with a tray build are the only check. |
| **G-B2-2** | **The child's UI is E2:** the tray's "Ask for 15/30/60 more minutes" and its tooltip are compiled but never run under a display; no AskMore popover, lock screen, child home or "What my parent can see" (OK-202, OK-203, OK-129, OK-139). The first-run notice that names the account holders (FR-1, checklist B2-02) is not in the CLI. | E2 (OK-202, OK-203); the stubbed-bridge popover plan in `tests/native/README.md` §1; tray steps are manual in UAT (§1.1 there). |
| **G-B2-3** | **Android and iOS:** no child app (E5, E8). The link and enrol schemas accept `android`/`ios` (OK-111 AC4, API only). | E5, E8; `tests/native/README.md` §2–§4. |
| G-B2-4 | **The slice-1 exit runs on desktop Chromium only**; the screens' phone layouts are covered by their own specs (iPhone 14, Pixel 7 emulated on Chromium), not with the real agent. Real Safari (WebKit) is still not run. | Add a `webkit` project once CI installs it (§5). |
| G-B2-5 | **The offline ask (OK-125 AC3, D2, D3) is not in a headless run** with the real API: it is in the Rust unit and HTTP-stub tests, and in UAT-39 (dry-run: pass). | Add an "API down" step to `e2e-agent.sh` (stop the API, ask, restart, assert one row with `client_request_id`). Owner: OK-126b or the next agent story. |
| G-B2-6 | **One machine, one fingerprint:** every simulated computer on a test machine has the same install fingerprint, so a second child's real agent can't be connected from it (409 `device_bound`, by design). The agent's EN strings are therefore checked only by Rust unit tests (Maya's language is fr-CA). | A second VM in UAT; OK-147 (seed v2) can add an EN child with a computer. |
| G-B2-7 | **Removal protection is "unsupported" on every desktop** (CCb-1): the agent enforces the signed policy but reports `unsupported` until OK-220/OK-221 ship a platform guard; the Protection screen says "Not supported on this computer yet". | Correct by design; UAT-40. `FAMILY_PROTECTION_MIN_VERSIONS` is set when OK-220/OK-221 ship. |
| G-B2-8 | Cross-device "time left as of last sync" (FR-22): the agent's time left counts only its own computer (no used minutes in the signed `facts`). | Reported by OK-125; E2. |
| G-B2-9 | No e2e for a teen's unblock answered by the real agent, or for "Allow" on a site reaching the agent's signed grants. | API (`request-answers.test.ts` AC3) and the mocked `requests` › a teen’s own request… cover it; OK-135 owns the unblock screens. |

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

### The slice-1 exit and the agent ↔ API end to end (v1.2)

Both need Rust stable (`cargo build -p rd-agent`, which the slice-1 setup runs itself unless `E2E_AGENT_BIN` names a binary) and `psql`. Give each its own database (the slice-1 guard accepts a name containing `e2e` or `slice1`) and ports, and don't run either at the same time as `pnpm e2e` in one checkout: the slice-1 exit builds the same `apps/web/.next`.

```bash
# The slice-1 exit (OK-126): fresh database and seed, API, worker, production web build, the real agent.
E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_slice1_me E2E_API_PORT=4441 E2E_WEB_PORT=3441 E2E_LOG_DIR=/tmp/slice1-logs pnpm e2e:slice1
# → 1 passed (about 1.3 min; 63 s of it is the agent counting one whole minute). Timings: $E2E_LOG_DIR/timings.json

# The real agent against the real API, Track then family (OK-157, OK-115b, OK-117, OK-125; CCb-1).
PGPASSWORD=rd E2E_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_e2e_agent_me E2E_PORT=4451 ./scripts/e2e-agent.sh
# → "E2E Track OK", "E2E Family OK", "E2E OK" (about 4 min). E2E_FAMILY=0 runs the Track half only.
```

`e2e-agent.sh` drops and re-creates its database itself (`psql` on `${E2E_DATABASE_URL%/*}/postgres`, hence `PGPASSWORD`), runs the API and the worker in their own process groups (its exit trap stops them), and prints one line per family check (`family: revision 0 -> 1 in … ms … protection=unsupported policy=on … 401s=0`, `ask: code=sent … answer_in=… effective_budget 120 -> 135`). Set `CARGO_TARGET_DIR` (or `CARGO_INCREMENTAL=0`) when two checkouts build the agent at once (04 notes, "Batch 2 review fixes (server/web)").

### In CI

`.github/workflows/ci.yml` has, besides the unit and API jobs: **`slice1-exit` — "Slice 1 exit (OK-126)"** (Postgres 16 service, the Rust toolchain with `Swatinem/rust-cache`, `cargo build -p rd-agent`, Chromium, `REMOVAL_PROTECTION_DEFAULT=on`, `pnpm e2e:slice1`; `.out/slice1` uploaded; blocking), **`e2e` — "Agent ↔ API end to end"** (`scripts/e2e-agent.sh`, then `e2e-browser.sh`), **`contracts` — "Contracts (zod ↔ Rust)"** (OK-118; blocking) and **`batch1-exit`**. **None of them has run on GitHub for Batch 2:** the repository's Actions runners are unavailable at the moment (minutes/billing), so every result in §1.0a is from this container. The owner restores Actions and makes the jobs required on `main` (README §4.4, §7.4).

Job **`web-e2e` — "Parent web E2E (Playwright)"**: a Postgres 16 service,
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

### 4.2 Batch 2 (v1.2)

**No product bug failed a test** in the five runs (§1.0a), and **no flake**: every non-fixme test passed in both `pnpm e2e` runs on the three projects, and the slice-1 exit passed both times without a retry (it has none). The Batch 2 UAT dry-run (06 scripts §4.3) found two Minor copy defects and five information items, none of which blocks Batch 2:

| ID | Severity | Where | What | Status / owner |
|---|---|---|---|---|
| DEF-UAT-B2-01 | Minor (child-facing copy, FR) | `agent/crates/rd-agent-core/src/i18n.rs` `answer_from` ("+{minutes} min de {name}"); `family_requests.rs` passes `answered_by_name` | The agent's answer line uses the parent's full display name and, in French, no elision: « +15 min de Ana Moreno ». The web shows the first name ("Marc already answered"). The e2e runs don't see it: `e2e-agent.sh`'s parent is named "Ana" and its child is English; the slice-1 exit checks only `+15 min` | Open: OK-125 follow-up (first name and « d’ » before a vowel, or a server `given_name`: the OK-124 gap) |
| DEF-UAT-B2-02 | Minor (FR wording) | `apps/web/src/lib/messages/fr.ts` `offline.asOf` | « Vous êtes hors ligne. Voici Aujourd’hui tel qu’à 21 h 21. » is not idiomatic | Open: owner wording (README §7.4), with OK-149's CCb-10 label |
| F-B2-1 – F-B2-5 | Info | 06 scripts §4.3 | A stop upload inside the usage limit waits for the next run; `--simulate` names apps by id; the UAT SQL for an expiry; a queued ask refused on reconnect as specified; no first-run notice in the CLI (E2) | Notes; F-B2-2 to be checked on Windows/macOS at UAT |

### 4.1 Slice 2g (v1.1)

No product bug failed a test in the three runs. The flake, and what the UAT dry-run found on the same screens and routes (06 scripts §4.2):

| ID | Severity | Where | What | Status / owner |
|---|---|---|---|---|
| **FLAKE-1** | Minor (test flake; a navigation race, no data exposed) | `apps/web/src/components/shell/AppShell.tsx` `signOut()` and `apps/web/src/lib/api.ts` `redirectForAuth()`; test `auth.spec.ts` › signing out ends the session | **Reproduced:** `--repeat-each 30` → 4 failures of 90, all on `desktop-chromium` (4/30; phones 60/60). Every failure is the same: `expect(page).toHaveURL(/\/login$/)` receives `/login?next=%2Ffamily`. **Mechanism:** `signOut()` awaits `POST /v1/auth/logout`, then (in `finally`) calls `window.location.assign('/login')`. A request the Today page already had in flight, or starts as the session ends (the API log of the repeat run has 15 `GET /v1/family/today` → 401, besides the test's own `/v1/me` checks), answers 401 `unauthenticated`; `request()` then calls `redirectForAuth()`, which assigns `/login?next=%2Ffamily`. Two navigations race, and when the second wins the URL keeps `?next=`. On desktop the Sign out button is in the always-open sidebar, so the click lands sooner after the page's own fetches than on phones, where the menu sheet must open first. **The session is ended in every run** (the failing step comes before the 401 check, and the redirect target is the sign-in page either way): the only effect is the `next` parameter, so after signing in again the parent lands on Today, which is where they were. | **Fixed (2026-11-02, counsel and UAT fixes v1.2).** `signOutAndLeave()` in `lib/api.ts` sets a "signing out" flag, then calls logout, then navigates to `/login` (in `finally`, so also when logout fails); `redirectForAuth()` is a no-op while the flag is set; `AppShell` calls it. The test keeps the strict `/\/login$/`. **Evidence:** unit test `src/lib/signout.test.ts` (red on the old logic moved as is: navigations `['/login', '/login?next=%2Ffamily']`, and a redirect while logout was pending; green: `['/login']` only; a plain 401 outside a sign-out still goes to `/login?next=%2Ffamily`); e2e `--repeat-each 30` on `desktop-chromium`: 30/30 (§1.0). |
| DEF-UAT-2G-01 | Major for OK-307 (no effect yet) | API: `consent_records` change → signed rules | Revoking consent (UAT-35, done with SQL as UAT-13 does) turns `removal_protection` to `off` in the next signed document, but **the rules revision does not change** (it stayed 0 for Ada's laptop through revoke and restore), so a held sync is not woken and a device that compares revisions may keep the old `on` document until something else bumps it. | **Fixed:** `recordConsent` and `setConsentStatus` (`modules/consent`) bump the family's revision (reason `consent`), which wakes held syncs; OK-307's route goes through them. Test `apps/api/test/removal-counsel-v12.test.ts` › DEF-UAT-2G-01: red (the held sync answered 304), green (200 at revision + 1, `off`; restored → + 2, `on`). |
| DEF-UAT-2G-02 | Minor (i18n) | `apps/api/src/modules/family/removal.ts:275` `consentRefusal(null, undefined)` | `PUT …/removal-protection {state:'on'}` while consent is revoked answers 403 `consent_required` **in English for `Accept-Language: fr-CA`**, and its text is the device-connection one ("No device can connect until we do."). The web page shows its own `rp.locked` line instead, so a parent never reads it. | **Fixed:** `message_key: 'error.removal_protection_consent_required'` ("Removal protection can't be turned on while your consent isn't confirmed.", FR), in the parent's language (their locale, else `Accept-Language`); the web maps the key to `rp.locked`. Tests: API › DEF-UAT-2G-02 (EN and fr-CA), web `removal.test.ts` › DEF-UAT-2G-02. |
| DEF-UAT-2G-03 | Minor (navigation) | `apps/web/src/lib/nav.ts` (`familyTabs`, longest path) | On `/family/protection` the selected sidebar row and tab is **Today** (the page sits under `/family`). The Protection board opens it from Connect devices and from Rules. | **Fixed:** `sectionPath()` in `lib/nav.ts` maps `/family/protection` to **Rules** (its "Protection" row lives there) for the sidebar and the tab bar. Tests: `misc.test.ts` › DEF-UAT-2G-03; e2e `removal-protection.spec.ts` (one visible `aria-current` link, "Rules", in the three projects). |

## 5. Gaps

- **E1 screens (v1.2):** after Batch 2, 6 tests per project are fixme (a child's day ×2, Activity ×2, Add a child, Connect devices; slices 2b, 2d, 2e, 2f). Batch 2's screens brought the DoD items into the suite for Today, Rules, Requests and `/connect`: keyboard-only primary task, 44 px targets on the phone projects, focus visible, a screenshot per board, the 409 and network-failure cases and the `visibilitychange` refetch. The remaining screens add theirs as they land.
- **Batch 2 (v1.2):** §2.4 G-B2-1 to G-B2-9. The largest are **OK-126b** (no Windows or macOS run, the OS keychain path never executed), **the child's UI** (E2: the tray is compiled but not run under a display; no AskMore, lock screen or child home) and **Android and iOS** (E5, E8).
- **Child's side:** "What my parent can see" (FR-2) and parity with the parent's view (OK-139) are
  native/desktop surfaces; see `tests/native/README.md`.
- **Real browsers:** WebKit/Safari and Firefox are not run (one browser in CI and in this container).
  Add a `webkit` project for iPhone once CI installs it; the parents' main device is a phone.
- **Real end-to-end with the agent (v1.2: closed on Linux):** a rule saved on the Rules screen and +15 on the Requests screen reaching the real agent is the slice-1 exit (`pnpm e2e:slice1`, §1.0a); the Windows and macOS half is OK-126b.
- **Seed v1 only:** no open requests, alerts or consent states in the seed. The Requests specs make their own request rows under an advisory lock (`tests/e2e/requests.ts`); alerts and the Connect devices consent states still need seed v2 (OK-147).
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

- **The computer agent today (Batch 2; v1.2):** §1.1 there: each CLI journey (`login`, `run`, `ask`, `status`) with its Rust tests, its headless run against the real API (`e2e-agent.sh`, the slice-1 exit) and its UAT script; the tray's minimal "Ask for 15 / 30 / 60 more minutes" is manual. §5 there: **OK-126b**, the nightly Windows and macOS run with the OS keychain against a hosted test API (plan and workflow skeleton; not built).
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
