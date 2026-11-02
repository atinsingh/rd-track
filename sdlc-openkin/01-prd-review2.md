# 01 — PRD Review 2: business value and feasibility

**Reviews:** [01-prd.md](01-prd.md) v1 · **Against:** [brief.md](brief.md) · **Date:** 2026-11-02
**Checklist:** `references/review-checklists.md`, "PRD review 2" (MoSCoW and the smallest valuable slice; measurable metrics tied to goals; scope realistic for the team and timeline; stakeholders and dependencies).
**Inputs:** `docs/research/recon.md` (R§n), `docs/plan.md` §6–§9, `docs/origin.md`, `00-brief-summary.md` §11.
**Scope of this review:** value, prioritisation, feasibility, metrics and dependencies. Consistency, testability and NFR wording belong to Review 1 and are not repeated here.

## Summary

The PRD is thorough, and its safeguards are strong. The safeguards are also its best commercial asset. Its prioritisation is weak:
- **48 of 57 R1 requirements are Must (84%).** At that level MoSCoW stops telling the team what to drop.
- **Epic 1 has grown well beyond the seven screens in the brief.**
- **Legal decisions that shape the data model are not due until "before GA".**
- **The R1 value proposition is not tested.** R1 is a paid, computers-only product, and free first-party tools already cover it.

Several metrics can't be measured in R1. The R1 dependencies (code signing, browser-extension stores, Stripe tax) are missing from §7.

| Severity | Count |
|---|---|
| Critical | 3 |
| Major | 10 |
| Minor | 7 |

## Findings

| ID | Severity | Location | Finding | Recommended fix |
|---|---|---|---|---|
| R2-1 | **Critical** | §9 R1 Must list; §5 Pri column | **MoSCoW is inflated, so the MVP is not the smallest valuable slice.** R1 has 48 Musts and 9 Shoulds (84% Must; DSDM guidance is ≤ 60% of effort). Low-frequency or nice-to-have items are Must: the age-18 profile end (FR-16 c/d), the one-day bonus (FR-33, which duplicates answering a request), YouTube titles (part of FR-43), full entitlements (FR-49), every alert kind in FR-37 (including kinds no R1 client can produce, such as permission revoked and place alerts), and the four-browser extension (FR-55). With everything Must, the stories phase cannot order the work and nothing can slip. | Re-tier R1 to ≤ 60% Must, using the MoSCoW table below. Keep §5.1 safeguards as non-negotiable but separate from MoSCoW. State the R1 value hypothesis in one line: "a parent can set a budget, routines and web rules on a child's computer, which the child can see and which hold." Every Must should trace to that hypothesis or to a legal safeguard. |
| R2-2 | **Critical** | §9 "Epic 1"; G-6; brief "Scope of this run" | **Epic 1 is larger than the brief and the plan, and G-6 is not achievable as written.** The brief defines E1 as seven screens plus the API they need. The PRD puts 43 FRs fully in E1 and 7 more as API only. Beyond the screens, that adds second-parent invites (FR-11), per-channel notification preferences (FR-12), the age-transition jobs (FR-16), the tamper worker (FR-38), email notifications (FR-39), web push (FR-40), the weekly digest (FR-41), "Who looked" (FR-47) and full plan entitlements (FR-49). Plan §6 sized phase 1 at 4–5 weeks for 2–3 engineers, and much of it is already built (`origin.md`). The PRD's E1 adds ingestion, activity, requests, alerts and workers on top. E1 plus epic 2 (3–4 weeks) will not fit G-6's "about 2 months". A horizontal epic against seeded data also gives no user value until epic 2 ships, and it leaves RK-8 (contract drift) open. | Limit E1 to the brief's seven screens and the reads and writes behind them: FR-13, FR-15, FR-17, FR-19, FR-21–FR-33, FR-36, FR-37 (seeded kinds), FR-42–FR-46, FR-48, plus the safeguards they touch (FR-2–FR-6). Move FR-38 and FR-57 together into epic 2, where heartbeats exist. Move FR-40, FR-41, FR-11 and FR-16 c/d to a later epic. Add one thin end-to-end check to E1: a rule save reaches the **existing** Rust agent through the existing signed delivery (`origin.md`). Then E1 proves FR-29 against a real client. Restate G-6 with a date and the scope it covers, or drop the "2 months" claim. |
| R2-3 | **Critical** | FR-10; RK-5; Q-11; NFR-17/18; §7 Legal | **The legal decisions that shape the product are due too late ("before R1 GA").** Three of them change architecture and stories, not only launch paperwork: (a) **The COPPA verifiable-parental-consent method.** FR-10 calls a checkbox the VPC step. A checkbox is not a method listed in the FTC rule. "Email plus" may be available because no data is disclosed, and a card check would tie signup to Stripe, which the Free tier doesn't touch. Either way the signup flow and the Free tier change. (b) **Whether s.184 or Law 25 requires extra notice for site names and YouTube titles of under-13s.** This could reshape FR-5, FR-43 and the ingestion schema. (c) **Law 25 requires a named privacy officer and a PIA before launch** (NFR-18), and the PRD names no one. Plan §6 phase 0 has counsel starting **now**. | Move RK-5 and Q-11 to a dated gate **before Phase 2 (architecture)**: engage counsel by a named date, with the owner as accountable. Until counsel answers, design FR-10 with a pluggable VPC step (default: email plus with a delayed confirmation, and a card check as an alternative). Keep YouTube-title ingestion behind a per-region server flag. Add the privacy officer as a named stakeholder in §7, and the PIA as a dependency with a due date. |
| R2-4 | Major | §1; G-6; §9 R1; plan §7 | **The R1 value proposition and target segment are not defined.** R1 is computers only, yet the main persona's children use an iPhone and an Android tablet, and her pain (R§4 #3) is about phones. Free first-party tools already cover R1 platforms: Apple Screen Time on macOS, and **Microsoft Family Safety on Windows, which recon §5 leaves out of its competitor list**. Free (1 child, 1 computer, budget and routines) gives away most of R1's value to one-child families. Nothing says who pays $49 for R1, or why. | Name the R1 segment (for example, families with children aged 8–12 who mainly use a shared or school laptop and want rules on Windows *and* Mac with transparency). Add Microsoft Family Safety to recon §5 and position against both free tools: cross-platform, a transparency screen the child can see, one place for two parents. Decide whether R1 is a **paid launch** or a **free beta with design-partner families**, and move paid launch to R2, when phones are covered. Record the decision in §9. |
| R2-5 | Major | FR-55; FR-26; G-2; R§4 #1 and #5 | **Computer web filtering is easy to bypass, which undermines the reliability claim.** Filtering happens only in the browser extension. A child can install another browser, use a portable browser, use private mode where the extension is off, or remove the extension. FR-55 only *reports* that the extension is missing. Bypass is Qustodio's top complaint (R§4 #1), and reliability is our positioning (plan §1). | Add a Must for R1: on a profile with web rules, browsers that don't have the extension, and private windows where the extension isn't allowed, are blocked as apps. When the extension is missing, the child sees a message and the parent gets an alert (through FR-38). Record system-wide DNS (macOS NE filter, Windows WFP or DNS) as a dated R1.x item, not just "later". |
| R2-6 | Major | §8 Success metrics; §2 G-4, G-6 | **Several metrics can't be measured in R1, or aren't tied to a goal.** (a) G-4 and the "bypass share of 1–2★ reviews" rely on **store ratings**, but the R1 child app is a direct-download desktop app with no store listing. (b) G-6 ("sellable R1") has no metric. (c) The weekly-active metric has a mixed denominator ("parents … / paying families"). (d) "Requests answered within 10 min" isn't tied to any goal. (e) There's no retention or renewal metric, which matters with annual billing. (f) There's no server-side measure of bypass, the product's main promise. | Add R1 metrics the server can compute: unexplained device-loss rate (devices that went silent or were removed without a parent action, per 100 active devices per week); extension-missing hours per device; 30-day parent retention; refunds and cancellations within 30 days. Give each metric a goal ID, a measurement window (for example, 90 days after GA) and an owner. Make G-4 apply per store from R2. Define G-6 as "N paying families or N beta families retained at 30 days by <date>". |
| R2-7 | Major | §7 Constraints and dependencies; plan §6 phase 2 gate | **R1 dependencies are missing from §7.** Each of these can block R1 GA: (a) **Code-signing**: an Authenticode or EV certificate for Windows, and an Apple Developer ID plus notarization for macOS. That needs the Apple organization account and a D-U-N-S number, which is the plan's phase 2 gate "G10". (b) **Browser-extension store reviews**: Chrome Web Store, Edge Add-ons and Firefox AMO, each with its own review time and policy on extensions that monitor browsing. (c) **Safari Web Extensions must ship inside a macOS app built with Xcode**, which brings in Swift tooling the team doesn't have (Q-9). | Add each one to §7 with an owner and a due date. Start D-U-N-S and the Apple organization account in phase 0, since they also serve RK-1. Make Safari a Could in R1 (see the MoSCoW table), or confirm who will build the Xcode wrapper. Submit the extensions to the stores at the start of epic 2. |
| R2-8 | Major | FR-49; FR-50; Q-4; §7 Third parties | **The Stripe and billing dependency is underspecified.** FR-50 is an R1 Must, but no epic owns it ("out of E1"). Pricing is still "to test" (plan §7, Q-4), yet FR-49 hard-codes the tier contents. Missing pieces: sales tax (GST/HST and **QST** for Québec, and US states), Stripe Tax and registrations; monthly versus annual-only billing (Bark sells monthly); the refund policy (Qustodio offers 30 days); and **what happens on a downgrade or lapse** (a family with 3 children on Family whose plan ends). | Assign FR-50 to a named epic. Use Stripe-hosted Checkout and the Customer Portal (the portal already meets "cancel in ≤ 3 clicks"). Make entitlements data-driven so pricing tests don't need code changes. Add FRs for downgrade and lapse (which children and devices stay active, and what the child sees) and for the refund window. Add Stripe Tax and the tax registrations to §7 with an owner. |
| R2-9 | Major | RK-10; Q-9; R2 and R3 scope; plan §6 | **Team realism for R2 and R3 isn't planned.** Android (8–10 weeks) and iOS (8–10 weeks after approval) assume native engineers who aren't hired. RK-10's mitigation is only "Owner, before R2", with no hiring or contracting lead time, and the Android lead in RK-2 is "TBD". RK-2 asks for Play disclosures and videos "before the R2 build starts", so they need someone before then. It's also not stated who builds epic 2 (Rust/Tauri). | Add a staffing milestone: the hire-or-contract decision for Android by a date that gives at least 6 weeks before R2 starts, and for iOS once the Apple entitlement is approved. Name the epic-2 owner. Express R2 and R3 start dates relative to those milestones instead of implying a continuous schedule. |
| R2-10 | Major | FR-51 (Should) vs NFR-17, NFR-18 | **The data-rights priority conflicts with the law.** FR-51 (export and deletion) is an R1 Should. COPPA (parent review and deletion) and Law 25 (access, portability and deletion within 30 days) make these Must at launch. | Make FR-51 an R1 Must, at the minimum level: an operator-assisted export and deletion handled through `/platform` within 30 days, reusing the Track modules. The self-serve export UI and the teen download can stay Should. |
| R2-11 | Major | FR-35 (Should); RK-4; R§4 #6 | **"Ask to unblock" is a Should, but RK-4's mitigation depends on it.** DNS-only categories will over-block, and over-blocking is complaint #6 ("Wikipedia, Google Docs, school resources"). Without one-tap unblock, R1 repeats Qustodio's failure. | Make `unblock_site` (block page → request → Allow) an R1 Must on desktop. The teen `rule_change` and `unblock_app` can stay Should. |
| R2-12 | Major | §3 personas; §7; §10 owners | **Stakeholders are not fully mapped.** Most risks have "Owner" as their owner, and there's no responsibility matrix (who is responsible, accountable, consulted, informed). Missing: a named privacy officer (Law 25); counsel as a stakeholder with a scope (COPPA, Law 25, s.184, trademark, terms); support staffing and a response time (support is complaint #8 and FR-9 depends on it); the Google Play **Families policy** (a child-directed app, marked [UNVERIFIED] in R§6.3) and Play organization verification (plan phase 0); and the designer who owns the canvas (RK-7). | Add a stakeholder table: role, named person or "to hire", what they decide, and the date. Add the Play Families policy and Play developer verification to §7 and NFR-19. Give FR-9 a support response target (for example, abuse reports triaged within 1 business day). |
| R2-13 | Major | §3; §8; plan §7 ("to test") | **There's no plan to validate the product.** The personas are hypothetical, prices are "to test, not decided", and the PRD has no beta phase, no design-partner cohort and no criteria for leaving R1. Counsel (step 4) may cover discovery, but the PRD should say what must be true before charging money. | Add an R1 beta with about 20–30 design-partner families, half of them in Québec (for the FR flows and the age-14 rule). Set exit criteria before paid GA: G-1 met for ≥ 70% of them; unexplained device loss below a target; no Critical privacy defect; one price test (for example, $49 against $39 for computers only). |
| R2-14 | Minor | FR-43 (YouTube tab, Must) | YouTube titles depend on reading YouTube's page structure in the extension, which breaks easily, and the legal question in Q-11 is still open. A slipping YouTube integration shouldn't block R1. | Keep sites and social time as Must. Make YouTube titles Should in R1, behind the per-region flag from R2-3. |
| R2-15 | Minor | FR-16 (c), (d) | Ending a profile at 18 is rare in the first months but carries the full Must cost (a job, notices and an export). The teen switch (a and b) is core to the safeguards. | Keep FR-16 (a) and (b) as Must. Make (c) and (d) Should, with an operator runbook as the fallback in R1. |
| R2-16 | Minor | FR-47 (Should) | "Who looked" is the most visible proof of the transparency promise ("audited views", R§6.1; plan §1). It's also cheap, because the audit module exists. Making it Should weakens the differentiator. | Make FR-47 an R1 Must, on the child's computer screen and the parent's child settings. |
| R2-17 | Minor | FR-40; A-11; persona Ana | Parents are "mostly on a phone", and Ana uses an iPhone. iOS web push works only for a PWA added to the home screen (iOS 16.4 and later), and FR-40's acceptance covers Chrome on Android only. | Keep email as the default channel, as FR-39 does. Add an iOS Safari home-screen UAT case, and an "Add to Home Screen" prompt in onboarding step 3. |
| R2-18 | Minor | G-1; §8 row 1 | The target "≤ 10 min to the first device" has no baseline. On a computer, setup needs the signed app, OS permissions (macOS Accessibility) and an extension in each browser, so the target is ambitious. | Run a timed setup test with 5 parents before E1 ends, record the result as the baseline, and adjust the target, or split it into "app connected" and "filtering active". |
| R2-19 | Minor | FR-41 (Should) vs FR-49 and plan §7 | The weekly digest is listed as a paid Family feature, but it's a Should. If it slips, the plan sells a feature that doesn't ship. | Either make FR-41 Must for paid GA, or remove it from the tier description until it ships. |
| R2-20 | Minor | §10; plan §8 risk 5 | Plan risk 5 ("brand bleed onto Track") and its mitigation aren't carried into §10. RK-9 only partly covers it. | Add it as an RK, owned jointly by the owner and the engineering lead, citing RK-9's guard test and separate store listings. |

## MoSCoW sanity check (R1)

The table lists only the requirements whose priority should change, or which need a split. Rows not listed are fine as they are.

| FR | PRD | Recommended | Rationale |
|---|---|---|---|
| FR-9 Abuse path | M (no epic) | **M**, give it an epic | A safeguard. Must have an owner and a support target (R2-12). |
| FR-11 Second parent | S | S | Agreed. Not needed for the value hypothesis. Out of E1 (R2-2). |
| FR-12 Notification preferences | M | **M** for language and turning email on or off; **S** for the per-channel, per-type matrix | Most of the cost is in the full matrix. |
| FR-16 Age transitions | M | **M** for (a) and (b); **S** for (c) and (d) | R2-15. |
| FR-25 Always-allowed apps | S | **M** | Homework apps are the main legitimate computer use (Leo, job 4). Without them, the lock blocks schoolwork, which is complaint #6. |
| FR-33 "+15 min today" | M | **S** | It duplicates FR-36 "+15 min" from the parent's side. Nice to have. |
| FR-35 Ask to unblock | S | **M** for `unblock_site` (desktop); **S** for `unblock_app` and `rule_change` | R2-11. |
| FR-37 Alert kinds | M (all kinds) | **M** for request outcomes, limit reached, stopped checking in or back online, clock changed, age notices; **R2** for permission revoked and places | Only build the kinds that R1 clients can produce. |
| FR-38 Tamper worker | M, in E1 | **M**, in **epic 2** | It needs heartbeats (FR-57). In E1 it would only run against seeded data. |
| FR-40 Web push | S | S, after E1 | R2-2 and R2-17. |
| FR-41 Weekly digest | S | **M for paid GA**, or remove it from the tier | R2-19. |
| FR-43 Under-13 activity | M | **M** for websites and social; **S** for YouTube titles | R2-14. |
| FR-46 Coverage notes | M | **M** for "Messages and posts are never shown"; **S** for the iPhone note | No iPhone can connect until R3. The note only appears in seeded data. |
| FR-47 Who looked | S | **M** | R2-16: the differentiator. |
| FR-49 Entitlements | M (full) | **M** for the child count and the location 402, read from config; the rest follows the pricing test | R2-8 and Q-4. |
| FR-50 Stripe | M | **M for paid GA** (hosted Checkout and Portal); **not needed for a free beta** | Depends on the paid-launch-or-beta decision in R2-4. |
| FR-51 Data rights | S | **M** (operator-assisted); **S** for self-serve | R2-10: a legal requirement. |
| FR-55 Browser extension | M (4 browsers) | **M** for Chrome and Edge; **S** for Firefox; **C** for Safari | Safari needs Xcode and Swift (R2-7). Block the browsers that have no extension instead (R2-5). |
| New: other browsers blocked | none | **M** | R2-5: closes the main bypass route. |
| New: downgrade and lapse | none | **M for paid GA** | R2-8. |

**These changes alone do not reach the 60% target.** By item count, Musts go *up*: 48 → about 53 of 59, because four Shoulds are promoted, two new Musts are added and most changes split an FR rather than demote it. The splits do move much of the effort to Should: YouTube titles, the age-18 path, R2 alert kinds, Firefox and Safari, the preference matrix and the full entitlements. Even so, R2-1 still needs whole requirements demoted. Candidates, in order:
- FR-27 Pause (the parent can already set a budget of 0 for the day);
- FR-24 per-app daily limits (keep blocking apps);
- FR-23 custom routines beyond bedtime and school;
- FR-22 per-weekday budgets (weekday and weekend values are enough for R1);
- FR-19's per-permission detail (a mobile concern; R1 needs only online and last seen);
- FR-31's live refresh within 30 s (a reload is acceptable in R1).

Size them in Phase 3, then cut until the Musts are ≤ 60% of the estimated points, safeguards excluded.

## Verdict

**Revise before Phase 2 (architecture). Do not proceed while R2-1, R2-2 and R2-3 are open.**

The product thesis is sound and well supported: transparency is both what the law and the stores require and what sets Openkin apart. The non-goals and safeguards are exemplary. The weak points are commercial and in delivery:
- the MVP is not prioritised (R2-1);
- epic 1 has grown past the brief (R2-2);
- the legal answers that shape the data model are due too late (R2-3).

Each of the three fixes is a re-scoping or a scheduling decision, not new design work.

The 10 Majors should be fixed in v1.1, especially:
- R2-4: the R1 segment, and the paid-launch-or-beta decision;
- R2-5: browser bypass;
- R2-6: metrics that can be measured in R1;
- R2-7: the R1 dependencies.

Counsel (step 4) should pressure-test R2-4 and R2-13 (discovery).
