# ADR-0003: Native Kotlin and Swift child apps rather than cross-platform

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, product owner

## Context
The child apps are mostly OS integration, not UI. Android needs a foreground service, UsageStatsManager, an AccessibilityService limited to foreground detection and the block overlay, a DNS-only VpnService, FCM and Play's monitoring-tool declarations (FR-58–FR-62, NFR-19). iOS needs FamilyControls `.child` authorization, ManagedSettings shields, DeviceActivity monitor and report **extensions**, and APNs (FR-68–FR-72), under Apple's Family Controls distribution entitlement. The desktop app is already Rust/Tauri (`agent/`). Battery targets are strict (NFR-20).

## Decision drivers
- Direct access to platform APIs and app extensions; store review predictability (RK-2).
- Battery and reliability (NFR-20, RK-3).
- Small child UI surface (home, ask for more, time's up, bedtime).
- Shared wire contracts (NFR-25) regardless of language.

## Options considered
1. **Native Kotlin (Android) and Swift (iOS).** Pros: first-class access to services, extensions and permissions; idiomatic store compliance; smallest runtime. Cons: two codebases; native hires needed (RK-10).
2. **Flutter or React Native with native modules.** Pros: shared UI. Cons: the hard parts (services, accessibility, VPN, DeviceActivity extensions, which run in tightly memory-limited processes) must be native anyway; an extra runtime costs battery and memory; extensions cannot host the cross-platform runtime.
3. **Kotlin Multiplatform for shared logic + native UI.** Pros: share rule evaluation. Cons: rule evaluation is small and server-resolved (`docs/adr/0003`: clients never resolve policy); adds build complexity for little gain.
4. **Reuse Rust core via FFI on mobile.** Pros: one enforcement core. Cons: the mobile enforcement primitives are OS APIs, not portable logic; FFI build cost.

## Decision
Option 1. Android in Kotlin, iOS in Swift. Both consume the same versioned contracts (`usage.v1`, signed family rules, requests, heartbeat), generated from `packages/contracts` (JSON Schema export) with contract tests against the API. The desktop stays Rust/Tauri.

## Consequences
- Positive: minimal runtime; store reviewers see platform-standard code; extensions are possible.
- Negative: three client codebases; staffing milestones (PRD §7.4) gate R2/R3.
- Follow-ups: JSON Schema export from zod in CI; a shared contract-test suite runnable against staging.

## Links
FR-58–FR-73, NFR-19, NFR-20, NFR-25, RK-2, RK-3, RK-10; architecture §3.2 C7, C8.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Contract tests include the Rust agent from E1 (R1-9, REC-3):** JSON Schema exported from the zod `usage.v1`, heartbeat, sync and `family-rules.v1` contracts is validated in CI against **Rust serde fixtures** in `rd-agent-core`, and a payload signed by the API in CI must verify in Rust. Kotlin and Swift join the same suite in R2/R3. The contract policy (schema tags, additive minors, `min_client_version`, API-first deploys) is in architecture §5.1.
