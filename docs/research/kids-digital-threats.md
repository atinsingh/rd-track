# What kids face online, and what Openkin does about it

Research note, 2026-11-24. Sources at the end. Figures are US surveys unless marked; treat
advocacy-group studies (CCDH) as indicative, not definitive.

## 1. The threats, by evidence

| # | Threat | What the evidence says | Hits girls harder? |
|---|---|---|---|
| T1 | **Compulsive social media use** | 36% of teens are on at least one of YouTube, TikTok, Instagram, Snapchat, Facebook "almost constantly"; TikTok rose to 21% from 16% in 2022 (Pew, Dec 2025). Teens averaged 3.5 h/day; over 3 h/day doubles the risk of depression and anxiety symptoms (Surgeon General, 2023; correlational). | Body-image effect yes |
| T2 | **Algorithmic harmful content** (eating disorders, self-harm, extreme diet) | A test 13-year-old girl's YouTube account: 638 of ~1,000 recommendations pushed further into eating-disorder content, 344 judged harmful (CCDH, 2024). TikTok reportedly recommends ED/self-harm content to new 13-year-old accounts within 30 minutes. 46% of teens say social media makes them feel worse about their bodies (SG advisory). | Yes |
| T3 | **Sleep loss** | ~1 in 3 adolescents use screens until midnight or later on school nights (SG advisory). | — |
| T4 | **Pornography** | 74% of teens have seen online porn; 52% first by age 12, 12% by 10 or younger; 62% saw it accidentally (Common Sense, 2026). | — |
| T5 | **Sextortion and grooming** | NCMEC: 50,000+ financial sextortion reports in 2025 (137/day, +37% on 2024); 1.4 M online-enticement reports. FBI 2021–23: 12,600+ minor victims, mostly boys, at least 20 suicides. Contact starts in DMs on mainstream apps and moves to encrypted chat. | Boys more (financial); girls more (other forms) |
| T6 | **Cyberbullying** | 46% of teens have experienced it; 54% of girls aged 15–17 (Pew, 2022). | Yes |
| T7 | **AI companions and chatbots** | 72% of teens have used AI companions; 33% discussed serious matters with a bot instead of a person; 24% shared private information. Common Sense rates companions "unacceptable risk" for under-18s. 64% of teens use chatbots, ~3 in 10 daily (Pew 2025). | — |
| T8 | **Bypass** | Qustodio's top complaints: kids bypass or uninstall it; rules don't enforce (plan.md §1). VPNs, other browsers, incognito, a second device. | — |

**The core problem for a parent like you:** most of T1, T2, T5 and T6 happen *inside* apps that
are otherwise legitimate (YouTube for school, Snapchat for friends). DNS or domain blocking is
all-or-nothing on the app; it can't see the feed, the Reel, or the DM. So the levers that
actually work are: **block the app outright, limit when and how long it's open, kill the
infinite-scroll surfaces where the platform allows it, and turn on the platform's own teen
settings.** Reading messages is not one of them (illegal interception risk in Canada, s.184,
and stalkerware under store rules; plan.md §3.5).

## 2. Threat → what Openkin has → gap

Status is from the code as of 2026-11-24 (`packages/contracts/src/family.ts`,
`agent/browser-extension/src/background.js`, `agent/crates/rd-agent/src/native/`).

| Threat | Rule the parent can set today | Enforced on a device today? | Gap |
|---|---|---|---|
| T1 social use | Blocked apps, per-app limits, daily budget, blocked sites | **No.** Agent receives rules, doesn't close apps; extension doesn't block | Enforcement on Mac/Windows; no `social` web category; Android/iOS not built |
| T2 harmful feeds | Block the app/site | No | No way to keep YouTube but drop Shorts/Reels; no "new app installed" alert |
| T3 sleep | Schedules/routines (bedtime) | No (no lock screen yet) | Lock screen; late-night-use alert |
| T4 porn | `block_adult` via family DNS (CIRA); SafeSearch + YouTube Restricted rule (`family.ts:80`) | Partly: only if the device uses the resolver; SafeSearch not enforced | Extension/system filter on desktop; enforce the SafeSearch rule |
| T5 sextortion | Block apps | No | Unknown-chat-app install alert; guided platform DM settings; help-line links (Take It Down, NCMEC) in the child app |
| T6 bullying | — | — | Same help links; a "talk to my parent" request type |
| T7 AI companions | Blocked sites by hand | No | `block_ai_companions` category |
| T8 bypass | Tamper heartbeat, protection (ADR-0016); removal-attempt kinds already include `extension` and `vpn` (`removal-protection.ts:206`) | Alerts only; no child device enforces removal protection yet | Agents must actually report those kinds; browser-without-extension detection; system-wide filter later |

Already in place and reused by the plan: `unblock_site` requests from the child (`device-requests.ts`;
`unblock_app` is defined but not yet accepted by the server), and the `protected_resources` table that
keeps help-line visits out of every log.

## 3. Plan

Order follows plan.md phases (desktop now, Android, then iOS on Apple's entitlement). Each item
names the touchpoint so it can become a story.

**Stories:** step 1 is already E2 (OK-202, OK-204, OK-205, OK-208–OK-210, OK-215). Steps 2–5 are
the new epic E10 (OK-1001 – OK-1010) in `sdlc-openkin/03-stories.md` §6.

### Step 1: make the existing rules actually block on Mac and Windows (Phase 2 finish)
Nothing else matters until this works; it's complaint #4 ("rules don't enforce").
1. **Extension enforces web rules**: blocked sites, `block_*` categories, allowed-list override,
   redirect to a blocked page with "ask to unblock". `agent/browser-extension/src/background.js`
   via `declarativeNetRequest`; rules come from the agent (`rd-agent-core/src/family_rules.rs`).
2. **Agent enforces app rules**: close blocked apps and apps past their limit, show the blocked
   screen; full-screen lock for budget/bedtime. `rd-agent/src/native/{macos,windows}.rs`.
3. **SafeSearch and YouTube Restricted**: the rule exists (`family.ts:80`); enforce it in the
   extension (rewrite/headers) on every supported browser.
4. **Unprotected-browser alert**: agent sees a browser running without the extension heartbeat →
   close it (under-13) or alert the parent (teens), told to the child either way.

### Step 2: new categories parents ask for
5. **`block_social`** in `WEB_CATEGORIES` (`packages/contracts/src/family.ts`), list from UT1
   `social_networks`, merged with an app-ID list so one toggle covers site + desktop app. Same
   path as gambling.
6. **`block_ai_companions`** (character.ai, Replika, Talkie, etc.): small curated list we own.
7. **Short-form video off** (`block_short_video`): on desktop the extension blocks
   `youtube.com/shorts/*` and `instagram.com/reels/*` by path while keeping the rest. Blocking by
   path doesn't require *recording* paths, so plan.md §3.5 (no full URLs collected) still holds.
8. **Uncategorized strict mode**: only sites on a known-good list + parent allow-list open; the
   rest go to "ask to unblock". No category database needed (A-3). Default off; suggested for
   under-10s.

### Step 3: alerts that catch the dangerous moment without reading anything
9. **New app installed** alert, with a "chat app" flag (Telegram, Discord, Kik, Wizz, Omegle
   clones) — sextortion often moves victims to a second app.
10. **Late-night use** alert (active after bedtime on any device).
11. **Bypass alerts**: VPN app/profile detected, extension disabled, device offline. The
    `vpn` and `extension` attempt kinds exist; the agents need to send them.
11b. **Accept `unblock_app` requests** on the server, so "ask to unblock" works for apps
    (social apps especially), not just sites.
All shown to the child too, per safeguard §3.2.

### Step 4: help the parent set the platforms' own controls
12. **Guided setup checklist** in `/family/children/[id]/settings`: Instagram Teen Accounts,
    TikTok Family Pairing (daily limit, restricted mode, DMs off <16), Snapchat Family Center,
    YouTube supervised account, Discord family center. Links and steps only; no account
    linking. This is the only lever that reaches inside the feed and DMs on iOS.
13. **Child-side help**: Take It Down (NCMEC), Kids Help Phone (Canada), Cybertip.ca, one tap from
    the child home screen; add their domains and apps to `protected_resources` so visits are
    never logged (the database already refuses such rows).

### Step 5: Android (Phase 3)
14. Everything above via the accessibility blocker and VpnService DNS filter, plus
    **in-app Shorts/Reels blocking** through the accessibility service (detect the Shorts/Reels
    view and back out) — the one platform where we can cut the feed but keep the app. Needs the
    accessibility declaration to name it.

### Step 6: iOS (Phase 4, gated on Apple)
15. ManagedSettings: social category shield, app limits, adult web filter, schedules. No in-app
    Shorts/Reels blocking and no browsing history exist on iOS for any app; the parent app says
    so, and leans on step 12.

### What we won't build
- Message/DM/photo scanning, keyloggers, screenshots — illegal-interception and stalkerware risk,
  and it destroys the teen trust that makes the product work.
- A hidden mode.

## 4. For a parent with a daughter on social media now

What works today, before Openkin ships device enforcement:
- Turn on the platform controls in step 12 with her, not behind her back.
- Phones charge outside the bedroom (T3 is the cheapest win).
- Short-form feeds are the worst for T1/T2; if she keeps an app, turn off Reels/Shorts where the
  app allows and set its daily limit.
- Tell her about sextortion explicitly: if anyone threatens to share images, it's not her fault,
  don't pay, tell you, use Take It Down.

## 5. Round 2 (2026-11-24): functions we may be missing

Checked against the PRD (FR-1 – FR-87) and E10. Competitor claims come from 2026 reviews and are
partly vendor-reported. Already covered, so not repeated here: pause now (FR-27), places (FR-66),
weekly summary (FR-41), unsupported-browser blocking (FR-81), AI-companion category (OK-1002),
calls-only and SOS (OK-1011, OK-1012, OK-901).

| # | Missing function | Who has it | Why it matters | Openkin fit | Proposal |
|---|---|---|---|---|---|
| G1 | **Approve new apps before they open.** A new app stays blocked until a parent allows it. | Family Link, Microsoft Family Safety (age-limit approval), Apple Ask to Buy | OK-1005 only alerts after the install, and the risky first chat may already have happened (T4 sextortion often moves to a second app). | Desktop: the agent sees the new executable. Android: the package-added event. iOS: Ask to Buy (platform). Uses the existing `unblock_app` request (FR-35b). | **Must.** A per-child "new apps need my OK" toggle, default on for under-13s. |
| G2 | **Block apps by age rating.** | Apple Screen Time (4+/9+/13+/16+/18+ since 2025), Microsoft (ESRB), Family Link (Play ratings) | One rule covers apps the parent has never heard of. | iOS: ManagedSettings rating limit. Android: Play rating from the package. Desktop: weak (no common rating). | **Should.** iOS and Android only; say so on desktop. |
| G3 | **Social-media time allowance as one bucket.** | Apple (from Jul 2026, apps declaring social features get a Social Media Time Allowance category, 13+ minimum) | Matches the parent's mental model ("1 h of social a day") better than per-app limits. | A category limit using the existing Social category (ADR-0011) and OK-1001's app list; on iOS, Apple's category. | **Must.** A category limit inside the daily budget. |
| G4 | **Platform setup for spending and in-game chat.** Roblox chat and spend limits, Xbox / PlayStation / Nintendo family settings, Ask to Buy, Play purchase approval. | Microsoft (purchase approval), Roblox parental controls | Openkin can't control consoles or in-game chat; grooming risk in game chat is real. | Checklist, same as OK-1008: steps and links only, no account linking. | **Should.** Extend OK-1008 with games and purchases. |
| G5 | **Rule presets by age.** One tap picks sensible defaults (e.g. 8–10, 11–12, 13–15, 16–17). | Most competitors ship defaults | Parents don't know what "good" looks like; blank rule screens stall onboarding (FR-15 step 3). | Contracts already have defaults (`family.ts:136`); presets are data, not code. | **Must.** Cheapest item with the biggest onboarding effect. |
| G6 | **A limited third adult** (grandparent, nanny) who can answer time requests and see the lock state, not activity. | Family Link (co-parent), Qustodio (multi-parent) | Kids ask for time when parents are busy; FR-11 caps at 2 parents. | New role below `org_admin`; must be visible to the child (FR-1, FR-45). | **Could.** After R1. |
| G7 | **Earned time** (bonus time for chores or reading, approved by the parent). | Kidslox, OurPact, Screen Time Labs | Turns rules into a deal instead of a fight; fits Openkin's trust stance. | Reuses +15 min (FR-33) as a parent-granted bonus. A chore list is scope creep. | **Won't.** FR-33 plus a note is enough. |
| G8 | **Family media agreement** that the parent and child sign in the app and that rules link back to. | Common Sense / AAP media plans (paper) | Rules the child agreed to get followed; supports FR-83's fairness check. | A static page in the child app plus a "we agreed" tick per child. | **Could.** |
| G9 | **Panic button that works without an account or signal.** | Qustodio (Android only) | Covered by OK-901 when online. Offline: the OS emergency dialer. | OK-901 should queue the parent alert while offline. | **Add as AC to OK-901.** |
| G10 | **Age range signal to apps** (Apple Declared Age Range, iOS 26). | Apple | Apps get "under 13" or "13–15" from the OS and turn on their own teen protections. | Not an Openkin feature. Add "set the age-range sharing to Always" to the iOS checklist (OK-1012 / OK-1008). | **Checklist line.** |

**Not added, on purpose:** reading AI chats, social DMs or game chat (Bark-style). It is the biggest
competitor differentiator, and it is exactly what FR-6 and plan §3.5 rule out (s.184 risk,
stalkerware policies, teen trust). Openkin's answer is to block or limit the app, use alerts that
don't read content (§3 Step 3), and set up the platform's own controls (G4).

**Context:** Australia's under-16 social-media ban (from 10 Dec 2025) removed 4.7 M accounts but age
checks are weak and teens work around it. US app-store age laws (Texas, Utah, California,
Louisiana) are mostly blocked in court. Platform rules alone won't protect a child; device rules
still matter, which is Openkin's lane.

## Sources
- Round 2: [security.org, best parental controls 2026](https://www.security.org/parental-controls/best/); [Kidslen, Family Link vs Qustodio vs Bark vs Aura](https://kidslen.app/blog/family-link-qustodio-bark-aura-compared); [SafetyDetectives, Qustodio review](https://www.safetydetectives.com/?p=99450); [Qustodio new features](https://www.qustodio.com/en/blog/tag/new-features/); [Apple, tools for parents (Jun 2025)](https://www.apple.com/newsroom/2025/06/apple-expands-tools-to-help-parents-protect-kids-and-teens-online/); [Apple, age assurance Q&A](https://developer.apple.com/support/age-assurance); [Apple, Time Allowances](https://developer.apple.com/news?id=0d2gpmml); [TechCrunch, App Store age ratings](https://techcrunch.com/2025/07/25/apple-broadens-app-stores-age-rating-system); [Microsoft, improving Microsoft Family (Sep 2026)](https://blogs.windows.com/windowsexperience/2026/09/08/listening-to-families-improving-microsoft-family/); [Internet Matters, Microsoft Family Safety](https://www.internetmatters.org/parental-controls/smartphones-and-other-devices/microsoft-family-safety/); [All About Cookies, Roblox controls](https://allaboutcookies.org/roblox-parental-controls); [Bitdefender, ChatGPT parental controls](https://www.bitdefender.com/en-us/blog/hotforsecurity/chatgpt-now-has-parental-controls-what-parents-can-now-do-and-what-they-cant); [Sidley, children's privacy 2026](https://datamatters.sidley.com/2026/02/13/childrens-privacy-in-2026-from-australias-under-16-social-media-ban-to-a-shift-beyond-notice-and-consent-in-the-united-states/); [Bloomberg Law, teen workarounds](https://news.bloomberglaw.com/tech-and-telecom-law/australias-social-media-ban-meets-a-wave-of-teen-workarounds)
- [Pew Research, Teens, Social Media and AI Chatbots 2025](https://www.pewresearch.org/internet/2025/12/09/teens-social-media-and-ai-chatbots-2025/)
- [US Surgeon General, Social Media and Youth Mental Health advisory (2023)](https://www.hhs.gov/sites/default/files/sg-youth-mental-health-social-media-advisory.pdf)
- [NCMEC, sextortion data 2025](https://www.missingkids.org/blog/2026/ncmec-releases-new-sextortion-data-2025); [CyberTipline data](https://www.missingkids.org/cybertiplinedata)
- [Common Sense Media, Teens in the AI Era: Pornography and Sexual Content (2026)](https://www.commonsensemedia.org/sites/default/files/research/report/2026-teens-in-the-ai-era-pornography-and-sexual-content.pdf); [2022 report](https://www.commonsensemedia.org/research/teens-and-pornography)
- [CCDH, YouTube's eating-disorder recommendations (2024)](https://counterhate.com/wp-content/uploads/2024/12/CCDH.YoutubeED.Nov24.Report_FINAL.pdf); [CBS 60 Minutes coverage](https://www.cbsnews.com/news/youtube-anorexia-algorithm-60-minutes)
- [Common Sense Media, Talk, Trust and Trade-Offs: teens and AI companions (2025)](https://www.commonsensemedia.org/research/talk-trust-and-trade-offs-how-and-why-teens-use-ai-companions)
- [Pew Research, Teens and Cyberbullying 2022](https://www.pewresearch.org/internet/2022/12/15/teens-and-cyberbullying-2022/)
