# 00 — Brief summary (Phase 0)

**Source:** `sdlc-openkin/brief.md` (source of truth), plus `docs/plan.md`, `docs/research/recon.md`, `docs/research/brand.md`, `docs/origin.md`, `README.md` and the code in `apps/web/src/app/(app)/family` and `apps/api/src/modules/family`.
**Date:** 2026-11-02 · **Branch:** `sdlc/parent-web`

## 1. Restatement

Openkin is **transparent parental control**. Parents set daily screen-time budgets, routines (bedtime, school, homework), app and web rules, and answer requests for more time across their children's phones, tablets and computers. **The child always sees exactly what the parent sees.** Activity detail depends on age: under-13s (under-14s in Québec) show sites with time on each, YouTube titles and per-app time. Teens show time by category only. Nobody ever sees message, chat or post content. Location (places and alerts) is in the paid plan only. The product is bilingual (EN/FR), hosted in Canada (AWS ca-central-1), and built on the existing Fastify + Postgres (RLS) + Next.js 16 + zod + Rust/Tauri stack seeded from RoundDigital Track.

This run covers the **whole product** in Phases 0–3: the parent web/PWA, the child computer app, Android and iOS. It **implements and tests only epic 1, the parent web app** (`apps/web` plus the API it needs in `apps/api`), in Phases 4–6. Data that only future clients produce (YouTube titles, Android sites) reaches epic 1 through ingestion contracts and seeded demo data.

## 2. Problem

- Children see existing tools (Qustodio, Bark and others) as spying. Qustodio's Kids App is rated 1.4★ on Play and 2.2★ on iOS.
- They are unreliable: kids bypass or uninstall them, the iOS VPN breaks apps, rules don't enforce, and phones lock up (recon §4 #1, #2, #5 and #7).
- They are confusing to set up: four apps, hours of setup (recon §4 #3).

## 3. Users

| User | Description | Primary surface |
|---|---|---|
| Parent (account owner) | 1–2 per family; legal guardian; mostly on a phone | Parent web app / PWA (later a native iOS parent view) |
| Child under 13 (under 14 in Québec) | Cannot consent alone (COPPA, OPC, Law 25); full detail is visible to the parent and to them | Child app on computer, Android, iOS |
| Teen (13/14–17) | Category-only visibility; can see rules and ask for changes; two-way location | Child app in teen mode |
| (Secondary) Support / operator | Handles abuse reports and account closure | Operator console `/platform` |

Profiles end at 18.

## 4. Goals

1. One place, one sign-in, for a parent to set and change every rule for every child and device.
2. The child sees the same rules and the same activity list as the parent, worded for their age.
3. Rules are enforced reliably on every supported platform, including offline. Tampering raises an alert. Since 2026-11-02 a child also can't remove Openkin without a parent where the device allows it, and is always told who can remove it (PRD v1.4.1 FR-7, FR-7b).
4. The privacy line is legally and morally safe: no content, minors only, short retention, Canadian hosting.
5. A sellable "family computers" product (parent web plus computer app) ships first, while the store gates run.

## 5. Constraints

- **Stack:** Fastify + Postgres with RLS, Next.js 16, zod contracts (`packages/contracts`), the Rust/Tauri agent and browser extension, and AWS ca-central-1. Android is native Kotlin; iOS is native Swift (plan §5).
- **Safeguards** (plan §3, hard): always visible; the "what my parent can see" home screen; minors only; teen mode; the §3.5 visibility matrix; never-collected data; tamper means an alert, and removal protection is never hidden (FR-7, since 2026-11-02); minimal data and retention; an abuse path.
- **Platform limits** (plan §2):
  - iOS gives no browsing or YouTube history and no raw per-app minutes on the server. It needs Apple's Family Controls distribution entitlement.
  - Android must be distributed through Play only: no SMS or call logs, `isMonitoringTool=child_monitoring`, a persistent notification, and declarations for accessibility, VPN and background location.
- **Design:** the "Openkin app designs" canvas (16 + 2 screens, plus Protection, Allow removal and Can't remove since 2026-11-02). Since the owner's decision of 2026-11-02 (ADR-0017, PRD NFR-22) the apps follow Apple's Human Interface Guidelines (`docs/design/design-system.md`): the system font (SF Pro, with a self-hosted Inter elsewhere), inset grouped lists on `#F2F2F7`, large titles, the HIG tab bar, sheets and alerts. The brand shows through the tint `#B4460C`, the decorative lamp accent `#F5A524` and the app icon; child lock surfaces are ink `#0B0C0F`. The voice is honest, calm and two-sided (brand §5).
- **Quality bar:** typecheck, lint, unit, integration and build all green; EN/FR catalogue complete; WCAG AA contrast.
- **Process:** no branch switch, commit or push in this run.

## 6. Non-functional requirements (from the brief and plan)

- **Privacy and compliance:** COPPA (2025 amendments, with written security and retention policies); Québec Law 25 (under-14 consent by a parent, so the 13/14 split by region); PIPEDA; Criminal Code s.184 (never intercept content); Play stalkerware rules; the UK Children's Code Std 11 (a visible sign); a DPIA.
- **Retention:** location 7 days, usage 30 days, alerts 90 days.
- **Residency:** all data in ca-central-1.
- **No third parties in child apps:** no ads, no analytics SDKs, no third-party sharing.
- **i18n:** complete EN and FR, including emails and server-generated strings.
- **Accessibility:** WCAG 2.x AA contrast and keyboard/screen-reader operability on the parent web.
- **Reliability:** offline enforcement on child devices; rule propagation "within a minute" (brand §5 string 8).
- **Security:** row-level security per family; signed rule delivery; MFA available for parents.

## 7. Success metrics (proposed; the brief gives none — see A-9)

- Time to set up the first child and the first device.
- Rule-propagation latency.
- Tamper-alert latency.
- Child-app store ratings versus Qustodio's 1.4★/2.2★.
- Bypass and uninstall complaints.
- Free-to-paid conversion.
- Weekly active parents.

Targets are in PRD §8.

## 8. Out of scope

- **Never:** reading messages, chats, posts or call content; keystrokes, screenshots, camera, contacts; stealth or hidden mode; protection the child can't see or ask a parent about (removal protection itself was added on 2026-11-02, PRD v1.4 FR-7b); monitoring adults; SMS and call logs; side-loaded Android APKs; consumer MDM or a VPN on iOS; full page URLs.
- **Not in this run's implementation:** the child computer app, Android, iOS (specified only); a native parent app; Chromebook and Kindle; an SOS button; AI alert categories; a router/DNS product; a licensed URL-category database.
- **Not this release:** UK and EU markets (pending a DPIA).

## 9. What exists today (from the code)

Phase 1 is built.

**Parent web pages:**
- `/family` (Today: one card per child with a budget meter and "now" lines);
- `/family/children/new`;
- `/family/children/[id]` (tabs: today, rules, sees, settings with remove);
- `/family/rules` (family rules form);
- `/family/connect` (computer only: install, sign in as the parent, pick the child).

**API (`family-routes.ts`):**
- children CRUD;
- family and child rules GET/PUT;
- `/children/:id/today`;
- `/children/:id/transparency`;
- `/v1/device/family-rules` (signed).

**Contracts (`packages/contracts/src/family.ts`):**
- the rules schema (budget per weekday, routines, blocked apps, app limits, web block_adult/safe_search/domains, pause, allow_requests);
- the resolver (child, then family, then defaults);
- regions with `teenAge`, `ageOn` and `adultOn`;
- `MAX_CHILDREN = 5`.

**Migration `030_family.sql`:**
- `organizations.kind`;
- the `child` role;
- `child_profiles`;
- `family_rules` (RLS);
- link-request `approved_by`;
- the `family` plan.

**Not present yet:**
- requests (`time_requests`) and alerts (`family_alerts`);
- activity ingestion (`usage_days`, sites, YouTube titles, categories) and an Activity page;
- places and location;
- the aged-out job and teen-switch notices;
- the guardian attestation at signup;
- second-parent invite UX for families;
- plan gating of location;
- the weekly digest;
- Android and iOS device connection;
- the designs' screen set. The current pages use the generic Track UI kit, not the designs' look (the Apple HIG look since 2026-11-02).

## 10. Explicit assumptions

| ID | Assumption |
|---|---|
| A-1 | Launch markets are Canada and the US (plan §9 recommends it). UK and EU follow after a DPIA. `GB` and `EU` regions remain selectable but are not marketed. |
| A-2 | The first-release parent app is the web app as an installable PWA (plan §9 recommends it). The only native parent surface is the iOS per-app report view (phase 4). |
| A-3 | Web categories start DNS-only (family resolver for adult, malware and phishing, plus own allow/block lists). There is no licensed category database at launch. |
| A-4 | Plans follow plan §7: Free ($0, 1 child, 1 computer, budget and routines), Family ($49/yr), Family + location ($79/yr), billed in CAD and USD. Prices are to be tested; only the location gate is decided. |
| A-5 | "Teen" is computed from birth month/year and region (`teenAge`: 14 for `CA-QC`, else 13). The day of birth is never asked for. The age switch happens on the first day of the birth month (UTC), matching `ageOn`. |
| A-6 | Teen category taxonomy v1: Social, Video, Games, School, Creativity, Communication, Browsing, Other. Each app maps to exactly one category. Unknown apps go to Other. |
| A-7 | Epic 1 renders activity from the ingestion API, fed by seeded demo data ("The Moreno family": Maya 12, Leo 9). A teen demo child is added to cover teen views. |
| A-8 | The "Openkin app designs" canvas (18 boards: Welcome, Add a child, Connect devices, Android setup, iPhone setup, Parent Today, Maya's day, Rules, Location (paid), Requests and alerts, Activity (under 13), Teen activity, Child home, Ask for more, Time's up, Bedtime, Computer tray, Computer lock screen) is the UI reference. It currently sits outside the repo, in the session scratchpad (`openkin-design/project/*.dc.html`). |
| A-9 | The success-metric targets in the PRD are proposals for the owner to confirm. The brief sets none. |
| A-10 | Activity under 13 counts minutes per site per day (domain only, never full URLs) and YouTube titles per day with minutes. Blocked attempts are counted per site/app per day. |
| A-11 | Notifications to the parent go through the existing notify module (in-app bell plus email). Web push for the PWA is a Should. |
| A-12 | A family has at most 2 parents (brief: "one or two") and at most 5 children (`MAX_CHILDREN`). |

## 11. Open questions

| ID | Question | Blocks? |
|---|---|---|
| Q-1 | Confirm the launch markets (Canada + US first) — plan §9 still open. | Non-blocking for epic 1 (A-1). Blocks the go-to-market and legal docs. |
| Q-2 | Confirm the PWA as the first-release parent app versus native from the start. | Non-blocking (A-2). Would block Phase 2 architecture if reversed. |
| Q-3 | DNS-only web categories at launch, or license a URL-category database? | Non-blocking for epic 1. Blocks the computer and Android filter scope (FR web categories). |
| Q-4 | Pricing and plan limits (Free tier contents, $49/$79, CAD/USD). | Non-blocking for epic 1 except the plan gate for location (decided). Blocks billing stories. |
| Q-5 | The design canvas lives outside the repo (session scratchpad). Should it be copied into `docs/design/` so stories and UAT can cite it? | Non-blocking for Phases 1–3. **Blocks epic-1 design-match acceptance** if it is not available to implementers in Phase 4. |
| Q-6 | The teen category taxonomy and the app-to-category mapping source (A-6). | Non-blocking for epic 1 (seeded map). Blocks Android and desktop ingestion. |
| Q-7 | Two parents: equal rights, or is one the owner (billing, closing the account)? Does each parent see the other's changes in the audit? | Non-blocking (default: both `org_admin`, one billing owner). |
| Q-8 | Can a teen's "request a rule change" be free text, or only predefined asks (more time, unblock app/site)? | Non-blocking (default: predefined plus an optional 140-character note). |
| Q-9 | Team: native Kotlin and Swift engineers are not on staff (plan §9). | Non-blocking for epic 1. Blocks the Android and iOS phases. |
| Q-10 | The production domain and the trademark/store-name clearance for "Openkin" (brand §2). | Non-blocking for epic 1. Blocks launch. |
| Q-11 | Legal confirmation: COPPA verifiable parental consent method; whether showing YouTube titles and per-site time for under-13s needs extra notice under Law 25; the DPIA owner. | Non-blocking for build. **Blocks public launch.** |
| Q-12 | What happens to an aged-out profile's data: delete at 18 + 30 days, or offer the young adult an export first? | Non-blocking (default: the export is offered to the teen in the 30-day notice; deletion 30 days after 18). |
| Q-13 | The teen-activity design board lists app names under each category ("Instagram, TikTok, Snapchat"), but the brief says "time by category only". May a teen's category row name the apps (without per-app time)? PRD default: no app names. | Non-blocking (default applied). Confirm before the E1 Activity story. |
