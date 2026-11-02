# ADR-0008: Signed rules delivery reuses the Ed25519 policy signing, with a long-poll nudge

- **Status:** accepted, amended in v1.1 (2026-11-02)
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
Option 1. The signed payload (`SignedFamilyRulesPayload`) gains `protected_domains`, `protected_apps`, `category_map_version`, `child {tier, language, timezone, adults}`, `facts` and `bonus_today`. The revision is `organizations.policy_revision`, bumped on every rule save, answer, pause and applied downgrade, with `NOTIFY rules_changed`. Desktop holds `GET /v1/device/sync` for ≤ 25 s; Android and iOS receive a data-only FCM/APNs nudge (ADR-0009) and then fetch. Devices verify the signature with the pinned key set (v1.1), check `type`, `schema`, `device_id` and `not_after`, and reject a revision below their floor; an equal revision must be byte-identical (v1.1, R1-20). Optimistic concurrency for parents uses a separate per-document `version` so that edits to one child do not make another child's editor stale.

## Consequences
- Positive: one verifier; offline enforcement from a verified cache; measurable propagation (`policy_receipts`).
- Negative: one signing key; rotation needs a protocol (a rotation message signed by the current key, dual-pinned) — not yet built.
- Follow-ups: ~~point the agent at `/v1/device/family-rules` (small change)~~ a new agent payload type, verifier and fetch loop (v1.1); ALB idle timeout ≥ 30 s; ~~key rotation before GA~~ key set before the first beta enrolment (v1.1).

## Links
FR-21, FR-29, FR-36, FR-56, FR-77, NFR-7, NFR-11; ADR-0009; architecture §6.3.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Honest agent scope (R1-10):** the agent's `PolicyDocument` (`rd-agent-core/src/policy.rs:411–428`) cannot read the family payload. E1 slice 1 adds a `FamilyRulesDocument` type, verifier, cache, `family-rules` fetch and the `sync` long-poll in `rd-agent-core`; FR-29 is "API built; agent client in E1 slice 1, completed in E2".
- **Key set pinned before the first beta device (REC-4, R2-20):** enrollment returns `signing_keys: [{key_id, public_key, status: current|next}]`; the envelope's `key_id` selects the key; a `key_rotation` message signed by the current key (in the heartbeat response) adds a new `next`. Rotation = promote `next`, issue a new `next`, revoke the old id. Signing moves to a **signer** task with no ingress (AWS KMS Ed25519 if available in ca-central-1, verified before the beta; otherwise keys readable only by the signer's role). `key_id` metrics; a yearly rotation exercise.
- **Payload type and version (R1-9):** `type: 'family-rules'` and `schema: 'family-rules.v1'` give domain separation from Track's policy envelope signed by the same key family; within a major version changes are additive.
- **Expiry and replay (R2-6):** the payload carries `issued_at`, `not_after` (issued + 8 d) and `server_time`. Past `not_after` the device is **stale**: it keeps the last restrictions, stops uploading, shows a notice, and stops enforcing after a further 30 days. The revision floor lives in a service-owned store a standard child account cannot write and is reported in the heartbeat; the server alerts `rules_stale` (lag > 10 min while heartbeating) and `rules_replay` (a reported revision lower than the last acknowledged). The org-wide revision moves on a sibling's change; this is benign and stated.
- **Revision rule (R1-20):** reject `revision < floor`; on equal, require identical bytes. `bonus_today` becomes `bonus: {local_date, minutes}`.
- **Lifecycle state (R1-16, R2-10):** the payload carries `lifecycle {state: active|ending|ended|paused, ends_at, reason}`. Removal, aged-out and operator suspension issue `ended` before revocation; lapse issues `ending` with `ends_at` 30 days out; a device stops only on a verified `ended`. A bare 401 keeps enforcing.
- **Inbox signal (counsel §4.4):** answers and alerts wake devices through `child_inbox`; `policy_revision` moves only when signed content changes.
- **Adults' emails (counsel §4.6):** the payload carries adults' names only.
