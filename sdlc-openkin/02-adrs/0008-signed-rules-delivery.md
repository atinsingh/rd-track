# ADR-0008: Signed rules delivery reuses the Ed25519 policy signing, with a long-poll nudge

- **Status:** proposed
- **Date:** 2026-11-02
- **Deciders:** Engineering lead

## Context
Devices must reject unsigned, tampered or older rules (NFR-7) and apply a change within 60 s at p95 (FR-29, NFR-11), and also enforce offline for ≥ 7 days (FR-56). The API already signs device policies with an Ed25519 key (`POLICY_SIGNING_KEY_PEM`, `signEd25519`), returns `{payload_b64, signature_b64, key_id}`, and pins the public key in the enrollment response; the Rust agent verifies that envelope (`rd-agent-core/src/policy.rs`). `GET /v1/device/family-rules` already signs the resolved family rules with the same key. Today devices learn of a new revision from the heartbeat (every minute), which cannot reliably meet a 60-s p95.

## Decision drivers
- Reuse proven code paths on both sides.
- 60-s propagation without battery-hungry polling on phones.
- Rules must carry everything the child client renders offline (protected list, adults' names, facts, bonus).

## Options considered
1. **Reuse the Ed25519 envelope; nudge via long-poll on desktop and data-only push on mobile.** Pros: same verifier; low latency; works offline from cache. Cons: long-poll connections to hold at scale.
2. **Unsigned rules over TLS.** Pros: simpler. Cons: a local proxy or tampered cache could loosen rules; fails NFR-7.
3. **WebSockets/SSE for everything.** Pros: push latency. Cons: new infra path on mobile where the OS kills sockets; long-poll suffices for desktop.
4. **JWS/COSE standard envelope.** Pros: standard. Cons: the existing envelope is already verified in Rust; changing it buys little now.

## Decision
Option 1. The signed payload (`SignedFamilyRulesPayload`) gains `protected_domains`, `protected_apps`, `category_map_version`, `child {tier, language, timezone, adults}`, `facts` and `bonus_today`. The revision is `organizations.policy_revision`, bumped on every rule save, answer, pause and applied downgrade, with `NOTIFY rules_changed`. Desktop holds `GET /v1/device/sync` for ≤ 25 s; Android and iOS receive a data-only FCM/APNs nudge (ADR-0009) and then fetch. Devices verify the signature with the pinned key, check `device_id`, and reject a revision ≤ the cached one. Optimistic concurrency for parents uses a separate per-document `version` so that edits to one child do not make another child's editor stale.

## Consequences
- Positive: one verifier; offline enforcement from a verified cache; measurable propagation (`policy_receipts`).
- Negative: one signing key; rotation needs a protocol (a rotation message signed by the current key, dual-pinned) — not yet built.
- Follow-ups: point the agent at `/v1/device/family-rules` (small change, needed for the E1 thin check, FR-21); ALB idle timeout ≥ 30 s; key rotation before GA.

## Links
FR-21, FR-29, FR-36, FR-56, FR-77, NFR-7, NFR-11; ADR-0009; architecture §6.3.
