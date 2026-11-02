# 01 — Openkin PRD

**Version:** v1 · **Status:** draft · **Brief:** [brief.md](brief.md) · **Summary:** [00-brief-summary.md](00-brief-summary.md)
**Date:** 2026-11-02 · **Sources:** `docs/plan.md` (§n = plan section), `docs/research/recon.md` (R§n), `docs/research/brand.md` (B§n), "Openkin app designs" canvas (D: screen title), current code.

**Conventions:**
- **Priority** is MoSCoW within the requirement's release.
- **Release:**
  - **R1** = MVP, "family computers": the backend, the parent web/PWA and the Windows/macOS child app (plan phases 1–2);
  - **R2** = Android child plus location (phase 3);
  - **R3** = iOS child plus the native iOS parent view (phase 4);
  - **Later** = after R3.
- **E1** = in the first implementation epic: the parent web app in `apps/web` plus the API it needs in `apps/api`, built to the designs. ✔ means fully in E1. "API" means E1 delivers only the server/ingestion side, with seeded demo data until the client exists.
- "Child" without qualification means any minor profile. "Under-13" means under the region's teen age (13, or 14 in Québec, `CA-QC`). "Teen" means teen age to 17.

---

## 1. Summary

Parents want to manage screen time and online safety across their children's phones, tablets and computers. Today's tools are seen by children as spying, are easy to bypass, break devices and take four apps to set up (R§4).

Openkin is **transparent parental control**: daily budgets, routines, app and web rules, requests for more time and activity reports. **The child always sees exactly what the parent sees**, and no message content is ever collected. It serves parents (one or two per family, mostly on a phone), children under 13/14 and teens up to 17. It is bilingual EN/FR and hosted in Canada.

The outcome: one calm place to set rules that are actually enforced, which children understand and are less motivated to fight.

## 2. Goals and non-goals

### Goals (measurable; targets in §8)

| ID | Goal |
|---|---|
| G-1 | A parent connects the first child and the first device in **≤ 10 minutes** from signup, in one app. |
| G-2 | Rules are enforced reliably. A rule change reaches an online device in **≤ 60 s (p95)**, and enforcement continues offline. |
| G-3 | Tampering is noticed. The parent and the child are told within **≤ 35 min** of a device going silent, and within **≤ 5 min** of a detected uninstall or permission revocation. |
| G-4 | Children trust it. The child app is rated **≥ 4.0★** on each store (versus Qustodio's Kids App at 1.4★ Play and 2.2★ iOS). |
| G-5 | Zero privacy violations: **0** content fields stored, **0** teen site or video rows stored, and **0** cross-family data reads. |
| G-6 | A sellable R1 within about 2 months of the epic-1 start (plan §6: phases 1 + 2). |

### Non-goals (explicit)

- **Never, in any release (hard negatives):**
  - reading message, chat, post or call content;
  - keystrokes, screenshots, camera or contacts;
  - SMS and call logs;
  - stealth or hidden mode, or a renamed app;
  - making uninstall difficult;
  - monitoring adults;
  - full page URLs.
- No consumer MDM or VPN on iOS, and no side-loaded Android APK (§2, R§0).
- No native parent app in R1 or R2. The parent app is the web/PWA (A-2).
- No licensed URL-category database at launch: DNS family categories plus allow and block lists (A-3).
- No UK or EU marketing before a DPIA (A-1).
- Not in this run's implementation: the child computer app, Android and iOS are specified here and built in later epics.

## 3. Users and personas

| Persona | Context | Top jobs to be done |
|---|---|---|
| **Parent (Ana, 41, Toronto)**, account owner and legal guardian; 1–2 per family | Uses her phone between meetings and the desktop at night; two kids with mixed devices (MacBook, iPhone, Android tablet); has tried Qustodio and given up | 1. Set fair limits once and trust they hold. 2. See at a glance how each child's day is going. 3. Answer "can I have more time?" in two taps. 4. Know when something is wrong (device off, app removed). 5. Avoid fights: show the child the same rules. |
| **Second parent (Marc)** | Invited by Ana; uses the same app | Same as Ana; sees and answers the same requests; doesn't duplicate answers. |
| **Child under 13 (Leo, 9; Maya, 12 in Québec)** | Has a tablet and a laptop; cannot consent alone (COPPA, OPC, Law 25) | 1. Know how much time is left. 2. Ask for more without nagging. 3. Know exactly what the parent sees. 4. Not be locked out of calls or schoolwork. |
| **Teen (Sam, 15)** | Has an Android phone and a Windows laptop; wants autonomy and privacy | 1. Know that parents see categories, not sites or videos. 2. See and propose rule changes. 3. See a parent's location when sharing theirs. 4. Not be surprised: notices before any change. |
| **Support operator** (secondary) | Uses the operator console `/platform` | Handle abuse reports (use against an adult), close accounts, answer billing issues. |

## 4. User journeys

Notation: **[Pn]** parent, **[Cn]** child under 13, **[Tn]** teen, **[En]** error or edge journey. FR references are in brackets.

### P1 — Onboarding: sign up, add a child, connect devices, set rules (happy path)

1. Ana opens openkin on her phone and chooses "Start your family: free for one child."
2. She enters her email, password and language (EN/FR). She ticks "I am the parent or legal guardian of the children I add" and accepts the terms, which forbid monitoring adults [FR-10, FR-3, FR-9].
3. "Step 1 of 3 — Add a child": first name "Maya", birth month May, year 2014, "Where Maya lives: Québec", colour.
   - The form explains: "Maya is 12. At 14 (the age in Québec) she gets teen settings." [FR-13, FR-4]
4. "Step 2 of 3 — Connect Maya's devices" lists four options:
   - iPhone or iPad;
   - Android phone or tablet;
   - Mac or Windows computer;
   - Chromebook ("Coming later").

   Ana picks Mac, installs the app on Maya's MacBook, chooses **Sign in with your browser**, signs in as herself and picks Maya. The device shows "Connected" on her screen within 10 s [FR-17, FR-18].
5. "Step 3 of 3 — Rules" shows the family defaults in plain language: 2 h on weekdays, bedtime 21:00–07:00, adult sites blocked, SafeSearch on, asking for more time on. Ana adjusts the bedtime and saves: "Saved. Maya's devices will use the new rules within a minute." [FR-21–FR-30]
6. Maya's MacBook shows the "What your parents can see" screen with the same rules, word for word [FR-2, FR-30].

**Edge cases:**
- Ana taps "I'll do this later" at step 2. Today shows the empty state "No devices yet. Add Maya's phone or computer to see today here." [FR-15, FR-31]
- The birth year makes the child 18 or older: "Openkin is for children under 18." The profile is refused [FR-3, E5].
- A sixth child, or a second child on Free: refused, with the plan's limit and an upgrade link [FR-49, E6].

### P2 — Daily check and answering a request (happy path)

1. At 16:05 Ana gets an email and an in-app alert: "Maya asks for 15 more minutes: 'Finishing my Minecraft build with Zoe'" [FR-34, FR-39].
2. Today shows a request banner at the top. Below it is one card per child: Maya "25 min left of 3 h", Leo "2 h 20 left", each with a status line ("MacBook and iPhone online") [FR-31].
3. Ana taps **Answer** and opens Requests and alerts. She picks **+15 min**, optionally adds a note ("Then dinner!") and sends [FR-36].
4. Maya's device shows "Your parent said yes: +15 min" within 60 s, and her time left increases [FR-29, FR-36].
5. Ana opens Maya's day. She sees the time used against the budget, a timeline from 8 am to 9 pm with the School routine shaded, and apps today with each rule note ("Minecraft — Limit 1 h 30 a day — 1 h 10") [FR-32].

**Edge cases:**
- Marc answers the same request first. Ana sees "Marc already answered: +30 min" and her answer is not applied [E7].
- The request is still open at the child's local midnight. It expires as "Not answered" and both parties see that [FR-36].
- Ana chooses **Not now**. The child sees "Not now", plus the note if one was written. Nothing changes.

### P3 — Changing rules for one child

1. Ana opens Rules. The tabs are Everyone | Maya | Leo [FR-21].
2. On Maya she edits "Apps": Roblox is not allowed, Minecraft has 1 h 30 a day. The Maya tab shows "Maya differs" next to fields that override the family's [FR-24].
3. She adds `khanacademy.org` to always allowed [FR-26] and saves.
4. Maya's devices apply the change within 60 s. Maya's home screen lists the new rule [FR-2, FR-29].

**Edge cases:**
- An invalid domain ("khan academy") gets the inline error "Use a domain such as example.com." Nothing is saved [FR-26].
- Two parents save the same document at once. The second save gets "These rules changed since you opened them. Reload to see Marc's changes." (revision check) [FR-21].
- Saving fails (network): "That didn't work. Nothing changed. Try again in a moment." (B§5 #10).

### P4 — Reviewing activity (under-13 and teen)

1. Ana opens Maya's activity. The tabs are **Websites | YouTube | Social**, for Today or the last 7 days [FR-43]:
   - **Websites:** `google.com`, Search · SafeSearch on, 12 min; `roblox.com`, Games · 2 tries, **Blocked**.
   - **YouTube:** "How to build a redstone door in Minecraft", Gaming · 14 min · 4:10 pm.
   - **Social:** time in each social app.
   - A footer reads: "From Maya's MacBook and Android tablet. iPhone browsing stays private to Apple; its screen time is still counted. Maya can see this same list. Messages and posts are never shown." [FR-46]
2. Ana opens Sam's activity (15). She sees "TEEN · 15" and "Since Sam turned 13 you see time by category, not the sites or videos. Blocked attempts still show." [FR-44]
   - Categories: Social 1 h 05, Video 50 min, Games 40 min, School and learning 25 min, Other 10 min.
   - "Blocked today: 2 tries on an adult site · Sam saw the block page."
   - A link: "Talk about it with Sam: tips for parents."
3. Each view is logged. Maya's "Who looked" list shows "Ana viewed your activity at 19:12" [FR-47].

### C1 — Under-13: knowing what is seen, and time's up

1. Leo opens Openkin from the tray or the app. He sees "Hi Leo · 25 minutes left today · Bedtime starts at 8:30 pm", **Ask for more time**, "What your parents can see" (a list) and "What they never see: your messages, chats and posts, what you type, your photos, and screenshots of your screen." [FR-2, FR-53]
2. At 10 and 5 minutes left he gets a gentle notice [FR-54].
3. At 0 the computer shows a full-screen "That's today's screen time. It's back at 4 pm tomorrow, or ask for more." His always-allowed apps still open [FR-54, FR-25].
4. He taps **Ask for 15 more minutes**, adds an optional note and sends. The screen shows "Asked. Your parent will see it now." [FR-34]
5. The answer arrives. On yes the lock lifts with the new time; on "Not now" the lock stays and the note shows [FR-36].

**Edge cases:**
- Asking is turned off: the button is replaced by "Talk to your parent about more time." [FR-28]
- At bedtime the lock shows "Bedtime until 7:00 am". Asking at bedtime follows the same rule [FR-23].
- The site is blocked: the block page reads "This site isn't allowed. Ask to unblock it", and a request is sent [FR-35, FR-55].

### T1 — Turning teen

1. Thirty days before Maya's 14th birthday month (Québec), Ana and Maya are told: "From May, Maya gets teen settings: you'll see time by category, not sites or videos. Maya can suggest rule changes." [FR-16]
2. On the first day of the birth month, the server switches Maya's profile to teen. From that moment the ingestion stores no site or video detail. Under-13 detail already stored ages out on its normal 30-day retention and is no longer shown to the parent after the switch [FR-4, FR-5, FR-42].
3. Maya's home screen updates "What your parents can see" to the teen list [FR-2].

### T2 — A teen proposes a rule change

1. Sam opens "See all your rules" and taps **Suggest a change** on "Games: 1 h a day". He picks "1 h 30 on weekends" and adds a note [FR-35].
2. Ana gets the request and answers **Accept** (the rule is changed for Sam), **Not now**, or **Talk about it**, with a note [FR-36].
3. Sam sees the outcome and the updated rules [FR-2].

### T3 — Two-way location (R2, paid plan)

1. On Family + location, Ana turns on location sharing for Sam. Sam's phone shows "Your location is shared with your parents" for as long as sharing is on [FR-65, FR-67].
2. Because Sam is a teen, Sam's app shows Ana's location too, once Ana's PWA shares it. Ana is told this before she turns sharing on [FR-4, FR-65].
3. Ana adds a place, "School". She gets "Sam arrived at School · 8:22 am". Sam can see the same alert in their list [FR-66].

**Edge case:** Ana is on the Family plan. The Places tab shows "Location is in Family + location" with an upgrade link, and the location API returns 402 [FR-49].

### E1 — Tamper: device silent, app removed, permission revoked

1. Maya's MacBook stops checking in at 14:00 during non-bedtime hours, and no "going offline" (shutdown or sleep) event was sent. At 14:30 Ana and Maya's other devices get "Maya's MacBook stopped checking in. It may be off, or the app was removed." [FR-38]
2. On Android, Leo revokes the accessibility permission. Within 5 min the parent sees "Leo turned off a permission Openkin needs on his tablet: blocking apps won't work until it's back on." Leo's notification reads "Openkin can't block apps right now. Your parent has been told." [FR-7, FR-61]
3. Ana sees the alert in Requests and alerts. When the device checks in again, a follow-up line reads "Back online at 2:05 pm." [FR-37]
4. Openkin never blocks the uninstall and never hides. The alert is the whole response [FR-7].

**Edge cases:**
- A computer that is shut down normally or sleeping sends "going offline" and gives no alert.
- During the bedtime routine, silence alerts are suppressed until 30 min after bedtime ends.
- The same device stays silent for days: one alert, not repeated more than once every 24 h.

### E2 — Aged out at 18

1. Thirty days before Sam's 18th birthday month: "Sam turns 18 in June. Openkin is for children, so Sam's profile will end on June 1. Sam can download everything Openkin has about them before then." This goes to the parents and to Sam's devices [FR-16, FR-51].
2. On June 1 the profile ends:
   - devices stop enforcing and show "Openkin is off: you're 18";
   - device credentials are revoked;
   - usage, alerts and requests are deleted within 30 days.
3. Ana's Today no longer shows Sam, and a dismissible notice explains why.
4. Editing the birth year so that the child is already 18 or older is refused [FR-3].

### E3 — iPhone limits (R3; the copy in E1 already)

1. Ana picks "iPhone or iPad". The setup screen explains: "Openkin works through Apple Screen Time. Apple keeps the details on the iPhone. You'll see time used and limits reached, and Apple's own screens tell Maya when a rule applies." [FR-68]
2. If Maya isn't a child in Ana's Family Sharing group, the screen shows "Maya isn't in our Apple family yet" with Apple's steps, and connecting stops there [FR-3, FR-68].
3. Before R3 ships (the Apple entitlement is pending), "iPhone or iPad" shows "Coming soon. We'll email you when it's ready", with an opt-in [FR-17].
4. In Activity, iPhone browsing and YouTube never appear. The footer states it plainly [FR-46].

### E4 — Offline

1. **Child device offline** (no Wi-Fi in the car):
   - the device enforces the last signed rules: budget, routines, blocks;
   - it counts usage locally and uploads it when back online;
   - requests queue and send on reconnect;
   - the child sees "You're offline. Your rules still apply. Your request will be sent when you're back online." [FR-56]
2. **Clock changed on the child device:** the budget day follows the server-anchored time and monotonic counters. A manual clock change does not reset the budget, and it is logged as a tamper signal [FR-56].
3. **Parent offline:** the installed PWA opens the last loaded Today, with the banner "You're offline. Showing Today as of 16:05." Actions (answer, save rules) are disabled with "Connect to the internet to change rules." [FR-31, NFR-21]

### E5–E8 — Other edges

- **E5:** a profile for an adult is refused. A report of use against an adult goes to the support queue, and the account can be closed [FR-3, FR-9].
- **E6:** a plan limit is reached (a second child on Free, location on Family) [FR-49].
- **E7:** two parents act at once. The first answer wins, and rule saves use a revision check [FR-21, FR-36].
- **E8:** the child is removed by a parent. The child's devices show "Openkin was turned off by your parent" and stop enforcing. Their data is deleted within 30 days [FR-14].

---

## 5. Functional requirements

### 5.1 Safeguards (plan §3): hard requirements, every release

These cannot be traded off by prioritisation. A release that fails any of them does not ship.

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-1 | **Always visible.** Every child client shows that Openkin is on: an Android persistent notification with Openkin's unique icon; on iOS the app plus Screen Time system UI; on desktop the tray icon and a "monitoring is on" line. There is no setting, API field or build flag for stealth, hiding or renaming. | M | all | API | Contract and policy schemas contain no hide or stealth field (schema test). Per client: the indicator is present in 100% of states on the device test matrix. | §3.1, R§3, brief |
| FR-2 | **"What my parent can see"** is the child app's home screen, worded for the child's age. It lists every active rule and the activity categories the parent sees. Every rule change shows there within 60 s. Parents can preview it in the web app. | M | all | ✔ | The parent preview and the device endpoint render from one DTO (`ChildTransparencyDTO`). A test asserts that the rules text equals the parent's rules summary. Under-13 and teen wording differ. | §3.2, brief |
| FR-3 | **Minors only.** Each profile needs a birth month and year. Creating or editing a profile whose age is 18 or more is refused (422). The parent attests to being the legal guardian at signup (stored with a timestamp and audited). On iOS the child must be a Family Sharing child account. | M | all | ✔ | API tests: age 18 → 422; a signup without the attestation → 422; an attestation row exists. iOS setup blocks a non-child Apple account. | §3.3 |
| FR-4 | **Teen mode** applies automatically from the teen age (13; 14 for `CA-QC`), computed from birth month and year. Teens get fewer details (FR-5), can see all rules and propose changes (FR-35), and location sharing is two-way (FR-65). | M | all | ✔ | Unit tests on `teenAge`/`ageOn` at month boundaries for `CA-QC` and the other regions. The teen flag is in the child DTO. | §3.4, brief |
| FR-5 | **Activity visibility matrix** (§3.5; see §5.9) is enforced on the server at **ingestion** (teen detail is dropped, never stored) and at **read** (the API shapes by tier). | M | all | ✔ | Ingesting site or video events for a teen stores 0 rows (integration test). The parent and child activity endpoints return identical item sets for the same child and date. | §3.5, brief |
| FR-6 | **Never collected:** message, chat, post or call content, keystrokes, screenshots, camera, contacts, full URLs. Ingestion schemas are strict and reject unknown fields. Screenshots stay forced off for family organizations in the policy resolver. | M | all | ✔ | Strict zod: a payload with a `content`, `url` (with a path), `message` or `keystrokes` field → 400. Resolver test: family org → screenshots off, whatever the input. | §3.6, R§3 |
| FR-7 | **Tamper means an alert, not a trap.** A silent device, an app removal or a revoked permission alerts the parents and notifies the child (FR-38). No client prevents or delays uninstalling, and none uses device-admin tricks to resist removal. | M | all | API | Store and design review checklist. Uninstall on each platform completes in ≤ 3 standard OS steps. | §3.7, R§3 |
| FR-8 | **Minimal data:** retention jobs delete location points after 7 days, usage after 30 days, alerts and requests after 90 days. There are no ads and no analytics SDKs in child apps. | M | all | ✔ | The retention job's integration test, with rows at N−1 and N+1 days. A CI dependency allow-list for the child clients. | §3.8 |
| FR-9 | **Abuse path:** a public "Report misuse" form (also linked in the child app) creates a support-queue item in `/platform`. An operator can close the family account. The terms forbid monitoring adults. | M | R1 | — | A report creates a queue item visible to operators. Closing an account revokes all its device credentials. | §3.9, R§3 |

### 5.2 Accounts and family

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-10 | Family signup creates an `organizations.kind = 'family'` org with the signer as parent (`org_admin`). It records the guardian attestation, the accepted terms version, language and timezone. This is the COPPA verifiable-parental-consent step (method per Q-11). | M | R1 | ✔ | E2E: sign up → land on step 1 "Add a child". DB: kind = family, attestation and terms version stored. | §4, §6 ph1, R§3 |
| FR-11 | A parent can invite a second parent by email, using the existing invite flow. There are at most 2 parents per family; both are `org_admin`, and the inviter is the billing owner (Q-7). | S | R1 | ✔ | A third invite → 409. The invitee lands in the same family and sees all children. | brief Users, §4 |
| FR-12 | Parent settings: language (EN/FR), timezone, and notification preferences per channel (in-app, email, web push) for requests, tamper alerts, limit reached and the weekly digest. | M | R1 | ✔ | Changing the language switches all UI, emails and server strings. Turning email off for requests stops those emails (test). | §4, NFR-16 |

### 5.3 Children

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-13 | **Add a child** with first name or nickname (1–60 characters), birth month and year (never the day), "where they live" region (`CA`, `CA-QC`, `US`, `GB`, `EU`, `OTHER`) and colour. A live hint gives the current age and when teen settings start ("In Québec, teen settings start at 14"). At most 5 children (Free: 1). | M | R1 | ✔ | E2E on the AddChild design. The `CA-QC` hint shows 14. The sixth child → 409. | D: Add a child, §5 |
| FR-14 | Edit and remove a child. Removal asks for confirmation by name, revokes the child's device credentials (devices show "turned off by your parent") and deletes the child's data within 30 days. | M | R1 | ✔ | Existing settings tab. Integration test: after removal, `/v1/device/family-rules` → 401 for that child's devices. | code, E8 |
| FR-15 | **Three-step onboarding** after signup and after "Add a child": 1 Add a child → 2 Connect devices → 3 Rules, with "Step n of 3" and "I'll do this later" on step 2. | S | R1 | ✔ | E2E: the full flow and the skip path. The step indicator is announced to screen readers. | D: Add a child, Connect |
| FR-16 | **Age transitions.** A daily job: (a) 30 days before the teen month, notifies the parents and the child; (b) on the first day of the teen month, switches to teen and notifies; (c) 30 days before the 18th-birthday month, notifies and offers the teen an export; (d) on that month's first day, ends the profile (FR-14 path, "Openkin is off: you're 18"). | M | R1 | ✔ | A job test with a frozen clock at T−31, T−30, T, T+1, for `CA-QC` and `CA`. Each notice exists once (idempotent). | §3.3, §3.5, brief |

### 5.4 Devices

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-17 | **Connect devices** page per child, with four options: iPhone or iPad ("Uses Apple Screen Time"), Android phone or tablet ("From Google Play"), Mac or Windows computer, and Chromebook ("Coming later"). Each opens platform steps. A platform not yet released shows "Coming soon" with an email opt-in. A line reads: "Openkin shows Maya a notice on every device, and she can always open it to see what you see." | M | R1 | ✔ | E2E on the ConnectDevices design. Platform availability comes from a server flag (not hard-coded). | D: Connect, §5 |
| FR-18 | **Sign in to connect:** on the child's device the parent signs in, in the browser, and picks the child. The device is bound to `child_profile_id`. This extends the existing computer flow to Android and iOS. | M | R1 (computer), R2, R3 | API | The device appears as "Connected" on the parent's page within 10 s of approval (polling or push). The link request records `approved_by`. | §4, code |
| FR-19 | **Devices list** per child: name, platform, online (heartbeat within 5 min), last seen, and permission state (usage access, accessibility, VPN, location, notifications, Screen Time authorization) with a plain-language warning for each missing permission. | M | R1 | ✔ | Seeded devices in each state render correctly. "MacBook online · iPhone last seen 4 min ago". | §5 API, D: Maya's day |
| FR-20 | Remove a device from a child. The device's credentials are revoked and the device shows that it was disconnected. | S | R1 | ✔ | After removal, the device's next call → 401. | §4 |

### 5.5 Rules

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-21 | **Rules page** with tabs Everyone \| one per child. A child's tab shows the family value unless overridden, marks overrides with "<Name> differs", and can reset a field to the family value. Saves use a revision check: a stale revision → 409 with a reload prompt. | M | R1 | ✔ | Resolver: child → family → default, per field (exists). E2E: override then reset. 409 on a stale save. | D: Rules, §4, code |
| FR-22 | **Daily screen-time budget** per weekday (0–1440 min, or no limit), across all of the child's devices. | M | R1 | ✔ | Edit Mon–Sun. Today shows that day's budget. Usage from two devices sums against one budget (seeded). | §5, code |
| FR-23 | **Routines** (bedtime, school, homework, custom; up to 10): days, start and end (may cross midnight), and allowed apps during the routine. Calls are never blocked. | M | R1 | ✔ | `routineAt` unit tests across midnight and DST. The design summary reads "Every day, 8:30 pm – 7:00 am". | §5, D: Rules |
| FR-24 | **App rules:** block an app (up to 200), or set a per-app daily limit (up to 100) within the budget. | M | R1 | ✔ | Summary: "Roblox not allowed · Minecraft 1 h 30 a day". | §5, D: Rules |
| FR-25 | **Always-allowed apps:** they don't count against the budget and stay usable when time is up (not during bedtime unless listed in the routine). | S | R1 | ✔ | The contract gains `always_allowed_apps`. Maya's day shows "Khan Academy — Always allowed". | D: Maya's day |
| FR-26 | **Web rules:** block adult content (DNS family categories: adult, gambling, malware, phishing), SafeSearch plus YouTube Restricted Mode, blocked domains and always-allowed domains (up to 500 each, domain-validated). | M | R1 | ✔ | Invalid domain → inline error. Summary: "Adult sites blocked · SafeSearch on". | §5, code |
| FR-27 | **Pause now** until a chosen time (everything but calls), and **Resume**. | M | R1 | ✔ | Pause from Maya's day. The state shows on Today. The device locks within 60 s. | §5, D: Maya's day |
| FR-28 | **Allow asking for more time**, on or off per child. | M | R1 | ✔ | Off → the device endpoint rejects requests (403), and the child sees the "talk to your parent" copy. | §5, code |
| FR-29 | **Signed delivery and propagation:** every save bumps the revision, and devices fetch signed rules (`/v1/device/family-rules`). Online devices are nudged (desktop long-poll or poll ≤ 30 s; FCM on R2; APNs on R3) and apply within 60 s. The confirmation copy reads "Saved. <Name>'s devices will use the new rules within a minute." | M | R1 | ✔ | A device rejects an unsigned or older revision (contract test). p95 latency is measured (NFR-11). | §4, B§5 |
| FR-30 | **Plain-language rules summary** (one line per rule group: daily screen time, bedtime, school, apps, websites, asking for more time), generated server-side in the reader's language. It is shown identically to the parent ("Your children see these rules on their devices, word for word.") and to the child. | M | R1 | ✔ | Snapshot test: the parent summary equals the child home rules for EN and FR. | D: Rules, §3.2 |

### 5.6 Today and a child's day

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-31 | **Today:** the date, the family name, a banner for each pending request (who, how much, the note, **Answer**), and one card per child with initial and colour, name, age, device status line, time left and budget ("25 min left of 3 h"), and the state now (routine, paused, limit reached). Empty state per B§5 #5. | M | R1 | ✔ | E2E on the ParentToday design with seed data. With 0 devices → empty-state copy. Updates without a reload within 30 s. | D: Parent Today, code |
| FR-32 | **A child's day:** screen time against the budget; an hourly timeline (8 am–9 pm) shading routine hours with an explanation ("Darker hours were during the School routine, Khan Academy only."); apps today, each with its rule note and time; links to Sites and videos (FR-43) and to <Name>'s rules; devices line. | M | R1 | ✔ | E2E on the ChildDay design. App rows show "Roblox — Not allowed — 0 min". | D: Maya's day |
| FR-33 | **Quick actions** on a child's day: **Pause now** (FR-27) and **+15 min today**. The latter adds a one-day bonus to today's budget without changing rules, and the child sees it. | M | R1 | ✔ | The bonus is stored per child per local date, gone the next day. `used/budget` reflects it. | D: Maya's day |

### 5.7 Requests and alerts

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-34 | **Ask for more time** from a child device: 15 or 30 min, with an optional note (≤ 140 characters). At most 1 open request per child at a time, and at most 10 a day. Endpoint `POST /v1/device/requests`. | M | R1 (desktop), R2, R3 | API | Device-auth test. A second open request → 409. A note over 140 characters → 400. Seeded requests appear in E1. | §5, D: Ask for more |
| FR-35 | **Ask to unblock** an app or site (from the block page or screen), and, for teens, **suggest a rule change** from a predefined set (more time on given days, unblock app or site, change a routine time) with a note (Q-8). | S | R1 (desktop), R2, R3 | API | Request kinds in the contract: `more_time`, `unblock_app`, `unblock_site`, `rule_change` (teen only; under-13 → 403). | §3.4, D: Requests |
| FR-36 | **Answer a request** in Requests and alerts: **+15 min**, **+30 min** or **Not now** for time; **Allow** (adds to always allowed or unblocks) or **Not now** for unblock; **Accept**, **Not now** or **Talk about it** for rule changes. An optional note to the child. The first parent's answer wins. Unanswered requests expire at the child's local midnight. The answer reaches the device within 60 s. | M | R1 | ✔ | E2E on the Requests design. A concurrent answer → 409 "already answered by Marc". Expiry job test. Unblock "Allow" puts the domain on always allowed ("It is on the always-allowed list now."). | D: Requests, §5 |
| FR-37 | **Alerts list** ("Earlier today", newest first, 90-day retention), per family, filterable by child: request outcomes, limit reached, device stopped checking in / back online, app removed, permission revoked, clock changed, routine started or ended, place arrive/leave (paid), age notices. Each alert is also visible to the child it concerns. | M | R1 | ✔ | Seeded alert of each kind renders with the B§5 copy. The child's endpoint returns the same alerts for that child. | §3.7, §5, D: Requests |
| FR-38 | **Tamper detection (server):** a device that was online and is silent for 30 min outside bedtime, with no "going offline" event, creates a "stopped checking in" alert. An uninstall or permission revocation reported by heartbeat, or inferred from a missing heartbeat on mobile, creates an alert within 5 min. The parents and the child's other devices are notified. Repeated alerts for the same device are suppressed for 24 h, and "Back online at hh:mm" closes the alert. | M | R1 | ✔ | A worker test with a frozen clock: silent 29 min → no alert; 31 min → 1 alert; bedtime → none; second silence within 24 h → none. | §3.7, R§3, E1 |
| FR-39 | **Notifications:** new requests and tamper alerts reach each parent in-app (bell) and by email (default on), per the FR-12 preferences, in the parent's language. | M | R1 | ✔ | Email template tests EN/FR. A notification is created ≤ 10 s after the request (test). | §4 notify |
| FR-40 | **Web push** for the installed PWA (requests, tamper alerts). | S | R1 | ✔ | Permission prompt only after a user action. A push is received on Chrome Android (manual UAT). | A-11 |
| FR-41 | **Weekly digest email** per parent (Sunday 18:00 family time): per child, total screen time against budgets, top categories or apps (per tier), requests and answers, and alerts. EN/FR. No site or video detail for teens. | S | R1 | ✔ | Template snapshot. Teen section contains only categories (test). | §4, §6 ph1 |

### 5.8 Activity

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-42 | **Usage ingestion contract** `POST /v1/device/usage` (device-auth, idempotent by device + date + key): per-day app minutes (with category), site minutes by registrable domain, YouTube titles with minutes and time, and blocked attempts per app or site. iOS sends only threshold events and total minutes. The server applies FR-5 and FR-6 at ingestion, stores into `usage_days` and related tables, and caps clock skew. | M | R1 | ✔ | Zod contract tests; replaying a batch → no duplicates; teen → only category totals stored; a full URL is reduced to its domain, or rejected if it carries a path. | §5, brief scope |
| FR-43 | **Under-13 activity view** (`/family/children/:id/activity`): Today or 7 days; tabs **Websites** (domain, category meta, time, **Blocked** plus attempts), **YouTube** (title, category, minutes, time, total "YouTube today · 45 min") and **Social** (time per social app, e.g. Facebook, Instagram, TikTok, Snapchat). | M | R1 | ✔ | E2E on the Activity design with seed data. Sorted by time descending. | D: Activity, §3.5 |
| FR-44 | **Teen activity view:** a "TEEN · <age>" badge; the explanation "Since <Name> turned <teen age> you see time by category, not the sites or videos. Blocked attempts still show."; total against budget; time per category with percentage bars; blocked attempts as category plus count ("2 tries on an adult site · Sam saw the block page"); a "Talk about it" tips link. **No app names, site names or video titles** (Q-13: the design's per-category app list is removed pending the owner's decision). | M | R1 | ✔ | E2E on the TeenActivity design. A DOM test: no element contains a seeded app, site or title string for a teen. The API returns no such fields. | D: Teen activity, brief |
| FR-45 | **The child sees the same list:** a device endpoint `GET /v1/device/activity` returns the same DTO as the parent view for that child and date. | M | R1 | ✔ | Integration: parent DTO deep-equals device DTO (minus viewer metadata). | §3.5, brief |
| FR-46 | **Per-platform coverage notes:** activity shows which devices contributed, and states plainly what a platform cannot provide ("iPhone browsing stays private to Apple; its screen time is still counted.") plus "Messages and posts are never shown." | M | R1 | ✔ | A seed with an iPhone shows the note. Without an iPhone, no note. | §3.5, D: Activity |
| FR-47 | **"Who looked":** each parent view of a child's activity or day is logged (viewer, time, page). The child and teen can see the log in their app, and parents see it in the child's settings. | S | R1 | ✔ (API + parent) | Opening the activity creates 1 audit row per view per 10 min. The device endpoint lists it. | §4 privacy module |
| FR-48 | **Demo data and seed:** the seed creates "The Moreno family" (Maya 12 `CA-QC`, Leo 9 `CA`) plus a teen (Sam 15, `CA`). It includes devices on each platform and states, 7 days of usage, sites, YouTube titles, categories, requests and alerts, so every E1 screen renders before the native clients exist. | M | R1 | ✔ | `pnpm db:seed` → every E1 page has non-empty data. The seed goes through the ingestion service, not raw SQL, so FR-5 applies. | brief scope |

### 5.9 Activity visibility matrix (decision §3.5, 2026-10-31)

| Data | Under-13 (under-14 in QC) | Teen (13/14–17) | Any age |
|---|---|---|---|
| Total screen time against the budget | ✔ | ✔ | |
| Time per app (including Facebook, Instagram, TikTok, Snapchat) | ✔ | ✘ (category totals only) | |
| Time per category (Social, Video, Games, School and learning, Other…) | ✔ | ✔ | |
| Websites by site name, with time per site | ✔ (computer, Android) | ✘ | |
| YouTube video titles | ✔ (computer; Android later via accessibility) | ✘ | |
| Blocked attempts | ✔ (site or app plus count) | ✔ (category plus count) | |
| Full page URLs | | | ✘ never collected |
| Message, chat or post content; calls; keystrokes; screenshots; camera; contacts | | | ✘ never collected |
| iPhone/iPad browsing and YouTube | | | ✘ unavailable (Apple); screen time and limits only |
| Location (paid plan only) | ✔ one-way | ✔ two-way | |

**Rules:**
- The child sees the same rows.
- Switching to teen is automatic, with notices (FR-16).

### 5.10 Plans, billing and data rights

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-49 | **Entitlements enforced on the server:**<br>• Free: 1 child, 1 computer, budget and routines.<br>• Family: up to 5 children, unlimited devices, all rules, web filtering, digest.<br>• Family + location: adds location, places and place alerts.<br>The UI shows the limit and an upgrade link. | M | R1 | ✔ | API: location endpoints → 402 on Free and Family. Second child on Free → 402. The UI shows the upgrade card. | §7, brief |
| FR-50 | **Stripe checkout and portal** for Family and Family + location, annual, in CAD and USD; easy cancellation in ≤ 3 clicks (R§4 #8). | M | R1 | — | Stripe test mode E2E. Cancel works from settings. | §7, §4 |
| FR-51 | **Data rights:** a parent exports the family's data (JSON plus CSV); a teen can "download everything about me" from their app; closing the account deletes everything within 30 days, with a deletion certificate. | S | R1 | — | Reuses the Track export and erasure modules. Export contains no data of other families. | §4, Law 25 |

### 5.11 Child computer app (Windows/macOS, Tauri agent in family mode) — R1, epic 2

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-52 | A tray icon (lamp mark) is always present, with a "monitoring is on" line. There is no hide setting. Autostart at login. | M | R1 | — | Visible in every agent state, including offline and paused. | §3.1, D: tray |
| FR-53 | The tray popover and child home: name, time left, next routine, **Ask for more time**, "What your parents can see" and "What they never see", "See all your rules", "Who looked". | M | R1 | — | Renders FR-2 and FR-45 DTOs. Dark and amber design. | D: Child Home, tray |
| FR-54 | Enforcement: budget, routines, app blocks and limits; warnings at 10 and 5 minutes; a full-screen lock at 0 or at a routine (time's up, bedtime) with ask-for-more; always-allowed apps still open. | M | R1 | — | Test lab: the lock appears ≤ 5 s after the budget hits 0. A blocked app is closed ≤ 3 s after launch. | §6 ph2, D: Lock screen, Time's up, Bedtime |
| FR-55 | The browser extension (Chrome, Edge, Firefox, Safari on macOS): DNS-category and domain blocking, SafeSearch and YouTube Restricted, a block page with "Ask to unblock", site minutes and YouTube titles for under-13 only. The extension's absence is reported in the heartbeat. | M | R1 | — | Per-browser tests. A teen profile sends no domains (test). | §5 web, §3.5 |
| FR-56 | Offline and clock: the device enforces the last signed rules offline for ≥ 7 days, buffers usage and requests for ≥ 7 days, and resists clock changes (monotonic counter plus server time; a change is reported). | M | R1 | — | Offline test, 48 h. Clock moved back 3 h → budget not reset, and a tamper event is sent. | §8 risk 3, E4 |
| FR-57 | A heartbeat every ≤ 5 min with agent and extension state, plus "going offline" on shutdown and sleep. | M | R1 | — | Server sees `going_offline` before shutdown in ≥ 95% of clean shutdowns (test lab). | §5, FR-38 |

### 5.12 Android child (Google Play) — R2

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-58 | `isMonitoringTool=child_monitoring`, a persistent foreground-service notification with a unique icon, a prominent disclosure, and consent before each permission (usage access, accessibility, VPN, location, notifications). | M | R2 | — | Play pre-launch report clean. Disclosure screens match the declaration forms. | §2, R§2.3, D: Android setup |
| FR-59 | Enforcement via usage stats plus an accessibility-service blocker and overlay; calls and emergency are never blocked. | M | R2 | — | Device lab (Samsung, Pixel, Xiaomi): a blocked app is covered ≤ 2 s after launch. | §5 |
| FR-60 | A local VpnService **DNS-only** filter for categories, SafeSearch and domains; site minutes for under-13 only. | M | R2 | — | No full-traffic tunnel (code review). Battery per NFR-20. | §5 web |
| FR-61 | Permission state in each heartbeat; revocation or removal → alert ≤ 5 min (FR-38), and a child notice. | M | R2 | — | Revoke accessibility → parent alert ≤ 5 min (lab). | §5 API |
| FR-62 | FCM pushes for rules changed, request answers and pause. | M | R2 | — | Apply ≤ 60 s p95. | §5 |
| FR-63 | YouTube titles for under-13 via the accessibility service, declared to Play. | S | R2 | API (seeded) | Titles appear in FR-43 from the Android source. | §3.5 |
| FR-64 | Child screens: home, ask for more, time's up, bedtime (dark and amber), worded for age. | M | R2 | — | Matches the D: Child screens. | D |

### 5.13 Location (paid plan only) — R2 (Android), R3 (iOS)

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-65 | Location sharing on or off per child (Family + location only). The parent sees the latest position and time. For teens it is two-way: the teen sees the sharing parent's location. | M | R2 | — | 402 without the plan. A teen view shows the parent's position. Points are deleted after 7 days. | §3.4, §3.8, brief |
| FR-66 | **Places** (up to 10 per family) with arrive and leave alerts to the parents and the child; the Places page (D: Location). | M | R2 | — | Geofence enter → alert ≤ 2 min (lab). | §5, D: Location |
| FR-67 | While location is shared, the child's device shows a notice ("Maya and Leo see a notice while their location is shared"). | M | R2 | — | Notice visible whenever sharing is on. | D: Location, §3.1 |

### 5.14 iOS child and parent — R3 (gated on Apple's Family Controls distribution entitlement)

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-68 | iPhone setup: Family Controls `.child` authorization through a Family Sharing parent; a guided screen; the "not in our Apple family yet" path (E3). | M | R3 | — (copy and "coming soon" in E1 via FR-17) | TestFlight: authorization succeeds for a child account and fails gracefully for an adult account. | §2, D: iPhone setup |
| FR-69 | ManagedSettings shields (apps, categories, web domains), the adult web filter, and DeviceActivity schedules for routines and budgets. | M | R3 | — | A shield appears on a blocked app. A routine applies at its start minute. | §5 |
| FR-70 | Threshold events (limit reached, 50/75/100% of budget, routine started) and total minutes go to the server. No per-app minutes or browsing leave the device. | M | R3 | API (contract) | FR-42 accepts the iOS event shape. The server has no per-app iOS rows. | §2 |
| FR-71 | Screen Time authorization revoked or app removed → alert (FR-38). | M | R3 | — | Lab test. | §3.7 |
| FR-72 | Native iOS parent view (parent mode in the iOS app) shows per-app time through DeviceActivityReport. | S | R3 | — | Report renders on the parent's iPhone in Family Sharing. | §5 clients |
| FR-73 | iOS location and places (FR-65, FR-66). | S | R3 | — | As FR-65, FR-66. | §5 |

### 5.15 Later

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-74 | SOS button: share location and notify the parents. | C | Later | — | — | §6 Later |
| FR-75 | Chromebook (Android build) and Kindle. | C | Later | — | — | §6 Later |
| FR-76 | On-device AI alert *categories* (never transcripts). | W (this year) | Later | — | — | §6 Later, §3.6 |

---

## 6. Non-functional requirements

| ID | Category | Requirement and measurable target | Rel | E1 |
|---|---|---|---|---|
| NFR-1 | Privacy | The content prohibition (FR-6) is enforced by strict schemas, and the database has no column able to hold content. CI test: 0 forbidden-field acceptances across all device endpoints. | all | ✔ |
| NFR-2 | Privacy | Teen tier: 0 site, title or per-app rows stored for teen profiles (DB assertion in integration tests and a weekly production check query). | all | ✔ |
| NFR-3 | Privacy / retention | Location 7 d, usage 30 d, alerts and requests 90 d, aged-out or removed child data ≤ 30 d. The nightly job's lag is ≤ 24 h. | all | ✔ |
| NFR-4 | Compliance / residency | All primary data, backups, logs and object storage are in AWS ca-central-1. No child data goes to a third-party processor except the transactional email provider (parent emails only) and Stripe (parent billing only). | all | ✔ |
| NFR-5 | Privacy | No ads and no analytics or crash SDKs that send data to third parties, in the child apps or on parent pages showing child data. CI dependency allow-list; network egress test of the child apps. | all | ✔ (parent web) |
| NFR-6 | Security | Tenant isolation by Postgres RLS on every family table. A cross-family read or write returns 404 (an integration test per endpoint). | all | ✔ |
| NFR-7 | Security | Rules are signed (existing signing key). Devices reject unsigned, tampered or older-revision documents. Device credentials can be revoked within 60 s. | all | ✔ |
| NFR-8 | Security | Parent MFA available (TOTP); rate limits on auth (10/min per IP) and on device requests (FR-34); OWASP ASVS L2 controls for auth and session; secrets only in AWS Secrets Manager. | all | ✔ |
| NFR-9 | Security / audit | Rule changes, request answers, child create, edit and remove, and activity views (FR-47) are written to the audit log with the actor and time. | R1 | ✔ |
| NFR-10 | Performance | Parent web p75 LCP ≤ 2.5 s and INP ≤ 200 ms on a mid-range Android over 4G. API p95 ≤ 300 ms for Today, child day, activity and rules, with 10k families seeded. | R1 | ✔ |
| NFR-11 | Performance | Rule change or request answer to an online device: p95 ≤ 60 s. Request created to parent notification: p95 ≤ 10 s. | all | ✔ (server side) |
| NFR-12 | Reliability | Tamper alert after a silence threshold: p95 ≤ 5 min after the 30-min threshold (≤ 35 min total). Detected revocation or removal: ≤ 5 min. | all | ✔ |
| NFR-13 | Availability | API monthly availability ≥ 99.5%. Child enforcement never depends on server availability (NFR-14). RPO ≤ 24 h, RTO ≤ 4 h. | all | — |
| NFR-14 | Offline | Child devices enforce the last rules offline for ≥ 7 days and buffer usage and requests for ≥ 7 days. The parent PWA shows the last loaded data, marked stale, and blocks writes offline. | all | ✔ (PWA) |
| NFR-15 | Accessibility | WCAG 2.2 AA: text contrast ≥ 4.5:1 (large text ≥ 3:1) using the brand tokens; full keyboard operation; visible focus; targets ≥ 24 px; screen-reader labels on meters, timelines and charts (with a text equivalent). axe: 0 serious or critical violations on every E1 page in CI. | all | ✔ |
| NFR-16 | i18n | EN and FR (Canadian French) catalogues at 100% key parity (CI check), covering UI, emails, server-generated summaries and notifications. Dates, times and durations formatted per locale. No string concatenation for sentences. | all | ✔ |
| NFR-17 | Compliance (COPPA) | Verifiable parental consent before any child data is collected (FR-10); a direct notice to parents; written information-security program and retention policy (2025 amendments, compliance required from 2026-04-22); no third-party disclosure; parent review and deletion of a child's data. | R1 | ✔ (consent and deletion) |
| NFR-18 | Compliance (Québec Law 25 / PIPEDA) | Consent for under-14 given by the parent (region `CA-QC` → teen age 14); a privacy officer named in the policy; a privacy impact assessment before launch; privacy by default (the most private settings); access, portability and deletion requests answered ≤ 30 days; FR privacy policy and UI. | R1 | ✔ (age split, FR) |
| NFR-19 | Compliance (stores and law) | Google Play: stalkerware and monitoring-tool policy, plus the accessibility, VPN and background-location declarations. Apple: Family Controls entitlement, and no MDM or VPN. Criminal Code s.184: no interception of communications. UK Children's Code Std 11 met by FR-1 and FR-2. | R2, R3 | — |
| NFR-20 | Performance (child devices) | Android: Openkin uses ≤ 4% battery per day (typical use, lab). Desktop agent: ≤ 1% average CPU, ≤ 150 MB RAM. | R1, R2 | — |
| NFR-21 | Usability / PWA | Parent web responsive 360–1440 px with no horizontal scroll; installable PWA (manifest, service worker, icons); usable one-handed on a phone (primary actions in the thumb zone). | R1 | ✔ |
| NFR-22 | Design and voice | Parent screens use cream `#FFF7EC`, orange actions `#B4460C` and Figtree; child screens use ink `#0B0C0F` and amber `#F5A524`. Copy follows the brand voice (honest, calm, two-sided; B§5). Every E1 screen is reviewed against its canvas board. | all | ✔ |
| NFR-23 | Observability | Structured logs and metrics for propagation latency, tamper-alert latency, ingestion errors and retention-job runs. Logs never contain site names, video titles, notes or child names (log-scrubbing test). | R1 | ✔ |
| NFR-24 | Quality bar | typecheck, lint, unit, integration (real Postgres), build and Playwright E2E (desktop and mobile viewports) all green in CI before merge. | all | ✔ |
| NFR-25 | Maintainability | All wire shapes are zod contracts in `packages/contracts`, shared by the API, the web and (by codegen or a mirrored schema) the clients. Migrations are plain SQL with RLS (030+). | all | ✔ |

## 7. Constraints and dependencies

| Type | Item | Impact |
|---|---|---|
| Stack | Fastify + Postgres (RLS), Next.js 16, zod contracts, Rust/Tauri agent and browser extension, AWS ca-central-1 (Terraform). Kotlin (Android) and Swift (iOS) are new to the codebase. | Reuse is mandatory (brief). Native engineers needed (Q-9). |
| Existing code | Phase 1 built: children CRUD, family and child rules with the resolver, today, transparency, signed device rules, computer connect. Missing for E1: requests, alerts, usage ingestion and activity, age jobs, guardian attestation, entitlements for location, design-conformant UI. | E1 = rework of existing pages to the designs, plus new modules. |
| Platform — Apple | Family Controls distribution entitlement (per app and per extension, no timeline); Family Sharing child accounts; no browsing or per-app data off-device. | R3 is gated. The parent web must explain iPhone limits (FR-46). |
| Platform — Google | Play declarations (accessibility, VPN, background location), `child_monitoring`, persistent notification, no SMS or call logs, developer verification. | R2 review loops (plan §8 risk 2). |
| Third parties | Stripe (billing), a transactional email provider, a family DNS resolver (e.g. Cloudflare 1.1.1.3) or a hosted DNS-filtering service, FCM, APNs. | DNS resolver choice affects category quality (Q-3). |
| Legal | COPPA (2025 rule), Québec Law 25, PIPEDA/OPC, Criminal Code s.184, Play and Apple policies, UK Children's Code (later market), a DPIA. Trademark clearance for "Openkin". | Counsel sign-off is needed before public launch (Q-11, Q-10). |
| Design | "Openkin app designs" canvas, 18 boards. It is currently outside the repo (session scratchpad `openkin-design/project/*.dc.html`). | Copy it into `docs/design/` for traceability (Q-5). |

## 8. Success metrics

Measured server-side from our own events and store data. There are no analytics SDKs (NFR-5).

| Metric | Baseline | Target | How measured |
|---|---|---|---|
| Time from signup to first device connected (median) | Qustodio: "many hours" anecdotal (R§4 #3); no internal baseline | ≤ 10 min median; ≥ 70% of signups connect a device within 24 h | Server timestamps: signup → first `device_link` approved |
| Rule propagation, save to device applied (p95) | none | ≤ 60 s | Device ack of revision versus the save timestamp |
| Tamper alert latency (p95) | Qustodio: "not quick enough to update me" (R§4 #1) | ≤ 35 min (silence), ≤ 5 min (revocation or removal) | Alert `created_at` versus the last heartbeat or revocation event |
| Requests answered within 10 min | none | ≥ 60% | `time_requests.answered_at − created_at` |
| Child app store rating | Qustodio Kids App 1.4★ (Play), 2.2★ (iOS) | ≥ 4.0★ on each store 6 months after its launch | Store consoles |
| "Bypass" or "uninstall" share of 1–2★ reviews and support tickets | Qustodio's #1 complaint (R§4) | ≤ 10% | Monthly tagged review and ticket sample |
| Privacy violations (content stored, teen detail stored, cross-tenant read) | — | 0 | CI tests (NFR-1, NFR-2, NFR-6) plus the weekly production check query |
| Weekly active parents (opened the app or answered a request) / paying families | — | ≥ 60% | Server sessions |
| Free → paid conversion within 30 days | — | ≥ 8% (to confirm, A-9) | Stripe plus signups |
| E1 quality gate | — | 100% of E1 FRs passing E2E; axe 0 serious or critical; EN/FR parity 100% | CI |

## 9. Release scope

### R1 — MVP "family computers" (plan phases 1 and 2)

**Must:**
- FR-1–FR-10, FR-12–FR-14, FR-16–FR-19, FR-21–FR-24, FR-26–FR-34, FR-36–FR-39, FR-42–FR-46, FR-48–FR-50, FR-52–FR-57.
- NFR-1–NFR-18 and NFR-20–NFR-25 (except the Android part of NFR-20).

**Should:** FR-11, FR-15, FR-20, FR-25, FR-35, FR-40, FR-41, FR-47, FR-51.

**MVP FR IDs** (R1 Musts):
- FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-10, FR-12, FR-13, FR-14, FR-16, FR-17, FR-18, FR-19;
- FR-21, FR-22, FR-23, FR-24, FR-26, FR-27, FR-28, FR-29, FR-30, FR-31, FR-32, FR-33, FR-34;
- FR-36, FR-37, FR-38, FR-39, FR-42, FR-43, FR-44, FR-45, FR-46, FR-48, FR-49, FR-50;
- FR-52, FR-53, FR-54, FR-55, FR-56, FR-57.

### Epic 1 — Parent web app, plus the API it needs (this run's Phases 4–6)

**Fully in E1 (✔):**
- FR-2, FR-3, FR-4, FR-5, FR-6, FR-8, FR-10, FR-11, FR-12, FR-13, FR-14, FR-15, FR-16, FR-17, FR-19, FR-20;
- FR-21–FR-33, FR-36–FR-49.

**API or contract only in E1:**
- FR-1 (schema has no stealth field), FR-7 (alerting side), FR-18 (link binding);
- FR-34 and FR-35 (device request endpoints plus seed);
- FR-63 and FR-70 (ingestion shapes, seeded).

**E1 screens → FRs:**

| Screen | FRs |
|---|---|
| Today | FR-31 |
| A child's day | FR-32, FR-33 |
| Rules (family and per-child) | FR-21–FR-30 |
| Requests and alerts | FR-36, FR-37 |
| Activity | FR-43–FR-46 |
| Add a child | FR-13, FR-15 |
| Connect devices | FR-17, FR-19 |

Out of E1 although R1: FR-9, FR-50, FR-51 (operator console, billing pages, export UI) and FR-52–FR-57 (epic 2, the computer app).

### R2 — Android and location

- **Must:** FR-58–FR-62, FR-64, FR-65–FR-67; FR-18 and FR-34 on Android; NFR-19 and NFR-20.
- **Should:** FR-63.

### R3 — iOS

- **Must:** FR-68–FR-71.
- **Should:** FR-72, FR-73.

### Later

- **Could:** FR-74, FR-75.
- **Won't (this year):** FR-76.
- **Won't (ever):** the non-goals in §2.

## 10. Risks and open issues

| ID | Description | Owner | Due |
|---|---|---|---|
| RK-1 | The Apple Family Controls distribution entitlement may be slow or refused, which blocks R3 entirely. Mitigation: file on day 1; R1 and R2 don't depend on it; the "Coming soon" path (FR-17). | Owner (product) | File by 2026-11-09 |
| RK-2 | Google Play review loops on the accessibility, VPN and location declarations. Mitigation: disclosures written before code; record the videos early. | Android lead (TBD, Q-9) | Before the R2 build starts |
| RK-3 | Enforcement reliability (OEM killers, clock changes, offline). Mitigation: FR-56, a device lab, battery budgets. | Eng lead | R1 epic 2 |
| RK-4 | Web filter quality (over- and under-blocking) with DNS-only categories. Mitigation: allow-list plus one-tap "ask to unblock" (FR-35); decide Q-3. | Owner | Before R1 GA |
| RK-5 | Legal: the COPPA VPC method, Law 25 PIA, whether s.184 counsel considers YouTube titles and site names (not content) safe, and the DPIA. | Owner + counsel | Before R1 GA (Q-11) |
| RK-6 | Design-to-brief conflict: the teen activity board lists app names per category, but the brief says "time by category only". Resolved in the PRD in favour of the brief (FR-44); owner confirmation needed (Q-13). | Owner | Before E1 Activity story |
| RK-7 | The design canvas is outside the repo, so it can be lost and is not reviewable (Q-5). | PRD author / Eng lead | Before Phase 4 |
| RK-8 | Usage data from future clients is simulated in E1. The contracts may need changes when real clients arrive. Mitigation: the seed goes through the ingestion service (FR-48); the contracts are versioned. | Eng lead | Epic 2 start |
| RK-9 | Residual Track workforce modules in the API (`docs/origin.md`) could expose employee features to families. Mitigation: a family-org guard test so workforce routes → 403 for family orgs. | Eng lead | E1 |
| RK-10 | No native engineers on the team (Q-9). | Owner | Before R2 |
| RK-11 | "Openkin" name clearance and the production domain (Q-10). | Owner + counsel | Before R1 GA |

The open questions Q-1–Q-12 are in `00-brief-summary.md` §11. **Q-13** is new here: may teens' category rows list the app names that make up the category (no per-app time)? The PRD defaults to no. Non-blocking.

## 11. Change log

| Version | Date | Change |
|---|---|---|
| v1 | 2026-11-02 | First draft from the brief, plan §3/§5/§6/§9, recon, brand, the design canvas (18 boards) and the existing phase-1 code. |
