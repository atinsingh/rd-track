# 01 — PRD Counsel: Openkin

**Role:** senior product and engineering counsel, independent third-party critique.
**Reviewed:** `brief.md`, `01-prd.md` v1, `docs/research/recon.md`, `docs/plan.md`, `00-brief-summary.md` (Q/A lists).
**Date:** 2026-11-02 · **Status:** advisory. Items marked **Incorporate** should change the PRD or be deferred in writing with a rationale (SKILL.md, Phase 1 step 4).

Legal points below are a product reading, not legal advice. Every legal item ends in a question for counsel.

---

## Summary verdict

The safeguards are the strongest part of the PRD. Transparency, the hard negatives, ingestion-time enforcement of the teen tier and "tamper means an alert" are well specified and testable. The weakest part is what surrounds the code:

- **R1 is a computers-only product sold against free first-party tools.** Microsoft Family Safety, Apple Screen Time on Mac, Family Link and Apple Screen Time on iPhone are all free. R1 runs on the device type where children are least unsupervised and least likely to be bypass-motivated.
- **The COPPA consent step is a checkbox.** A guardian attestation is not verifiable parental consent.
- **The minors-only safeguard rests on a birth year the account holder types.** The transparency UI is the real anti-stalkerware defence, and on Windows it is weaker than the PRD assumes.

The plan is sound; the commercial and legal sequencing around it is not yet.

---

## 1. Risks (ranked)

Ranked by likelihood × impact on the business, not by how hard each is to build.

| # | Risk | Area | Likelihood | Impact |
|---|---|---|---|---|
| 1 | R1 has no compelling reason to pay | Product / business | High | High |
| 2 | COPPA consent is not "verifiable" as specified | Legal | High | High |
| 3 | The minors-only and visibility safeguards can be defeated by an adult abuser | Trust and safety | Medium | Severe |
| 4 | Desktop enforcement is bypassable, so the rules summary over-promises | Product / platform | High | High |
| 5 | Apple entitlement delay, plus untested Screen Time token behaviour | Platform | High | High (for iPhone-heavy markets) |
| 6 | Teen harms: sensitive blocked attempts, crisis access, location | Trust and safety | Medium | Severe (per incident) |
| 7 | YouTube titles and Android accessibility scraping near the s.184 / stalkerware line | Legal / platform | Medium | High |
| 8 | Pricing undercuts on a product that does less, in a high-CAC market | Business | High | Medium |
| 9 | Teen switch churn: parents lose detail at 13/14 and leave | Business / product | Medium | Medium |
| 10 | Québec Law 25 obligations beyond the age split | Legal | Medium | Medium |

### R-1. R1 ("family computers") has no compelling reason to pay — Product / business

- **Children's pain is on phones and tablets.** In Canada and the US most teens and many 10–12-year-olds have an iPhone. iOS is R3, gated on Apple with no date. Android is R2, 8–10 weeks after R1, with Play review loops.
- **Free first-party tools already cover R1's platforms.** Microsoft Family Safety is free on Windows and does budgets, app limits, Edge filtering and activity reports. Apple Screen Time is free on Mac for Family Sharing children. **Neither appears in the recon competitor table (R§5) or the PRD.** R1's differentiation (transparency, one app, teen tier) has to beat *free and built in*, not Qustodio.
- **Many children's computers can't take Openkin.** School-issued Chromebooks and iPads are managed by the school board, so parents cannot install an agent. Chromebook is "Later" (FR-75).
- **G-6 ("a sellable R1 in about 2 months") is therefore a delivery goal, not a market goal.** Nothing in the PRD tests that a family will pay $49 for computers only.

### R-2. COPPA verifiable parental consent is not met by an attestation — Legal

- **FR-10 calls signup "the COPPA verifiable-parental-consent step".** A ticked box plus a stored timestamp is not one of the FTC's recognised VPC methods. The recognised methods include a signed form, a credit or debit card *used in a monetary transaction*, a call or video call with trained staff, a government ID check, knowledge-based questions, ID-plus-face match, and the "text plus" method the 2025 amendments added for operators that don't disclose to third parties.
- **The Free tier has no transaction,** so no payment can stand in as consent there.
- **The PRD treats legal sign-off as blocking only public launch (Q-11).** Any beta with real families collects children's personal information (persistent identifiers, app use, later geolocation) from day one. Consent has to work before the first real child device connects.
- **The 2025 amendments (compliance required from 2026-04-22) are only partly captured** in NFR-17: a written information-security programme, a written retention policy *published in the privacy notice*, an expanded direct notice, and separate consent for any third-party disclosure. Email and Stripe sit as service providers; confirm that they qualify.
- **FTC precedent is directly on point:** *Retina-X* (2019) and *SpyFone* (2021). Regulators read parental-monitoring products through a stalkerware lens.
- **Counsel question:** which VPC method for Free and which for paid? Is a parental-control operator's collection from the child's device "directed to children" for the child client only, or for the whole service?

### R-3. Adult abuse: the minors-only gate is self-declared, and visibility is weaker than assumed — Trust and safety

- **The birth year is typed by the account holder.** An abuser creates "child, born 2013" and installs the desktop agent on a partner's laptop. FR-3 checks only that the typed age is under 18.
- **The real defence is the always-visible UI, and on Windows it is weak.** Windows 11 hides most tray icons in the overflow menu by default. macOS menu-bar icons disappear behind the notch or under menu-bar managers. FR-1 / FR-52 ("a tray icon is always present") can be literally true and practically invisible. Desktop is R1, so this is the first surface to ship.
- **The child-facing copy says "your parents".** An adult victim who sees "What your parents can see" may not recognise it as monitoring of *them* by a partner. The copy should name the actual account holders.
- **The abuse path is not live when the product is.** FR-9 is R1 but outside E1, and nothing makes it a launch or beta gate. It must also be reachable from the monitored device without the parent's account.
- **Separated and co-parenting households are a known vector.** Child location reveals the other parent's home, which matters in a high-conflict separation. The model (max 2 parents, both `org_admin`, one family per child) doesn't address it: a child can be enrolled in two families on two devices, and the PRD doesn't say whether one device can be bound to two families.
- **Counsel question:** what attestation and record-keeping would satisfy a regulator after a misuse incident (cf. *Retina-X* order terms)?

### R-4. Desktop enforcement is bypassable, and the rules summary over-promises — Product / platform

- **Web rules in R1 are browser-extension only** (FR-55). An unsupported or portable browser, a guest or new profile, private windows where the extension isn't allowed, a DoH-configured browser, or a Store app with an embedded web view bypasses them. The system filter (macOS NE, Windows WFP/DNS) is "later".
- **The child account type decides everything.** A child on an admin account (common on family laptops) can kill the agent, remove the extension or change the clock. The PRD has no requirement that the child use a standard account, and setting one up is outside the 10-minute G-1 budget.
- **The summary text then overstates what holds.** FR-30 shows parent and child "Adult sites blocked", word for word. If that line is false on day one, Openkin repeats Qustodio's complaint #5 ("they didn't block even when they said they were") with less excuse.
- **macOS permissions are their own friction.** Window and tab detection needs Accessibility and possibly Screen Recording consent, an onboarding and support burden the PRD doesn't size.

### R-5. Apple entitlement and Screen Time tokens — Platform

- **The entitlement is correctly flagged (RK-1) but managed as a waiting game.** Two things are missing:
  - **Development builds don't need the distribution approval.** An iOS prototype can start now and de-risk the [UNVERIFIED] cross-device token behaviour (R§2.2). It also gives the entitlement request a concrete app to describe.
  - **FR-7 contradicts iOS.** FR-7's acceptance criterion ("uninstall completes in ≤ 3 standard OS steps") is false under Family Controls `.child` authorization, where Apple blocks deletion of the app (R§2.2). Restate FR-7 per platform: Openkin adds no friction of its own, and Apple's Family Sharing gate is disclosed to the child.
- **Apple and Google keep moving into this space.** Screen Time, Declared Age Range and PermissionKit (iOS 26), and US state app-store age laws (Utah, Texas, Louisiana; status partly in litigation) mean the platforms keep absorbing features. Plan for a thinner iOS differentiation than on Android or desktop.
- **Play specifics are mostly well covered.** Two open points: whether the **Families policy** applies to a child-facing companion app (R§7 lists it as open), and the declaration burden of combining accessibility, VPN and background location in one app.

### R-6. Teen and child safety harms — Trust and safety

- **Blocked attempts can out a teen.** FR-44 reports "2 tries on an adult site". Family DNS resolvers misclassify sexual-health, LGBTQ+ and some mental-health resources. A 16-year-old's blocked attempt on a sexual-health or LGBTQ+ youth site, reported as "adult", can be dangerous at home.
- **Crisis lines can be blocked or reported.** Nothing guarantees that Kids Help Phone / Jeunesse, J'écoute, 988, Trevor Project, Interligne or similar stay reachable during bedtime, a pause, a zero budget or a block. Nothing keeps them out of activity reports.
- **Teen location is two-way, but there's no teen-side control.** There is no "who saw my location and when" for location specifically (FR-47 covers activity views) and no teen-initiated notice when a parent opens the map.
- **The teen tier has no graduation for 16–17-year-olds.** The only exit is 18. That's defensible, but it is the opposite of the "teen trust" positioning.

### R-7. YouTube titles and accessibility scraping near the s.184 / stalkerware line — Legal / platform

- **Domains are probably fine, titles are the exposed edge.** Domain names are close to "transmission data" (no substance). A YouTube video title is page content, read from the DOM by the extension (R1) or from another app's screen through the Android accessibility service (FR-63, R2).
- **Android is the sharper problem.** An accessibility service that reads YouTube's on-screen text can technically read every app's screen, messages included. Play states "monitoring apps are not accessibility tools". Using accessibility to *extract content* of another app, rather than to detect the foreground app and draw a block screen, is the use reviewers scrutinise most.
- **The parent-consent theory for s.184 is unsettled.** It is not clear that a parent can consent to interception on behalf of a minor who is a party to the communication.
- **Counsel question:** is a YouTube title, captured contemporaneously on-device, a "private communication" or its "substance" for s.184, given that the parties are the child and YouTube? Is the answer different for under-13 versus teens, and for desktop DOM reading versus Android accessibility?

### R-8. Pricing undercuts on a product that does less — Business

- **The tiers sit in a crowded price band.** Family is $49/yr and Family + location is $79/yr. Qustodio Basic is $59.95 and Complete $104.95; Bark is $99/yr (Bark Jr is reportedly lower, [UNVERIFIED]); Net Nanny is $54.99 for 5 devices. The free first-party tools anchor at $0.
- **"Cheaper and does less" is a weak message.** Openkin deliberately sells *less monitoring*. Willingness to pay in this category is driven by fear, which Bark monetises with content alerts. The value has to be sold as *working* (enforcement holds, one app, no fights), not as cheaper.
- **The conversion target looks high.** An 8% Free→paid conversion in 30 days is high for consumer freemium. The Free tier (1 child, 1 computer, budgets and routines) already matches what Microsoft Family Safety gives free.
- **There is no acquisition plan.** Parental-control search keywords are expensive and incumbents run large affiliate programmes.

### R-9. The teen switch costs retention — Business / product

- **Parents lose detail at 13/14.** On that day a parent loses site and video detail, and the per-app time even for social apps. That is the peak-anxiety age for parents.
- **This is the core ethical bet, and it is correct.** But its churn cost is unknown and untested, so the business model rests on an unmeasured assumption.

### R-10. Québec Law 25 beyond the age split — Legal

NFR-18 covers consent under 14, a privacy officer, a PIA, access within 30 days and French. These are missing:

- **s.8.1:** inform the person *concerned* (the child) about any technology that can identify, locate or profile, and how to activate it. Location and activity profiling both qualify, so this goes to the child, not only the parent.
- **s.9.1:** privacy by default. The FR-26 family defaults ("adult sites blocked, SafeSearch on") are protective, but activity reporting defaults should be checked against the "highest level of confidentiality" test.
- **s.17:** a transfer assessment before personal information leaves Québec. This covers Stripe (US) and the email provider unless it runs in ca-central-1. NFR-4 residency covers child data, not parent data.
- **Teen consent from 14 in Québec.** The parent *may* still consent for 14–17 (s.4.1), but a teen-acknowledgement step at the switch would be cheap and on-brand.

---

## 2. Alternatives worth considering

1. **Phone-first re-sequencing.** Run Android (R2) in parallel with the desktop agent, not after it, so the first paid release includes a phone. The desktop then becomes the "every device in one app" proof, not the product. **Cost:** native Kotlin hiring now (Q-9). **Benefit:** the paid product meets the pain where it is.
2. **iOS prototype now on the development entitlement.** Build `.child` authorization, shields and DeviceActivity schedules in a throwaway app now, in parallel with filing. This retires the token and cross-device unknowns and gives the entitlement request a real app.
3. **"Family agreement first" product shape.** Lead with the negotiated plan: a shared, versioned family media agreement (budgets, routines, asks), visible to both sides, with enforcement as an upgrade. It works on day one on every device, including iPhone, through the honour system plus the child's own app. It is cheap, on-brand and testable in weeks. Enforcement clients slot in behind it.
4. **Layer over first-party tools where APIs exist.** On iOS, Openkin *is* a layer over Screen Time, so lean into that as "Screen Time, explained to both of you, in one place with the computers". On Windows, consider guiding families to make the child a standard account and position Openkin as the cross-platform view, rather than competing feature for feature with Family Safety.
5. **Interim iOS web filtering without the entitlement.** A user-installable, removable DNS-over-HTTPS profile pointing at the family resolver gives category blocking on iPhone before R3. It isn't MDM and isn't a VPN, and its removal can be framed as a tamper signal by inferring it from DNS check-ins. **Caveat:** weak, and the copy must say so. Counsel and Apple guideline check needed.
6. **B2B2C distribution.** Canadian telcos and ISPs (several resell parental controls), school service centres (Québec CSS) and paediatric practices reduce CAC. A bilingual, Canada-hosted, Law-25-ready product is a credible white-label. Keep the consumer brand.
7. **Québec-and-Canada beachhead before the US.** French-first quality, Law 25 readiness and Canadian residency are real advantages in Québec and weak ones in the US. Launching in Canada first also defers COPPA exposure, though not COPPA design.

---

## 3. Missing discovery: validate with real parents and teens before building further

No user research is cited in the PRD; the recon is reviews and docs. Before Phase 4 adds more surface, run these. Most take days, not weeks.

| # | Question | Method | Decision it informs |
|---|---|---|---|
| D-1 | Will parents pay for **computers only**? At what price, against Microsoft Family Safety and Screen Time being free? | Fake-door landing page with plan variants (computers-only vs "phones coming"), Van Westendorp survey, 15 parent interviews (ages 8–12 and 13–17 split) | R1 pricing; whether to charge before Android |
| D-2 | What devices do target families' children actually use, and who controls them (own vs school-managed, admin vs standard account, iPhone vs Android share)? | Screener survey of 200 parents in Canada and the US; one question per device | Platform order; Chromebook priority; G-1 realism |
| D-3 | Does transparency reduce the motivation to bypass? | Show 10 children (8–12) and 10 teens the "What your parents can see" screen, the lock screen and the ask-for-more flow (designs are enough); compare with a Qustodio-style screen; ask about fairness and intent to bypass | The positioning claim; G-4 |
| D-4 | Will parents of 12-year-olds stay when detail drops at 13/14? | Interviews: show the teen activity view; ask what they would do. Probe whether categories plus blocked attempts plus location is "enough" | R-9; teen tier design; Q-13 |
| D-5 | Can tech-savvy kids beat the R1 desktop agent? | Bypass bounty with 5–8 kids aged 11–15 on a standard-account and an admin-account laptop, as soon as epic 2 has a build | Whether the "Adult sites blocked" copy can ship; browser policy |
| D-6 | What do teens want from two-way location and from "suggest a change"? | 8 teen interviews (14–17), half in Québec | FR-35 scope; teen-side location controls |
| D-7 | Which households don't fit "1–2 parents, one family"? Separated parents, step-parents, grandparent caregivers. | Screener plus 5 interviews with co-parenting families | Q-7; device-to-family binding; abuse model |
| D-8 | Does the setup really take ≤ 10 minutes? | Moderated setup test with 6 parents on their own child's laptop (Windows and Mac), including making a standard account | G-1; onboarding scope |
| D-9 | Do Québec French parents and children read the copy as natural? | 5-person comprehension test of the FR catalogue for the key screens and the transparency screen | NFR-16 quality bar beyond key parity |
| D-10 | Is there a T&S signal in the market? | Talk to one shelter or domestic-violence tech-safety group (e.g. a Canadian women's-shelter network) about how they'd see Openkin misused | R-3 mitigations; FR-9 design |

---

## 4. Recommendations

### Insist on (Incorporate)

**REC-1 · Incorporate — Rebase R1's commercial goal and pull a phone platform forward.**
- Replace G-6 ("sellable R1 in ~2 months") with: R1 is a *paid beta / founding-families* release; no full-price billing until Android ships.
- Start Android in parallel with epic 2, and start an iOS prototype on the development entitlement now (Alternatives 1–2).
- Add Microsoft Family Safety and Apple Screen Time on Mac to the competitive frame, with a one-line answer to "why pay over free".
- Run D-1 and D-2 before billing stories (FR-50) are built.

*Rationale:* a computers-only paid product against free first-party tools is the single most likely way this fails, and it is cheap to test before it is expensive to build.

**REC-2 · Incorporate — Make COPPA VPC and Law 25 real gates for any beta, not only public launch.**
- Rewrite FR-10: the attestation stays as an abuse safeguard, and is *not* the VPC. Add a VPC method per plan, for counsel to choose (e.g. a monetary transaction for paid plans; text-plus or knowledge-based questions for Free). No child device connects until VPC is complete.
- Add to NFR-17: the published retention policy, the written information-security programme and the direct-notice content.
- Add to NFR-18: s.8.1 notice to the child for location and profiling, the s.17 transfer assessment for Stripe and email, and a teen acknowledgement at the 14 switch in `CA-QC`.
- Move Q-11 from "blocks public launch" to "blocks the first real family".

*Rationale:* the current design would collect children's data in beta on a consent mechanism the FTC does not recognise. That is a fixable, cheap, high-impact gap.

**REC-3 · Incorporate — Harden the anti-stalkerware defences beyond the birth-year field.**
- **FR-1 desktop:** a first-run full-screen disclosure on the device that names the account holders (name plus email), a visible notice at each login, and a weekly reminder toast. Tray-only visibility doesn't count on Windows 11 / macOS.
- **Child-facing copy:** names the actual adults ("Ana Moreno and Marc Moreno can see…"), not only "your parents".
- **Device enrollment attestation** (*Retina-X* style): "This device is used by my child, Maya, who is under 18". It is stored and audited.
- **One device, one family:** re-enrolling an enrolled device revokes the old binding and alerts both families' parents.
- **FR-9 Report misuse:** reachable from the device and the public site without an account, and live before the first non-friendly beta (make it a gate).
- **Location:** latest position only in the UI (no trail), and the child or teen sees each time location was viewed (extend FR-47).

*Rationale:* the product's legitimacy, store standing and press risk all hinge on not becoming the next stalkerware story. These are small additions to existing FRs.

**REC-4 · Incorporate — A protected-resources list and teen-sensitive reporting.**
- **Protected resources, all ages:** a server-maintained, non-editable list of crisis and health resources (Kids Help Phone / Jeunesse, J'écoute, 988, Trevor Project, Interligne, provincial health lines, plus vetted sexual-health and LGBTQ+ youth sites). They are never blocked, stay available during bedtime, pause and zero budget, never count against the budget, and **never appear in activity or blocked attempts**. The child sees "These are always open to you, and never shown to your parents."
- **Teen blocked attempts:** report a count only for categories with known misclassification, or have counsel and T&S review the category list. Never name the category in ways that out a teen.

*Rationale:* a single incident here outweighs any feature, and the fix is a list plus a filter rule. It also strengthens the teen-trust positioning.

**REC-5 · Incorporate — Make the enforcement claims honest and testable on desktop.**
- Add an FR: the child client reports whether the child's OS account is a standard account. The parent setup guides creating one (count it in G-1), and the rules summary says "Some rules can be turned off on this computer" when the account is an admin.
- Unsupported browsers are either blocked (Qustodio's default) or reported as a tamper signal ("Maya used a browser Openkin can't filter").
- The FR-30 summary line "Adult sites blocked" appears only when the platform's filter coverage is known to be complete; otherwise it reads "…in Chrome and Edge".
- Make D-5 (bypass bounty) an exit criterion for epic 2.

*Rationale:* reliability is the stated wedge against Qustodio (complaint #5). A transparent product that tells the child and parent something untrue undermines both sides of the promise at once.

### Worth doing (Consider)

**REC-6 · Consider — Get a written s.184 opinion on YouTube titles, and defer FR-63 (Android accessibility titles) until it and a Play pre-review clear.**
Keep accessibility use to foreground detection and the block overlay, and keep titles desktop-only. *Rationale:* this is the most legally novel collection in the product and the riskiest Play declaration; the feature is a Should.

**REC-7 · Consider — Restate FR-7 per platform.**
Openkin adds no friction of its own; on iOS, Apple's Family Sharing deletion gate applies and is disclosed to the child. *Rationale:* the current acceptance criterion is unachievable on iOS and will fail UAT or invite a bad workaround.

**REC-8 · Consider — Replace G-4 (≥ 4.0★ child app rating) for R1.**
Use a first-party, SDK-free one-question child pulse ("Do the rules feel fair?") plus the bypass rate. *Rationale:* the desktop R1 has no store rating, and child-app ratings in this category are structurally low; the metric can't be measured when it matters.

**REC-9 · Consider — Test pricing on value, not on undercutting.**
Test $49 vs $69 vs $5.99/month, a founding-family price, and Free = 1 child on *any one device* (including the first phone platform when it ships). Lower the 30-day conversion target to 3–5% until data exists. *Rationale:* "cheaper and does less" is a weak message; "it actually works and your kid won't fight it" is the product.

**REC-10 · Consider — Model separated families and caregivers (Q-7).**
Allow two households per child with independent rules and visibility of each other's access, or state explicitly that it is unsupported. Widen the attestation to "parent, legal guardian or person with parental authority". *Rationale:* co-parenting is common, and an unmodelled case becomes either a support load or an abuse vector.

**REC-11 · Consider — A teen autonomy step at 16.**
Offer a parent-and-teen "graduation" option (for example location only, or the teen can pause location for set hours with a notice to the parent). *Rationale:* it backs up the teen-trust claim with product, and it is cheap once FR-35 exists.

**REC-12 · Consider — A Canada-first launch and B2B2C channel exploration** (telcos, Québec CSS, paediatricians). *Rationale:* Openkin's real differentiators (FR-first, Law 25, residency) are worth most in Québec, and channel partners address the CAC problem that the PRD doesn't mention.

---

## 5. Disposition requested from the PRD owner

| Rec | Requested disposition | Affects |
|---|---|---|
| REC-1 | Incorporate in PRD v2 (§2 G-6, §7, §9) or defer with a rationale | Goals, release scope, Q-4 |
| REC-2 | Incorporate (FR-10, NFR-17, NFR-18, Q-11) | E1 signup and consent stories |
| REC-3 | Incorporate (FR-1, FR-9, FR-18, FR-47, FR-52, FR-65) | E1 Connect devices, the API; epic 2 |
| REC-4 | Incorporate (new FR plus FR-5/FR-44 rules) | E1 ingestion and activity |
| REC-5 | Incorporate (new FR, FR-30, FR-55) | Epic 2; FR-30 copy in E1 |
| REC-6 – REC-12 | Consider; record the decision in the PRD change log | R2/R3 scope, metrics, pricing |
