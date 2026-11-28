# ADR-0002: Parent app as a PWA first, native later

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Product owner, engineering lead, designer

## Context
Parents mostly use a phone (brief). The PRD rules out a native parent app in R1 and R2 (§2 non-goals, A-2) and asks for an installable, responsive PWA (NFR-21) that shows the last Today offline (NFR-14) with web push as a Could (FR-40). One parent feature cannot be web: Apple keeps per-app iOS usage on the device, readable only through a DeviceActivityReport extension inside a native app (FR-72, R3). Two-way teen location (FR-65, R2) needs the parent's position.

## Decision drivers
- One codebase for parent UI while the team has no native engineers (RK-10).
- Mobile-first performance on a mid-range Android (NFR-10).
- Notifications that work without a store app (FR-39, FR-40).
- Apple's on-device data rule for iOS reports (FR-72).

## Options considered
1. **PWA first (Next.js), native parent mode only where the platform forces it.** Pros: ships with E1; one design system; no store review for the parent app. Cons: iOS web push only from a home-screen install (16.4+); no background location for the parent; no access to DeviceActivityReport.
2. **Native parent apps from R1 (Swift + Kotlin).** Pros: native push, background location. Cons: two more codebases before the value hypothesis is tested; native staffing does not exist.
2b. **React Native / Expo parent app (added v1.1, REC-8).** Pros: one TypeScript codebase reusing `packages/contracts` (zod) and the facts catalogue; native push on iOS without a home-screen install; background location; no native staffing beyond a Swift module for DeviceActivityReport (FR-72). Cons: store review and release cadence for the parent app; a second UI codebase next to the web app.
3. **Wrapped web app (Capacitor) in stores.** Pros: store presence, native push. Cons: store review for a thin wrapper; still no DeviceActivityReport without native Swift.

## Decision
Option 1. `apps/web` gains a web manifest, a service worker (cache-first for the shell, network-first for `/v1/family/today` with a stale copy marked "as of hh:mm", no cached writes), and a bottom tab bar on phones. Email is the default channel; web push is an optional nudge with no child data (ADR-0009), offered after a user action, with an Add to Home Screen prompt for iPhone parents. The iOS parent view (FR-72) is a parent mode inside the R3 iOS app, rendering per tier. The parent's location for teen two-way sharing (FR-65) is a **foreground snapshot** taken when the parent opens the Places screen with sharing on; this limit is disclosed.

## Consequences
- Positive: E1 delivers the parent app; offline read-only Today; no store dependency for parents.
- Negative: iOS parents who do not install to the home screen get email only; parent location is foreground only.
- Follow-ups: revisit a native parent app after R2 if push reach or location fidelity blocks retention (G-6 data).

## Links
NFR-10, NFR-14, NFR-21, FR-39, FR-40, FR-65, FR-72; ADR-0009; architecture §3.2 C1.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **RN/Expo named as the native option (REC-8):** see option 2b. Decision deferred to the **beta midpoint**, on measured data: the share of iOS parents with a home-screen install and push enabled, and request → answer latency by channel (push, email, in-app). Both metrics ship in E1. Data fetching and facts rendering live in a framework-agnostic `packages/client` so an RN app can reuse them.
- **Parent location for teen two-way sharing (R1-17):** a foreground snapshot only. The teen sees "Ana shared her location at 17:40" with its age; Places offers "Share my location now"; `parent_location_latest` is deleted 24 h after its timestamp (not 7 days); the parent is told before turning teen sharing on that their position updates only while Openkin is open. **R2 trigger** for a native parent location companion: teen two-way sharing used by > 20 % of location families with a median parent position older than 6 h. PRD v1.3 rewords FR-65/T3 to "the parent's last shared position".
