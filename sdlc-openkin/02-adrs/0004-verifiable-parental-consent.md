# ADR-0004: Verifiable parental consent via a Stripe card transaction, with a signed-form fallback and pluggable methods

- **Status:** accepted, amended in v1.1, v1.2 and v1.4.2 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Product owner (privacy officer by default), counsel (LQ-1), engineering lead

## Context
COPPA (2025 rule) requires verifiable parental consent before collecting a child's personal information; Law 25 requires parental consent for under-14s; the PRD makes VPC gate the first real child data for every family (FR-79, NFR-17, NFR-18c). R1 is a paid founding-family beta (FR-50), so a card payment already happens. Counsel's answers (LQ-1: methods, refundable charges, text plus, record retention; LQ-5: Stripe transfer) arrive after Phase 2, so the design must support both outcomes. The guardian tick box is an abuse safeguard, not consent (FR-10).

## Decision drivers
- An FTC-recognised method with low friction (G-1: ≤ 10 min to connect).
- No card data at Openkin; billing isolated from child data (LQ-5).
- Legal outcomes as configuration (NFR-25).
- A gate enforced server-side on every device path.

## Options considered
1. **Card used in a monetary transaction (the founding-family payment) via Stripe; signed consent form fallback reviewed by an operator; optional "text plus" if counsel allows.** Pros: recognised method; zero extra step for paying families; form covers comped families. Cons: depends on Stripe availability; form review needs operators (≤ 1 business day).
2. **Government ID check through a third-party vendor.** Pros: strong. Cons: a new processor with sensitive data, outside Canada in most cases; high friction; disproportionate.
3. **Knowledge-based or video-call verification.** Pros: recognised. Cons: costly, slow, poor UX.
4. **Email plus (consent by email with a delayed confirmation).** Pros: cheap. Cons: allowed only for internal use with no disclosure and weaker; likely insufficient for a monitoring product.

## Decision
Option 1. A `consent` module with `consent_records` (method, status, parent, payment intent id or form object key, reviewer, notice version, timestamps; never card data). `assertConsent(org)` is called by link approval and every `/v1/device/*` route → 403 `consent_required`. Methods are plug-ins listed in `config_flags.vpc_methods` per region and plan: `card` (Stripe Checkout webhook writes `verified`), `signed_form` (S3 upload → `/platform` review), `text_plus` (disabled until LQ-1 says yes), `seeded` (non-production only). Stripe metadata carries `organization_id` only.

## Consequences
- Positive: one flow for every region; counsel's answer flips configuration, not schema; the seeded record lets E1 build the gate and the "Confirm you're the parent" state before E3.
- Negative: a family that won't pay or sign cannot connect a device (intended, E9); operator workload for forms.
- Follow-ups: E3 builds checkout, webhook mapping and the review queue; retention of consent records (account + 3 y) confirmed by counsel; a later free plan needs a small refundable charge (LQ-1).

## Links
FR-3, FR-10, FR-50, FR-79, NFR-17, NFR-18c, LQ-1, LQ-3, LQ-5; architecture §6.1, §4.3.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Stripe specifics (R2-15):** Checkout with `payment_method_types=['card']`; consent becomes `verified` only on `payment_status = 'paid'` for a card charge; Stripe email receipts are on and `receipt_sent_at` is recorded (COPPA notice of the transaction); `billing_provider = "stripe"` and the family price in production; family return URLs; dual webhook secrets during rotation; metadata `organization_id` only (contract test).
- **Consent revocation (R1-16, R2-15):** `consent_records.status` gains `revoked`. A dispute with reason `fraudulent`/`unrecognized`, a rejected signed form, or a refund within the FR-80 window sets `rejected`/`revoked`. Effects: device ingestion and new links return 403 `consent_required`; **already-connected devices keep enforcing the cached signed rules** (a child is not freed by a chargeback) and keep receiving signed rules; **no tamper alerts** are raised for consent-gated devices; the parents are told (template `consent_status`, no child data); the change is audited. A device stops only on a signed `ended` lifecycle state (ADR-0008).
- **Configuration integrity (R2-5):** `seeded` and `text_plus` are refused by code in production unless counsel's flag is set; `vpc_methods` changes need two operators (`/platform`) and raise an alert.
- **Ban on re-signup after a misuse suspension (R2-9):** `account_bans` keyed on HMACs of the card fingerprint and payer email, checked at checkout and signup (E3).

## Amendments (v1.2, 2026-11-02, after the Batch 1 code reviews: CR2-3, CR2-4)

- **The family's consent state is the latest decision (CR2-3).** A record is decisive once `verified`, `rejected` or `revoked`; the decisive record with the latest transition (`updated_at`) wins. A revocation or rejection recorded after a verification therefore closes the gate whatever other records say (a second parent's verification, an older verified record, a dispute on a second payment intent). With no decisive record the state is `pending` if one is pending, else `none`. Records move forward only — `pending → verified | rejected`, `verified → revoked` — and `method`, `parent_id`, `organization_id`, `created_at` and a set `verified_at` never change (trigger `consent_records_transition`, migration 049).
- **Rule delivery after a revocation (CR2-4).** This ADR's "already-connected devices keep receiving signed rules" is the decision; architecture §5.3's blanket [VPC] marking is corrected to match. `GET /v1/device/family-rules`, `GET /v1/device/sync` and `POST /v1/device/heartbeat` (and `lifecycle-ack` when it ships) are gated `rule_delivery`: served while consent is verified **and** after a family that was once verified is revoked or rejected, so the child is not freed by a chargeback and the device can still receive a signed `ended`. A family never verified is refused there too (it has no connected device). Usage, requests and link approval stay gated on `verified`.

## Amendment (2026-11-02, PRD v1.4.2, after the PRD v1.4 recheck: RC14-1)

- **Consent revoked or rejected → removal protection off, rules kept.** When consent becomes `revoked` or `rejected`, already-connected devices keep receiving and enforcing the signed rules (as above: a chargeback doesn't free a child), and those rules carry `removal_protection: 'off'` (ADR-0016, release row (e)). Anyone can then remove Openkin from the device, which covers an enrolment made with a fraudulent card; the device is **not** sent a signed `ended` for this reason. While consent stays `revoked` or `rejected`, the server keeps `removal_protection` at `'off'` and refuses a parent's `PUT /v1/family/devices/:id/removal-protection {state:'on'}` with 403 `consent_required`. PRD FR-79 and FR-7 (e); architecture §6.6 and §16.1; stories OK-163a and OK-307.
