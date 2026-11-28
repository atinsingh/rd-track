# 01 — PRD re-check (gate review)

**Checked:** `01-prd.md` v1.1 (2026-11-02), including Appendix A
**Against:** `01-prd-review1.md`, `01-prd-review2.md`, `01-prd-counsel.md`, and the owner's decisions
**Method:** each claim in Appendix A was checked against the PRD body text, not just against the appendix. Quotes are from v1.1.
**Gate rule:** no phase proceeds while a Critical finding is open.

## 1. Critical findings

| Item | Status | Evidence (PRD quote) |
|---|---|---|
| R1-1: teen per-app detail leaks outside Activity | **closed** | FR-5: "The visibility matrix (§5.9) is enforced on every surface, not only Activity: Today, a child's day, Activity, alerts, requests, the weekly summary, emails, push, exports, and the iOS parent view … A DOM test on every E1 page renders a seeded teen and finds no seeded app, site or title string." FR-31: "teen cards show category totals only, never app names". FR-32: "teen: time by category only, and the rules without per-app minutes". FR-72: "per-app time for under-13s only; category totals only for teens". §5.9 has a new "Surfaces where it may appear" column. See N-1 for one remaining edge case, which is Major, not Critical. |
| R1-2: the guardian checkbox was presented as COPPA consent | **closed** | FR-10: "The attestation is an abuse safeguard, not the COPPA consent; consent is FR-79." FR-79: "a parent completes an FTC-recognised VPC method … Until it exists, link approval and every device endpoint return 403 `consent_required`, and no data from a child device is accepted." NFR-17: "VPC before any child data is collected (FR-79), gating the first real family, not only launch." |
| R1-3: third parties and residency | **closed** | NFR-4: "Every third party that receives data is named in §7.2 … DNS resolver (CIRA Canadian Shield, in Canada) … email (Amazon SES, ca-central-1) carries no child data; push … carries no child data, only a nudge; Stripe (US) receives parent billing data only." FR-39: "Emails carry no child data: no child name, note, site, app or category". NFR-18(f): "s.17 transfer assessments". LQ-6 adds a self-hosted resolver as the fallback. See N-3 (minor). |
| R2-1: MoSCoW inflated | **closed** | §9.1: "Must share (R2-1): 36 of 63 = 57% excluding the safeguards … Phase 3 re-checks the share against story points, safeguards excluded, and cuts further if Musts exceed 60% of the estimate." I recounted the lists: 36 Must, 25 Should, 2 Could and 11 SG, which match the stated totals. The value hypothesis is in §1.1. |
| R2-2: Epic 1 larger than the brief; G-6 not achievable | **closed** | §9.2: "Scoped to the brief's seven screens and the reads and writes behind them (R2-2). 25 FRs" (I counted 25). "Moved out of E1 since v1: FR-10, FR-11, FR-12, FR-15, FR-16, FR-20, FR-38, FR-39, FR-40, FR-41, FR-49". The FR-21 acceptance adds the "Thin end-to-end check … verified by the existing Rust agent". G-6: "The v1 'sellable R1 in about 2 months' delivery goal is withdrawn". |
| R2-3: legal decisions due too late | **closed (re-framed; the rationale is credible)** | §7.3: "Phase 2 must design for both outcomes of each question, and the answers become launch gates. Counsel is engaged by 2026-11-16 (owner accountable)." Each LQ states what the architecture must support (pluggable VPC methods, a per-region and per-platform title flag, a configurable resolver, an optional disclosure-consent type, a configurable teen-acknowledgement blocker). NFR-25: "Legal outcomes are configuration … not code branches". NFR-18(a): the owner is the privacy officer by default. NFR-18(b): the PIA is due "before the first real family". Review 2 asked for counsel before Phase 2. The PRD instead designs for both outcomes, which removes the data-model risk that motivated the finding. |

## 2. Counsel "Insist on" recommendations

| Item | Status | Evidence (PRD quote) |
|---|---|---|
| REC-1: rebase the R1 commercial goal; pull a phone platform forward | **closed** (incorporated, with one credible deferral) | Conventions: "R1 = 'Founding families' paid beta … No full-price billing in R1". §1.1 names "Microsoft Family Safety … and Apple Screen Time on the Mac". §9.2 E3: "D-1 and D-2 run before the billing stories". The phone pull-forward and the iOS prototype are deferred to owner decision Q-14, with a default, a cost ("native hiring or contracting now") and a decide-by date of 2026-11-23. That is a credible deferral, because it depends on staffing that does not exist yet. |
| REC-2: VPC and Law 25 as gates for any beta | **closed** | FR-79 (quoted above). NFR-17: "written information-security programme and a written retention policy published in the privacy notice". NFR-18(d), (f), (g): the s.8.1 notice to the child, s.17 assessments, and the teen acknowledgement at 14 in `CA-QC`. §10: "Q-11 restated … it now gates the first real family". |
| REC-3: anti-stalkerware hardening | **closed** | FR-1: "a full-screen first-run notice on the device, a notice at each OS sign-in and a weekly reminder. Each notice names the account holders (name and email)." FR-2: "names the actual adults". FR-78: enrollment attestation, plus "enrolling an already-enrolled device revokes the old binding and alerts both families' parents". FR-9: "reachable without an account … Gate: live before the first beta family outside the team's friends and family." FR-65: "latest position and time only, never a trail … Every parent view of a location is logged and shown to the child". See N-4 (minor wording conflict). |
| REC-4: protected resources; teen-sensitive reporting | **closed** | FR-77: "never blocked … never count against the budget, and never appear in activity, blocked attempts, alerts …" FR-44: "blocked attempts as a total count only, with no category or site named". |
| REC-5: honest, testable desktop enforcement | **closed** | FR-82: "the agent reports whether the child's OS account is a standard account … 'Some rules can be turned off on this computer'". FR-81: unsupported browsers "are closed as blocked apps … parent alert". FR-30: "'Adult sites blocked' appears only where filter coverage is complete; otherwise it names the coverage". §9.2 E2: "Exit criterion: the bypass bounty (D-5) passes". |
| REC-6 to REC-12 ("Consider") | **closed** (each has a recorded decision) | Appendix A records each decision, and the body matches: FR-63 "W (until cleared)"; FR-7 is per platform; G-4 R1 uses the child pulse (FR-83); the §9.3 price test; FR-86 and FR-85 are Later, with reasons; "Explore, outside this PRD" (§9.6). |

## 3. Major findings: spot-check (22 of 23 checked)

| Item | Status | Evidence (PRD quote) |
|---|---|---|
| R1-4: child parity only on Activity | closed | FR-45: "one 'what the parent can see about this child' DTO set … device endpoint (`GET /v1/device/activity`, `/day`, `/alerts`, `/requests`, `/views`) … Per surface: parent DTO deep-equals device DTO". |
| R1-5: teen wording drops "apps" | closed | FR-44: "you see time by category only: not the apps, sites or videos." The same wording is in P4 and T1. RK-6 and Q-13 are closed. |
| R1-6: teen switch vs NFR-2; late data | closed | FR-16(b): "deletes the child's stored under-13 app, site and video detail (both sides lose it)". FR-42: "evaluates the tier at ingestion time". NFR-2 tolerates only "the teen-switch job's ≤ 24 h lag". |
| R1-7: an edit can downgrade a teen | closed (one ambiguity, N-5) | FR-4: "needs the teen's acknowledgement on a device, takes effect 7 days later and is audited (E14)". |
| R1-8: DNS cannot time a site | closed, pending owner Q-15 | §5.9: "Android: sites visited without minutes (DNS can't time a site; Q-15)". Q-15 blocks only the R2 Android stories. |
| R1-9: iPhone per-app gap and iOS parity | closed | FR-46: "iPhone browsing, YouTube and app times stay in Apple Screen Time on the iPhone". FR-72: "Child parity: the iOS child app shows its own report with the same rows." |
| R1-10: accessibility scope unbounded | closed | FR-59: "used only to detect the foreground app and draw the block screen … Code review: no accessibility text extraction". FR-63: "Won't until a written s.184 opinion … and a Play pre-review". |
| R1-11: contradictory URL rule | closed | FR-6: "There is no `url` field anywhere: sites are sent as a registrable `domain` only, and anything else is rejected." |
| R1-13: missing error journeys | closed | E9 to E13 cover consent, payment failure, lapse, downgrade and refund, password reset and MFA, invite expiry, and link timeout. |
| R1-14: shared family devices | closed | FR-18: "binding a second child to the same device → 409 (E15)". FR-84 is Later. |
| R1-15: day boundaries and timezones | closed | FR-13: "timezone (default the family's) … The budget day is 00:00–24:00 in the child's timezone". |
| R1-16: shared budget offline | closed | FR-22: "Offline, each device enforces the remaining budget as of its last sync; overspend is reconciled and shown on reconnect". |
| R1-17: mobile tamper vs the silence rule | closed | FR-38: three cases, "(c) mobile uninstall is treated as silence unless the OS gives a signal … Target ≤ 1 false alert per device per week". |
| R1-18: messaging at time's up | closed, pending owner Q-16 | FR-23: "Calls (and, on phones, the platform's default phone and SMS apps) are never blocked; other messaging apps follow the rules unless the parent adds them to always-allowed". |
| R1-19: consent coverage | closed | FR-3: "Every parent attests at signup or invite acceptance". FR-11: "the children are told on their devices". FR-16(c): teen acknowledgement in `CA-QC`. |
| R1-20: incidents and retention | closed | NFR-26 adds the incident register. NFR-3: "audit log 1 year … backups expire within 35 days". |
| R1-21: unmeasurable NFRs | closed | NFR-18(e) lists the defaults. NFR-20 gives the test profile. NFR-21: "bottom 40% of a 360×780 viewport with targets ≥ 44 px". NFR-22: per-board checklist. FR-42: "more than 10 min in the future". |
| R1-22: language parity | closed | FR-13 adds child **language**. FR-2: "A test asserts that the rule facts equal the parent's rules summary facts (not strings)". |
| R2-4: R1 value and segment | closed | §1.1 sets out the value hypothesis, the segment, the free competitors and "R1 is therefore a paid beta, not a launch." |
| R2-5: browser bypass | closed | FR-81 (quoted above). System-wide DNS is "an R1.x item with a date set in Phase 3". |
| R2-6: metrics not measurable | closed | §8: every metric has a goal, a target and a window. "Child app store rating: G-4 (from R2)". Retention and refunds are added. |
| R2-7: R1 dependencies | closed | §7.1: code signing, "Owner · start by 2026-11-09"; extension stores; Safari "FR-55c is Could". |
| R2-8: billing underspecified | closed | FR-50: "Stripe-hosted Checkout and Customer Portal … Stripe Tax (GST/HST, QST …)". FR-80 covers lapse, downgrade and refund. FR-49: "read from configuration". |
| R2-9: team realism | closed | §7.4: "Hire-or-contract decision by 2026-12-14 (≥ 6 weeks before R2)". |
| R2-10: data rights priority | closed | FR-51: "Data rights, operator-assisted … M". |
| R2-11: ask to unblock | closed | FR-35: "Ask to unblock a site … M". |
| R2-12: stakeholders | closed | §7.4 table. NFR-19 adds the "Families policy … Play developer verification". |
| R2-13: no validation plan | closed | §9.3 covers admission (25–30 families, about half in Québec), discovery D-1 to D-10 and the exit criteria. |

R1-12 was checked and is closed (FR-49 and Q-17 remove the conflict with a Free tier). That makes 28 of 29 Majors verified in the body text.

## 4. Owner decisions: consistency check

| Owner decision | Status | Evidence / note |
|---|---|---|
| Location in the paid plan only | **holds** | FR-49: "location, places and place alerts are paid-only (the location API returns 402 without the location plan)". FR-65: "Family + location only". §5.9: "Location (paid plan only)". Note (N-2): FR-74 SOS (Later, Could) "share location" does not state that it is paid-only. |
| Under-13: sites with time | **holds on computers; Android exception pending the owner** | §5.9: "✔ computer; Android: sites visited without minutes". This is a platform limit put to the owner as Q-15, not a reversal. It blocks only the R2 Android stories. |
| Under-13: YouTube titles | **holds, with a legal gate** | FR-43b: "The owner's decision to show titles stands; the flag only lets counsel's answer apply per region without a code change." Titles are now Should and off until LQ-2 clears (NFR-18(e)). Android titles are W (FR-63). The owner should be aware that R1 may ship without titles. |
| Under-13: per-app time | **holds** | FR-43: "time per app, including each social app". iPhone per-app time stays in Screen Time (an Apple limit), and FR-72 provides it natively. |
| Teens: categories only, everywhere | **holds, with one edge case (N-1)** | FR-5 covers every surface. FR-44 shows the blocked count only. §5.9 lets a teen's own requests appear "as asked (the teen chose to send it)", which is teen-initiated and consistent with R1-26. **N-1:** FR-37 teen limit alerts "name the rule only, with no time". If the rule is a per-app limit (FR-24, e.g. "Instagram 1 h a day"), the alert reveals that the teen spent that much time in that app. |
| Never message content | **holds** | §2 non-goals; FR-6; FR-59 ("no accessibility text extraction"); FR-63 W. |
| The child sees the same | **holds** | FR-45 gives parity per surface. FR-16(b) deletes data for both sides. FR-72 adds iOS parity. FR-83 pulse answers are hidden from parents, which runs the other way and does not conflict. |
| EN/FR | **holds** | NFR-16: "100% key parity". FR-13 adds child language. The D-9 comprehension test runs before the beta. |
| Hosted in Canada | **holds** | NFR-4: "All primary data, backups, logs and object storage are in AWS ca-central-1". Child-data processors are in Canada (CIRA). Stripe and the push services in the US receive no child data. See N-3. |

## 5. New or residual findings (none Critical)

| ID | Severity | Status | Finding | Fix |
|---|---|---|---|---|
| N-1 | Major | still open | Teen limit alerts on per-app rules (FR-37 combined with FR-24) reveal app-level time ("Sam reached the Instagram limit" implies at least 1 h on Instagram). This conflicts with "teens: categories only, everywhere". It does not change the data model, so it does not block Phase 2. | For teens, a per-app limit alert should read "Sam reached a time limit" or name only the category. Add this case to the teen alert DOM test (FR-37) before the E1 stories. |
| N-2 | Minor | still open | FR-74 SOS (Later) shares location, but nothing says it follows the paid-only location rule. | Either state that SOS is paid-only, or have the owner grant an explicit exception. |
| N-3 | Minor | still open | §7.2 says FCM and APNs receive "the token is a device identifier" for child devices, while NFR-4 says "No other processor receives child data". Under COPPA, a persistent identifier counts as personal information. | Reword NFR-4 to name device tokens, and add them to LQ-3 (before R2). |
| N-4 | Minor | still open | The FR-9 gate is "before the first beta family outside the team's friends and family", but §7.3 makes "FR-9 live" a gate "before the first real family". | Pick one. The §7.3 version is the stricter of the two. |
| N-5 | Minor | still open | FR-4 and E14 do not say what happens if the teen never acknowledges a downgrading edit. | State whether the change applies after 7 days without the acknowledgement. |

## Verdict

**Gate passed.**

All six Criticals (R1-1, R1-2, R1-3, R2-1, R2-2, R2-3) are resolved in the PRD body, not only in Appendix A. The five counsel "Insist on" recommendations are incorporated. The one deferral (the phone pull-forward, Q-14) has a credible rationale and a decide-by date. The Majors check out. No owner decision is contradicted.

Nothing blocks Phase 2. These items remain open but are not blocking:
- N-1 (Major): fix before the E1 alert stories.
- N-2 to N-5 (Minor).
- Owner confirmations: Q-14, Q-15, Q-16 and Q-17.
- The owner should acknowledge that YouTube titles are now Should and legally gated.
