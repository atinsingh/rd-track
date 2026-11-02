# 01 — Openkin PRD

**Version:** v1.4.2 · **Status:** **v1.4.2: recheck passed with conditions; conditions applied** ([01-prd-v1.4-recheck.md](01-prd-v1.4-recheck.md), RC14-1 – RC14-10; see its closing section and §11). v1.4 (two owner decisions of 2026-11-02: **removal protection**, FR-7, FR-7b, FR-87; and the **Apple HIG design system**, NFR-22) revised after its gate review [01-prd-v1.4-review.md](01-prd-v1.4-review.md), whose verdict was **Fail: return for a revision, then re-review** (3 Critical, 14 Major, 8 Minor). All 25 findings, V14-1 to V14-25, are resolved as decided in [01-prd-v1.4-resolutions.md](01-prd-v1.4-resolutions.md); the recheck passed v1.4.1 with conditions, which v1.4.2 applies. New questions Q-19 (owner) and LQ-10 (counsel); see §11 · **Brief:** [brief.md](brief.md) · **Summary:** [00-brief-summary.md](00-brief-summary.md)
**Date:** 2026-11-02 · **Sources:** `docs/plan.md` (§n = plan section), `docs/research/recon.md` (R§n), `docs/research/brand.md` (B§n), the design boards in `docs/design/screens/*.dc.html` (D: board file), current code.
**Reviews resolved:** [01-prd-review1.md](01-prd-review1.md) (R1-n), [01-prd-review2.md](01-prd-review2.md) (R2-n), [01-prd-counsel.md](01-prd-counsel.md) (REC-n). Every finding's resolution is in **Appendix A**. The v1.4 gate review [01-prd-v1.4-review.md](01-prd-v1.4-review.md) (V14-n) is resolved in [01-prd-v1.4-resolutions.md](01-prd-v1.4-resolutions.md) and applied in v1.4.1 (§11); the recheck's conditions [01-prd-v1.4-recheck.md](01-prd-v1.4-recheck.md) (RC14-n) are applied in v1.4.2 (§11).

**Conventions:**
- **Priority:**
  - **SG** = a safeguard (§5.1). Non-negotiable in every release and kept outside MoSCoW (R2-1). A release that fails one does not ship.
  - **M / S / C / W** = MoSCoW within the requirement's release.
- **Release:**
  - **R1** = **"Founding families" paid beta, family computers**: the backend, the parent web/PWA and the Windows/macOS child app (plan phases 1–2). Canada first. No full-price billing in R1 (REC-1, R2-4).
  - **R2** = Android child, location, and **paid GA** (full pricing and tiers, decided by the R1 pricing test) (plan phase 3).
  - **R3** = iOS child plus the native iOS parent view (phase 4).
  - **Later** = after R3.
  - Whether Android starts in parallel with epic 2 (the "Android pull-forward") is an **owner decision, Q-14**.
- **Epics** (§9.2): **E1** = the parent web app in `apps/web` plus the API it needs in `apps/api` (this run's Phases 4–6). **E2** = the child computer app. **E3** = accounts, consent, billing and trust operations. In the FR tables, the **E1** column reads: ✔ = delivered in E1; API = E1 delivers only the server or ingestion side, with seeded data; built = already in the code, E1 keeps its tests green; — = another epic.
- "Child" without qualification means any minor profile. "Under-13" means under the region's teen age (13, or 14 in Québec, `CA-QC`). "Teen" means teen age to 17.
- Split requirements keep the original ID for the Must core and add a **b**/**c** suffix for the part with a different priority (e.g. FR-43 Must, FR-43b Should). New requirements in v1.1 are FR-77 to FR-86. Retired IDs are listed in §5.16.

---

## 1. Summary

Parents want to manage screen time and online safety across their children's phones, tablets and computers. Today's tools are seen by children as spying, are easy to bypass, break devices and take four apps to set up (R§4).

Openkin is **transparent parental control**: daily budgets, routines, app and web rules, requests for more time and activity reports. **The child always sees exactly what the parent sees**, and no message content is ever collected. It serves parents (one or two per family, mostly on a phone), children under 13/14 and teens up to 17. It is bilingual EN/FR and hosted in Canada.

The outcome: one calm place to set rules that are actually enforced, which children understand and are less motivated to fight.

### 1.1 R1 value hypothesis, segment and competitive frame (REC-1, R2-4)

- **Value hypothesis (one line):** *a parent can set a budget, routines and web rules on a child's computer, which the child can see and which hold.* Every R1 Must traces to this line or to a safeguard.
- **R1 segment:** families in Canada (about half in Québec) with children aged 8–13 who use a home Windows or Mac computer, often a mix of both, with one or two parents who want rules the child can read. School-managed Chromebooks and iPads are out of reach (the school controls them) and are named as such in Connect devices.
- **The real competitors in R1 are free and built in:** Microsoft Family Safety (Windows, Edge-centric, needs Microsoft accounts) and Apple Screen Time on the Mac (Apple-only, needs Family Sharing). Qustodio, Bark and Net Nanny are the paid frame (R§5).
- **Why pay over free (to be tested, D-1):** one place for Windows *and* Mac, then phones; a child-facing screen that lists exactly what the parent sees and who looked; asking for time and unblocking a site in one tap; enforcement claims that are true and say where they stop; French that reads as Québec French; data held in Canada.
- **R1 is therefore a paid beta, not a launch.** Founding families pay a founding price (this payment is also the consent method, FR-79). Full-price billing waits until a phone platform ships (R2). Whether a phone platform is pulled forward is Q-14.

## 2. Goals and non-goals

### Goals (measurable; targets, windows and owners in §8)

| ID | Goal |
|---|---|
| G-1 | A parent connects the first child and the first computer in a **median ≤ 10 minutes** from signup, in one app. Measured in two parts: "app connected" and "filtering active" (R1-30, R2-18). |
| G-2 | Rules are enforced reliably and honestly. A rule change reaches an online device in **≤ 60 s (p95)**; enforcement continues offline; and every enforcement line shown to parent and child is true for that device (FR-30, FR-81, FR-82). |
| G-3 | Tampering is noticed. The parent and the child are told within **≤ 35 min** of a device going silent, and within **≤ 5 min** of a reported removal or revocation, with **≤ 1 false alert per device per week** (R1-17). |
| G-4 | Children find it fair. **R1:** ≥ 70% of child-pulse answers are "yes" or "mostly" to "Do the rules feel fair?" (FR-83), and unexplained device loss stays under target (§8). **From R2:** the child app is rated **≥ 4.0★** on each store (REC-8, R2-6). |
| G-5 | Zero privacy violations: **0** content fields stored, **0** teen site, title or per-app rows stored, **0** protected-resource rows stored, and **0** cross-family data reads. |
| G-6 | R1 proves people will pay: **≥ 25 founding families** paying and connected, **≥ 70%** still active at 30 days, within 10 weeks of the beta's start (R2-4, R2-6). The v1 "sellable R1 in about 2 months" delivery goal is withdrawn (R2-2). |

### Non-goals (explicit)

- **Never, in any release (hard negatives):**
  - reading message, chat, post or call content;
  - keystrokes, screenshots, camera or contacts;
  - SMS and call logs;
  - stealth or hidden mode, or a renamed app;
  - hiding that Openkin is on, or protection the child can't see or ask a parent about (removal protection itself is FR-7b, v1.4);
  - monitoring adults;
  - full page URLs;
  - blocking or reporting the protected resources (FR-77).
- No consumer MDM or VPN on iOS, and no side-loaded Android APK (§2, R§0).
- No native parent app in R1 or R2. The parent app is the web/PWA (A-2).
- No licensed URL-category database at launch: a Canadian family DNS resolver plus allow and block lists (A-3, §7.2).
- No UK or EU marketing before a DPIA (A-1). The US is admitted in R1 only once LQ-1 clears (§7.3).
- No support for two separate households per child in R1 (stated in the product; FR-86 Later) and no shared computers between siblings in R1 (FR-18; FR-84 Later).
- Not in this run's implementation: the child computer app, Android and iOS are specified here and built in later epics.

## 3. Users and personas

| Persona | Context | Top jobs to be done |
|---|---|---|
| **Parent (Ana, 41, Toronto)**, account owner and legal guardian; 1–2 per family | Uses her phone between meetings and the desktop at night; two kids with mixed devices (MacBook, iPhone, Android tablet); has tried Qustodio and given up | 1. Set fair limits once and trust they hold. 2. See at a glance how each child's day is going. 3. Answer "can I have more time?" in two taps. 4. Know when something is wrong (device off, app removed). 5. Avoid fights: show the child the same rules. |
| **Second parent (Marc)** | Invited by Ana; uses the same app; makes his own guardian attestation | Same as Ana; sees and answers the same requests; doesn't duplicate answers. |
| **Child under 13 (Leo, 9; Maya, 12 in Québec)** | Has a tablet and a laptop; cannot consent alone (COPPA, OPC, Law 25) | 1. Know how much time is left. 2. Ask for more without nagging. 3. Know exactly what the parent sees, and who looked. 4. Not be locked out of calls, schoolwork or help lines. |
| **Teen (Sam, 15)** | Has an Android phone and a Windows laptop; wants autonomy and privacy | 1. Know that parents see categories, not apps, sites or videos. 2. See and propose rule changes. 3. See a parent's location when sharing theirs, and see when it was viewed. 4. Not be surprised: notices before any change. 5. Reach help privately. |
| **Support operator** (secondary) | Uses the operator console `/platform` | Triage misuse reports within 1 business day, review consent forms, close accounts, answer billing issues, run the data-rights requests. |
| **Non-user at risk** (design constraint, not a customer) | An adult whose computer is enrolled by a partner, or a parent in a high-conflict separation | Recognise that the device is monitored and by whom (FR-1, FR-2), and report it without an account (FR-9). |

Stakeholders who decide or own parts of the product are in §7.4.

## 4. User journeys

Notation: **[Pn]** parent, **[Cn]** child under 13, **[Tn]** teen, **[En]** error or edge journey. FR references are in brackets.

### P1 — Onboarding: sign up, add a child, verify, connect a computer, set rules (happy path)

1. Ana opens openkin on her phone and chooses "Become a founding family."
2. She enters her email, password and language (EN/FR). She ticks "I am the parent, legal guardian or person with parental authority of the children I add" and accepts the terms, which forbid monitoring adults [FR-10, FR-3, FR-9]. She reads the direct notice: what Openkin collects for each age, what it never collects, who processes data and where (§7.2) [NFR-17].
3. "Step 1 of 3 — Add a child": first name "Maya", birth month May, year 2014, "Where Maya lives: Québec", Maya's language (French), colour. The timezone defaults to the family's.
   - The form explains: "Maya is 12. At 14 (the age in Québec) she gets teen settings." [FR-13, FR-4]
4. "Step 2 of 3 — Connect Maya's devices" lists four options: Mac or Windows computer; Android ("Coming soon"); iPhone or iPad ("Coming soon"); Chromebook ("Coming later"). A line reads "School-managed computers and tablets can't be connected." [FR-17]
   - Before the first device, Ana sees "Confirm you're Maya's parent." She completes the founding-family checkout with her card. That payment is Openkin's verifiable parental consent [FR-79, FR-50]. ("No card? Sign a consent form instead" is the fallback, reviewed within 1 business day.)
   - Ana installs the app on Maya's MacBook, chooses **Sign in with your browser**, signs in as herself, picks Maya and confirms "This computer is used by my child, Maya, who is under 18" [FR-78].
   - The app checks Maya's macOS account. It is an administrator account, so setup shows how to make a standard account for Maya and why ("Otherwise Maya could turn some rules off") [FR-82].
   - The MacBook shows a full-screen first-run notice: "Openkin is on. Ana Moreno can see what's listed here." [FR-1]
   - The device shows "Connected" on Ana's screen within 10 s [FR-17, FR-18].
5. "Step 3 of 3 — Rules" shows the family defaults in plain language: 2 h on weekdays, bedtime 21:00–07:00, "Adult sites blocked in Chrome and Edge", SafeSearch on, asking for more time on, "Help lines and health sites are always open and private." Ana adjusts the bedtime and saves: "Saved. Maya's devices will use the new rules within a minute." [FR-21–FR-30, FR-77]
6. Maya's MacBook shows "What Ana Moreno can see" with the same rules, in French, plus "Always open to you, and never shown to your parents: Jeunesse, J'écoute, …" [FR-2, FR-30, FR-77].

**Edge cases:**
- Ana taps "I'll do this later" at step 2. Today shows the empty state "No devices yet. Add Maya's computer to see today here." [FR-15, FR-31]
- The birth year makes the child 18 or older: "Openkin is for children under 18." The profile is refused [FR-3, E5].
- A sixth child: refused, with the limit [FR-13].
- Ana leaves at the consent step: the profile exists (only what Ana typed), but no device can connect and no data is accepted from a child device (E9) [FR-79].
- The computer is shared by Maya and Leo: "In this version, one computer belongs to one child." (E15) [FR-18]

### P2 — Daily check and answering a request (happy path)

1. At 16:05 Ana gets an in-app alert and an email: "There's a new request in Openkin. Open the app to answer." The email carries no child name, note or activity [FR-39, NFR-4].
2. Today shows a request banner at the top: "Maya asks for 15 more minutes: 'Finishing my Minecraft build with Zoe'". Below it is one card per child: Maya "25 min left of 3 h", Leo "2 h 20 left", Sam (teen) "1 h 10 left of 2 h · Social, Video, Games", each with a device line ("MacBook online") [FR-31, FR-5].
3. Ana taps **Answer** and opens Requests and alerts. She picks **+15 min**, optionally adds a note ("Then dinner!") and sends [FR-36].
4. Maya's device shows "Your parent said yes: +15 min" within 60 s, and her time left increases [FR-29, FR-36].
5. Ana opens Maya's day. She sees time used against the budget and apps today with each rule note ("Minecraft — 1 h 10") [FR-32]. On Sam's day she sees time used against the budget and time by category, with no app names [FR-32, FR-5].
6. Each view is logged; Maya and Sam can see "Ana looked at your day at 16:07" [FR-47].

**Edge cases:**
- Marc answers the same request first. Ana sees "Marc already answered: +30 min" and her answer is not applied [E7].
- A request expires at the child's local midnight, or 30 min after it was sent if that is later. Both parties see "Not answered" [FR-36].
- Ana chooses **Not now**. The child sees "Not now", plus the note if one was written. Nothing changes.

### P3 — Changing rules for one child

1. Ana opens Rules. The tabs are Everyone | Maya | Leo | Sam [FR-21].
2. On Maya she adds Khan Academy to always-allowed apps [FR-25] and `khanacademy.org` to always-allowed sites [FR-26]. The Maya tab shows "Maya differs" next to fields that override the family's [FR-21].
3. She saves. Maya's devices apply the change within 60 s. Maya's home screen lists the new rule [FR-2, FR-29].

**Edge cases:**
- An invalid domain ("khan academy") gets the inline error "Use a domain such as example.com." Nothing is saved [FR-26].
- Two parents save the same document at once. The second save gets "These rules changed since you opened them. Reload to see Marc's changes." (revision check) [FR-21].
- Ana tries to block `kidshelpphone.ca`: "This is a help line. Openkin keeps help lines open for every child." [FR-77]
- Saving fails (network): "That didn't work. Nothing changed. Try again in a moment." (B§5 #10).

### P4 — Reviewing activity (under-13 and teen)

1. Ana opens Maya's activity, for Today or the last 7 days [FR-43]:
   - **Websites:** `google.com`, Search · SafeSearch on, 12 min; `roblox.com`, Games · 2 tries, **Blocked**.
   - **Apps and social:** time in each app, including each social app.
   - **YouTube** (when the region flag is on, FR-43b): "How to build a redstone door in Minecraft", Gaming · 14 min · 4:10 pm.
   - A footer reads: "From Maya's MacBook. Maya can see this same list. Messages and posts are never shown." [FR-45, FR-46]
2. Ana opens Sam's activity (15). She sees "TEEN · 15" and "Since Sam turned 13 you see time by category only: not the apps, sites or videos." [FR-44]
   - Categories: Social 1 h 05, Video 50 min, Games 40 min, School 25 min, Other 10 min.
   - "Blocked today: 2 tries · Sam saw the block page." No category or site is named [FR-44].
   - A link: "Talk about it with Sam: tips for parents."
3. Each view is logged. Maya's "Who looked" list shows "Ana viewed your activity at 19:12" [FR-47].

### C1 — Under-13: knowing what is seen, and time's up

1. Leo opens Openkin from the tray or the app. He sees "Hi Leo · 25 minutes left today · Bedtime starts at 8:30 pm", **Ask for more time**, "What Ana and Marc can see" (a list), "What they never see: your messages, chats and posts, what you type, your photos, and screenshots of your screen", "Always open to you: Kids Help Phone, …" and "Who looked" [FR-2, FR-53, FR-77, FR-47].
2. At 10 and 5 minutes left he gets a gentle notice [FR-54b].
3. At 0 the computer shows a full-screen "That's today's screen time. It's back at 4 pm tomorrow, or ask for more." His always-allowed apps and the help lines still open [FR-54, FR-25, FR-77].
4. He taps **Ask for more**, picks 15, 30 or 60 minutes, adds an optional note and sends. The screen shows "Asked. Your parent will see it now." [FR-34]
5. The answer arrives. On yes the lock lifts with the new time; on "Not now" the lock stays and the note shows [FR-36].

**Edge cases:**
- Asking is turned off: the button is replaced by "Talk to your parent about more time." [FR-28]
- At bedtime the lock shows "Bedtime until 7:00 am". Asking at bedtime follows the same rule [FR-23].
- The site is blocked: the block page reads "This site isn't allowed. Ask to unblock it", and a request is sent [FR-35, FR-55].
- Leo opens a browser without the Openkin extension: it is closed with "This browser can't use your family's web rules. Use Chrome or Edge." and his parents get an alert [FR-81].

### T1 — Turning teen

1. Thirty days before Maya's 14th birthday month (Québec), Ana and Maya are told: "From May, Maya gets teen settings: you'll see time by category only, not the apps, sites or videos. Maya can suggest rule changes." [FR-16]
2. On the first day of the birth month, Maya's profile is a teen profile. From that moment the ingestion stores no app, site or video detail, whatever the event date. The under-13 detail already stored is deleted at the switch, for both Ana and Maya [FR-4, FR-5, FR-16, FR-42].
3. Because Maya lives in Québec and is 14, her device asks her to acknowledge the teen notice ("I've read what my parents can see"). The acknowledgement is recorded [FR-16, LQ-4].
4. Maya's home screen updates "What Ana can see" to the teen list [FR-2].

### T2 — A teen proposes a rule change (Should, FR-35b)

1. Sam opens "See all your rules" and taps **Suggest a change** on "Games: 1 h a day". He picks "1 h 30 on weekends" and adds a note [FR-35b].
2. Ana gets the request and answers **Accept** (the rule is changed for Sam), **Not now**, or **Talk about it** (the request stays open as "Talking about it" until answered), with a note [FR-36].
3. Sam sees the outcome and the updated rules [FR-2].

### T3 — Two-way location (R2, paid plan only)

1. On Family + location, Ana turns on location sharing for Sam. Sam's phone shows "Your location is shared with your parents" for as long as sharing is on [FR-65, FR-67].
2. Because Sam is a teen, Sam's app shows Ana's last shared position and when she shared it ("Ana shared her location at 17:40"); Ana's position updates only while Openkin is open on her phone (v1.3). Ana is told this before she turns sharing on [FR-4, FR-65].
3. The map shows only the latest position, never a trail. Sam sees "Ana viewed your location at 17:40" each time [FR-65, FR-47].
4. Ana adds a place, "School". She gets "Sam arrived at School · 8:22 am". Sam can see the same alert in their list [FR-66].

**Edge case:** Ana is on a plan without location. The Places tab shows "Location is in Family + location" with an upgrade link, and the location API returns 402 [FR-49].

### E1 — Tamper: computer silent, extension off, removal attempt, clock changed

1. Maya's MacBook stops checking in at 14:00 during non-bedtime hours, and no "going offline" (shutdown or sleep) event was sent. At 14:30 Ana and Maya's other devices get "Maya's MacBook stopped checking in. It may be off, or the app was removed." [FR-38]
2. Leo's Chrome loses the extension (on a computer where force-install isn't possible, FR-7b: an admin account, or a browser where the store-hosted extension can't be forced). His next heartbeat reports it; within 5 min the parent sees "The Openkin extension is off in Chrome on Leo's computer: web rules don't apply there until it's back." Leo sees "Web rules are off in Chrome. Your parent has been told." [FR-38, FR-81]
3. Ana sees the alert in Requests and alerts. When the device checks in again, a follow-up line reads "Back online at 2:05 pm." [FR-37]
4. Maya tries to uninstall Openkin on her MacBook, where she has a standard account. She sees "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it." with **Ask a parent** and **Enter parent code**, and is told her parent can see that she tried. Ana gets "Maya tried to turn off Openkin on her MacBook" and Maya's note. To allow it for 10 minutes, or to show a code, Ana confirms it is her (step-up sign-in); she can also say no. When the approved uninstall starts, the device tells the server and is ended, so no "stopped checking in" alert follows [FR-7, FR-7b, FR-87].
5. Leo tries to turn off Openkin's device admin on his Android tablet. Android shows Openkin's warning, "Only a parent should turn this off. Your parent will be told." Android protection is a speed bump plus an alert, not a lock: if Leo goes on, Ana gets "Leo tried to turn off Openkin on his tablet" within 5 min. Leo's home said "Your parent is told if Openkin is removed" all along, and **Ask a parent** works there too [FR-7, FR-7b, FR-38].
6. An adult who knows the computer's admin password can always uninstall Openkin from it, with no parent code. Ana is told "Openkin was removed by an administrator of Maya's MacBook", and the uninstaller links to "Report misuse" [FR-7b, FR-9, FR-38].
7. Openkin never hides. If a device is reset or removed anyway, the silence alert of step 1 still fires [FR-38]. Protection lifts by itself only on a signed `ended` or `released`, when the device hasn't reached the family's server for 15 days, or at the 18th-birthday month, and the parent (or a revoked consent) can turn it off with a signed `removal_protection: 'off'` while the rules keep applying; a bare 401 never lifts it [FR-7].

**Edge cases:**
- A computer that is shut down normally or sleeping sends "going offline" and gives no alert.
- During the bedtime routine, silence alerts are suppressed until 30 min after bedtime ends.
- The same device stays silent for days: one alert, not repeated more than once every 24 h.
- (R2) On Android, a revoked accessibility permission reported by heartbeat alerts within 5 min; silence alone follows the 30-min rule, because Doze and dead batteries are normal [FR-38, FR-61].
- A second removal attempt on the same device within 24 h is counted on the open alert ("2 attempts"), not sent again and not dropped [FR-38].
- The device starts an approved removal but can't reach the server: the next silence alert reads "Leo's tablet stopped checking in after you allowed its removal" and is marked informational [FR-87].

### E2 — Aged out at 18 (Should in R1, FR-16b; operator runbook as the R1 fallback)

1. Thirty days before Sam's 18th birthday month: "Sam turns 18 in June. Openkin is for children, so Sam's profile will end on June 1. Sam can download everything Openkin has about them before then." This goes to the parents and to Sam's devices [FR-16b, FR-51b].
2. On June 1 the profile ends: devices stop enforcing and show "Openkin is off: you're 18"; device credentials are revoked; usage, alerts and requests are deleted within 30 days.
3. Ana's Today no longer shows Sam, and a dismissible notice explains why.
4. Editing the birth year so that the child is already 18 or older is refused [FR-3].

### E3 — iPhone limits (R3; the copy is in E1 already)

1. Ana picks "iPhone or iPad". The setup screen explains: "Openkin works through Apple Screen Time. Apple keeps the details on the iPhone. You'll see time used and limits reached here; app times stay in Screen Time on the iPhone, and Apple's own screens tell Maya when a rule applies." [FR-68, FR-46]
2. If Maya isn't a child in Ana's Family Sharing group, the screen shows "Maya isn't in our Apple family yet" with Apple's steps, and connecting stops there [FR-3, FR-68].
3. Before R3 ships, "iPhone or iPad" shows "Coming soon" with an optional email opt-in [FR-17b].
4. In Activity, iPhone browsing, YouTube and app times never appear. The footer states it plainly [FR-46].

### E4 — Offline

1. **Child device offline** (no Wi-Fi in the car):
   - the device enforces the last signed rules: budget, routines, blocks;
   - for the shared daily budget, it enforces **the remaining budget as of its last sync**; usage on two offline devices can overspend, and the overspend is reconciled and shown to both sides on reconnect ("Leo used 20 min more than his budget while offline") [FR-22, FR-56];
   - it counts usage locally and uploads it when back online;
   - requests queue and send on reconnect;
   - the child sees "You're offline. Your rules still apply. Your request will be sent when you're back online." [FR-56]
2. **Clock changed on the child device:** the budget day follows the child's timezone (FR-13) anchored to server time and monotonic counters. A manual clock change does not reset the budget, and it is reported as a tamper signal [FR-56].
3. **Parent offline:** the installed PWA opens the last loaded Today, with the banner "You're offline. Showing Today as of 16:05." Actions (answer, save rules) are disabled with "Connect to the internet to change rules." [FR-31, NFR-14]

### E5–E16 — Other edges

- **E5:** a profile for an adult is refused. A report of use against an adult goes to the support queue, an operator can suspend the device credentials at once, and the account can be closed [FR-3, FR-9].
- **E6:** a plan limit is reached (a sixth child; location without the location plan) [FR-13, FR-49].
- **E7:** two parents act at once. The first answer wins, and rule saves use a revision check [FR-21, FR-36].
- **E8:** a parent removes a child. The child's devices show "Openkin was turned off by your parent" and stop enforcing. Their data is deleted within 30 days [FR-14].
- **E9 — Consent not verified:** the card payment fails or the consent form is rejected. Ana sees "We couldn't confirm you're Maya's parent. No device can connect until we do", with the two methods again. The device-link approval and every device endpoint return 403 `consent_required` [FR-79].
- **E10 — Payment failure, lapse, downgrade (Should in R1, Must at GA, FR-80):** a failed renewal is retried for 14 days and the parent is told by email (no child data). After a lapse, connected devices keep the last rules for 30 days with a notice to parent and child ("Ana's plan ended. Openkin stops on <date>"), then stop enforcing. Location stops at once and its points are deleted per FR-8. Within 30 days of a first payment, a refund is given on request.
- **E11 — Password reset and MFA lockout:** reset by email link (valid 30 min, single use); MFA recovery codes; if both are lost, an operator verifies identity against the billing record and the consent record before resetting MFA. Child devices keep enforcing throughout.
- **E12 — Second-parent invite (Should, FR-11):** an invite expires after 7 days. Accepting requires the guardian attestation. The children are told on their devices ("Marc Moreno can now see …"). A parent can remove the other parent (not the billing owner); the removed parent loses access at once.
- **E13 — Device linking fails or times out:** the link code expires after 5 min; the device shows "This code expired. Start again on this computer." No partial binding is stored. A device that is offline during approval connects on its next check-in.
- **E14 — Teen to under-13 by an edit (R1-7):** a parent changes Sam's jurisdiction or birth year so that Sam would be under the teen age. Sam's devices show the change and ask Sam to acknowledge it; the change takes effect 7 days after the notice reached one of Sam's devices, acknowledged or not (assumption pending the owner, Q-18), is audited, and is visible in Sam's "Who looked and what changed". If no device of Sam's receives the notice, the change stays pending and the parent sees "Waiting for Sam's device to show this change." Until it applies Sam stays a teen [FR-4].
- **E15 — Shared computer:** R1 binds one device to one child. Connect devices says so, and a second child can't be bound to the same device (409) [FR-18]. Per-OS-user binding is Later (FR-84).
- **E16 — Device already enrolled in another family:** enrolling it here revokes the old binding and alerts both families' parents, and the device shows the new account holders' names [FR-78].
- **Lock-screen Sign out (R1-30):** the LockScreen board's **Sign out** signs the OS user out. Enforcement continues for that child's profile at the next sign-in; it never unlocks the device.

---

## 5. Functional requirements

### 5.1 Safeguards (plan §3): non-negotiable, every release (SG)

These sit outside MoSCoW. A release that fails any of them does not ship.

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-1 | **Always visible.** Every child client shows that Openkin is on, and there is no setting, API field or build flag for stealth, hiding or renaming. **Desktop** (absorbs v1 FR-52): a tray or menu-bar icon (lamp mark) with a "monitoring is on" line; **plus**, because tray icons are hidden by default on Windows 11 and behind the macOS notch, a full-screen first-run notice on the device, a notice at each OS sign-in and a weekly reminder. Each notice names the account holders **by name** (no email address on the device; v1.3.1, architecture §5.3). An adult who finds the device monitored acts through the no-account misuse report (FR-9), linked from the same notice. Every notice and the tray carry the device's **protection line** (FR-7, by reference: its wording depends on the device's state; v1.4.1). **Android:** a persistent notification with Openkin's unique icon. **iOS:** the app plus Screen Time system UI. | SG | all | API (schema) | Contract and policy schemas contain no hide or stealth field (schema test). Desktop: the first-run notice, sign-in notice and weekly reminder appear in the device test matrix, including offline and paused; each shows the account holders' names and the FR-7 protection line for that device's state. | §3.1, R§3, REC-3, V14-11 |
| FR-2 | **"What my parent can see"** is the child app's home screen, worded for the child's age and in the child's language. It names the actual adults ("What Ana and Marc Moreno can see"), lists every active rule and the activity the parent sees, states what is never seen, and shows the protected resources (FR-77). It also shows who can remove Openkin from each of the child's devices: the FR-7 protection line, a `ChildTransparencyDTO` field set by the device's **effective** protection state: the signed `removal_protection` plus the `protection {state, reason}` the device reports in its heartbeat, never the platform and account type alone (v1.4.2, RC14-3). It is also the Law 25 s.8.1 notice to the child: what can locate or profile them and how it is turned on or off. Every rule change shows there within 60 s. Parents can preview it in the web app. | SG | all | rework (device endpoint new in E1) | The parent preview and the device endpoint render from one structured DTO (`ChildTransparencyDTO`). A test asserts that the **rule facts** equal the parent's rules summary facts (not strings, R1-22). Under-13 and teen wording differ; EN and FR both render. The protection fact is in the DTO and renders the FR-7 line for the device's effective state; a standard-account computer whose agent reports `protection.state` `off` or `unsupported` never shows "Only a parent" (v1.4.2). | §3.2, brief, REC-3, R1-22, V14-11, RC14-3 |
| FR-3 | **Minors only.** Each profile needs a birth month and year. Creating or editing a profile whose age is 18 or more is refused (422). Every parent attests at signup or invite acceptance to being a parent, legal guardian or person with parental authority (stored with a timestamp and audited). On iOS the child must be a Family Sharing child account. | SG | all | built | API tests: age 18 → 422; a signup or invite acceptance without the attestation → 422; an attestation row exists per parent. | §3.3, R1-19, REC-10 |
| FR-4 | **Teen mode** applies automatically from the teen age (13; 14 for `CA-QC`), computed from birth month and year. Teens get fewer details (FR-5), can see all rules and propose changes (FR-35b), and location sharing is two-way (FR-65). **Downgrade protection (R1-7):** an edit of birth year or jurisdiction that would turn a teen into an under-13 is shown to the teen on a device, which asks the teen to acknowledge it; it takes effect 7 days after the notice **reached one of the teen's devices**, acknowledged or not, and is audited (E14). If no device ever receives the notice, the change stays pending. *(The "acknowledged or not" rule is an assumption pending the owner, Q-18; v1.3.1.)* | SG | all | ✔ (downgrade rule) | Unit tests on `teenAge`/`ageOn` at month boundaries for `CA-QC` and other regions. API test: a downgrading edit creates a pending change, not an immediate one; ingestion still treats the child as a teen until it applies; with a frozen clock, an unacknowledged change applies 7 days after delivery and never without delivery. | §3.4, brief, R1-7 |
| FR-5 | **The visibility matrix (§5.9) is enforced on every surface**, not only Activity: Today, a child's day, Activity, alerts, requests, the weekly summary, emails, push, exports, and the iOS parent view. It is enforced at **ingestion** (teen detail is dropped, never stored; the tier is evaluated at ingestion time, whatever the event date) and at **read** (the API shapes each surface by tier). | SG | all | ✔ | Ingesting app, site or video events for a teen stores 0 rows (integration test), including events dated before the switch. A DOM test on every E1 page renders a seeded teen and finds no seeded app, site or title string. The parent and child endpoints return identical item sets per surface. | §3.5, brief, R1-1, R1-6 |
| FR-6 | **Never collected:** message, chat, post or call content, keystrokes, screenshots, camera, contacts, full URLs. Ingestion schemas are strict and reject unknown fields. There is **no `url` field anywhere**: sites are sent as a registrable `domain` only, and anything else is rejected. Screenshots stay forced off for family organizations in the policy resolver. | SG | all | ✔ | Strict zod: a payload with a `content`, `url`, `message` or `keystrokes` field, or a `domain` containing `/`, `?` or `#` → 400. Resolver test: family org → screenshots off, whatever the input. | §3.6, R§3, R1-11 |
| FR-7 | **Protected, never hidden: visibility and release (v1.4, owner decision 2026-11-02, replaces "an alert, not a trap"; narrowed in v1.4.1 to what holds on every platform, V14-4).** The protection itself is FR-7b (M), which can be partial; this safeguard covers only what is true and testable everywhere. **(1) Never hidden, and the truth about removal.** The child's home (FR-2) and the device notices (FR-1) always say who can remove Openkin from that device. The line comes from the device's **effective** protection state (a facts-DTO field, OK-129; v1.4.2, RC14-3), not from the platform and account type alone: each device reports `protection: {state: 'on' \| 'off' \| 'unsupported', reason}` in its heartbeat (FR-57), and the server combines it with the signed `removal_protection`. Only when the state is `on` does the child see a "only a parent" line: on a computer's standard account, "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it." (v1.4.2, RC14-6); on an iOS child, "Removing Openkin needs your parent's approval in Family Sharing." In every other case (protection turned off, consent revoked, a lapse, a protection build not yet installed or unsupported, and on Android) the line is "Your parent is told if Openkin is removed.", followed on an OS admin account by "An adult with this computer's admin password can remove Openkin." After a blocked or reported attempt the child is told that the parent can see it, and **Ask a parent** is always offered (FR-87). **(2) Release.** Protection lifts only when the device verifies one of these, never on anything a child could forge (rows (a)–(d) need no parent step): **(a)** a signed `lifecycle.state = 'ended'` (child or device removed, FR-14, FR-20; aged out, FR-16b; an approved removal, FR-87); **(b)** a signed `lifecycle.state = 'released'`, issued **only** on a misuse suspension (FR-9) and before it; **(c)** a **lapse**: the last verified rules are past `not_after` (≤ 8 days) plus a 7-day grace, so at most 15 days without the family's server; the device keeps enforcing the last rules (FR-56), shows "Openkin can now be removed: it hasn't reached your family's server for 15 days", and alerts when it is back online (on iOS the lapse leaves Apple's gate in place and the child sees "Ask a parent in Family Sharing to approve removing Openkin", FR-7b; v1.4.2, RC14-4); **(d)** the date in the signed `protection_until` (the first day of the month of the 18th birthday), checked on the device even with no server; **(e)** a signed `removal_protection: 'off'` (v1.4.2, RC14-1): the parent's toggle (FR-87), or set by the server while consent is `revoked` or `rejected` (FR-79). Protection lifts and **the rules keep enforcing**. While consent is revoked or rejected the server keeps it `'off'` and refuses a toggle back to `'on'`. **Trusted time (v1.4.2, RC14-5):** rows (c) and (d) are evaluated on trusted time, never on the wall clock: the highest verified `issued_at`, plus the monotonic uptime elapsed since that document was seen. The value is persisted, never decreases, and doesn't advance while the device is off. Moving the wall clock forward has no effect, and a device that is often off lapses later than 15 calendar days. A bare `401 device_revoked` or a network failure keeps enforcement and protection as they are (architecture §6.6, R2-10), and incident containment (signed `paused`, NFR-26) never releases. Protection is never absolute (a factory reset, an adult OS admin account, safe mode): every attempt, removal and silence still alerts (FR-38). | SG | all | API (contract: `removal_protection`, `removal_allowed_until`, `protection_until` and the `released` state in the signed rules; the protection fact; the attempt alert) | Contract tests: a bare 401 leaves protection on; a signed `paused` leaves it on; a signed `ended` or `released` turns it off; a signed `removal_protection: 'off'` turns it off and the rules keep enforcing; on trusted time, protection turns off at `not_after` + 7 days and at `protection_until` with no server, and a wall clock moved forward 16 days or past the 18th birthday with no new document releases nothing; while consent is revoked, `PUT …/removal-protection {on}` is refused. The child home and notices render the line for each effective state (standard computer account on; iOS on; off; unsupported; Android; OS admin account), DTO test, EN and FR. An attempt creates a parent alert ≤ 5 min. Lab: one release test per client for each release row (a)–(e). | owner 2026-11-02, §3.7, R§3, arch R2-10, V14-1, V14-2, V14-4, RC14-1, RC14-3 – RC14-6 |
| FR-7b | **Removal protection, per platform (v1.4; mechanisms restated in v1.4.1).** A child on a **standard** account can't uninstall Openkin, stop its service, or remove or disable its browser extension without a parent approval or code (FR-87). Where a mechanism can't hold, this says so, and FR-38 still alerts. **Windows:** a LocalSystem service, restarted by the service manager (standard users have no right to stop it by default; Openkin adds no ACL claim). A removal from a standard account goes through the Openkin service, which holds the elevation, and needs a parent approval or code. **An OS administrator can always uninstall Openkin with the admin password alone, with no parent code** (the escape RK-15 and architecture S1 rely on); the removal is reported as case (d), "Openkin was removed by an administrator of <device>", and the uninstaller links to "Report misuse" (FR-9). Browser policy is written to the **child's** user policy hive (`HKU\<child SID>\Software\Policies\…`), which only an admin or the SYSTEM service can write; parents' accounts are not touched. It force-installs the store-hosted extension only (Chrome Web Store and Edge Add-ons, FR-55), turns off Guest mode (`BrowserGuestModeEnabled=false`) and adding profiles (`BrowserAddPersonEnabled=false`), and disables private windows (FR-81). **macOS:** a LaunchDaemon and a root-owned app bundle; a standard-account removal through the daemon needs a parent approval or code; an admin can uninstall with the admin password alone, reported as above. A configuration profile **user-scoped to the child's account**, installed with the admin's approval at setup, force-installs the store-hosted extension. Whether a standard user can remove that profile is **to verify in the lab** (an OK-220 acceptance criterion; v1.4.2, RC14-8); if they can, the path's outcome is "alert only" (FR-38 (b)). Setup shows macOS's "managed" notice for the profile and explains it to the parent and to the child. Safari can't be configured without MDM, so it stays closed as an unsupported browser (FR-81) until FR-55c. **Android (a speed bump plus an alert, not a lock):** Openkin's device admin, which must be deactivated before uninstall; the `onDisableRequested` warning "Only a parent should turn this off. Your parent will be told."; an immediate case (d) alert (`DeviceAdminReceiver.onDisabled` and the permission-state heartbeat); and the Ask a parent request flow. Openkin reads no screen text and does not guard Settings screens (FR-59, REC-6, counsel R-7) unless the owner and counsel decide otherwise (Q-19, LQ-10). No Device Owner mode and no `DISALLOW_*` restrictions. **Residual Android risks**, detected by FR-38 and FR-61: App info (Force stop, and Uninstall after deactivation), turning off the notification or location permission, battery optimisation, Developer options and adb, and safe mode. **iOS:** Family Controls `.child` authorization: deleting Openkin or turning off its Screen Time access needs approval from a parent or guardian in Family Sharing. Openkin explains this and offers Ask a parent; there is **no parent-code entry on iOS**. The app calls `AuthorizationCenter.shared.revokeAuthorization` **only** on a verified `ended` (FR-7 (a)), a verified `released` (b) or at `protection_until`, the 18th birthday (d). **It never calls it on a lapse (c)** (v1.4.2, RC14-4): revoking withdraws Openkin's Screen Time authority, so enforcement would stop. Apple's gate needs a Family Sharing child account, which Apple ties to a minor, so the abuse risk the lapse addresses is lower there. On a lapse the iOS app keeps the gate and shows the child "Ask a parent in Family Sharing to approve removing Openkin". A signed `removal_protection: 'off'` (e) doesn't revoke either, for the same reason; the child sees the same line. **OS admin account (desktop):** protection can't hold; the summary says "Some rules can be turned off on this computer" (FR-82), the child line is the admin line of FR-7, and setup steers the parent to a standard account. **Gate (v1.4.1):** the desktop and Android protection builds (OK-220, OK-221, OK-511) wait for counsel and PIA sign-off, LQ-10. | M | R1 (desktop, E2), R2 (Android, E5), R3 (iOS, E8) | — | Lab per platform with a standard child account: each path of the removal checklist has its stated outcome (blocked, alert only, or residual), and each blocked or alert-only path alerts the parent ≤ 5 min. An admin uninstalls with the admin password and no code, and the parent gets the case (d) alert. Windows: a parent's OS account has no forced extension, and Guest mode is off on the child's. Android: OEM matrix (Pixel, Samsung, Xiaomi) for the device-admin warning and the alert. iOS: `revokeAuthorization` succeeds on `ended`, `released` and `protection_until` (device lab; if it needs guardian approval, RK-20 says so), and is never called on a lapse: an iPhone offline for 16 days still has its shields applied. macOS: the lab records whether a standard user can remove the child's profile, and the path's outcome. Release tests per client for each FR-7 release row. Bypass bounty D-5 extended to removal. Play pre-review of the device-admin declaration before the R2 build (RK-19). | owner 2026-11-02, V14-3, V14-5 – V14-9, V14-17, RC14-4, RC14-8 |
| FR-8 | **Minimal data:** retention jobs delete location points after 7 days, usage after 30 days, alerts and requests (including request notes) after 90 days, and the other retention periods in NFR-3. There are no ads and no analytics SDKs in child apps. | SG | all | ✔ | The retention job's integration test, with rows at N−1 and N+1 days per table. A CI dependency allow-list for the child clients. | §3.8, R1-20 |
| FR-9 | **Abuse path:** a public "Report misuse" form, reachable **without an account** from the public site, the child app, the tray menu and the first-run notice. It creates a support-queue item in `/platform`. Reports are triaged within 1 business day; an operator can suspend a device's credentials at once and close the family account. The terms forbid monitoring adults. **Gate:** live **before the first real family** — any family outside the team, including friends and family — the same gate as §7.3 (v1.3.1, PRD recheck N-4). | SG | R1 | — (E3) | A report from a signed-out browser creates a queue item visible to operators. Suspending revokes the device's credentials within 60 s. Closing an account revokes all its device credentials. | §3.9, R§3, REC-3, R2-12 |
| FR-77 | **Protected resources (all ages).** A server-maintained, non-editable list, per region and in EN/FR, of crisis and health resources: Kids Help Phone / Jeunesse, J'écoute, 988, Trevor Project, Interligne, provincial health lines (e.g. 811), and vetted sexual-health and LGBTQ+ youth sites. They are **never blocked** (not by parent block lists, family DNS categories, bedtime, pause or a zero budget), **never count against the budget**, and **never appear** in activity, blocked attempts, alerts, "who looked", the weekly summary, exports or emails. Clients resolve them through a non-filtering resolver and send nothing about them; the server also drops them at ingestion. The child sees "These are always open to you, and never shown to your parents." The parent's rules summary says "Help lines and health sites are always open and private." The list is reviewed quarterly by the trust-and-safety advisor (§7.4). | SG | all | ✔ (list, ingestion filter, summary line, block-list refusal) | Ingesting a protected domain stores 0 rows. Adding one to a block list → 422 with the help-line message. The rules summary contains the protected line for EN and FR. | REC-4, counsel R-6 |
| FR-78 | **Device enrollment attestation and one device, one family.** When a parent approves a device link, they confirm "This device is used by my child, <Name>, who is under 18"; the confirmation is stored with the parent, time and device, and audited (*Retina-X*-style record). A device belongs to one child in one family: enrolling an already-enrolled device revokes the old binding and alerts both families' parents, and the device shows the new account holders' names. | SG | R1 | ✔ (API and approval screen) | Approval without the confirmation → 422. Re-enrolment test: the old family's credential → 401 and both families get an alert. | REC-3, R1-14 |

### 5.2 Accounts, family and consent

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-10 | Family signup creates an `organizations.kind = 'family'` org with the signer as parent (`org_admin`). It records the guardian attestation (FR-3), the accepted terms version, the direct notice version shown, language and timezone. **The attestation is an abuse safeguard, not the COPPA consent**; consent is FR-79. | M | R1 | — (E3) | E2E: sign up → land on step 1 "Add a child". DB: kind = family; attestation, terms and notice versions stored. | §4, §6 ph1, R1-2, REC-2 |
| FR-79 | **Verifiable parental consent (VPC) gates the first real child data.** Before a family's first device can be linked, a parent completes an FTC-recognised VPC method. **Primary:** a card used in a monetary transaction through Stripe — in R1 the founding-family subscription payment itself (FR-50); for any later free plan, a small charge whose amount and refund treatment counsel confirms (LQ-1). **Fallback:** a signed consent form (e-signed in the app, or printed, signed and uploaded), reviewed by an operator within 1 business day; plus "text plus" (2025 amendment, for operators that don't disclose to third parties) if counsel confirms it (LQ-1). The record holds the method, time, parent, Stripe PaymentIntent ID or form reference and reviewer, never card data. **Until it exists, link approval and every device endpoint return 403 `consent_required`, and no data from a child device is accepted.** It applies to every family in every region (one flow; it is also the Law 25 parental-consent record for under-14s). **If consent is later revoked or rejected** (dispute, rejected form or refund), the family's devices keep receiving and enforcing the signed rules (ADR-0004: a chargeback doesn't free a child), and those rules carry `removal_protection: 'off'`, which releases removal protection (FR-7 (e)); the server keeps it `'off'` while consent is `revoked` or `rejected` (v1.4.2, RC14-1; the decision of V14-2(2), amended). Methods are pluggable so counsel's answer changes configuration, not the data model. | M | R1 | ✔ (gate and "Confirm you're the parent" state on Connect devices; seeded consent for demo) · E3 (methods) | API: no consent record → link approval, ingestion and request endpoints → 403 `consent_required`. With a record → 200. Stripe test-mode E2E (E3): a completed checkout writes the record. | R1-2, R2-3, REC-2 |
| FR-11 | A parent can invite a second parent by email (at most 2 parents; both `org_admin`; the inviter is the billing owner, Q-7). Accepting requires the guardian attestation; the children are told on their devices; invites expire after 7 days; a parent can remove the other (non-billing) parent (E12). | S | R1 | — (E3) | A third invite → 409. Acceptance without attestation → 422. The child's FR-2 screen names the new parent. | brief Users, §4, R1-19 |
| FR-12 | Parent settings: language (EN/FR), timezone, and notification preferences per channel (in-app, email, web push) and per type. The minimum in R1 is the language chosen at signup and email on for requests and tamper alerts. | S | R1 | — (E3) | Changing the language switches all UI, emails and server strings. Turning email off for requests stops those emails (test). | §4, NFR-16, R2 MoSCoW |

### 5.3 Children

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-13 | **Add a child** with first name or nickname (1–60 characters), birth month and year (never the day), "where they live" as an ISO 3166 jurisdiction code (the country, plus the province or state where it changes the rules: e.g. `CA`, `CA-QC`, `US`, `GB`, `FR`, `DE`; an unlisted country falls back to its region's or a default rule set; v1.3), **language** (EN/FR; default the parent's), **timezone** (default the family's) and colour. A live hint gives the current age and when teen settings start ("In Québec, teen settings start at 14"). At most 5 children (`MAX_CHILDREN`). The budget day is 00:00–24:00 in the child's timezone (R1-15). | M | R1 | ✔ | E2E on `AddChild.dc.html`. The `CA-QC` hint shows 14. The sixth child → 409. Language and timezone stored and used by FR-2 and FR-22. | D: AddChild, §5, R1-15, R1-22 |
| FR-14 | Edit and remove a child. Removal asks for confirmation by name, revokes the child's device credentials (devices show "turned off by your parent") and deletes the child's data within 30 days. Edits that would downgrade a teen follow FR-4. | M | R1 | rework (family erasure branch) | Existing settings tab. Integration test (v1.3.1, architecture §6.6): after removal, the device's next `/v1/device/family-rules` returns a signed `lifecycle.state = 'ended'`; after the device's `lifecycle-ack`, every call → 401; with no ack, calls → 401 7 days after removal. Between removal and ack only `family-rules` and `lifecycle-ack` succeed. | code, E8 |
| FR-15 | **Three-step onboarding** after signup and after "Add a child": 1 Add a child → 2 Connect devices → 3 Rules, with "Step n of 3" and "I'll do this later" on step 2. | S | R1 | — (E3; E1 screens are reachable on their own) | E2E: the full flow and the skip path. The step indicator is announced to screen readers. | D: AddChild, ConnectDevices |
| FR-16 | **Teen switch.** A daily job: (a) 30 days before the teen month, notifies the parents and the child; (b) on the first day of the teen month, notifies both, and **deletes the child's stored under-13 app, site and video detail** (both sides lose it; R1-6); (c) in `CA-QC`, asks the teen to acknowledge the teen notice on a device and records it (non-blocking unless LQ-4 says otherwise). | M | R1 | — (E3) | A job test with a frozen clock at T−31, T−30, T, T+1, for `CA-QC` and `CA`. Each notice exists once (idempotent). After T, 0 detail rows remain for the child. | §3.3, §3.5, R1-6, R1-19, REC-2 |
| FR-16b | **Aged out at 18:** 30 days before the 18th-birthday month, notify and offer the teen an export (FR-51b); on that month's first day, end the profile (FR-14 path, "Openkin is off: you're 18"). In R1 an operator runbook is the fallback. Removal protection does not wait for this job: the signed `protection_until` lifts it on the device on the same date, even offline (FR-7 (d); v1.4.1). | S | R1 | — | Job test as FR-16. | R2-15 |

### 5.4 Devices

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-17 | **Connect devices** page per child, with four options: Mac or Windows computer; Android phone or tablet ("From Google Play"); iPhone or iPad ("Uses Apple Screen Time"); Chromebook ("Coming later"). A platform not yet released shows "Coming soon". Lines read "Openkin shows <Name> a notice on every device, and she can always open it to see what you see", "One device belongs to one child" and "School-managed computers and tablets can't be connected." Before the family's first device, the page shows the consent step (FR-79). It lists the child's connected devices with name, platform, **online** (a heartbeat within 10 min, i.e. twice the heartbeat interval; R1-28) and last seen. | M | R1 | ✔ | E2E on `ConnectDevices.dc.html`. Platform availability comes from a server flag (not hard-coded). Seeded devices render "MacBook online · Windows laptop last seen 2 h ago". | D: ConnectDevices, §5, R1-14 |
| FR-17b | "Coming soon" platforms offer an email opt-in ("We'll email you when it's ready"). | S | R1 | — | Opt-in stored; one email when the platform flag turns on. | R2-1 |
| FR-18 | **Sign in to connect:** on the child's device the parent signs in, in the browser, picks the child and confirms FR-78. The device is bound to one `child_profile_id`; binding a second child to the same device → 409 (E15). Link codes expire after **5 min** (E13; v1.3.1, architecture R2-8). This extends the existing computer flow to Android (R2) and iOS (R3). | M | R1 (computer), R2, R3 | rework (computer: attestation, one family, `android`/`ios`) | The device appears as "Connected" on the parent's page within 10 s of approval. The link request records `approved_by`. Expired code → 410. | §4, code, R1-13, R1-14 |
| FR-19 | **Device permission states** (usage access, accessibility, VPN, location, notifications, Screen Time authorization) with a plain-language warning for each missing permission. | M | R2 | — | Seeded devices in each state render correctly. | §5 API, R2 MoSCoW |
| FR-20 | Remove a device from a child. The device's credentials are revoked and the device shows that it was disconnected. | S | R1 | — | After removal, the device's next call receives a signed `ended` and the device shows that it was disconnected; after its `lifecycle-ack` (or 7 days without one), every call → 401 (v1.3.1, architecture §6.6). | §4 |
| FR-87 | **Allowing a removal (v1.4; hardened in v1.4.1).** A parent allows Openkin to be removed from one device in two ways. Each unlocks **one 10-minute removal window on that device only**, and nothing else; the child's other devices keep their rules. (1) **Approve** in the parent app, from the child's "Ask a parent" request or from the device's page: the device receives `removal_allowed_until` (= approval + 10 min) and the approval's `issued_at` in its next signed rules (≤ 60 s, FR-29). (2) A **one-time parent code** typed on the device, for when it is offline (desktop and Android; **there is no code entry on iOS**, where Apple's Family Sharing approval applies, FR-7b): 8 digits, derived from a per-device secret set at enrolment and the time (TOTP, 10-minute step). Only the **current** step is accepted, so a code is valid for at most 10 minutes; with under 2 minutes left in a step, the parent app also shows the next step's code. A code is accepted once (the device records the last accepted counter). **Lockout:** 5 wrong tries lock entry for 15 minutes, counted in a persisted failure counter with a monotonic lock (uptime plus the stored server time, keeping the highest timestamp ever seen), so a clock change or a reboot can't clear it. **Step-up:** showing a code, approving a removal or changing a device's removal protection (`PUT /v1/family/devices/:id/removal-protection`; v1.4.2, RC14-2) needs a fresh parent authentication within the last 5 minutes (password, passkey or MFA); otherwise 403 `step_up_required`. **Code view:** within one step the parent app gets the same code back (idempotent); every view is audited with the actor, and the co-parent gets "A removal code was viewed". **Secret storage:** the secret lives only in the SYSTEM or root store (Windows DPAPI LocalMachine with an ACL for SYSTEM only; a macOS System keychain item owned by root) or in the Android Keystore, never in a per-user keyring. **Anti-replay:** the device rejects any approval or signed document older than the highest `issued_at` it has verified. **End state:** when the device starts an approved uninstall, it calls `POST /v1/device/removal-started` within the window; the server marks the device `ended (removed_with_approval)` (FR-20 path) and closes its silence monitoring, so no false alert follows (FR-38). A removal unlocked by a parent code calls `removal-started {via: 'code', counter}`; the server verifies that the counter is an unused TOTP step of that device's secret and ends the device the same way. It answers 409 only when there is neither an open approval nor a valid counter (v1.4.2, RC14-7). Every approval, code view and code use is audited (NFR-9). A `removal` request is exempt from the FR-28 toggle and the one-open limit (FR-34). The parent can also turn protection off for a device (Rules › Removal protection), with step-up; the change is audited and the co-parent is notified ("Removal protection was turned off on Leo's tablet"; v1.4.2, RC14-2). **Default (v1.4.2, RC14-9):** a new device's `removal_protection` comes from the server flag `REMOVAL_PROTECTION_DEFAULT`, which is `off` until LQ-10 clears and `on` after; the database column defaults to `'off'`, and enrolment writes the flag's value. | M | R1 | API (approval endpoint with step-up, signed fields, idempotent code route, code secret at enrolment, `removal-started`, audit, co-parent notice) | API: approve with a fresh authentication → the next signed rules carry `removal_allowed_until` = now + 10 min and `issued_at`; without one → refused with the step-up error; the protection toggle without a fresh authentication → 403 `step_up_required`, with one → audited and the co-parent notified; a new device takes `REMOVAL_PROTECTION_DEFAULT`; `removal-started {via:'code'}` with an unused counter ends the device, and with a used or unknown counter and no open approval → 409; two code requests in one step return the same code, each audited, and the co-parent is notified; `removal-started` → the device is `ended (removed_with_approval)` and gets no silence alert; a teen's request carries no app names. Device lab: a valid current-step code allows removal once; the previous step's code, a reused code and an expired code fail; 5 wrong codes lock for 15 min, and the lock survives a clock change and a reboot; an approval older than the newest verified `issued_at` is rejected. | owner 2026-11-02, D: AllowRemoval, CantRemove, V14-2, V14-10, V14-12, V14-23, V14-25, RC14-2, RC14-7, RC14-9 |

### 5.5 Rules

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-21 | **Rules page** with tabs Everyone \| one per child. A child's tab shows the family value unless overridden, marks overrides with "<Name> differs", and can reset a field to the family value. Saves use a revision check: a stale revision → 409 with a reload prompt. | M | R1 | ✔ | Resolver: child → family → default, per field (exists). E2E: override then reset. 409 on a stale save. **Thin end-to-end check (R2-2):** a rule saved in E1 is fetched and verified by the existing Rust agent through the existing signed delivery. | D: Rules, §4, code |
| FR-22 | **Daily screen-time budget** per weekday (0–1440 min, or no limit), shared across all of the child's devices, in the child's timezone. Offline, each device enforces the remaining budget as of its last sync; overspend is reconciled and shown on reconnect (E4). On iOS (R3) the budget is enforced per device by DeviceActivity, and the parent web says so. | M | R1 | ✔ | Edit Mon–Sun. Today shows that day's budget. Usage from two devices sums against one budget (seeded). Reconciliation test with two offline devices. | §5, code, R1-15, R1-16 |
| FR-23 | **Routines: bedtime and school**: days, start and end (may cross midnight), and allowed apps during the routine. Calls (and, on phones, the platform's default phone and SMS apps) are never blocked; other messaging apps follow the rules unless the parent adds them to always-allowed (Q-16; the `TimeUp` board copy is aligned to this). | M | R1 | ✔ | `routineAt` unit tests across midnight and DST. The summary reads "Every day, 8:30 pm – 7:00 am". | §5, D: Rules, R1-18 |
| FR-23b | Homework and custom routines (up to 10 routines in total). | S | R1 | ✔ if time (the contract already holds them) | As FR-23. | R2-1 |
| FR-24 | **App rules:** block an app (up to 200), or set a per-app daily limit (up to 100) within the budget. | S | R1 | ✔ if time (the contract already holds them) | Summary: "Roblox not allowed · Minecraft 1 h 30 a day". | §5, D: Rules, R2-1 |
| FR-25 | **Always-allowed apps:** they don't count against the budget and stay usable when time is up (not during bedtime unless listed in the routine). | M | R1 | ✔ | The contract gains `always_allowed_apps`. Maya's day shows "Khan Academy — Always allowed". | D: ChildDay, R2 MoSCoW |
| FR-26 | **Web rules:** block content through the family DNS resolver's categories (adult, malware, phishing) plus Openkin's signed gambling list (the resolver has no gambling category; the summary names each source; v1.3), SafeSearch, blocked domains and always-allowed domains (up to 500 each, domain-validated; protected resources can't be blocked, FR-77). | M | R1 | ✔ | Invalid domain → inline error. A protected domain → 422 with the help-line message. Summary per FR-30. | §5, code |
| FR-26b | YouTube Restricted Mode. | S | R1 | ✔ if time | Toggle stored; extension enforces it (E2). | R2-1 |
| FR-27 | **Pause now** until a chosen time (everything but calls and the protected resources), and **Resume**. | S | R1 | ✔ if time | Pause from a child's day. The state shows on Today. The device locks within 60 s. | §5, D: ChildDay, R2-1 |
| FR-28 | **Allow asking for more time**, on or off per child (default on). It never turns off asking to remove Openkin (`removal` requests, FR-87; v1.4.1). | S | R1 | ✔ if time (field exists) | Off → the device endpoint rejects requests (403), and the child sees the "talk to your parent" copy. A `removal` request (FR-87) is still accepted when asking is off (v1.4.1). | §5, code, V14-23 |
| FR-29 | **Signed delivery and propagation:** every save bumps the revision, and devices fetch signed rules (`/v1/device/family-rules`). Online devices are nudged (desktop long-poll or poll ≤ 30 s; FCM on R2; APNs on R3, both as data-only nudges with no child data) and apply within 60 s. The confirmation copy reads "Saved. <Name>'s devices will use the new rules within a minute." | M | R1 | API built; agent client in E1 slice 1 | A device rejects an unsigned or older revision (contract test). p95 latency is measured (NFR-11). | §4, B§5 |
| FR-30 | **Plain-language rules summary** (one line per rule group: daily screen time, bedtime, school, apps, websites, asking for more time, protected resources), generated server-side as structured facts and rendered in each reader's language and age register. Parent ("Your children see these rules on their devices") and child see the same facts. **Every enforcement line is true for the child's devices (REC-5):** "Adult sites blocked" appears only where filter coverage is complete; otherwise it names the coverage ("Adult sites blocked in Chrome and Edge"). If a child's computer account is an administrator, both sides see "Some rules can be turned off on this computer" (FR-82). | M | R1 | ✔ | Structured-facts test: the parent summary facts equal the child home facts (EN and FR rendered separately). Seeded admin-account and extension-only devices produce the qualified lines. | D: Rules, §3.2, REC-5, R1-22 |

### 5.6 Today and a child's day

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-31 | **Today:** the date, the family name, a banner for each pending request (who, how much, the note, **Answer**), and one card per child with initial and colour, name, age, device status line, time left and budget ("25 min left of 3 h"), and the state now (routine, paused, limit reached). **Under-13 cards** may show the top apps with time; **teen cards show category totals only, never app names** (FR-5). Empty state per B§5 #5. The page refreshes on load and on focus. | M | R1 | ✔ | E2E on `ParentToday.dc.html` with seed data, including a teen card with no app strings (DOM test). With 0 devices → empty-state copy. | D: ParentToday, code, R1-1 |
| FR-31b | Live refresh of Today without a reload, within 30 s. | S | R1 | ✔ if time | Polling or SSE test. | R2-1 |
| FR-32 | **A child's day:** screen time against the budget; **under-13:** apps today, each with its rule note and time ("Minecraft — Limit 1 h 30 a day — 1 h 10"); **teen:** time by category only, and the rules without per-app minutes; links to Activity (FR-43/FR-44) and to <Name>'s rules; devices line. | M | R1 | ✔ | E2E on `ChildDay.dc.html` for an under-13 and a teen. Teen DOM test: no seeded app string. | D: ChildDay, R1-1 |
| FR-32b | The hourly timeline (8 am–9 pm) shading routine hours, with the explanation "Darker hours were during the School routine, Khan Academy only." For teens, the timeline shows totals per hour only. | S | R1 | ✔ if time | E2E; text equivalent for screen readers (NFR-15). | R2-1 |
| FR-33 | **+15 min today** on a child's day: a one-day bonus to today's budget without changing rules; the child sees it. | S | R1 | ✔ if time | The bonus is stored per child per local date, gone the next day. | D: ChildDay, R2 MoSCoW |

### 5.7 Requests and alerts

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-34 | **Ask for more time** from a child device: 15, 30 or 60 min, with an optional note (≤ 140 characters). At most 1 open request per child, and at most 10 a day. Endpoint `POST /v1/device/requests`. Gated by FR-79. **Request kinds:** `more_time`, `unblock_site` (FR-35), `unblock_app` and `rule_change` (FR-35b), and `removal` (FR-87; v1.4.1). A `removal` request is exempt from the FR-28 toggle and from the one-open limit (at most one open `removal` request per device); it counts toward the 10 a day. | M | R1 (desktop), R2, R3 | API | Device-auth test. A second open request → 409; a `removal` request with a time request open → 201, a second open `removal` request on the same device → 409. A note over 140 characters → 400. No consent → 403. Seeded requests appear in E1. | §5, D: AskMore, R1-23 |
| FR-35 | **Ask to unblock a site** from the block page (`unblock_site`). | M | R1 (desktop), R2, R3 | API | Request kind in the contract. Seeded unblock requests appear in E1. | §3.4, D: Requests, R2-11 |
| FR-35b | **Ask to unblock an app** (`unblock_app`) and, for teens, **suggest a rule change** (`rule_change`) from a predefined set (more time on given days, unblock app or site, change a routine time) with a note (Q-8). | S | R1 (desktop), R2, R3 | — | Under-13 `rule_change` → 403. | §3.4, R2 MoSCoW |
| FR-36 | **Answer a request** in Requests and alerts: **+15**, **+30**, **+60 min** or **Not now** for time; **Allow** (adds to always-allowed) or **Not now** for unblock; **Accept**, **Not now** or **Talk about it** for rule changes ("Talk about it" keeps the request open as "Talking about it" until answered or expired). An optional note to the child. The first parent's answer wins. Unanswered requests expire at the child's local midnight or 30 min after creation, whichever is later. The answer reaches the device within 60 s. | M | R1 | ✔ | E2E on `Requests.dc.html`. A concurrent answer → 409 "already answered by Marc". Expiry job test at 23:55. Unblock "Allow" puts the domain on always-allowed ("It is on the always-allowed list now."). | D: Requests, §5, R1-23, R1-29 |
| FR-37 | **Alerts list** ("Earlier today", newest first, 90-day retention) of the kinds R1 clients produce: request outcomes, limit reached, device stopped checking in / back online, extension missing or unsupported browser (FR-81), admin account (FR-82), clock changed, age notices. Each alert is also visible to the child it concerns. **Teen limit alerts name the category only, never an app and never a time** ("Sam reached a Games limit"), even when the rule is a per-app limit; the API maps the app to its category before the alert is written (recheck N-1). | M | R1 | ✔ | Seeded alert of each kind renders with the B§5 copy. The child's endpoint returns the same alerts for that child. Teen alert DOM test. | §3.7, §5, D: Requests, R1-26, R2 MoSCoW |
| FR-37b | Filter alerts by child; routine started or ended alerts. (Permission revoked and place alerts arrive with R2.) | S | R1 | ✔ if time | Filter E2E. | R2 MoSCoW |
| FR-38 | **Tamper detection (server)**, four separate cases (R1-17; (d) added in v1.4): **(a) silence:** a device that was online and is silent for 30 min outside bedtime, with no "going offline" event → "stopped checking in" (all platforms); **(b) reported removal or revocation** (heartbeat or push reports the extension or a permission off) → alert within 5 min; **(c) mobile uninstall** is treated as silence unless the OS gives a signal; **(d) removal attempt** (FR-7b reports it: a blocked attempt, a device-admin deactivation on Android, or an uninstall by an OS administrator) → alert within 5 min, worded "Leo tried to turn off Openkin on his tablet", or "Openkin was removed by an administrator of Maya's MacBook" (teen: the same, with no app or setting named). The parents and the child's other devices are notified. Repeats for the same device within 24 h are suppressed for (a)–(c) and **counted on the open alert** for (d), so the child's "your parent can see that you tried" stays true; "Back online at hh:mm" closes the alert. **After an approved removal (FR-87)** the device is ended and (a) does not fire; if the device's `removal-started` call never arrived, the next silence alert reads "<device> stopped checking in after you allowed its removal" and is informational (v1.4.1). Target ≤ 1 false alert per device per week (lab). | M | R1 | — (E2) | A worker test with a frozen clock: silent 29 min → no alert; 31 min → 1 alert; bedtime → none; second silence within 24 h → none; reported extension-off → alert ≤ 5 min. (d) `removal_attempt` → alert ≤ 5 min; a second attempt within 24 h → counted on the open alert, not silent (v1.4.1). A device ended by `removal-started` → no silence alert; an approved removal with no `removal-started` → one informational alert. | §3.7, R§3, R2-2 |
| FR-39 | **Notifications:** new requests and tamper alerts reach each parent in-app (bell) and by email (default on), in the parent's language. **Emails carry no child data**: no child name, family name, note, site, app or category, only "There's a new request in Openkin" or "Openkin needs your attention" and a link. **This applies to every email sent to a family account** — notifications, account and consent emails, invites, invoices and the deletion certificate — not only to notifications (v1.3.1, stories review S1-1). Sent through Amazon SES in ca-central-1 (§7.2). | M | R1 | API (generic email guard and templates; v1.3) | Email template tests EN/FR, with a test that no seeded child name or note appears in any rendered email. A notification is created ≤ 10 s after the request. | §4 notify, R1-3 |
| FR-40 | **Web push** for the installed PWA (requests, tamper alerts). The payload is a nudge with no child data; the app fetches the detail. Prompt only after a user action; an "Add to Home Screen" prompt in onboarding for iPhone parents (iOS web push works only from the home screen). | C | R1 | — | Push received on Chrome Android and on an iOS 16.4+ home-screen PWA (manual UAT). Payload test: no child data. | A-11, R2-17, R1-3 |
| FR-41 | **Weekly summary** per parent (Sunday 18:00 family time) as an **in-app page**; the email only says it is ready, with a link (FR-39). Per child: total screen time against budgets, top categories (and top apps for under-13s only), requests and answers, alerts. Teens: categories only. EN/FR. The child sees their own section. | S (R1) · M (R2, paid GA) | R1, R2 | — | Template snapshot. Teen section contains only categories (test). Email contains no child data. Not listed as a plan feature until it ships (R2-19). | §4, §6 ph1, R1-1, R2-19 |

### 5.8 Activity

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-42 | **Usage ingestion contract** `POST /v1/device/usage` (device-auth, gated by FR-79, idempotent by device + date + key): per-day app minutes (with category), site minutes by registrable `domain` only, YouTube titles with minutes and time (only where the region's title flag is on, LQ-2), and blocked attempts per app or site. iOS sends only threshold events and total minutes. At ingestion the server: evaluates the tier **at ingestion time** (FR-5) and keeps only category totals and a blocked-attempt count for teens; drops protected resources (FR-77); rejects anything FR-6 forbids; rejects events dated more than 10 min in the future or more than 8 days in the past (R1-21). | M | R1 | ✔ | Zod contract tests; replaying a batch → no duplicates; teen → only category totals stored, including back-dated under-13 events; a protected domain → 0 rows; skewed events → 400; `url` field → 400. | §5, brief scope, R1-6, R1-11 |
| FR-43 | **Under-13 activity view** (`/family/children/:id/activity`): Today or 7 days; **Websites** (domain, category meta, time, **Blocked** plus attempts) and **Apps and social** (time per app, including each social app such as Facebook, Instagram, TikTok, Snapchat). | M | R1 | ✔ | E2E on `Activity.dc.html` with seed data. Sorted by time descending. | D: Activity, §3.5, R2-14 |
| FR-43b | **YouTube tab** for under-13s (title, category, minutes, time; "YouTube today · 45 min"), shown only where the region's title flag is on (LQ-2). The owner's decision to show titles stands; the flag only lets counsel's answer apply per region without a code change. | S | R1 | ✔ if time | Flag off → tab absent and ingestion drops titles. | R2-3, R2-14, REC-6 |
| FR-44 | **Teen activity view:** a "TEEN · <age>" badge; the explanation "Since <Name> turned <teen age> you see time by category only: not the apps, sites or videos."; total against budget; time per category with percentage bars; blocked attempts as **a total count only**, with no category or site named ("Blocked today: 2 tries · Sam saw the block page"); a "Talk about it" tips link. **No app names, site names or video titles** (the board's `apps` sample field must not be bound). | M | R1 | ✔ | E2E on `TeenActivity.dc.html`. A DOM test: no element contains a seeded app, site, title or blocked-category string for a teen. The API returns no such fields. | D: TeenActivity, brief, R1-5, REC-4 |
| FR-45 | **The child sees the same, on every surface:** one "what the parent can see about this child" DTO set (activity, a child's day and Today card content, alerts, requests, who looked, and later location state). Each has a device endpoint (`GET /v1/device/activity`, `/day`, `/alerts`, `/requests`, `/views`) returning the same DTO as the parent's view for that child and date. | M | R1 | ✔ (API and parity tests) | Per surface: parent DTO deep-equals device DTO, minus viewer metadata (integration). | §3.5, brief, R1-4 |
| FR-46 | **Per-platform coverage notes:** activity shows which devices contributed and states plainly what a platform cannot provide: iPhone — "iPhone browsing, YouTube and app times stay in Apple Screen Time on the iPhone; its total screen time is counted here"; Android — "sites visited, without minutes" (Q-15). Every activity view ends with "Messages and posts are never shown." | S | R1 | ✔ if time (the "never shown" line is in FR-43/FR-44 copy regardless) | A seed with an iPhone shows the note. Without one, no note. | §3.5, D: Activity, R1-8, R1-9 |
| FR-47 | **"Who looked":** each parent view of a child's activity, day or location is logged (viewer, time, page; 1 row per view per 10 min; 90-day retention). The child and teen see the log in their app ("Ana looked at your day at 16:07"), and parents see it in the child's settings. | M | R1 | ✔ (API, logging and parent display) | Opening the activity creates 1 audit row per view per 10 min. The device endpoint lists it. | §4 privacy module, R1-25, R2-16, REC-3 |

### 5.9 Activity visibility matrix (decision §3.5, 2026-10-31; extended in v1.1)

| Data | Under-13 (under-14 in QC) | Teen (13/14–17) | Any age | Surfaces where it may appear |
|---|---|---|---|---|
| Total screen time against the budget | ✔ | ✔ | | Today, child's day, Activity, weekly summary |
| Time per app (including Facebook, Instagram, TikTok, Snapchat) | ✔ (computer, Android; iPhone stays in Apple Screen Time) | ✘ (category totals only) | | Under-13 only: Today, child's day, Activity, weekly summary, iOS parent view (R3) |
| Time per category (Social, Video, Games, School, Creativity, Communication, Browsing, Other) | ✔ | ✔ | | Today, child's day, Activity, weekly summary, iOS parent view |
| Websites by site name, with time per site | ✔ computer; Android: sites visited without minutes (DNS can't time a site; Q-15) | ✘ | | Under-13 Activity only |
| YouTube video titles | ✔ computer, where the region flag is on (LQ-2); Android titles deferred (FR-63) | ✘ | | Under-13 Activity only |
| Blocked attempts | ✔ (site or app plus count) | ✔ (**total count only**, no category or site) | | Activity, child's day |
| Limit-reached alerts | ✔ (app and time) | ✔ (rule name only, no time) | | Alerts |
| The child's own requests (e.g. "unblock reddit.com") | ✔ as asked | ✔ as asked (the teen chose to send it) | | Requests and alerts |
| Protected resources (FR-77) | | | ✘ never blocked, counted or shown | none |
| Full page URLs | | | ✘ never collected | none |
| Message, chat or post content; calls; keystrokes; screenshots; camera; contacts | | | ✘ never collected | none |
| iPhone/iPad browsing and YouTube | | | ✘ unavailable (Apple); screen time and limits only | none |
| Location (paid plan only) | ✔ one-way, latest position only | ✔ two-way, latest position only | | Places (R2) |

**Rules:**
- The child sees the same rows, on the same surfaces (FR-45).
- Emails and push notifications carry none of these rows (FR-39, FR-40).
- Switching to teen is automatic, with notices, and deletes stored under-13 detail (FR-16).
- Teen blocked categories are mapped from the DNS category or the app-category map, else Other, for the server's own use only; only the count is shown (R1-26).

### 5.10 Plans, billing and data rights

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-49 | **Entitlements enforced on the server, read from configuration** so pricing tests need no code change. Fixed by the owner's decision: **location, places and place alerts are paid-only** (the location API returns 402 without the location plan). Everything else (Free tier contents, device counts, the weekly summary's tier) is provisional until the R1 pricing test (Q-4, REC-9). R1 has one founding-family plan with every R1 feature; the child cap is `MAX_CHILDREN = 5`. | S (R1) · M (R2, paid GA) | R1, R2 | — | API: location endpoints → 402 without the location entitlement (R2). Entitlement table change → behaviour change with no deploy. | §7, brief, R1-12, R2-8 |
| FR-50 | **Stripe-hosted Checkout and Customer Portal** for the founding-family plan, annual, in CAD and USD, with **Stripe Tax** (GST/HST, QST; US states as thresholds are reached). Cancellation in ≤ 3 clicks through the portal. The checkout payment is the primary VPC method (FR-79). Stripe receives parent billing data only. | M | R1 | — (E3) | Stripe test-mode E2E: checkout → consent record → device can link. Cancel works from settings. Tax lines appear for `CA-QC` addresses. | §7, §4, R2-8, REC-2 |
| FR-80 | **Payment failure, lapse, downgrade and refund** (E10): 14-day retry with parent email (no child data); after a lapse, connected devices keep the last rules for 30 days with notices to parent and child, then stop enforcing; location stops at once and its points are deleted; children beyond a lower plan's limit become read-only (rules keep enforcing, no new devices); a refund on request within 30 days of a first payment. | S (R1) · M (R2) | R1, R2 | — | Stripe test-clock E2E for each path. | R1-13, R2-8 |
| FR-51 | **Data rights, operator-assisted:** a parent's request to access, export (JSON plus CSV) or delete the family's data, or a child's own request, is handled through `/platform` within 30 days, reusing the Track export and erasure modules; closing the account deletes everything within 30 days, with a deletion certificate. | M | R1 | — (E3) | Export contains no other family's data. Deletion removes rows and schedules backup expiry (NFR-3). | §4, Law 25, COPPA, R2-10 |
| FR-51b | **Self-serve** export for parents, and "download everything about me" for teens in their app. | S | R1 | — | As FR-51. | R2-10 |

### 5.11 Child computer app (Windows/macOS, Tauri agent in family mode) — R1, epic 2

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-53 | The tray popover and child home: name, time left, next routine, **Ask for more time**, "What <adults' names> can see" and "What they never see", the protected resources, "See all your rules", "Who looked", and "Report misuse". Autostart at login. | M | R1 | — | Renders FR-2, FR-45 and FR-77 DTOs. Dark and amber design. | D: ChildHome, TrayPopover |
| FR-54 | Enforcement: budget, routines, always-allowed apps; a full-screen lock at 0 or at a routine (time's up, bedtime) with ask-for-more; always-allowed apps and protected resources still open. | M | R1 | — | Test lab: the lock appears ≤ 5 s after the budget hits 0. | §6 ph2, D: LockScreen, TimeUp, Bedtime |
| FR-54b | Warnings at 10 and 5 minutes left; app blocks and per-app limits (with FR-24): a blocked app is closed ≤ 3 s after launch. | S | R1 | — | Test lab. | R2-1 |
| FR-55 | The browser extension for **Chrome and Edge**: DNS-category and domain blocking, SafeSearch, a block page with "Ask to unblock", site minutes (and YouTube titles where flagged) for under-13 only. Teens' browsers send no domains. The extension's state is reported in the heartbeat. Submitted to the Chrome Web Store and Edge Add-ons at the start of E2. | M | R1 | — | Per-browser tests. A teen profile sends no domains (test). | §5 web, §3.5, R2 MoSCoW |
| FR-55b | The extension for Firefox (AMO). | S | R1 | — | Per-browser tests. | R2 MoSCoW |
| FR-55c | Safari on macOS (needs an Xcode-built app wrapper and Swift skills, Q-9). Until then Safari is handled by FR-81. | C | R1 | — | — | R2-7 |
| FR-56 | Offline and clock: the device enforces the last signed rules offline for ≥ 7 days, buffers usage and requests for ≥ 7 days, enforces the remaining shared budget as of its last sync (FR-22), and resists clock changes (monotonic counter plus server time; a change is reported). | M | R1 | — | Offline test, 48 h. Clock moved back 3 h → budget not reset, and a tamper event is sent. | §8 risk 3, E4, R1-16 |
| FR-57 | A heartbeat every ≤ 60 s, **plus at once on any state change** (v1.3), with agent state, extension state per browser (from installation, not only liveness), OS account type and "going offline" on shutdown and sleep. | M | R1 | — | Server sees `going_offline` before shutdown in ≥ 95% of clean shutdowns (test lab). | §5, FR-38 |
| FR-81 | **Unsupported browsers and private windows (REC-5, R2-5):** on a profile with web rules, browsers without the Openkin extension (including portable browsers and Safari until FR-55c) are closed as blocked apps, with a child message ("This browser can't use your family's web rules. Use Chrome or Edge."), and private windows are disabled through browser policy where the extension isn't allowed in them. A missing or disabled extension → child message and parent alert (FR-37, FR-38 case (b)). For a teen, the parent alert says "an unsupported browser" without naming it (§5.9; v1.3). System-wide DNS filtering (macOS Network Extension, Windows WFP/DNS) is an R1.x item with a date set in Phase 3. | M | R1 | — | Lab: install Firefox Portable → closed ≤ 3 s, alert ≤ 5 min. Incognito/InPrivate unavailable on a child profile. | R2-5, REC-5, counsel R-4 |
| FR-82 | **Child OS account type (REC-5):** the agent reports whether the child's OS account is a standard account. Setup guides the parent to create one (counted in G-1's "filtering active" time). On an admin account, the rules summary on both sides reads "Some rules can be turned off on this computer" (FR-30) and the parent gets an alert. | M | R1 | — (E1 renders the seeded state) | Seeded admin device → qualified summary line and alert. Lab: setup guide on Windows 11 and macOS. | REC-5, counsel R-4 |
| FR-83 | **Child pulse (REC-8):** once a week the child app asks "Do the rules feel fair?" (yes / mostly / no). Answers are used only in aggregate for G-4, never shown to parents, and the child is told so. No third-party SDK. | S | R1 | — | Aggregate query; no per-child answer reachable by a parent endpoint (test). | REC-8, R2-6 |

### 5.12 Android child (Google Play) — R2

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-58 | `isMonitoringTool=child_monitoring`, a persistent foreground-service notification with a unique icon, a prominent disclosure that names the account holders, and consent before each permission (usage access, accessibility, VPN, location, notifications). | M | R2 | — | Play pre-launch report clean. Disclosure screens match the declaration forms. | §2, R§2.3, D: AndroidSetup |
| FR-59 | Enforcement via usage stats plus an accessibility-service blocker and overlay, **used only to detect the foreground app and draw the block screen** (not to guard Openkin's own Settings pages, FR-7b and Q-19; v1.4.1); calls, emergency and the protected resources are never blocked. | M | R2 | — | Device lab (Samsung, Pixel, Xiaomi): a blocked app is covered ≤ 2 s after launch. Code review: no accessibility text extraction. | §5, R1-10, REC-6 |
| FR-60 | A local VpnService **DNS-only** filter for categories, SafeSearch and domains; for under-13, sites visited (no minutes; Q-15). | M | R2 | — | No full-traffic tunnel (code review). Battery per NFR-20. | §5 web, R1-8 |
| FR-61 | Permission state in each heartbeat; reported revocation → alert ≤ 5 min (FR-38 case (b)), and a child notice. | M | R2 | — | Revoke accessibility → parent alert ≤ 5 min (lab). | §5 API |
| FR-62 | FCM data-only pushes (no child data) for rules changed, request answers and pause. | M | R2 | — | Apply ≤ 60 s p95. Payload test. | §5, R1-3 |
| FR-63 | YouTube titles for under-13 via the accessibility service. **Won't until** a written s.184 opinion (LQ-2) and a Play pre-review both clear it. If cleared: the YouTube package only, the title node only, processed on device, only the title and minutes sent; a code-review and test checklist item; Play declaration wording to match. | W (until cleared) | R2+ | — | — | R1-10, REC-6 |
| FR-64 | Child screens: home, ask for more, time's up, bedtime (dark and amber), worded for age. | M | R2 | — | Matches the D: child boards. | D |

### 5.13 Location (paid plan only) — R2 (Android), R3 (iOS)

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-65 | Location sharing on or off per child (**Family + location only**, owner decision). The parent sees the **latest position and time only, never a trail**. For teens it is two-way: the teen sees **the parent's last shared position** and its age (the parent app is a PWA, so the parent's position updates only while Openkin is open; v1.3). Every parent view of a location is logged and shown to the child (FR-47). Map tiles are self-hosted or served by a no-logging provider in Canada; child positions are never sent to a third-party geocoder (§7.2). | M | R2 | — | 402 without the plan. A teen view shows the parent's position. Only the latest point is readable; points are deleted after 7 days at most. A view creates a "who looked" row. | §3.4, §3.8, brief, REC-3 |
| FR-66 | **Places** (up to 10 per family) with arrive and leave alerts to the parents and the child; the Places page (D: Location). | M | R2 | — | Geofence enter → alert ≤ 2 min (lab). | §5, D: Location |
| FR-67 | While location is shared, the child's device shows a notice ("Maya and Leo see a notice while their location is shared"). | M | R2 | — | Notice visible whenever sharing is on. | D: Location, §3.1 |

### 5.14 iOS child and parent — R3 (gated on Apple's Family Controls distribution entitlement)

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-68 | iPhone setup: Family Controls `.child` authorization through a Family Sharing parent; a guided screen; the "not in our Apple family yet" path (E3). | M | R3 | — (copy and "coming soon" in E1 via FR-17) | TestFlight: authorization succeeds for a child account and fails gracefully for an adult account. | §2, D: IOSSetup |
| FR-69 | ManagedSettings shields (apps, categories, web domains), the adult web filter, and DeviceActivity schedules for routines and budgets (per device, FR-22). Protected resources are never shielded. | M | R3 | — | A shield appears on a blocked app. A routine applies at its start minute. | §5 |
| FR-70 | Threshold events (limit reached, 50/75/100% of budget, routine started) and total minutes go to the server. No per-app minutes or browsing leave the device. | M | R3 | API (contract) | FR-42 accepts the iOS event shape. The server has no per-app iOS rows. | §2 |
| FR-71 | Screen Time authorization revoked or app removed (possible only with the approval of a parent or guardian in Family Sharing, FR-7b) → alert (FR-38). An authorization revoked by Openkin itself on release (FR-7) raises no alert. | M | R3 | — | Lab test. | §3.7 |
| FR-72 | Native iOS parent view (parent mode in the iOS app) through DeviceActivityReport: **per-app time for under-13s only; category totals only for teens** (FR-5). **Child parity:** the iOS child app shows its own report with the same rows. | S | R3 | — | Report renders on the parent's iPhone; a teen report shows no app names; the child's report matches. | §5 clients, R1-1, R1-9 |
| FR-73 | iOS location and places (FR-65, FR-66). | S | R3 | — | As FR-65, FR-66. | §5 |

### 5.15 Later

| ID | Requirement | Pri | Rel | E1 | Acceptance hint | Source |
|---|---|---|---|---|---|---|
| FR-74 | SOS button: share location and notify the parents. Location is paid-plan only (§3.6); on the free plan SOS notifies without location (recheck N-2). | C | Later | — | — | §6 Later |
| FR-75 | Chromebook (Android build) and Kindle. | C | Later | — | — | §6 Later |
| FR-76 | On-device AI alert *categories* (never transcripts). | W (this year) | Later | — | — | §6 Later, §3.6 |
| FR-84 | Shared family computers: bind per OS user on desktop, so siblings on one computer each have their own profile. | C | Later | — | — | R1-14 |
| FR-85 | Teen autonomy step at 16: a parent-and-teen "graduation" option (e.g. location only, or the teen can pause location for set hours with a notice to the parent). | C | Later | — | — | REC-11 |
| FR-86 | Two households per child (separated parents), with independent rules and visibility of each other's access. Until then the product states that one child belongs to one family. | C | Later | — | — | REC-10, D-7 |

### 5.16 Delivery enablers and retired IDs

| ID | Item | Rel | E1 | Note |
|---|---|---|---|---|
| FR-48 | **Demo data and seed** (an E1 enabler, not product scope; outside the MoSCoW count): "The Moreno family" (Maya 12 `CA-QC`, French; Leo 9 `CA`; Sam 15 `CA`, teen), a consent record, devices on each platform and state (including an admin-account computer and an extension-missing browser), 7 days of usage, sites, YouTube titles, categories, a protected-resource visit (which must be dropped), requests and alerts, so every E1 screen renders before the native clients exist. It goes through the ingestion service, not raw SQL, so FR-5, FR-6 and FR-77 apply. | R1 | ✔ | `pnpm db:seed` → every E1 page has non-empty data; 0 teen detail rows; 0 protected rows. |
| FR-52 | Retired: merged into FR-1 (desktop visibility). | — | — | R1 visibility work is in FR-1 (E2). |
| FR-19 (v1 scope) | Online and last seen moved into FR-17; permission states stay in FR-19 and move to R2. | — | — | R2 MoSCoW. |

---

## 6. Non-functional requirements

| ID | Category | Requirement and measurable target | Rel | E1 |
|---|---|---|---|---|
| NFR-1 | Privacy | The content prohibition (FR-6) is enforced by strict schemas, and the database has no column able to hold a child's content, input counts (keystrokes, mouse) or a visited URL: children can never be Track-tracked (schema CHECK), Track capture routes are unreachable for family credentials, and Track capture columns are dropped before the beta gate (v1.3). CI tests: 0 forbidden-field acceptances across all device endpoints; a schema deny-list test over the database columns. | all | ✔ |
| NFR-2 | Privacy | Teen tier: 0 app, site or title rows stored for profiles that are teens (DB assertion in integration tests and a weekly production check query, tolerating the teen-switch job's ≤ 24 h lag, FR-16). 0 protected-resource rows for any profile (FR-77). | all | ✔ |
| NFR-3 | Privacy / retention | Location 7 d; usage 30 d; alerts, requests and request notes 90 d; "who looked" rows 90 d; audit log 1 year; aged-out or removed child data ≤ 30 d; consent records for as long as the account exists plus 3 years (counsel to confirm, LQ-1); **backups expire within 35 days**, so deletion is complete within 35 days of its due date. The nightly job's lag is ≤ 24 h. | all | ✔ |
| NFR-4 | Compliance / residency / processors | All primary data, backups, logs and object storage are in AWS ca-central-1; the API is served from ca-central-1 and its responses are not cached at the CDN edge (CloudFront serves static assets only). **Every third party that receives data is named in §7.2** with what it receives, whether that includes child data, its region and the decision. In short: the **DNS resolver** (CIRA Canadian Shield, in Canada) receives the domains a child's device looks up and the device's IP; **email** (Amazon SES, ca-central-1) carries **no child data**; **push** (web push, FCM, APNs) carries **no child data**, only a nudge. The push token is a device identifier, stored only to deliver nudges and deleted when the device is removed (recheck N-3); **Stripe** (US) receives parent billing data only. No other processor receives child data. Each has a DPA; a Law 25 s.17 assessment covers each transfer outside Québec. | all | ✔ |
| NFR-5 | Privacy | No ads and no analytics or crash SDKs that send data to third parties, in the child apps or on parent pages showing child data. Error tracking and metrics are self-hosted in ca-central-1. CI dependency allow-list; network egress test of the child apps (only Openkin's API, the family resolver and the platform push service). | all | ✔ (parent web) |
| NFR-6 | Security | Tenant isolation by Postgres RLS on every family table. A cross-family read or write returns 404 (an integration test per endpoint). | all | ✔ |
| NFR-7 | Security | Rules are signed (existing signing key). Devices reject unsigned, tampered or older-revision documents. Device credentials can be revoked within 60 s. | all | ✔ |
| NFR-8 | Security | Parent MFA available (TOTP, with recovery codes); rate limits on auth (10/min per IP) and on device requests (FR-34); OWASP ASVS L2 controls for auth and session; secrets only in AWS Secrets Manager. A written information-security programme (COPPA 2025) with a named owner. | all | ✔ (controls) |
| NFR-9 | Security / audit | Rule changes, request answers, child create, edit and remove, consent records, device attestations, and activity and location views (FR-47) are written to the audit log with the actor and time. | R1 | ✔ |
| NFR-10 | Performance | Parent web p75 LCP ≤ 2.5 s and INP ≤ 200 ms on a mid-range Android (Moto G-class) over throttled 4G. API p95 ≤ 300 ms for Today, child's day, activity and rules, with 10k families seeded. | R1 | ✔ |
| NFR-11 | Performance | Rule change or request answer to an online device: p95 ≤ 60 s. Request created to parent notification: p95 ≤ 10 s. | all | ✔ (server side) |
| NFR-12 | Reliability | Tamper alert after a silence threshold: p95 ≤ 5 min after the 30-min threshold (≤ 35 min total). Reported revocation or removal: ≤ 5 min. False alerts ≤ 1 per device per week (lab, 7-day run per platform). | all | — (E2) |
| NFR-13 | Availability | API monthly availability ≥ 99.5%. Child enforcement never depends on server availability (NFR-14). RPO ≤ 24 h, RTO ≤ 4 h. | all | — |
| NFR-14 | Offline | Child devices enforce the last rules offline for ≥ 7 days and buffer usage and requests for ≥ 7 days. The parent PWA shows the last loaded data, marked stale, and blocks writes offline. | all | ✔ (PWA) |
| NFR-15 | Accessibility | WCAG 2.2 AA: text contrast ≥ 4.5:1 (large text ≥ 3:1) using the brand tokens; full keyboard operation; visible focus; targets ≥ 24 px; screen-reader labels on meters, timelines and charts (with a text equivalent). axe: 0 serious or critical violations on every E1 page in CI. | all | ✔ |
| NFR-16 | i18n | EN and FR (Canadian French) catalogues at 100% key parity (CI check), covering UI, emails, server-generated summaries and notifications. Each text is rendered in its reader's language (parent or child, FR-13). Dates, times and durations formatted per locale. No string concatenation for sentences. FR copy for the key screens passes a 5-person Québec comprehension test before the beta (D-9). | all | ✔ (parity) |
| NFR-17 | Compliance (COPPA, 2025 amendments) | **VPC before any child data is collected (FR-79), gating the first real family, not only launch.** A direct notice to parents before consent (what is collected per age tier, why, retention, processors, parent rights). A **written information-security programme** and a **written retention policy published in the privacy notice** (compliance required from 2026-04-22). No third-party disclosure of children's data (so no separate disclosure consent is needed; LQ-3 confirms that the §7.2 processors are service providers). Parent review and deletion of a child's data (FR-51). | R1 | ✔ (gate) |
| NFR-18 | Compliance (Québec Law 25 / PIPEDA) — **requirements now, before the first real family** | (a) **Privacy officer:** the owner is the person in charge of the protection of personal information by default (Law 25 s.3.1) until delegated in writing; title and contact published in the privacy policy and in-app. (b) **PIA** completed before the first real family, and before each new collection (location in R2). (c) Parental consent for under-14s (`CA-QC` teen age 14, recorded through FR-79). (d) **s.8.1 notice to the child** about anything that can identify, locate or profile them and how it is turned on or off (FR-2). (e) **s.9.1 privacy by default**: location off; web push off; YouTube titles off unless the region flag is on; email on only for requests and tamper alerts; "who looked" always on. (f) **s.17 transfer assessments** for Stripe and any other processor outside Québec (§7.2). (g) Teen acknowledgement at 14 in `CA-QC` (FR-16). (h) Access, portability and deletion requests answered ≤ 30 days (FR-51). (i) FR privacy policy and UI. (j) A **confidentiality-incident register** (NFR-26). | R1 | ✔ (age split, FR, defaults) |
| NFR-19 | Compliance (stores and law) | Google Play: stalkerware and monitoring-tool policy; accessibility, VPN and background-location declarations; the **Families policy** if it applies to the child app (to confirm with Google); Play developer verification. Apple: Family Controls entitlement, and no MDM or VPN. Criminal Code s.184: no interception of communications. UK Children's Code Std 11 met by FR-1 and FR-2. | R2, R3 | — |
| NFR-20 | Performance (child devices) | Android: Openkin uses ≤ 4% battery per day on the test profile (8 h screen-on: 2 h video, 3 h browsing, 3 h games; Pixel 8 and a Galaxy A-series; location sharing on). Desktop agent: ≤ 1% average CPU and ≤ 150 MB RAM over an 8 h mixed-use run. | R1, R2 | — |
| NFR-21 | Usability / PWA / navigation | Parent web responsive 360–1440 px with no horizontal scroll; installable PWA (manifest, service worker, icons). On phone viewports, primary actions sit in the bottom 40% of a 360×780 viewport with targets ≥ 44 px. **This agrees with the HIG (v1.4.1, V14-16):** on phones a sheet's confirming action is a filled bottom button; a confirm in the sheet's navigation bar is optional and never the only way to confirm. **Navigation (R1-27):** a bottom tab bar on phones (at ≥ 1024 px, the HIG sidebar: the iPadOS/macOS source list, 260 px, specified in `docs/design/design-system.md`) with Today · Rules · Places · Family as on the boards; Requests and alerts open from the Today banner and a bell in the header; Activity opens from a child's day; Places shows the "Coming soon" state before R2 and the upgrade state on plans without location. | R1 | ✔ |
| NFR-22 | Design and voice | **Apple Human Interface Guidelines (v1.4, owner decision 2026-11-02; ADR-0017).** All Openkin apps (parent PWA and native, child phone, child computer, onboarding) follow `docs/design/design-system.md`: system font stack (SF Pro, Inter fallback), the HIG type scale, inset grouped lists on `#F2F2F7`, large titles, the HIG tab bar, sheets and alerts, 44-pt targets, Dynamic Type and dark mode in native apps. The brand shows through the tint `#B4460C`, the lamp accent `#F5A524` (non-text) and the app icon; child lock surfaces use ink `#0B0C0F`. Android keeps the layout and tokens but uses Material-standard switches, back navigation and dialogs, and the OS's own permission screens; Windows uses Fluent controls inside the same layout (v1.4.1, V14-18). Production bundles a self-hosted, subset Inter with no Google Fonts request (NFR-5; V14-19). The parent web app's tokens and the family **email templates** move to the HIG tokens in OK-162. Copy follows the brand voice (honest, calm, two-sided; B§5). **Design match:** every E1 screen passes a per-board checklist (section order, copy, tokens, states) against its file in `docs/design/screens/`, with a Playwright screenshot attached to the review. Where v1.1 changes a board's copy (TeenActivity "apps" field and blocked-attempt line; TimeUp "messages"), the PRD wins and the board is annotated. | all | ✔ (tokens re-based in E1 Batch 2, OK-162) |
| NFR-23 | Observability | Structured logs and metrics for propagation latency, tamper-alert latency, false-alert rate, ingestion errors, consent-gate refusals and retention-job runs. Logs never contain site names, video titles, notes or child names (log-scrubbing test). | R1 | ✔ |
| NFR-24 | Quality bar | typecheck, lint, unit, integration (real Postgres), build and Playwright E2E (desktop and mobile viewports) all green in CI before merge. | all | ✔ |
| NFR-25 | Maintainability | All wire shapes are zod contracts in `packages/contracts`, shared by the API, the web and (by codegen or a mirrored schema) the clients; contracts are versioned. Migrations are plain SQL with RLS (030+). Legal outcomes are configuration (VPC methods, per-region title flag, teen-acknowledgement blocking), not code branches (§7.3). | all | ✔ |
| NFR-26 | Compliance / security incidents | A confidentiality-incident register (Law 25), a written response runbook, and notification of a serious incident to the regulator(s) and affected parents per counsel's timeline (default: as soon as possible, target ≤ 72 h after discovery), plus the PIPEDA breach record. | R1 | — (E3) |

## 7. Constraints, dependencies, processors, legal questions and stakeholders

### 7.1 Constraints and dependencies

| Type | Item | Impact | Owner · due |
|---|---|---|---|
| Stack | Fastify + Postgres (RLS), Next.js 16, zod contracts, Rust/Tauri agent and browser extension, AWS ca-central-1 (Terraform). Kotlin (Android) and Swift (iOS) are new to the codebase. | Reuse is mandatory (brief). Native engineers needed (Q-9, §7.4). | Eng lead |
| Existing code | Phase 1 built: children CRUD, family and child rules with the resolver, today, transparency, signed device rules, computer connect. Missing for E1: requests, alerts, usage ingestion and activity, the consent gate, device attestation, protected resources, teen variants of Today and a child's day, design-conformant UI. | E1 = rework of existing pages to the designs, plus new modules. | Eng lead |
| Code signing (R1) | Windows Authenticode/EV certificate; Apple Developer ID and notarization, which need the Apple organization account and a D-U-N-S number (plan phase-2 gate "G10"). | Blocks R1 beta install. Also serves RK-1. | Owner · start by 2026-11-09 |
| Browser-extension stores (R1) | Chrome Web Store and Edge Add-ons reviews (Firefox AMO for FR-55b), each with a policy on extensions that observe browsing. | Blocks R1 web rules. Submit at the start of E2. | E2 lead · E2 start |
| Safari (R1, Could) | Safari Web Extensions ship inside an Xcode-built macOS app (Swift tooling). | FR-55c is Could; FR-81 covers Safari until then. | Eng lead |
| Billing and tax | Stripe Checkout, Portal and Stripe Tax; GST/HST and **QST** registrations; US state registrations as thresholds are reached. | Blocks the paid beta (FR-50) and so the primary VPC method. | Owner · before E3 billing stories |
| Platform — Apple | Family Controls distribution entitlement (per app and per extension, no timeline); Family Sharing child accounts; no browsing or per-app data off-device. Development builds don't need distribution approval. | R3 is gated; an iOS prototype on the development entitlement can start earlier (Q-14). | Owner · file by 2026-11-09 |
| Platform — Google | Play declarations (accessibility, VPN, background location), `child_monitoring`, persistent notification, no SMS or call logs, developer verification, and the Families policy question. | R2 review loops (plan §8 risk 2). | Android lead (to staff, §7.4) |
| Legal | COPPA (2025 rule), Québec Law 25, PIPEDA/OPC, Criminal Code s.184, Play and Apple policies, UK Children's Code (later market), a DPIA. Trademark clearance for "Openkin". | See §7.3: architecture supports both outcomes of each open question; answers gate the beta and GA, not Phase 2. | Owner + counsel |
| Design | The "Openkin app designs" canvas: 18 boards in `docs/design/screens/*.dc.html` plus `canvas.json` (now in the repo; Q-5 and RK-7 closed). | Stories and UAT cite boards by file name. | Designer |

### 7.2 Third parties that receive data (R1-3, NFR-4)

| Processor | Purpose | What it receives | Child data? | Region | Decision |
|---|---|---|---|---|---|
| AWS | Hosting, database, storage, logs, backups | Everything Openkin stores | Yes | ca-central-1 | Primary host. CloudFront serves static assets only; API responses are not edge-cached. |
| **CIRA Canadian Shield, Family tier** (DNS-over-HTTPS) | Family DNS categories (adult, malware, phishing) for child devices | Each domain a child's device looks up, and the device's public IP. No account, child or family identifiers. | **Yes** (domains looked up, IP) | Canada | **Chosen for R1** (Canadian, not-for-profit operator; verify current terms and logging in the PIA, LQ-6). Protected resources (FR-77) bypass it through the non-filtering tier. **Fallback** if the PIA or counsel rejects it: a resolver self-hosted in ca-central-1 with a licensed or open family blocklist. |
| **Amazon SES** | Transactional email | Parent email address and a notification with **no child data** (FR-39) | No | ca-central-1 | Chosen. |
| **Stripe** (Checkout, Portal, Tax) | Billing and the primary VPC method | Parent name, email, card, billing address, plan | No | US (and Stripe's sub-processors) | Chosen. s.17 transfer assessment (NFR-18); billing tables hold no child data. |
| Browser push services (Google, Mozilla, Apple) | Web push (FR-40, Could) | An encrypted nudge with **no child data**, and the push endpoint | No | US | Only if FR-40 ships. |
| FCM (R2), APNs (R3) | Wake child and parent apps | Device token and a data-only nudge with **no child data** | No content; the token is a device identifier | US | R2/R3; disclosed in the notice. |
| Map tiles (R2) | The Places map | The map viewport (close to a child's position) and IP | **Yes** if third-party | — | **R2 decision:** self-host tiles in ca-central-1 or use a Canadian no-logging provider; never send child positions to a third-party geocoder. |
| Extension stores, code-signing authorities | Distribution | No user data | No | — | — |
| Analytics, crash reporting | — | — | — | — | None third-party (NFR-5). |

### 7.3 Legal questions: architecture supports both outcomes; answers gate the beta and GA (R2-3)

A counsel answer cannot be due before Phase 2, so Phase 2 must design for **both** outcomes of each question, and the answers become **launch gates**. Counsel is engaged by **2026-11-16** (owner accountable).

| ID | Question for counsel | Outcome A / Outcome B | What the architecture must support | Gate |
|---|---|---|---|---|
| LQ-1 | Which VPC methods may Openkin use? Is the founding-family payment a "monetary transaction" VPC? For a later free plan, may a small charge be refunded? Is "text plus" available given no third-party disclosure? How long must consent records be kept? | A: card transaction suffices, text plus allowed / B: only card or signed form | Pluggable VPC methods with a consent record per method (FR-79); configuration chooses the methods per region and plan. | **Beta gate** for US families; Canadian beta families use the card or the signed form meanwhile. |
| LQ-2 | Are under-13 YouTube titles and per-site names, captured on the device, a "private communication" or its "substance" under s.184? Do they need extra notice under Law 25? Does the answer differ for teens, desktop DOM reading and Android accessibility? | A: allowed with notice / B: not allowed (or not in some regions or on some platforms) | A per-region, per-platform server flag that turns title (and, if needed, site-name) collection off at ingestion and hides the tab (FR-43b); notice text in the catalogue. | **Beta gate** for turning the title flag on; GA gate for site names. FR-63 waits for it. |
| LQ-3 | Are the §7.2 processors "service providers" under COPPA 2025, so that no separate third-party-disclosure consent is needed? | A: yes / B: a separate consent is needed for some | Processors list as data; a separate, optional consent record type is available. | Beta gate. |
| LQ-4 | For 14–17-year-olds in Québec, does the parent's consent suffice for continued collection, or is the teen's own consent needed? | A: parent suffices, teen acknowledges / B: teen consent required | The teen acknowledgement (FR-16 (c)) can be made blocking per region by configuration. | GA gate (beta: acknowledgement recorded, non-blocking). |
| LQ-5 | Is the Stripe transfer outside Québec acceptable under s.17 with Stripe's terms? | A: yes / B: extra contract terms needed | Billing isolated from child data (no child data in Stripe metadata). | Beta gate. |
| LQ-6 | Is a device IP plus looked-up domains sent to CIRA Canadian Shield acceptable as a processor flow, or must the resolver be self-hosted? | A: CIRA acceptable / B: self-host | The resolver endpoint is configuration; the self-hosted fallback (§7.2) is sized in Phase 2. | Beta gate. |
| LQ-7 | What device attestation and record-keeping would satisfy a regulator after a misuse incident (cf. *Retina-X*)? | A: FR-78 suffices / B: more is needed | Attestation records are versioned and auditable (FR-78, NFR-9). | Beta gate. |
| LQ-8 | Is the protected-resources list (FR-77) acceptable as designed (never shown, even to a parent who asks)? Any duty to disclose? | A: yes / B: show an aggregate count | The list and the drop rule are server-side; an aggregate counter can be added without storing detail. | GA gate. |
| LQ-9 | Trademark clearance for "Openkin" and the production domain (Q-10). | — | Name in configuration and catalogue. | GA gate. |
| LQ-10 | **Removal protection (v1.4.1, V14-17).** Counsel and the PIA sign off on FR-7, FR-7b and FR-87: un-removable monitoring for 14–17-year-olds in Québec, who consent for themselves from 14 (s.4.1); the reversal of counsel REC-7 ("an alert, not a trap"); and any use of the Android accessibility service near the s.184 and stalkerware line (counsel R-7), including Q-19. | A: as specified (desktop protection on a standard account; Android a speed bump plus an alert) / B: narrower (for example, protection off by default for teens, or a parent choice per teen with the teen's acknowledgement in `CA-QC`) | Protection is per device and off-able by configuration and by the parent (`removal_protection`, FR-87); the server side (OK-163a, OK-163b) only stores state and issues signed documents, so it can be built first; new devices take `REMOVAL_PROTECTION_DEFAULT`, `off` until LQ-10 clears (v1.4.2, RC14-9). | **E2 and E5 protection build gate:** before OK-220, OK-221 (E2) and OK-511 (E5) start. Beta gate for removal protection on beta families' computers. |

**Beta gate (before the first real family):** LQ-1 (for US families), LQ-2 (title flag), LQ-3, LQ-5, LQ-6, LQ-7 answered; LQ-10 answered before removal protection is turned on for any beta family (v1.4.1); privacy officer published (NFR-18a); PIA done (NFR-18b); FR-9 live; incident register in place (NFR-26); the direct notice and retention policy published (NFR-17). **E2 and E5 protection build gate (v1.4.1):** LQ-10 and the PIA update signed off before OK-220, OK-221 and OK-511 start; OK-163a and OK-163b (server side) may be built first, with `REMOVAL_PROTECTION_DEFAULT = off` until LQ-10 clears (v1.4.2). **Paid GA gate (R2):** all LQs answered, and the beta exit criteria in §9.3.

### 7.4 Stakeholders (R2-12)

| Role | Person | Decides or owns | By |
|---|---|---|---|
| Product owner (accountable) | Owner | Scope, pricing, Q-14–Q-17, beta admission, launch gates | — |
| Privacy officer (Law 25) | Owner by default, until delegated in writing | PIA, privacy policy, incident register, data-rights requests | Published before the beta |
| Counsel | To engage | LQ-1–LQ-10, terms, privacy notice, trademark | Engaged by 2026-11-16 |
| Engineering lead | Eng lead | Architecture, E1, contracts, CI quality bar | Phase 2 |
| E2 (computer app) lead | Eng lead until named | Tauri agent, extension, code signing, store submissions | Named before E2 starts |
| Android lead | To hire or contract | R2 | Hire-or-contract decision by 2026-12-14 (≥ 6 weeks before R2), or by 2026-11-23 if Q-14 pulls Android forward |
| iOS lead | To hire or contract | R3 and the iOS prototype | Decision when the entitlement is approved, or with Q-14 |
| Designer | Canvas owner | Boards in `docs/design/screens/`, annotations where the PRD changes copy | — |
| Support | Owner until hired | Misuse triage ≤ 1 business day (FR-9), consent-form review ≤ 1 business day (FR-79), data-rights requests ≤ 30 days | Before the beta |
| Trust-and-safety advisor | A Canadian shelter or tech-safety group (D-10) | Protected-resources list review (FR-77), misuse model | Consulted before the beta; quarterly list review |

## 8. Success metrics

Measured server-side from our own events and Stripe. There are no analytics SDKs (NFR-5). Windows run from the beta's start unless stated. The owner is the product owner unless stated.

| Metric | Goal | Baseline | Target | Window | How measured |
|---|---|---|---|---|---|
| Signup → first computer "app connected" (median) | G-1 | Measured in a timed setup test with 5 parents before E1 ends (R2-18) | ≤ 10 min, adjusted after the baseline | Beta | Server timestamps: signup → first approved `device_link` |
| Signup → "filtering active" (extension on, standard account) (median) | G-1 | Same test | Set after the baseline | Beta | First heartbeat with the extension on and a standard account |
| Families that connect a device within 24 h of verifying | G-1 | — | ≥ 70% | Beta | Consent record → first device |
| Rule propagation, save to device applied (p95) | G-2 | — | ≤ 60 s | Continuous | Device ack of revision versus save time |
| Unexplained device loss (devices silent or removed without a parent action, per 100 active devices per week) | G-2, G-4 | — | ≤ 5 | Beta | Tamper alerts not closed by "back online" within 24 h |
| Extension-missing hours per device per week | G-2 | — | ≤ 2 h | Beta | Heartbeat extension state |
| Tamper alert latency (p95) | G-3 | Qustodio: "not quick enough to update me" (R§4 #1) | ≤ 35 min (silence), ≤ 5 min (reported) | Continuous | Alert `created_at` versus the last heartbeat or report |
| False tamper alerts per device per week | G-3 | — | ≤ 1 | Lab and beta | Alerts closed by "back online" within 10 min with a known cause |
| Child pulse "rules feel fair" (yes or mostly) | G-4 (R1) | — | ≥ 70% | Beta | FR-83 aggregates |
| Child app store rating | G-4 (from R2) | Qustodio Kids App 1.4★ (Play), 2.2★ (iOS) | ≥ 4.0★ per store | 6 months after each store launch | Store consoles |
| Privacy violations (content stored, teen detail stored, protected rows stored, cross-tenant read) | G-5 | — | 0 | Continuous | CI tests (NFR-1, NFR-2, NFR-6) plus the weekly production check |
| Founding families paying and connected | G-6 | — | ≥ 25 | 10 weeks after beta start | Stripe plus device links |
| 30-day parent retention (a parent opened the app or answered a request in days 24–30) | G-6 | — | ≥ 70% | Beta | Server sessions |
| Refunds and cancellations within 30 days | G-6 | — | ≤ 10% | Beta | Stripe |
| Free → paid conversion within 30 days | G-6 (GA) | — | 3–5% (to confirm after the pricing test; REC-9) | 90 days after GA | Stripe plus signups |
| E1 quality gate | — | — | 100% of E1 FRs passing E2E; axe 0 serious or critical; EN/FR parity 100% | E1 | CI |

Removed from v1: "requests answered within 10 min" (not tied to a goal; kept as an operational metric) and the mixed-denominator weekly-active metric (replaced by 30-day retention) (R2-6).

## 9. Release scope

### 9.1 R1 — "Founding families" paid beta, family computers (plan phases 1 and 2)

**Value hypothesis (§1.1):** a parent can set a budget, routines and web rules on a child's computer, which the child can see and which hold.

| Priority | FRs | Count |
|---|---|---|
| **SG** (safeguards, non-negotiable) | FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-77, FR-78 | 11 |
| **Must** | FR-10, FR-13, FR-14, FR-16, FR-17, FR-18, FR-21, FR-22, FR-23, FR-25, FR-26, FR-29, FR-30, FR-31, FR-32, FR-34, FR-35, FR-36, FR-37, FR-38, FR-39, FR-42, FR-43, FR-44, FR-45, FR-47, FR-50, FR-51, FR-53, FR-54, FR-55, FR-56, FR-57, FR-79, FR-81, FR-82 | 36 |
| **Should** | FR-11, FR-12, FR-15, FR-16b, FR-17b, FR-20, FR-23b, FR-24, FR-26b, FR-27, FR-28, FR-31b, FR-32b, FR-33, FR-35b, FR-37b, FR-41, FR-43b, FR-46, FR-49, FR-51b, FR-54b, FR-55b, FR-80, FR-83 | 25 |
| **Could** | FR-40, FR-55c | 2 |
| **Total** | | **74** |

**Must share (R2-1):** **36 of 63 = 57%** excluding the safeguards, which is the method Review 2 asked for; **47 of 74 = 64%** if the 11 safeguards are counted as Musts. (v1: 48 of 57 = 84%.) Phase 3 re-checks the share against story points, safeguards excluded, and cuts further if Musts exceed 60% of the estimate.

**NFRs in R1:** NFR-1–NFR-18 and NFR-20–NFR-26 (the desktop part of NFR-20).

### 9.2 Epics

#### Epic 1 — Parent web app, plus the API it needs (this run's Phases 4–6)

Scoped to the brief's seven screens and the reads and writes behind them (R2-2). **25 FRs:**

| Area | FRs |
|---|---|
| Safeguards built into E1 | FR-4 (downgrade rule), FR-5 (every surface tier-aware), FR-6 (strict schemas), FR-77 (protected resources), FR-78 (device attestation) |
| Consent | FR-79 (the gate and the "Confirm you're the parent" state; the methods are E3) |
| Add a child | FR-13 |
| Connect devices | FR-17 |
| Rules (family and per child) | FR-21, FR-22, FR-23, FR-25, FR-26, FR-30 |
| Today | FR-31 |
| A child's day | FR-32 |
| Requests and alerts | FR-34 (API), FR-35 (API), FR-36, FR-37 |
| Activity (under-13 detail and teen categories) | FR-42, FR-43, FR-44, FR-45, FR-47 |

- **Enabler:** FR-48 (seed through the ingestion service).
- **Already built, regression only:** FR-3. **Built in part, E1 rework with story points (v1.3):** FR-2 (new device endpoint, facts), FR-14 (family erasure branch), FR-18 (attestation, one family, `android`/`ios`), FR-29 (the API is built; the Rust agent's family-rules client is new). FR-39's generic-email guard and templates are also E1, because E1 creates the first family notifications.
- **Order (v1.3, architecture §13.2):** thin first, then wide. Slice 1 runs one child end to end through the existing Rust agent (Connect → Rules → Today, and ask → answer → +15 min) with cross-language contract tests, before the remaining screens. The scope (25 FRs) does not change.
- **Stretch (Should, only after the 25 are green):** FR-23b, FR-24, FR-26b, FR-27, FR-28 (fields the contract already holds), FR-31b, FR-32b, FR-33, FR-37b, FR-43b, FR-46.
- **NFRs in E1:** NFR-1, NFR-2, NFR-3 (retention jobs for the new tables), NFR-4, NFR-5, NFR-6, NFR-9, NFR-10, NFR-14 (PWA), NFR-15, NFR-16, NFR-21, NFR-22, NFR-23, NFR-24, NFR-25.
- **Moved out of E1 since v1:** FR-10, FR-11, FR-12, FR-15, FR-16, FR-20, FR-38, FR-39 (except its generic-email guard, which is E1 since v1.3), FR-40, FR-41, FR-49 (to E2, E3 or later).

**E1 screens → FRs:**

| Screen (board) | FRs |
|---|---|
| Today (`ParentToday`) | FR-31, FR-5 |
| A child's day (`ChildDay`) | FR-32, FR-5, FR-47 |
| Rules (`Rules`) | FR-21, FR-22, FR-23, FR-25, FR-26, FR-30, FR-77 |
| Requests and alerts (`Requests`) | FR-36, FR-37 (fed by FR-34, FR-35) |
| Activity (`Activity`, `TeenActivity`) | FR-42, FR-43, FR-44, FR-45, FR-47 |
| Add a child (`AddChild`) | FR-13, FR-4 |
| Connect devices (`ConnectDevices`) | FR-17, FR-78, FR-79 |

#### Epic 2 — Child computer app (Windows/macOS)

FR-1 and FR-7 (desktop parts), FR-38, FR-53, FR-54, FR-54b, FR-55, FR-55b, FR-55c, FR-56, FR-57, FR-81, FR-82, FR-83. **Exit criterion:** the bypass bounty (D-5) passes on a standard-account and an admin-account laptop, and the FR-30 enforcement lines match what held.

#### Epic 3 — Accounts, consent, billing and trust operations

FR-9 (and the operator queue), FR-10, FR-11, FR-12, FR-15, FR-16, FR-16b, FR-17b, FR-20, FR-39, FR-41, FR-49, FR-50, FR-51, FR-51b, FR-79 (methods: Stripe and the signed form), FR-80; NFR-17 and NFR-18 documents, NFR-26. D-1 and D-2 run before the billing stories (REC-1).

**R1 beta = E1 + E2 + E3 + the beta gate (§7.3).**

### 9.3 The beta: admission, discovery and exit criteria (R2-13, REC-1, REC-12)

- **Admission:** 25–30 founding families, Canada first, about half in Québec (French flows and the age-14 rule). US families only after LQ-1 clears. A first cohort of friendly families may be comped; they verify through the signed consent form (FR-79 fallback).
- **Founding price:** set by D-1; test $49 vs $69 per year vs $5.99 per month (REC-9). No full-price billing until a phone platform ships.
- **Discovery (counsel §3), before more surface is built:**

| # | Question | When |
|---|---|---|
| D-1 | Will parents pay for computers only, against free first-party tools, and at what price? | Before the E3 billing stories |
| D-2 | Which devices do children use, and who controls them (school-managed, admin vs standard account)? | Before the E3 billing stories |
| D-3 | Does transparency reduce the motivation to bypass? (boards are enough) | During E1 |
| D-4 | Will parents of 12-year-olds stay when detail drops at 13/14? | During E1 |
| D-5 | Can kids beat the desktop agent? (bypass bounty) | E2 exit criterion |
| D-6 | What do teens want from two-way location and "suggest a change"? | Before R2 location stories |
| D-7 | Which households don't fit "1–2 parents, one family"? | Before deciding Q-7 and FR-86 |
| D-8 | Does setup really take ≤ 10 minutes? (timed test, 5–6 parents) | Before E1 ends (G-1 baseline) |
| D-9 | Is the Québec French natural? | Before the beta |
| D-10 | How would a shelter or tech-safety group see Openkin misused? | Before the beta |

- **Exit criteria to paid GA (R2):** G-1 met for ≥ 70% of beta families; unexplained device loss ≤ target; 0 Critical privacy defects open; one price test completed; G-6 met; all LQs answered; D-5 passed.

### 9.4 R2 — Android, location and paid GA

- **Must:** FR-19, FR-58–FR-62, FR-64, FR-65–FR-67; FR-18, FR-34 and FR-35 on Android; FR-41, FR-49 and FR-80 (paid GA); NFR-19 and NFR-20.
- **Should:** FR-40.
- **Won't until cleared:** FR-63 (LQ-2 and a Play pre-review).
- **Start:** after the Android staffing milestone (§7.4). **Q-14 (owner decision):** pull Android forward to run in parallel with E2, so the first paid release includes a phone, and start an iOS prototype on the development entitlement now (REC-1). Cost: native hiring or contracting now. Default if undecided: Android follows E2.

### 9.5 R3 — iOS

- **Must:** FR-68–FR-71.
- **Should:** FR-72 (teen-aware, with child parity), FR-73.

### 9.6 Later

- **Could:** FR-74, FR-75, FR-84, FR-85, FR-86.
- **Won't (this year):** FR-76.
- **Won't (ever):** the non-goals in §2.
- **Explore, outside this PRD:** B2B2C channels (telcos, Québec school service centres, paediatric practices) and a "family agreement first" honour-system mode (counsel alternatives 3 and 6).

## 10. Risks and open issues

| ID | Description | Owner | Due |
|---|---|---|---|
| RK-1 | The Apple Family Controls distribution entitlement may be slow or refused, which blocks R3. Mitigation: file now; R1 and R2 don't depend on it; "Coming soon" (FR-17); an iOS prototype on the development entitlement (Q-14). | Owner | File by 2026-11-09 |
| RK-2 | Google Play review loops on the accessibility, VPN and location declarations, and the Families-policy question. Mitigation: accessibility limited to foreground detection and the block screen (FR-59); disclosures written before code; videos recorded early; FR-63 deferred. | Android lead | Before the R2 build starts |
| RK-3 | Enforcement reliability (OEM killers, clock changes, offline). Mitigation: FR-56, a device lab, battery budgets. | Eng lead | E2 |
| RK-4 | Web filter quality (over- and under-blocking) with DNS categories. Mitigation: one-tap "ask to unblock" (FR-35, Must); protected resources (FR-77); Q-3. | Owner | Before the beta |
| RK-5 | Legal answers arrive after Phase 2. Mitigation: §7.3 — architecture supports both outcomes; answers gate the beta and GA. | Owner + counsel | Counsel engaged by 2026-11-16 |
| RK-6 | *Closed:* the TeenActivity board agrees with the brief; its `apps` field is unbound sample data (R1-5). | — | — |
| RK-7 | *Closed:* the canvas is in `docs/design/screens/` (R1-24). | — | — |
| RK-8 | Usage data from future clients is simulated in E1, so contracts may change. Mitigation: the seed goes through ingestion (FR-48); contracts are versioned (NFR-25); the thin E2E check against the existing agent (FR-21). | Eng lead | E2 start |
| RK-9 | Residual Track workforce modules in the API could expose employee features to families. Mitigation: a family-org guard test so workforce routes → 403 for family orgs. | Eng lead | E1 |
| RK-10 | No native engineers on the team (Q-9). Mitigation: staffing milestones (§7.4). | Owner | 2026-12-14 (or 2026-11-23 with Q-14) |
| RK-11 | "Openkin" name clearance and the production domain (Q-10, LQ-9). | Owner + counsel | Paid GA gate |
| RK-12 | Brand bleed between Openkin and RoundDigital Track (plan risk 5). Mitigation: RK-9's guard test, separate store listings, separate domains and email senders. | Owner + Eng lead | Before the beta |
| RK-13 | Free first-party tools (Microsoft Family Safety, Apple Screen Time) make a computers-only product hard to sell. Mitigation: paid beta, D-1, Q-14. | Owner | D-1 before E3 billing |
| RK-14 | Desktop enforcement is bypassable and the summary could over-promise. Mitigation: FR-30 coverage-qualified lines, FR-81, FR-82, D-5. | E2 lead | E2 exit |
| RK-15 | An adult abuser enrolls a partner's computer as a "child". Mitigation: FR-1 named notices, FR-2 names, FR-9 without an account, FR-78, D-10. | Owner | Before the beta |
| RK-16 | Teen harms: a blocked attempt or a crisis-line visit outs a teen. Mitigation: FR-77, teen blocked attempts as a count only (FR-44). | Owner + T&S advisor | Before the beta |
| RK-17 | Teen-switch churn: parents lose detail at 13/14. Mitigation: D-4; measure 30-day retention around the switch. | Owner | Beta |
| RK-18 | Browser-extension store review delays or rejections. Mitigation: submit at E2 start; FR-81 limits the damage. | E2 lead | E2 start |
| RK-19 | **Removal protection vs Google Play policy (v1.4; restated in v1.4.1).** Device admin draws extra Play review (Device and Network Abuse, monitoring-tool declarations). Mitigation: Android protection in R2 is a **speed bump plus an alert, not a lock**: device admin, the `onDisableRequested` warning, an immediate case (d) alert and Ask a parent (FR-7b). No screen text is read and no Settings screen is guarded: that would need on-device matching of Openkin's label, against FR-59, REC-6 and counsel R-7, so it waits for **Q-19** (default: no) and **LQ-10**. No Device Owner. `isMonitoringTool` and prominent disclosure (FR-58); a Play pre-review before the R2 build; the residual paths (App info, notification and location permissions, battery optimisation, Developer options and adb, safe mode) are detected by FR-38 and FR-61, and the R2 marketing says Android protection is an alert, not a lock. | Android lead | Before the R2 build starts |
| RK-20 | **Removal protection could help an abuser keep Openkin on an adult's device (v1.4; RK-15, arch R2-10; restated in v1.4.1).** Mitigation: protection is visible and the child line tells the truth for each device state (FR-7); it lifts only on signed documents a child can't forge (`ended`, or `released` on a misuse suspension), on a lapse after at most 15 days without the family's server, and at `protection_until` (18) on the device; a bare 401 never lifts it (FR-7). **On a computer, an adult with the admin password can always uninstall Openkin with no parent code** (FR-7b), and the uninstaller links to the misuse form, which works without an account (FR-9); urgent misuse reports suspend on first operator review; devices are minors-only with attestation (FR-3, FR-78). On iOS, release by `ended`, `released` or `protection_until` calls `revokeAuthorization`, and the lapse doesn't (a Family Sharing child account is tied to a minor; v1.4.2, RC14-4); the lapse runs on trusted time, so powered-off time stretches the 15 days (RC14-5); if the lab shows it needs guardian approval, Apple's gate applies until the child account converts at 18, and this risk says so. **Counsel and PIA sign-off (LQ-10)** gates the E2 and E5 protection builds. | Owner + T&S advisor + counsel (LQ-10) | Before the E2 and E5 protection builds; before the beta |

### Open questions

The base list Q-1–Q-12 is in `00-brief-summary.md` §11. Status changes in v1.1:
- **Q-5 closed:** the canvas is in the repo.
- **Q-11 restated** as LQ-1–LQ-9 (§7.3); it now gates the first real family, not only public launch.
- **Q-13 closed:** teens' category rows list no app names; the board's `apps` field is unbound sample data (R1-5).
- **Q-4** narrowed: the R1 founding price is tested in the beta (§9.3); only the location gate is fixed.
- **Q-7** default stands (both parents `org_admin`, one billing owner); separated households are unsupported in R1 (FR-86 Later).

**New owner questions:**

| ID | Question | Default until answered | Blocks? |
|---|---|---|---|
| Q-14 | Pull Android forward to run in parallel with E2 (so the first paid release includes a phone), and start an iOS prototype on the development entitlement now? | No: Android follows E2; no iOS prototype until an iOS engineer is staffed. | Non-blocking for E1. Blocks the R2 start date and staffing (§7.4) — decide by 2026-11-23. |
| Q-15 | On Android, DNS can't time a site, so under-13 site rows would show "visited" without minutes. Accept, or ask for a measurement source (with its own privacy review)? | Accept "visited, no minutes" on Android; computers keep sites with time. | Non-blocking for E1. Blocks R2 Android stories. |
| Q-16 | At time's up, bedtime and pause, do messaging apps stay open? | Calls (and on phones the default phone and SMS apps) always work; other messaging apps follow the rules unless added to always-allowed. | Non-blocking for E1 (rules copy). Blocks E2 lock-screen copy. |
| Q-17 | R1 has no Free tier: every beta family pays the founding price (or is comped and signs the consent form). Confirm. | Yes. Free-tier contents are decided by the pricing test for GA. | Non-blocking for E1. Blocks the E3 billing stories. |
| Q-18 | A teen never acknowledges a downgrading edit (FR-4, E14; PRD recheck N-5). When does it apply? | **Assumption in force:** 7 days after the notice reached one of the teen's devices (a device reported the rules revision carrying it), acknowledged or not; never if no device received it. Built as stories OK-142b and OK-143. | Non-blocking for E1 (built on the assumption). A different answer changes OK-143 only. |
| Q-19 | **Android removal guard (v1.4.1, V14-5).** Should the Android guard match Openkin's label on Settings screens (on the device, never stored or sent) so that it can cover the device-admin deactivation and Openkin's App info and permission pages? | **No.** Android stays a speed bump plus an alert (FR-7b); no screen text is read (FR-59). If the answer is yes, counsel reviews it first (LQ-10). | Non-blocking for E1. Blocks only a guard in OK-511 (E5). |

## 11. Change log

- **v1.4.2 (2026-11-02): the recheck's conditions** ([01-prd-v1.4-recheck.md](01-prd-v1.4-recheck.md), pass with conditions; RC14-1 – RC14-10). **RC14-1:** FR-79 now keeps the signed rules with `removal_protection: 'off'` on consent revoked or rejected (ADR-0004 amended); FR-7 gains release row (e), a signed `removal_protection: 'off'` (the parent's toggle, or consent), which lifts protection while the rules keep enforcing; the toggle back to `on` is refused while consent is revoked. **RC14-2:** step-up on `PUT …/removal-protection`, audited, with a co-parent notice (FR-87). **RC14-3:** the child's line comes from the effective protection state (signed `removal_protection` plus the heartbeat's `protection {state, reason}`); "only a parent" only when the state is on (FR-2, FR-7). **RC14-4:** iOS never calls `revokeAuthorization` on a lapse; it shows "Ask a parent in Family Sharing to approve removing Openkin" (FR-7, FR-7b, RK-20). **RC14-5:** the lapse and `protection_until` run on trusted time (FR-7). **RC14-6:** the standard-account computer line names the admin escape (FR-7, journey E1). **RC14-7:** a code-unlocked removal calls `removal-started {via:'code', counter}` (FR-87). **RC14-8:** the macOS profile's removability is to verify in the lab; setup explains the "managed" notice (FR-7b). **RC14-9:** `REMOVAL_PROTECTION_DEFAULT` (off until LQ-10 clears) (FR-87, LQ-10, §7.3). **RC14-10:** this status line. Stories: OK-163 is split into OK-163a (Batch 2) and OK-163b (Batch 2b).
- **v1.4.1 (2026-11-02): after the v1.4 gate review** ([01-prd-v1.4-review.md](01-prd-v1.4-review.md), verdict Fail: 3 Critical, 14 Major, 8 Minor), applying the lead's decisions in [01-prd-v1.4-resolutions.md](01-prd-v1.4-resolutions.md). **Release (V14-1, V14-2, V14-12):** protection lifts only on a signed `ended`, a new signed `released` (misuse suspension only), a lapse at `not_after` + 7 days (at most 15 days without the server), or `protection_until` (the 18th-birthday month) on the device; a bare 401 and incident containment never release; consent revoked or rejected keeps the rules (a chargeback doesn't free a child) but sets `removal_protection: 'off'`, so nobody is trapped (FR-79, ADR-0004); an approved removal ends the device through `removal-started` (FR-87, FR-38). **Desktop escape (V14-3):** an OS admin can always uninstall with the admin password alone, reported as case (d). **FR-7 narrowed (V14-4):** SG on visibility and release; the child's protection line depends on the device's state; FR-1 and FR-2 carry it. **FR-7b restated (V14-5 – V14-9):** Android is a speed bump plus an alert (no text reading, no Device Owner, residual paths listed); Windows browser policy in the child's hive with Guest mode and new profiles off, store-hosted extensions only; macOS profile user-scoped to the child; Safari stays under FR-81; no ACL claim; iOS `revokeAuthorization` on release and no parent code. **FR-87 hardened (V14-10, V14-25):** current step only, monotonic lockout, step-up, secret only in the SYSTEM/root store or Keystore, one-window scope, anti-replay, idempotent code view with audit and a co-parent notice. **Gates (V14-17):** LQ-10 (counsel and PIA) gates the E2 and E5 protection builds; Q-19 added. **Other:** FR-28 and FR-34 exempt `removal` requests (V14-23); FR-38 acceptance adds case (d) (V14-22); FR-16b, FR-59, FR-71 notes; NFR-21 bottom primary actions and the 1024 px sidebar (V14-16); NFR-22 Android Material and Windows Fluent controls, self-hosted Inter, email templates in OK-162 (V14-14, V14-18, V14-19); RK-19, RK-20; journey E1; this status line (V14-24).
- **v1.4 (2026-11-02): owner decisions.** (1) **Removal protection:** a child can't remove or disable Openkin without a parent. FR-7 is rewritten from "an alert, not a trap" to "protected, never hidden" (still SG: visible, and released at once on `ended`, revocation or suspension); new FR-7b (per-platform mechanisms) and FR-87 (parent approval for 10 minutes, or a one-time parent code); FR-38 gains case (d), a blocked attempt; FR-71 notes Apple's approval gate; journey E1 steps 2 and 4–5; the non-goal "making uninstall difficult" becomes "hiding, or protection the child can't see or ask about"; RK-19 (Play policy) and RK-20 (abuse against adults). (2) **Design system:** NFR-22 adopts Apple's Human Interface Guidelines (`docs/design/design-system.md`, ADR-0017); cream backgrounds and Figtree are retired; the canvas is restyled and gains Protection, Allow removal and Can't remove. Reviewed in `01-prd-v1.4-review.md`.
- **v1.3.1 (2026-11-02):** patches requested by the Phase 3 reviews and the architecture recheck. FR-1 and P1 step 4: device notices name the account holders **by name only** (stories review S1-5; architecture §5.3). FR-4 and E14: "birth year or jurisdiction" (RC-11), and a downgrade applies 7 days after the notice reached a teen device, acknowledged or not — an **assumption pending the owner, new Q-18** (N-5). FR-9: the gate is "before the first real family", as in §7.3 (N-4). FR-14 and FR-20 acceptance hints: signed `ended`, ack, then 401, or 401 after 7 days (RC-4). FR-18 and E13: link codes expire after **5 min** (RC-3; architecture R2-8). FR-39: the no-child-data rule covers every email to a family account, the deletion certificate included (stories review S1-1). No scope change.
- **v1.3 (2026-11-02):** changes requested by the architecture reviews (`02-arch-review1.md`, `02-arch-review2.md`, `02-arch-counsel.md`; architecture v1.1 §15 and Appendix A). FR-13 uses ISO 3166 jurisdiction codes (REC-5). FR-26 names its sources: gambling comes from Openkin's signed list, not the resolver (R1-13). FR-57 heartbeat is ≤ 60 s plus on any state change (R1-11); NFR-12 targets unchanged. NFR-1 reworded to content, input counts and URLs, with Track capture columns dropped before the beta (R1-15). FR-65 and journey T3 say "the parent's last shared position" (R1-17). FR-81: a teen's alert does not name the browser (R1-25). FR-39 adds "family name" and its guard moves into E1 (R1-1). The E1 column and §9.2 correct the "built" status of FR-2, FR-14, FR-18 and FR-29 and set the thin-first E1 order (R1-10, REC-3).
- **v1.2 (2026-11-02):** resolves the v1.1 recheck (`01-prd-recheck.md`). N-1: teen per-app limit alerts name the category only. N-2: SOS location is paid only. N-3: push tokens are named in NFR-4 as device identifiers. N-4 (FR-9 gate wording vs §7.3) and N-5 (a teen who never acknowledges a downgrade) are carried into Phase 3 as explicit stories with acceptance criteria; they are not silent.

| Version | Date | Change |
|---|---|---|
| v1.4.2 | 2026-11-02 | The recheck's conditions (`01-prd-v1.4-recheck.md`, RC14-1 – RC14-10): FR-79 keeps the rules with protection off; FR-7 release row (e) and trusted time; step-up on the protection toggle (FR-87); the effective-state child line (FR-2, FR-7) and the admin escape on standard computer accounts; no iOS `revokeAuthorization` on a lapse (FR-7b, RK-20); `removal-started` for a code removal; the macOS profile to verify in the lab; `REMOVAL_PROTECTION_DEFAULT`; status line. |
| v1.4.1 | 2026-11-02 | After the v1.4 gate review (Fail; V14-1 – V14-25, decisions in `01-prd-v1.4-resolutions.md`): FR-7 narrowed to visibility and release (signed `ended`/`released`, lapse, `protection_until`; never a bare 401); FR-7b restated per platform (admin escape on desktop, Android speed bump plus alert, no Device Owner, browser-policy scoping, iOS `revokeAuthorization`); FR-87 hardened and `removal-started`; FR-1, FR-2, FR-16b, FR-28, FR-34, FR-38, FR-59, FR-71, FR-79; NFR-21, NFR-22; RK-19, RK-20; Q-19; LQ-10 and the E2/E5 build gate; journey E1. |
| v1.4 | 2026-11-02 | Owner decisions: removal protection (FR-7 rewritten, FR-7b, FR-87, FR-38 (d), FR-71, E1, non-goal, RK-19, RK-20); Apple HIG design system (NFR-22, ADR-0017). |
| v1.3.1 | 2026-11-02 | After the Phase 3 reviews: FR-1/P1 names only; FR-4/E14 jurisdiction wording and the Q-18 assumption; FR-9 gate = before the first real family; FR-14/FR-20 signed `ended` then 401; FR-18/E13 link code 5 min; FR-39 covers every family email; Q-18 added. |
| v1.3 | 2026-11-02 | After the architecture reviews: FR-13 ISO jurisdictions; FR-26 gambling source; FR-57 heartbeat ≤ 60 s plus on change; NFR-1 reworded; FR-65/T3 last shared position; FR-81 teen alert wording; FR-39 family name and E1 guard; FR-2/FR-14/FR-18/FR-29 E1 status corrected; E1 thin-first order. |
| v1 | 2026-11-02 | First draft from the brief, plan §3/§5/§6/§9, recon, brand, the design canvas (18 boards) and the existing phase-1 code. |
| v1.1 | 2026-11-02 | Revised after Review 1 (3 Critical, 19 Major, 8 Minor), Review 2 (3 Critical, 10 Major, 7 Minor) and Counsel (REC-1–REC-12). **Teens see category totals only on every surface** (Today, a child's day, Activity, alerts, the weekly summary, the iOS parent view), and teen blocked attempts are a count only. **Consent:** the guardian tick box is an abuse safeguard; a new FR-79 requires FTC-recognised VPC (a Stripe card payment, with a signed-form fallback) before any child device can connect. **Law 25** obligations (privacy officer, PIA, s.8.1, s.17, incident register) are requirements now. **NFR-4** names every processor (§7.2): CIRA Canadian Shield for DNS, Amazon SES in ca-central-1 for email, data-only push, Stripe for parent billing; emails and push carry no child data. **Safeguards added:** protected crisis and health resources (FR-77), device enrollment attestation and one device, one family (FR-78), named notices on desktop (FR-1). **Scope:** R1 becomes a paid "founding families" beta; R1 Musts fall from 84% to 57% (excluding safeguards); epic 1 is cut to the brief's seven screens (25 FRs); new epics E2 and E3. **Legal questions** become LQ-1–LQ-9, designed for both outcomes and used as beta and GA gates. New FRs for honest desktop enforcement (FR-81, FR-82), lapse and refunds (FR-80), a child pulse (FR-83) and Later items (FR-84–FR-86). New error journeys E9–E16. Metrics, dependencies, stakeholders, beta plan and discovery added. Q-5, Q-13, RK-6 and RK-7 closed; Q-14–Q-17 added. |

---

## Appendix A — Review resolution

Every finding from [01-prd-review1.md](01-prd-review1.md), [01-prd-review2.md](01-prd-review2.md) and [01-prd-counsel.md](01-prd-counsel.md). "Fixed" means the PRD now states it; "Deferred" gives the reason.

### Review 1 — product and technical consistency

| ID | Sev | Resolution |
|---|---|---|
| R1-1 | Critical | **Fixed.** Teen variants on Today (FR-31) and a child's day (FR-32); FR-5 makes every surface tier-aware with a DOM test on every E1 page; FR-37 teen limit alerts name the rule only; FR-41 teen sections are categories only; FR-72 iOS parent view is per-app for under-13s only; §5.9 gains a "Surfaces" column; NFR-2 extended. |
| R1-2 | Critical | **Fixed.** FR-10 records the attestation only and says it is not consent; new FR-79 specifies FTC-recognised VPC (Stripe card payment; signed-form fallback; text plus if counsel confirms) and gates link approval and every device endpoint (403 `consent_required`); NFR-17 rewritten; LQ-1 is a beta gate. |
| R1-3 | Critical | **Fixed.** NFR-4 rewritten; §7.2 lists every processor with what it receives and its region (CIRA Canadian Shield in Canada for DNS, SES in ca-central-1, Stripe, push services, map tiles for R2); emails (FR-39) and push (FR-29, FR-40, FR-62) carry no child data; s.17 assessments in NFR-18(f); LQ-6 covers the DNS flow with a self-hosted fallback. |
| R1-4 | Major | **Fixed.** FR-45 defines one DTO set per surface with device endpoints and a parity test per surface. |
| R1-5 | Major | **Fixed.** FR-44, P4 and T1 use the board's wording ("not the apps, sites or videos"); Q-13 and RK-6 closed; the `apps` sample field must not be bound. |
| R1-6 | Major | **Fixed.** FR-16(b) deletes under-13 detail at the switch for both sides; FR-5 and FR-42 evaluate the tier at ingestion time whatever the event date; NFR-2 tolerates only the job's lag. |
| R1-7 | Major | **Fixed.** FR-4 downgrade protection (teen acknowledgement, 7-day delay, audit) and journey E14. |
| R1-8 | Major | **Fixed (owner confirmation asked).** Android site rows are "visited, no minutes" (§5.9, FR-46, FR-60); Q-15. |
| R1-9 | Major | **Fixed.** FR-46 copy covers iPhone app times; FR-72 requires child parity on iOS; §5.9 footnote. |
| R1-10 | Major | **Fixed and deferred.** FR-59 limits accessibility to foreground detection and the block screen; FR-63 is Won't until LQ-2 and a Play pre-review clear it, with the bounded scope written down. |
| R1-11 | Major | **Fixed.** FR-6 and FR-42: no `url` field anywhere; `domain` only; anything else → 400. |
| R1-12 | Major | **Fixed.** FR-49 is configuration-driven with only the location gate fixed; R1 has one founding plan (Q-17), so P1 no longer conflicts with a Free tier. |
| R1-13 | Major | **Fixed.** Journeys E9 (consent), E10 (payment failure, lapse, downgrade, refund; FR-80), E11 (password reset, MFA), E12 (invites), E13 (link timeout). |
| R1-14 | Major | **Fixed.** One device, one child (FR-18, E15) and one device, one family (FR-78, E16); per-OS-user binding is FR-84 Later. |
| R1-15 | Major | **Fixed.** Child timezone (FR-13); the budget day is 00:00–24:00 in the child's timezone (FR-13, FR-22, E4). |
| R1-16 | Major | **Fixed.** FR-22 and FR-56: each offline device enforces the remaining budget as of its last sync; overspend reconciled and shown; iOS per device. |
| R1-17 | Major | **Fixed.** FR-38 separates silence, reported removal or revocation, and mobile uninstall; false-alert target in G-3, NFR-12 and §8. |
| R1-18 | Major | **Fixed (owner confirmation asked).** FR-23 default: calls and default phone/SMS apps always work, other messaging apps follow the rules; board copy aligned (NFR-22); Q-16. |
| R1-19 | Major | **Fixed.** Second parent attests on acceptance and the children are told (FR-3, FR-11, E12); Québec teen acknowledgement at 14 (FR-16 (c), LQ-4). |
| R1-20 | Major | **Fixed.** NFR-26 incident register and notification; NFR-3 retention for audit log, "who looked", notes, consent records and backups (35 days). |
| R1-21 | Major | **Fixed.** Privacy-by-default list (NFR-18e), battery test profile (NFR-20), thumb zone in px (NFR-21), per-board design checklist (NFR-22), clock-skew cap (FR-42). |
| R1-22 | Major | **Fixed.** Child language (FR-13); parity is on structured rule facts rendered in each reader's language (FR-2, FR-30, NFR-16). |
| R1-23 | Minor | **Fixed.** 15, 30 or 60 min in FR-34 and FR-36, matching `AskMore`. |
| R1-24 | Minor | **Fixed.** Boards cited from `docs/design/screens/`; Q-5 and RK-7 closed. |
| R1-25 | Minor | **Fixed.** FR-47 is Must. |
| R1-26 | Minor | **Fixed.** §5.9 rows for teens' own requests, teen limit alerts and teen blocked-attempt mapping. |
| R1-27 | Minor | **Fixed.** Navigation and the pre-R2 Places state in NFR-21. |
| R1-28 | Minor | **Fixed.** Online = a heartbeat within 10 min (FR-17). |
| R1-29 | Minor | **Fixed.** "Talk about it" keeps the request open; expiry at local midnight or 30 min after creation, whichever is later (FR-36). |
| R1-30 | Minor | **Fixed.** G-1 says median; lock-screen Sign out specified in §4. |

### Review 2 — business value and feasibility

| ID | Sev | Resolution |
|---|---|---|
| R2-1 | Critical | **Fixed.** Safeguards separated as SG; R1 re-tiered by splitting and demoting (FR-24, FR-27, FR-28, FR-33, FR-49, FR-12 to Should; FR-16b, FR-17b, FR-23b, FR-26b, FR-31b, FR-32b, FR-35b, FR-37b, FR-43b, FR-51b, FR-54b, FR-55b split out); Must share 57% excluding safeguards (64% including); value hypothesis in §1.1 and §9.1; Phase 3 re-checks by points. |
| R2-2 | Critical | **Fixed.** E1 limited to the seven screens: 25 FRs listed in §9.2; FR-38/FR-57 in E2; FR-10, FR-11, FR-12, FR-15, FR-16, FR-39, FR-40, FR-41, FR-49 out of E1; thin E2E check against the existing agent (FR-21); G-6 rewritten as a market goal with no "2 months" claim. |
| R2-3 | Critical | **Fixed (re-framed).** A counsel due date before architecture is impossible, so §7.3 lists LQ-1–LQ-9 with both outcomes and what the architecture must support; the answers are beta and GA gates; counsel engaged by 2026-11-16; privacy officer and PIA are requirements now (NFR-18a, b); YouTube titles behind a per-region flag (FR-43b). |
| R2-4 | Major | **Fixed.** §1.1 segment, value hypothesis and competitive frame (Microsoft Family Safety, Apple Screen Time); R1 is a paid beta; paid GA moves to R2. Adding Family Safety to `recon.md` §5 is left to the recon owner (outside the PRD). |
| R2-5 | Major | **Fixed.** FR-81 (unsupported browsers and private windows blocked, missing extension alerted); system-wide DNS as a dated R1.x item set in Phase 3. |
| R2-6 | Major | **Fixed.** §8 rebuilt: R1-measurable metrics with goal, window and owner; G-4 store rating from R2 only; G-6 defined; retention and refunds added. |
| R2-7 | Major | **Fixed.** §7.1 adds code signing, D-U-N-S, extension stores and Safari, with owners and dates; Safari is Could (FR-55c). |
| R2-8 | Major | **Fixed.** FR-50 in E3 (hosted Checkout and Portal, Stripe Tax, QST); FR-49 configuration-driven; FR-80 downgrade, lapse and refund; billing and tax in §7.1. |
| R2-9 | Major | **Fixed.** Staffing milestones in §7.4 (Android decision by 2026-12-14, or 2026-11-23 with Q-14); E2 lead named before E2. |
| R2-10 | Major | **Fixed.** FR-51 operator-assisted is Must; self-serve is FR-51b Should. |
| R2-11 | Major | **Fixed.** FR-35 `unblock_site` is Must; FR-35b Should. |
| R2-12 | Major | **Fixed.** Stakeholder table §7.4 (privacy officer, counsel, support targets, T&S advisor, designer); Play Families policy and verification in NFR-19 and §7.1; FR-9 triage ≤ 1 business day. |
| R2-13 | Major | **Fixed.** §9.3 beta (25–30 families, half in Québec), discovery and exit criteria. |
| R2-14 | Minor | **Fixed.** YouTube titles are FR-43b Should behind the per-region flag; sites and social stay Must. |
| R2-15 | Minor | **Fixed.** FR-16 (teen switch) Must; FR-16b (age 18) Should with a runbook fallback. |
| R2-16 | Minor | **Fixed.** FR-47 Must. |
| R2-17 | Minor | **Fixed.** FR-40 (now Could) includes the iOS home-screen UAT case and an Add to Home Screen prompt; email stays the default. |
| R2-18 | Minor | **Fixed.** G-1 split into "app connected" and "filtering active"; baseline from a timed test before E1 ends (§8, D-8). |
| R2-19 | Minor | **Fixed.** FR-41 is Should in R1, Must at paid GA, and not sold as a plan feature until it ships. |
| R2-20 | Minor | **Fixed.** RK-12 brand bleed. |

### Counsel recommendations

| ID | Disposition requested | Resolution |
|---|---|---|
| REC-1 | Incorporate | **Incorporated.** R1 is a paid "founding families" beta with no full-price billing until a phone ships (§1.1, Conventions, §9.1); competitive frame with Family Safety and Screen Time (§1.1); D-1 and D-2 before billing stories (§9.2 E3). **Android pull-forward and an iOS prototype now are recorded as owner decision Q-14**, because they need native staffing the team does not have; default: Android follows E2. |
| REC-2 | Incorporate | **Incorporated.** FR-10 rewritten; FR-79 VPC per method with no child device before consent; NFR-17 (published retention policy, security programme, direct notice); NFR-18 (s.8.1, s.17, teen acknowledgement); Q-11 now gates the first real family (§7.3). |
| REC-3 | Incorporate | **Incorporated.** FR-1 desktop first-run, sign-in and weekly notices naming the account holders; FR-2 names the adults; FR-78 enrollment attestation and one device, one family; FR-9 reachable without an account and a beta gate; FR-65 latest position only, with each view shown to the child (FR-47). |
| REC-4 | Incorporate | **Incorporated.** FR-77 protected resources (never blocked, never counted, never in reports, the child is told); teen blocked attempts shown as a total count only, no category (FR-44, §5.9). |
| REC-5 | Incorporate | **Incorporated.** FR-82 (standard-account check, setup guide, qualified summary line); FR-81 (unsupported browsers blocked or alerted); FR-30 enforcement lines name their coverage; D-5 is the E2 exit criterion. |
| REC-6 | Consider | **Accepted.** Written s.184 opinion is LQ-2; FR-63 is Won't until LQ-2 and a Play pre-review clear; titles are desktop-only meanwhile. |
| REC-7 | Consider | **Accepted.** FR-7 restated per platform, with Apple's deletion gate disclosed on iOS. |
| REC-8 | Consider | **Accepted.** G-4 for R1 is the child pulse (FR-83) plus unexplained device loss; store ratings from R2. |
| REC-9 | Consider | **Accepted.** Price test ($49 / $69 / $5.99 per month, founding price) in §9.3; conversion target lowered to 3–5%; Free-tier contents left to the test (FR-49, Q-17). |
| REC-10 | Consider | **Partly accepted.** Attestation widened to "person with parental authority" (FR-3, FR-10); two households per child **deferred** to FR-86 (Later) and stated as unsupported in R1, because D-7 has not yet shown the demand and the abuse model for it needs design. |
| REC-11 | Consider | **Deferred** to FR-85 (Later): it builds on location (R2) and needs D-6 first. |
| REC-12 | Consider | **Partly accepted.** The beta is Canada first (US after LQ-1, §9.3). B2B2C channels **deferred** to "Explore, outside this PRD" (§9.6): they don't change R1 requirements. |
| Counsel §3 (D-1–D-10) | — | **Incorporated** as the discovery plan with timing (§9.3). |
| Counsel alternatives 3, 5, 6 | — | **Not adopted for R1.** "Family agreement first" and B2B2C are listed to explore (§9.6); the interim iOS DNS profile is not adopted, because counsel rates it weak and it needs an Apple guideline check. |
