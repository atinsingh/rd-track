# 06 — UAT checklist (Epic 1, Batch 1, Batch 2 and slice 2g)

**Version:** v1.2 (v1.1 added slice 2g: removal protection and the Apple HIG look, OK-162, OK-163a, OK-164; §8. **v1.2: Batch 2 / slice 1 is built**: §6 rewritten with B2-12 – B2-15, the roles and entry criteria updated, §7.3 lists the scripts) · **Date:** 2026-11-03 · **Branch:** `sdlc/parent-web` (head `13c0667`)
**Scripts:** [06-uat-scripts.md](06-uat-scripts.md) (UAT-01 – UAT-42, setup, traceability, dry-run log) · **Sources:** [01-prd.md](01-prd.md) v1.3.1 (§3 personas, §4 journeys, §5.1 safeguards, §5.9 visibility matrix) · [03-stories.md](03-stories.md) v1.1 (Epic 1, §10 Batch 1, §10.5 Batch 2) · [04-implementation-notes.md](04-implementation-notes.md) · `docs/design/screens/` · `.claude/skills/complete-sdlc/references/testing-guidelines.md` (UAT).

**What UAT accepts here.** Batch 1 is server-side: there are no screens yet, so acceptance is by API checks a technical tester runs with `curl`, plus database checks by the privacy officer in local dev. Batch 2 adds the screens and the slice-1 loop (connect → rules → Today → ask → answer) with **the real desktop agent** (`rd-agent`, CLI; the child's UI is E2); its items (§6) are built and were dry-run on 2026-11-03.

---

## 1. Roles

UAT never uses a real child, a real child's device or a real family's data. The child and teen roles are played by adult testers; in Batch 1 they act through a simulated computer (a device credential and `curl`), from Batch 2 on through the real desktop agent.

| Role | Persona (PRD §3) | Plays | Responsible for | Batch 1 scripts | Batch 2 scripts |
|---|---|---|---|---|---|
| **Parent (primary)** | Ana Moreno | `ana@morenos.example` | Daily check, rules, answering; reads every parent-visible text for tone and for anything a child shouldn't lose | UAT-02, 05, 07, 09, 14, 16, 19 | UAT-21 – 27, 39, 40, 42 (30 later); 2g: UAT-31 – 37 |
| **Second parent** (co-parent) | Marc Moreno | `marc@morenos.example` | Concurrent edits and answers ("first answer wins", stale save); receives the security emails; the French pass (UAT-41); **slice 2g:** receives "Removal protection was turned on/off for a device" and "A removal code was viewed" on the bell and by email | UAT-16, 17 | UAT-21 (notice), 22, 25, 41; 2g: UAT-31, 33 |
| **Child under 13** | Maya (12, `CA-QC`, French); Leo (9, no computer) | Maya's UAT computer: the real agent `rd-agent` (built from `agent/`; it speaks French, Maya's language) | Help lines never recorded; asks for time (`rd-agent ask`); reads the answer (`rd-agent status`) | UAT-06, 14 | UAT-21, 24, 25, 27, 39, 41 (29, 30 later) |
| **Teen** | Sam (15, `CA`) | Looks over the parent's shoulder (no computer of his own in slice 1: one machine is one computer, scripts §2.0) | Confirms with a parent that no app, site, title or blocked target of theirs shows anywhere | UAT-02, 03, 04 | UAT-23 (28 – 30 later); 2g: UAT-34, 38 |
| **Privacy officer / operator** | Support operator | Local DB (`rd_system`, dev only); operator console `/platform` from E3/E4 | Database checks (0 teen detail rows, 0 protected rows, keys-only notifications), the email sink, consent revocation, sign-off on every SG item | UAT-03, 06, 13, 17, 18 | UAT-21 (attestation, notice), 24 (email), 40 (device row); 2g: UAT-33 (logs), 34, 35 (revokes consent) |
| **QA lead** | — | All accounts | Runs entry checks, the exit test, isolation and auth scripts; times the 60-second bounds; owns the defect log; chairs sign-off | UAT-01, 08, 09, 10, 11, 15, 20 | UAT-23 (DOM), 24 and 27 (timer), 26, 42 |

A second family, **The Lees** (`jin@lees.example`, child Ada), is the "other family" for isolation (UAT-09, UAT-32 step 5) and consent revocation (UAT-13, UAT-35). A **designer** (or the product owner) joins slice 2g for the board match (UAT-37). A fresh family made during UAT ("The Uat Family", `pat@uat.example`) is the family without consent (UAT-12).

---

## 2. Environments

### 2.1 Local development (Batch 1: primary; Batch 2: first pass)

| Item | Value |
|---|---|
| Stack | PostgreSQL 16, Node 22 + pnpm 10, Rust stable (UAT-15, UAT-20, Batch 2 agent) |
| Start | Scripts §0.1: export `DATABASE_URL`, `MFA_REQUIRED_FOR_ADMINS=false` and a fixed `POLICY_SIGNING_KEY_PEM`; `pnpm db:seed`; `pnpm dev:api` (http://localhost:4000); `pnpm dev:worker`; `pnpm dev:web` (http://localhost:3000, Batch 2) |
| Email | `EMAIL_PROVIDER=console` (the default outside production): emails are printed to the API's and the worker's stdout ("── email to …"); tee both to files (UAT-17) |
| Database checks | `psql` as the owner role with `SET ROLE rd_system; SET rd.org_id = '*'` (the `sysql` helper) — privacy officer only, dev only |
| Isolation | One database and one port per tester; never share `TEST_DATABASE_URL` (the suites drop their schema) |

### 2.2 Staging (once deployed)

| Item | Value |
|---|---|
| Where | AWS **ca-central-1**, `infra/terraform/envs/staging`; `https://<app_domain>` (example value `staging.openkin.example`) |
| Data | "Seeded demo families only; Stripe test mode" (architecture §8). **Blocked today (finding F-5):** staging runs `NODE_ENV=production`, so `pnpm db:seed` refuses and `seeded` consent needs `SEEDED_CONSENT_ALLOWED=true`. Needed before staging UAT: a staging-only seed task, with the same families and **deliverable** tester addresses on the SES domain. |
| Email | SES (`ses_domain`); testers read the parents' inboxes. The `.example` seed addresses do not receive mail. |
| Database checks | Not run by testers. The operator runs the UAT-03/06 counts under the approved access procedure (OK-401 builds the audited role; until then: N/A in staging, covered by the local run and CI). |
| Expected differences | Session cookie also `Secure` (UAT-11); MFA required for parents unless enrolled (`MFA_REQUIRED_FOR_ADMINS` default `true`); the signing key is the real one (pinned at enrollment) |

### 2.3 Seed accounts (both environments)

Password for every demo sign-in: `openkin-demo-2026` (`DEMO_PASSWORD`). The root README's `parent@family.example` is out of date (finding F-2); the accounts are:

| Family | Sign-in | Children (age on 2026-11-02, jurisdiction, tier) | Computers (seeded) |
|---|---|---|---|
| **The Morenos** | `ana@morenos.example`, `marc@morenos.example` | **Maya** 12, `CA-QC`, French, detail (teen from 2028-05-01) · **Leo** 9, `CA`, detail, no computer · **Sam** 15, `CA`, **teen: category** | Maya's MacBook, Sam's Windows laptop |
| **The Lees** | `jin@lees.example` | **Ada** 10, `CA`, detail | Ada's laptop |
| Operator | made with `pnpm --filter @openkin/api platform:create-admin -- ops@example.com "Name"`; authenticator code at every sign-in | — | — |

Both families have a `seeded`, verified consent record. **Slice 2g:** every seeded computer has a removal secret and starts with removal protection **on** (`REMOVAL_PROTECTION_DEFAULT`, default `on`); the scripts connect their own "UAT …" computers too (2g.0). The seed deliberately posts Sam's apps and sites and Maya's `kidshelpphone.ca`, `sexandu.ca` and `youthline.ca` visits; ingestion must drop them, and the seed fails if any is stored. Seeded computers' credentials are not printed (only hashes are stored); the scripts connect their own "UAT …" computers (scripts §0.2).

---

## 3. Entry criteria (all must hold before UAT starts)

| # | Criterion | How it is checked | Status |
|---|---|---|---|
| E-1 | **CI green** on the commit under test: "Contracts, API, web", "Desktop agent (Rust)", "Batch 1 exit (§10.4)", "Agent ↔ API end to end" | GitHub Actions on `sdlc/parent-web` head | ☐ |
| E-2 | **Batch 1 exit test green** (§10.4: 7 steps + the Rust verifier) | UAT-20 rerun by the QA lead; locally on 2026-11-02: 19/19 API tests and 2/2 Rust | ☐ |
| E-3 | **Seed loaded** in the environment under test, its end-of-seed assertions passed | UAT-01 | ☐ |
| E-4 | No open **Critical** from the code reviews (04-code-review1/2, counsel) | Review resolution table in 04-implementation-notes.md: all Critical/High fixed | ☐ |
| E-5 | Environment variables set (scripts §0.1); tester has `curl`, `jq`, Node 22 (and `psql`, Rust for dev-only steps) | Smoke: `curl -s $API/healthz` → `{"ok":true}` | ☐ |
| E-6 | Batch 2 only: the stories in §10.5 merged with the review and counsel fixes (`13c0667`); OK-126 (slice-1 end to end) green and required on `main`; `web-e2e` green | CI. **Locally on 2026-11-03:** `pnpm e2e` 394 passed, 0 failed, twice; `pnpm e2e:slice1` 1 passed, twice; `e2e-agent.sh` OK (05 §1.0a). **On GitHub: not yet** (Actions runners unavailable; owner) | ☐ |
| E-7 | Slice 2g only: OK-162, OK-163a and OK-164 merged with the v1.2 review fixes; `web-e2e` green on the commit (05 §1.1: 66 passed, 0 failed, twice); code counsel v1.2 has no open "fix now" item; the web app running for the screen steps | CI; 04 implementation notes; `04-code-counsel-v1.2.md` | ☐ |

---

## 4. Batch 1 acceptance items (server and API)

Each item is checked by the named script. **SG** = safeguard (PRD §5.1); see §5 for what a failure means. "Dev" = local only.

| # | Acceptance item | Stories (ACs) | Script | SG | Dev / Staging | Result |
|---|---|---|---|---|---|---|
| B1-01 | Both seeded families exist; parents sign in; header shows names only and consent `verified` | OK-119 AC1/AC3, OK-108 AC4 | UAT-01 | | ✔ / ✔ | ☐ |
| B1-02 | Today returns one card per child: Maya detail (≤ 3 apps), **Sam category (no `top_apps`, no app string)**, Leo `no_devices`; old per-child route 404 | OK-120 AC1–AC4, OK-105a | UAT-02 | ✔ | ✔ / ✔ | ☐ |
| B1-03 | A teen's usage stores **0** app, site, video and blocked-target rows, including back-dated days; a teen's limit event naming an app → 400 | OK-116b AC1–AC2, OK-105b AC1 | UAT-03 | ✔ | ✔ (DB) / API only | ☐ |
| B1-04 | The teen's signed rules say `category` and name the adults by name only; Today and the bell carry no teen detail | OK-113 AC2, OK-120 AC3 | UAT-04 | ✔ | ✔ / ✔ | ☐ |
| B1-05 | Blocking a help line, sexual-health or LGBTQ+ youth site is refused in every form (subdomain, case, trailing dot, port, scheme, path); nothing saved; EN and FR message | OK-106 AC3, OK-112 AC5 | UAT-05 | ✔ | ✔ / ✔ | ☐ |
| B1-06 | Visits and blocked attempts on protected resources are dropped at ingestion in every form; **0** protected rows in the database | OK-116b AC3, OK-105b AC2, OK-119 AC2 | UAT-06 | ✔ | ✔ (DB) / API only | ☐ |
| B1-07 | The parent's help-line list (in the parent's language) and the device's `protected_domains` match the child's jurisdiction | OK-106 AC1–AC2, OK-113 AC1 | UAT-07 | ✔ | ✔ / ✔ | ☐ |
| B1-08 | `url`, `content`, `message`, `keystrokes` and unknown keys are refused with `forbidden_field`, paths only | OK-116a AC3 | UAT-08 | ✔ | ✔ / ✔ | ☐ |
| B1-09 | The Morenos and the Lees can't read or change each other's children, rules or link requests (404); no auth → 401; the generated per-route isolation test passes | OK-101a AC1/AC3/AC5, OK-101b, OK-102, OK-103 | UAT-09 | ✔ | ✔ / ✔ | ☐ |
| B1-10 | A family device on Track routes and a parent on business routes get 403 `not_available` (EN/FR) | OK-102 AC2/AC3/AC6 | UAT-10 | ✔ | ✔ / ✔ | ☐ |
| B1-11 | CSRF header required; session cookie `HttpOnly`, `SameSite=Lax` (+ `Secure` in staging); 11th sign-in in a minute → 429 | OK-102 AC7 | UAT-11 | | ✔ / ✔ | ☐ |
| B1-12 | A family without consent can't connect a device (403 `consent_required`, EN/FR); nothing stored | OK-108 AC1/AC4/AC7 | UAT-12 | ✔ | ✔ / needs F-5 | ☐ |
| B1-13 | Revoked consent refuses usage, rules keep flowing; the legal record can't be flipped back | OK-108 AC1–AC3, ADR-0004 v1.2 | UAT-13 | ✔ | ✔ / N/A | ☐ |
| B1-14 | A parent's save wakes the device's held sync **< 2 s**; the fetched document carries the change | OK-112 AC2, OK-113 AC3 | UAT-14 | ✔ | ✔ / ✔ | ☐ |
| B1-15 | The signed document verifies with the enrolled key (Node and the agent's Rust code); one changed byte is rejected | OK-113 AC1/AC7, OK-115a AC2/AC6 | UAT-15 | ✔ | ✔ / ✔ (envelope) | ☐ |
| B1-16 | Second parent's stale save → 409; Saturday from the child, Sunday from the family; out-of-range and conflicting rules refused | OK-112 AC1/AC3–AC6 | UAT-16 | | ✔ / ✔ | ☐ |
| B1-17 | Family emails in the dev sink carry no family, child or device name, app, site or id; password-reset email for a family parent is withheld, same 202; bell and rows hold keys only | OK-107 AC1/AC2/AC4, OK-159 AC2/AC4 | UAT-17 | ✔ | ✔ / ✔ (SES) | ☐ |
| B1-18 | Every sendable family template, EN and FR, incl. the deletion certificate, has no child data in subject, text, HTML, From, Reply-To or tags | OK-159 AC1/AC3/AC5/AC6, OK-107 AC5 | UAT-18 | ✔ | ✔ / CI | ☐ |
| B1-19 | Ages and the teen boundary per jurisdiction (14 in `CA-QC`); 18+ refused | OK-104 AC1/AC3/AC6 | UAT-19 | | ✔ / ✔ | ☐ |
| B1-20 | The Batch 1 exit test (all four safety rules) passes, API and Rust | §10.4, all Batch 1 stories | UAT-20 | ✔ | ✔ / CI | ☐ |

**Known before UAT (from the dry-run, scripts §4):** DEF-UAT-01 (Major): the teen transparency text says parents see "which apps you use … as totals"; UAT-04 step 5 fails until OK-129 or a catalogue fix. It does not block B1-04's data checks, but it must be fixed or formally deferred at sign-off (§5). **Fixed 2026-11-02** (catalogue lines for a teen, EN and FR, with an API test): re-run UAT-04 step 5.

---

## 5. Exit criteria

### 5.1 Severity

| Severity | Meaning | Example |
|---|---|---|
| **Critical** | A safeguard is broken, data reaches someone it shouldn't, or a core journey can't be completed | A teen's app stored or shown; a help-line visit stored; another family's data returned; a child name in an email; an unsigned or tampered document applied |
| **Major** | Wrong behaviour or misleading text with a workaround, or a safeguard's wording wrong without a data leak | DEF-UAT-01; a refusal with the wrong code; FR text missing |
| **Minor** | Cosmetic, docs, or dev-setup friction | F-2, F-3 |

### 5.2 Pass (all must hold for a batch)

1. **Every SG item passed** (Batch 1: B1-02 – B1-10, B1-12 – B1-15, B1-17, B1-18, B1-20; Batch 2: B2 items marked SG), in local dev, and in staging for each item marked ✔ there.
2. **Zero open Critical.**
3. **Zero open Major on an SG item**, unless the product owner and the privacy officer sign a written deferral naming the owner story and date (DEF-UAT-01 is the only candidate today; it is a text defect with no data leak).
4. **≥ 95 %** of the non-SG items executed passed; at most **2** open Majors overall, each with an owner and a date.
5. Every script executed or marked **Blocked** with a reason and an owner (e.g. staging blocked by F-5). A blocked SG item blocks the batch.
6. Sign-off (§7) complete for the batch.

### 5.3 Fail

Any of: one SG item fails; one Critical open; a Major on an SG item without the signed deferral; non-SG pass rate below 95 %. A failed batch is re-tested in full for SG items and for the failed items only otherwise, after the fix is in CI.

---

## 6. Batch 2 acceptance items (screens, the real agent and the slice-1 loop) — v1.2, built

Batch 2 per stories §10.5, built and closed at `13c0667` (with the review and counsel fixes). Screens are checked on a desktop (1024 and 1440 px) and a phone (or 360×780 / 390×844), in EN and FR, with a keyboard-only pass, against the board named. The agent steps run the real `rd-agent` on "Maya's computer" (Linux, Windows or macOS; a tray build on Windows and macOS is optional, its menu is minimal). "Dry-run" is the 2026-11-03 local run (scripts §4.3): the API and agent steps with the real agent binary against a seeded API, the screen steps scripted with Playwright on the production build. A person still runs every step at UAT.

| # | Acceptance item | Stories (ACs) | Board | Script | SG | Dev / Staging | Dry-run | Result |
|---|---|---|---|---|---|---|---|---|
| B2-01 | Connect a computer: the agent's link code, approval on `/connect` with the attestation (the code check, the child picker, the under-18 statement, another network, expired and refused states, consent copy), and one computer for one child | OK-157 AC1–AC3, OK-109a AC1–AC8, OK-109b AC1–AC5, OK-110a AC1, OK-155 | `ConnectDevices.dc.html` (tokens); PRD P1 step 4 | UAT-21 | ✔ | ✔ / ✔ (step 6 waits 5 min) | Pass (scripts §4.3; 409 `device_bound` for Leo) | ☐ |
| B2-02 | The agent enrols with its own key; the device belongs to Maya; the attestation is stored; the co-parent gets a generic notice. The device's first-run notice naming the account holders is E2 | OK-157 AC2, AC4; OK-111 AC1–AC2; OK-109a AC3 (FR-1 notice: OK-202) | `TrayPopover.dc.html` (E2) | UAT-21 step 4 | ✔ | ✔ / ✔ | Pass; the notice N/A (E2) | ☐ |
| B2-03 | Rules: tabs Everyone · Maya · Leo · Sam; a day for Maya with "Maya differs" and Reset; a stale save names who saved; network failure; "No limit"; Sam's same editor; FR | OK-114 AC1–AC8 | `Rules.dc.html` | UAT-22 | | ✔ / ✔ | Pass | ☐ |
| B2-04 | Today: header, one card per child, Maya's under-13 card with apps, **Sam's teen card with categories and 0 seeded strings in the DOM**, Leo's empty state, refresh on return, error state | OK-121 AC1–AC3, AC5–AC7; OK-150a AC3 | `ParentToday.dc.html` | UAT-23 | ✔ | ✔ / ✔ | Pass | ☐ |
| B2-05 | Maya asks with `rd-agent ask` → the email (no child data) → the Today banner → Ana answers +15 on Requests → the agent shows "+15" and its signed budget grows by 15 within 60 s; a help-line unblock is refused | OK-125 AC1, AC2, AC5, AC6; OK-122 AC1, AC2, AC5; OK-123 AC1, AC7; OK-160; OK-124 AC1, AC2, AC6; OK-121 AC4; OK-126 AC2 | `Requests.dc.html`, `AskMore.dc.html` | UAT-24 | ✔ | ✔ / ✔ | Pass (the agent showed +15 0.36 s after the answer), with DEF-UAT-B2-01 (Minor: « +15 min de Ana Moreno ») | ☐ |
| B2-06 | Two parents: "Marc already answered: +30 min", the child gets +30 only; a request that expires: "Not answered", "This request expired before you answered.", the agent shows it | OK-123 AC2, AC5, AC6; OK-124 AC3, AC4, AC7; OK-125 AC2 | `Requests.dc.html` | UAT-25 | | ✔ / ✔ (step 3 waits for the expiry) | Pass (recheck; F-B2-3) | ☐ |
| B2-07 | App shell: the tab bar, installable, the offline Today with every write disabled, the cache cleared at sign-out | OK-149 AC1–AC5, AC7 | `ParentToday.dc.html`, `Rules.dc.html` (tab bar) | UAT-26 | | ✔ / ✔ | Pass | ☐ |
| B2-08 | A rule saved on Rules is applied by the real agent and reported by its heartbeat ≤ 60 s; a tampered cached document is refused; usage uploads; last seen | OK-126 AC1, AC3; OK-115b AC1, AC2, AC5; OK-156 AC1; OK-117 AC1; OK-115a | `LockScreen.dc.html`, `TrayPopover.dc.html` (E2) | UAT-27 | ✔ | ✔ / ✔ | Pass (save → agent 65 ms; the tampered copy refused); F-B2-1 (info) | ☐ |
| B2-12 | The agent's ask while offline is queued with the offline words, sent **once** on reconnect (with its `client_request_id`), and the answer comes back; a queued ask from yesterday is not sent | OK-125 AC3 (D2, D3, CCb-2); OK-122 | `AskMore.dc.html` (E2) | UAT-39 | | ✔ / ✔ | Pass (recheck: sent once, 18 s after the API came back) | ☐ |
| B2-13 | Removal protection on a computer reads "Not supported on this computer yet" and "Not supported yet", never "Protected"; the agent reports `unsupported` (policy `on`) | CCb-1; OK-164 AC1; OK-156 | `Protection.dc.html` | UAT-40 | ✔ | ✔ / ✔ | Pass | ☐ |
| B2-14 | EN and FR on every slice-1 screen and in the agent's messages (from the child's language) | OK-109b AC5, OK-114 AC6, OK-121 AC8, OK-124 AC6, OK-149 AC4, OK-157 AC5, OK-125 AC5, OK-150a AC2 | all slice-1 boards | UAT-41 | | ✔ / ✔ | Pass, with DEF-UAT-B2-02 (the French offline banner, owner wording) | ☐ |
| B2-15 | Phone and desktop layouts: the tab bar and Answer in the bottom 40 % on phones, the answer sheet; the 260 px sidebar and no horizontal scroll at 1024 and 1440 px | OK-149 AC1, OK-121 AC8, OK-124 (NFR-21), OK-114 AC7, OK-162 AC7 | all slice-1 boards | UAT-42 | | ✔ / ✔ | Pass | ☐ |
| B2-09 | (Slice 2c) Teen alerts and bell category-only; alert emails generic | OK-133, OK-134, OK-135 | `Requests.dc.html` | UAT-28 | ✔ | — | Pending build (later batch) | ☐ |
| B2-10 | (Slice 2a) "What my parent can see" for a teen and an under-13, with the help lines; parent preview = device; closes DEF-UAT-01 | OK-129, OK-139 | `ChildHome.dc.html` | UAT-29 | ✔ | — | Pending build (later batch) | ☐ |
| B2-11 | (Slices 2b, 2d) A child's day and Activity show no help line and no teen detail; "who looked" | OK-130 – OK-132, OK-136 – OK-138 | `ChildDay.dc.html`, `Activity.dc.html`, `TeenActivity.dc.html` | UAT-30 | ✔ | — | Pending build (later batch) | ☐ |

B2-09 – B2-11 belong to later slices; they are listed because the safety scripts must cover teen category-only "everywhere" (alerts included) and crisis and health "never shown" on every parent surface.

**Dry-run summary (scripts §4.3):** 11 of 11 scripts pass (5 after a recheck of a script-side problem); 0 Critical, 0 Major; DEF-UAT-B2-01 and DEF-UAT-B2-02 are Minor; F-B2-1 – F-B2-5 are information. The SG items B2-01, B2-02, B2-04, B2-05, B2-08 and B2-13 passed.

**Windows and macOS.** The dry-run's agent ran on Linux with the file credential store. At UAT, run UAT-21, UAT-24, UAT-27 and UAT-39 once on a Windows 11 and once on a macOS 14/15 computer (the keychain path, OK-157 AC2); this is the manual stand-in for **OK-126b** until the nightly job exists (05 §2.4 G-B2-1).

**Pass rule for Batch 2:** as §5.2 for B2-01 – B2-08 and B2-12 – B2-15. Until the child's app ships (E2), no step may tell a family that the child sees anything on the computer beyond what the CLI prints (B2-02's notice is N/A).

---

## 7. Sign-off

One table per epic and batch. A batch is accepted when every required role has signed "Accept" (or "Accept with deferrals", deferrals listed). The privacy officer's signature is required for any batch with an SG item.

### 7.1 Template

**Epic:** ____ · **Batch:** ____ · **Environment(s):** ☐ local dev ☐ staging · **Commit:** ________ · **Scripts run:** UAT-__ – UAT-__

| Role | Name | Date | Result (Accept / Accept with deferrals / Reject) | Comments (defect ids, deferrals with owner and date) |
|---|---|---|---|---|
| Parent (primary) | | | | |
| Second parent | | | | |
| Child under 13 (role-played) | | | | |
| Teen (role-played) | | | | |
| Privacy officer / operator | | | | |
| QA lead | | | | |
| Product owner (deferrals only) | | | | |

**Totals:** SG items ___ / ___ passed · non-SG ___ / ___ passed (___ %) · open Critical ___ · open Major ___ (on SG items ___) · blocked ___

### 7.2 Epic 1 — Batch 1 (server and API)

**Environment(s):** ☐ local dev ☐ staging · **Commit:** ________ · **Scripts:** UAT-01 – UAT-20

| Role | Name | Date | Result | Comments |
|---|---|---|---|---|
| Parent (primary) | | | | |
| Second parent | | | | |
| Child under 13 (role-played) | | | | |
| Teen (role-played) | | | | |
| Privacy officer / operator | | | | DEF-UAT-01: fix / defer to OK-129 (circle one) |
| QA lead | | | | |
| Product owner (deferrals only) | | | | |

### 7.3 Epic 1 — Batch 2 (screens, the real agent and the slice-1 loop)

**Environment(s):** ☐ local dev ☐ staging · **Agent on:** ☐ Linux ☐ Windows 11 ☐ macOS 14/15 · **Commit:** ________ · **Scripts:** UAT-21 – UAT-27 and UAT-39 – UAT-42 (UAT-28 – UAT-30 with their slices) · **Dry-run:** 2026-11-03 (scripts §4.3)

| Role | Name | Date | Result | Comments |
|---|---|---|---|---|
| Parent (primary) | | | | |
| Second parent | | | | |
| Child under 13 (role-played) | | | | |
| Teen (role-played) | | | | |
| Privacy officer / operator | | | | |
| QA lead | | | | |
| Product owner (deferrals only) | | | | |

---

## 8. Slice 2g acceptance items (removal protection and the Apple HIG look) — v1.1

Stories OK-162, OK-163a and OK-164 (built); the device side (OK-220, OK-221, OK-511, OK-807) is **pending build**. Screens run on a phone (390×844 or a real phone) and a desktop at 1024 and 1440 px, light and dark. "Dry-run" is the 2026-11-02 local run (scripts §4.2).

| # | Acceptance item | Stories (ACs) | Board | Script | SG | Dev / Staging | Dry-run | Result |
|---|---|---|---|---|---|---|---|---|
| G-01 | Turning protection on or off needs "Confirm it's you" when the sign-in is > 5 min old; a wrong password is refused in the sheet without signing out; the change reaches that device's signed rules only; the co-parent is notified with no names | OK-164 AC1, AC3, AC5; OK-163a AC4, AC6 | Protection, Rules | UAT-31 | ✔ | ✔ / ✔ (wait 6 min) | Pass | ☐ |
| G-02 | "Allow for 10 minutes" (filled bottom button) opens one 10-minute window on **that device only**, shows the expiry; the device can end itself with it, and then gets a signed `ended` | OK-164 AC2, AC3; OK-163a AC5, AC8 | AllowRemoval | UAT-32 | ✔ | ✔ / ✔ (steps 6–7 dev) | Pass | ☐ |
| G-03 | A one-time parent code: 8 digits, idempotent within its step, the next code near the end, a countdown; **gone when the sheet closes**; never in the URL, web storage, a log or an audit row; the co-parent gets "A removal code was viewed" (bell and a generic email) | OK-164 AC2, AC3; OK-163a AC3, AC7, AC8; OK-162 AC6 | AllowRemoval | UAT-33 | ✔ | ✔ / ✔ (logs dev) | Pass | ☐ |
| G-04 | A teen's removal attempts are stored as kind and time only; no screen or response names an app, setting or kind | OK-164 AC6; OK-163a AC10 | Protection | UAT-34 | ✔ | ✔ / API only | Pass (the alert is OK-163b) | ☐ |
| G-05 | Consent revoked: every device reads protection off with the reason, "Turn on" is disabled, the API refuses `on` (403), and the device's signed rules say `off` while the rules keep enforcing; restored consent turns it back on | OK-163a AC6, AC9; OK-164 AC5 | Protection | UAT-35 | ✔ | ✔ / N/A (no revoke route before OK-307) | Pass, with DEF-UAT-2G-01 (Major for OK-307) and DEF-UAT-2G-02 (Minor) | ☐ |
| G-06 | The HIG look in light and dark on a phone (tab bar) and on the desktop sidebar at 1024 and 1440 px: the tokens, ink text on dark filled buttons, no horizontal scroll, no web font, no fake status bar; axe clean | OK-162 AC1, AC2, AC4, AC5, AC7, AC8; OK-164 AC7 | all restyled boards | UAT-36 | | ✔ / ✔ | Pass, with DEF-UAT-2G-03 (Minor) | ☐ |
| G-07 | The Protection, AllowRemoval and Rules screens match their boards (section order, copy, tokens, states), the recorded deviations accepted or raised | OK-164 AC1, AC2, AC7; OK-162 DoD | Protection, AllowRemoval, Rules | UAT-37 | | ✔ / ✔ | Pass with recorded deviations | ☐ |
| G-08 | Removal protection holds on the child's devices (Windows, macOS, Android, iOS), lifts only on what a child can't forge, keeps the admin escape on computers, and the child's line tells the truth | OK-220, OK-221, OK-511, OK-807 | CantRemove, TrayPopover, ChildHome | UAT-38 | ✔ | device labs | **Pending build** | ☐ |

**Pass rule for slice 2g:** as §5.2, for G-01 – G-07; G-08 is signed with its device builds. **G-05 may pass with DEF-UAT-2G-01 open** only because there is no consent-revoke route yet: the fix is a condition on OK-307, recorded at sign-off. Until G-08 passes, the product must not tell a family that a child's device is protected (the child line stays "Your parent is told if Openkin is removed.", FR-7).

### 8.1 Sign-off: Epic 1 — slice 2g (removal protection and the HIG look)

**Environment(s):** ☐ local dev ☐ staging · **Commit:** ________ · **Scripts:** UAT-31 – UAT-37 (UAT-38 with the device builds)

| Role | Name | Date | Result | Comments |
|---|---|---|---|---|
| Parent (primary) | | | | |
| Second parent (co-parent) | | | | Notices received (UAT-31, UAT-33) |
| Teen (role-played) | | | | UAT-34 |
| Privacy officer / operator | | | | Required (SG items). DEF-UAT-2G-01: condition on OK-307 (yes / no) |
| Designer | | | | UAT-37 deviations accepted (list) |
| QA lead | | | | FLAKE-1 (05 §4.1): owner and date |
| Product owner (deferrals only) | | | | G-08 pending build: OK-220, OK-221, OK-511 (after RK-19), OK-807 |
