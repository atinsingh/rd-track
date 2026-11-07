# 02 — Openkin system architecture

**Version:** v1.2.4 · **Status:** v1.1.1 plus §16, the v1.2 amendment for PRD v1.4 (removal protection, ADR-0016; Apple HIG design system, ADR-0017), revised in v1.2.1 after the PRD v1.4 gate review ([01-prd-v1.4-review.md](01-prd-v1.4-review.md); decisions in [01-prd-v1.4-resolutions.md](01-prd-v1.4-resolutions.md)): §6.6, §8.2 S1 and T1, C1, C5 and §16; patched in v1.2.2 for the recheck's conditions ([01-prd-v1.4-recheck.md](01-prd-v1.4-recheck.md), RC14-1 – RC14-9): §5.3 heartbeat, §6.6, §16.1; v1.2.3 after the v1.2 code reviews (§16.1); **v1.2.4 for PRD v1.4.3** (two owner decisions of 2026-11-02: Android parity, LQ-10 non-gating and `REMOVAL_PROTECTION_DEFAULT` `on`; ADR-0016 rev 4): §8.2 T1, §16.1 · **Date:** 2026-11-02
**PRD:** [01-prd.md](01-prd.md) **v1.4.3** · **Brief:** [brief.md](brief.md) · **ADRs:** [02-adrs/](02-adrs/) 0001–0017 · **Inherited ADRs:** `docs/adr/0001`–`0003` (modular monolith, Postgres job queue, policy resolution)
**Reviews resolved:** [02-arch-review1.md](02-arch-review1.md) (R1-n), [02-arch-review2.md](02-arch-review2.md) (R2-n), [02-arch-counsel.md](02-arch-counsel.md) (REC-n). Every finding's resolution is in **Appendix A**.

**How to read this document**
- Every component, table and endpoint names the FR or NFR IDs it serves.
- **[E1]** marks what epic 1 builds or reworks (the parent web app plus the API it needs, and since v1.1 a thin slice through the Rust agent). **[E2]** is the child computer app, **[E3]** accounts, consent methods, billing and trust operations, **[R2]** Android and location, **[R3]** iOS. **[built]** is in the code today and E1 only keeps its tests green. **[beta gate]** must be done before the first real family, whatever epic builds it.
- "Child" = any minor profile. "Detail tier" = under the jurisdiction's teen age (13, or 14 in `CA-QC`). "Category tier" = teen (teen age to 17). The tier is the single input to visibility (ADR-0006).
- Grounding: statements about existing code cite the file (e.g. `apps/api/src/modules/family/service.ts:126`). §13.1 lists where today's code falls short of the PRD and what E1 changes.

### What changed in v1.1

| Area | Change | Findings |
|---|---|---|
| Email privacy | Family emails are rendered **only** from a generic template key; the email job never reads a notification's title or body. Lands in E1, not E3. | R1-1 |
| Visibility of stored artefacts | Alerts, in-app notifications, the weekly summary and exports are shaped by the tier **at read time**; the teen switch rewrites or purges stored detail in one transaction; exports are built from the visibility builders, never `SELECT *`. One persisted tier boundary. | R1-2, R1-18 |
| Tenancy fails closed | No scope = no rows. `'*'` works only for the worker's `rd_system` role, inside a logged `withSystemScope`. Unauthenticated routes get no tenant scope; cross-tenant lookups are six allow-listed `SECURITY DEFINER` functions. Routes declare an **audience**; family orgs reach an allow-list only. | R2-1, REC-1, R1-8, R2-11 |
| Database logs | No bind parameters or error details in Postgres logs; a stated retention for every log store. | R2-2, R2-13 |
| Breach detection and response | CloudTrail, GuardDuty, Security Hub, `data_access_log`, an affected-families query, bulk credential and key rotation, Law 25 / PIPEDA / COPPA notification steps, a drill before the beta (§8.4, ADR-0015). | R2-3 |
| Family tables | Every family table carries `organization_id`, FORCE RLS and composite FKs to `child_profiles`; a CI lint enforces it. | R2-4, REC-2 |
| Identity | ADR-0013: new tables key to `child_profiles`; children can never hold a password or tracking; target model of person, guardianship and household recorded. | REC-2 |
| E1 shape | E1 starts with **slice 1** through the existing Rust agent (rules → agent → usage → Today; ask → answer → bonus), with cross-language contract tests. Weekly partitioning deferred. | REC-3, R1-10, R2-12 |
| Signed rules | Key **set** pinned at enrollment (current + next) before the first beta device; `issued_at`/`not_after`; signed lifecycle state; payload type and schema version. | REC-4, R2-20, R2-6, R1-16, R1-9, R1-20 |
| Jurisdiction | ISO 3166 codes with `jurisdiction_rules`; `organizations.data_region`. | REC-5 |
| Tamper timing | Extension state from installation + an explicit uninstall signal + a 60-s liveness window + an out-of-cycle heartbeat; the case (b) alert is written inline. NFR-12 target unchanged; FR-57 amended. | R1-11 |
| Track residue | Children are created with `tracking_enabled = false` (and a CHECK), Track capture routes are unreachable for family credentials, Track capture columns are dropped by the beta gate; NFR-1 amended. | R1-15 |

### What changed in v1.1.1 (patch notes, 2026-11-02)

No component, flow or decision is reversed. These notes close the recheck's Majors and Minors and the stories reviews' architecture items; the stories that build each one are named.

| Area | Change | Findings · stories |
|---|---|---|
| **Keep-list records (RC-7)** | `consent_records`, `guardian_attestations`, `device_attestations` and `child_acknowledgements` form the **keep-list**: `organization_id NOT NULL` and FORCE RLS like every family table, but **no FK to `child_profiles` or `devices`** (a `BEFORE INSERT` trigger `family_assert_same_org` checks the child or device belongs to the row's organisation). `eraseChild` therefore cannot cascade into them; they are deleted at account closure + 3 y. The migration lint enforces "no cascading FK" for the keep-list (§3.3, §4.3). | RC-7, stories S1-2 · OK-161, OK-103, OK-144a |
| Public writes (RC-1) | A `public` route writes tenant rows only after an allow-listed definer function verifies a secret and returns one `organization_id`; the route then runs in `withScope(thatOrg)`. Signup uses the named definer write function `rd_signup_create_org`. One isolation test per public writer (§5.1). | RC-1 · OK-155 |
| Definer allow-list (RC-5, RC-6) | **Seven** pre-auth lookups (the six of v1.1 plus `rd_uninstall_nonce`), plus `rd_audit_purge`, the public write functions and `rd_incident_scope`; every definer function is **owned by `rd_system`** and pins `search_path` (§5.1). | RC-5, RC-6 · OK-101b |
| Breach-scoping principal (RC-2) | The affected-families query runs as the definer function `rd_incident_scope()` owned by `rd_system`, EXECUTE granted only to the read-only role `rd_incident`, called only from the `SYSTEM_JOBS` entry `incident.scope` started from `/platform` with two-person approval; `'*'` stays true for `rd_system` only (§8.4). | RC-2, stories S1-11 · OK-401 |
| Every family email (RC-10, second half) | `FAMILY_EMAIL_TEMPLATES` is the registry of **every** email a family member can receive (adds `deletion_certificate` and reserved E3/E7 keys). The sender refuses a family recipient's email unless it was built by `familyEmail()` from a registry key; no organisation name anywhere; the deletion certificate email carries no certificate text. The CI privacy test renders every sendable key (§5.6). | RC-10, stories S1-1 · OK-159 |
| Trigger messages (RC-10, first half) | `teen_detail_forbidden` and `protected_resource` raise with the code as the whole message, never a domain, app or id (§4.3). | RC-10 · OK-105b |
| Global allow-list (RC-11) | `data_access_log` (readable only by `rd_platform` and `rd_system`) and `child_tombstones` join the global allow-list (§4.3). | RC-11 · OK-103 |
| Metrics (RC-9) | `parent_push_enabled_share{platform}` and `request_to_answer_seconds{channel}` added to §9. | RC-9 · OK-151 |
| Link-code TTL (RC-3) | **5 minutes confirmed** (R2-8); PRD v1.3.1 now matches. No change to §3.3, §4.2, §6.2 or §8.2 S5. | RC-3 · OK-109a |
| Device notices | Names only, no email, on the device (§5.3 unchanged); PRD FR-1 v1.3.1 now matches. | stories S1-5 · OK-113, OK-201 |
| Heartbeat contract | `heartbeat.v1` (§5.3, "E1 contract") is owned by story OK-156; the agent's link/enroll client by OK-157. | stories S2-4, S2-5 |
| Tombstone check | The downgrade-protection check for a removed teen's device runs at **link approval** (§5.2 children row), not at child creation, which involves no device. | stories S2-2 · OK-110b |

### What changed in v1.2.4 (patch notes, 2026-11-02)

PRD v1.4.3 records two owner decisions made after v1.4.2 (the owner: "Android should have parity, parent can control the removal and only under age less 18 kids should be subjected to avoid lawyer part."). ADR-0016 is at rev 4.

| Area | Change | Findings · stories |
|---|---|---|
| Android (§16.1, §8.2 T1) | **Parity with the computers (Q-19 closed, yes).** Device admin plus the accessibility **removal guard** (FR-59): it matches Openkin's own label or package name in the accessibility nodes of `com.android.settings`, `com.google.android.packageinstaller` / `com.android.packageinstaller` and the lab's OEM equivalents, and covers those screens with "Only a parent can remove Openkin" (Ask a parent / Enter parent code). Approval (10 min) or the one-time parent code unlocks a removal. Narrow, recorded exception to the no-text rule: Openkin's label or package only, those screens only, on the device, nothing stored, logged or sent, no other app's text; a code-review item and a fake-tree unit test. Release rules unchanged; the guard stands down while protection is off or a window is open. Residual paths: safe mode, factory reset, adb, Developer options (silence, permission heartbeat). No Device Owner. Play stays RK-19 (pre-review before R2; fallback the v1.4.2 design). | Q-19, owner 2026-11-02 · OK-511 |
| Gates (§16.1) | **LQ-10 no longer gates** OK-220, OK-221, OK-511 or turning protection on; it is a non-blocking advisory (counsel review before launch in Québec). Protection applies only to minors (FR-3) and lifts at `protection_until`. | owner 2026-11-02 · OK-220, OK-221, OK-511 |
| Default (§16.1) | `REMOVAL_PROTECTION_DEFAULT` defaults to **`on`** (`apps/api/src/config.ts`, `.env.example`). The column default stays `'off'` as a safe fallback only; enrolment always writes the flag's value. | owner 2026-11-02 · OK-163a |
| Child line (§16.1) | The Android child line, state `on`, is "Only a parent can remove Openkin." | FR-7 · OK-129, OK-511 |

### What changed in v1.2.2 (patch notes, 2026-11-02)

Applies the conditions of the PRD v1.4 recheck (`01-prd-v1.4-recheck.md`, pass with conditions) with PRD v1.4.2 and ADR-0016 rev 3.

| Area | Change | Findings · stories |
|---|---|---|
| Release row (e) (§6.6, §16.1) | A signed `removal_protection: 'off'` (the parent's toggle, or consent revoked or rejected) lifts protection while the rules keep enforcing; while consent is revoked or rejected the server keeps `'off'` and refuses `PUT … {on}` with 403 `consent_required` (ADR-0004 amendment). | RC14-1 · OK-163a, OK-307 |
| Step-up on the toggle (§16.1) | `PUT /v1/family/devices/:id/removal-protection` needs step-up (≤ 5 min, else 403 `step_up_required`), is audited and notifies the co-parent. | RC14-2 · OK-163a, OK-164 |
| Effective protection state (§5.3, §16.1) | The heartbeat carries `protection: {state: 'on'\|'off'\|'unsupported', reason}`; the child's line comes from it plus the signed `removal_protection`; "only a parent" only when the state is on. The standard-account computer line names the admin escape. | RC14-3, RC14-6 · OK-129 |
| iOS lapse (§16.1) | `revokeAuthorization` only on `ended`, `released` or `protection_until`, never on the lapse; the lapse shows "Ask a parent in Family Sharing to approve removing Openkin". | RC14-4 · OK-807 |
| Trusted time (§6.6, §16.1) | The lapse and `protection_until` run on trusted time (highest verified `issued_at` + monotonic uptime since; persisted, never decreasing, paused while off). | RC14-5 · OK-163a, OK-220, OK-511, OK-807 |
| Code removal end state (§16.1) | `removal-started {via:'code', counter}` ends the device when the counter is an unused TOTP step; 409 only with neither an open approval nor a valid counter. | RC14-7 · OK-163a |
| macOS profile (§16.1) | The profile's removability by a standard user is to verify in the lab (OK-220); setup explains the "managed" notice. | RC14-8 · OK-220 |
| Default (§16.1) | `REMOVAL_PROTECTION_DEFAULT` server flag (`off` until LQ-10 clears, then `on`; **superseded in v1.2.4: defaults to `on`**); column default `'off'`; enrolment writes the flag's value. Migration **051** (was "045", already taken). | RC14-9 · OK-163a |
| Stories | OK-163 is split: OK-163a (Batch 2: migration 051, signed fields, verifier release logic, approval, code and toggle routes with step-up, `removal-started`, stored `removal_attempt` events) and OK-163b (Batch 2b: the case (d) alert and the `removal` request kind). | — |

### What changed in v1.2.1 (patch notes, 2026-11-02)

§16 (v1.2) added removal protection and the design system for PRD v1.4. v1.2.1 applies the decisions on the PRD v1.4 gate review (`01-prd-v1.4-resolutions.md`).

| Area | Change | Findings · stories |
|---|---|---|
| Release (§6.6, §16.1) | Protection lifts only on a verified `ended`, a new verified `released` (misuse suspension only), the lapse at `not_after` + 7 days, or `protection_until`; a bare 401 and `paused` never release it. Consent revoked or rejected keeps the rules (ADR-0004) with `removal_protection: 'off'` (rev 2). | V14-1, V14-2 · OK-163, OK-220, OK-511, OK-807 |
| Approved removal (§16.1) | `POST /v1/device/removal-started` ends the device (`removed_with_approval`) and closes silence monitoring. | V14-12 · OK-163 |
| Parent code (§16.1) | Step-up on both parent routes; idempotent code route with per-view audit and a co-parent notice; current step only; monotonic lockout; secret only in the SYSTEM/root store or Keystore; anti-replay on `issued_at`. | V14-10, V14-25 · OK-163, OK-164, OK-221 |
| Desktop (§8.2 S1, T1; §16.1) | An OS admin can always uninstall with the admin password alone, reported as case (d); browser policy in the child's own scope; no service-ACL claim. | V14-3, V14-8 · OK-220 |
| Android and iOS (§16.1) | Android is a speed bump plus an alert (no Device Owner, no text reading; **superseded in v1.2.4: Android parity with the removal guard**); iOS calls `revokeAuthorization` on release and has no code entry. | V14-5 – V14-7, V14-9 · OK-511, OK-807 |
| Design (C1, §16.2) | C1 describes the HIG look (tokens, self-hosted Inter, bottom confirm buttons, the 1024 px sidebar). | V14-11, V14-16, V14-19 · OK-162 |

---

## 1. Context

```mermaid
flowchart TB
  subgraph People
    P["Parent (1–2 per family)<br/>phone first, PWA"]
    C["Child under 13/14"]
    T["Teen 13/14–17"]
    O["Support operator<br/>/platform console"]
    X["Non-user at risk<br/>(adult on an enrolled device)"]
  end

  subgraph Openkin["Openkin (AWS ca-central-1)"]
    WEB["Parent web app / PWA<br/>Next.js 16"]
    API["API + worker<br/>Fastify, Postgres RLS"]
  end

  subgraph ChildClients["Child clients (always visible)"]
    DESK["Computer app<br/>Tauri/Rust + browser extension"]
    AND["Android app (Kotlin)"]
    IOS["iOS app (Swift, Family Controls)"]
  end

  CIRA["CIRA Canadian Shield<br/>(family DNS, Canada)"]
  SES["Amazon SES<br/>(ca-central-1)"]
  PUSH["Push services<br/>Web Push · FCM · APNs"]
  STRIPE["Stripe<br/>Checkout · Portal · Tax (US)"]
  APPLE["Apple Screen Time<br/>(on device)"]

  P --> WEB --> API
  O --> API
  X -- "Report misuse (no account)" --> API
  C --> DESK
  T --> DESK
  C --> AND
  T --> AND
  C --> IOS
  T --> IOS
  DESK -- "signed rules, usage, requests, heartbeat" --> API
  AND --> API
  IOS --> API
  DESK -- "domain lookups (DoH)" --> CIRA
  AND -- "DNS only (VpnService)" --> CIRA
  IOS --- APPLE
  API -- "no child data" --> SES --> P
  API -- "data-only nudge" --> PUSH
  PUSH --> WEB
  PUSH --> AND
  PUSH --> IOS
  API -- "parent billing only" --> STRIPE
  STRIPE -- "webhook: payment = VPC" --> API
```

| Actor or system | Relationship | Data crossing the boundary | Trace |
|---|---|---|---|
| Parent | Uses the PWA; owns the account; is the consent giver | Parent PII; rules; answers | FR-10, FR-79, NFR-21 |
| Child / teen | Uses the child app; sees "What my parent can see" | Usage aggregates, requests, heartbeats | FR-1, FR-2, FR-45 |
| Operator | `/platform` console (exists) | Misuse queue, consent-form review, data rights | FR-9, FR-51, FR-79 |
| Non-user at risk | Public misuse form, named notices on device | A report | FR-1, FR-9, RK-15 |
| CIRA Canadian Shield | Family DNS filter for child devices | Looked-up domains + device public IP; no account IDs | FR-26, §7.2, LQ-6, ADR-0005 |
| Amazon SES | Transactional email | Parent email + generic text, **no child data** | FR-39, NFR-4 |
| Push services | Wake PWA / apps | Encrypted, data-only nudge; push token (a device identifier) | FR-29, FR-40, FR-62, NFR-4 (v1.2), ADR-0009 |
| Stripe | Billing and primary VPC method | Parent billing data only | FR-50, FR-79, LQ-5, ADR-0004 |
| Apple Screen Time | iOS enforcement and the parent report | Nothing leaves the device except thresholds and totals | FR-68–FR-72 |


## 2. Quality attributes

The NFRs that shape the design, the target, and the mechanism that meets it.

| Attribute | NFR / FR | Target | Design response |
|---|---|---|---|
| Privacy: no content, no input, no URLs | NFR-1 (v1.3), FR-6 | 0 forbidden fields accepted; no column able to hold a child's content, input counts or a visited URL | Strict zod contracts (`z.strictObject`), `domain`-only fields with a regex that rejects `/ ? #`; children are created with `tracking_enabled = false`, enforced by a CHECK; Track capture routes are not in the family audience (§5.1); a **schema deny-list test** greps `information_schema.columns` for content/input/URL-capable columns reachable by family data; Track capture columns are dropped by the beta gate (§13.1). A CI test posts forbidden fields to every device endpoint. |
| Privacy: teen tier and protected resources | NFR-2, FR-5, FR-77 | 0 teen detail rows stored or served; 0 protected rows | Tier from one persisted boundary (`child_profiles.category_tier_from`); detail dropped at ingestion; **every read of stored artefacts (alerts, notifications, summary, exports) shaped at read time** by `visibility`; DB trigger refuses detail inserts for a category-tier child and protected domains; teen switch purges or rewrites stored detail in one transaction (ADR-0006). |
| Email and push carry no child data | FR-39, NFR-4 | 0 child names, notes, sites, apps, categories or family names in any email or push | Family email = a generic template key rendered from the catalogue; the email job never reads `notifications.title/body` (§5.6); push is data-only (ADR-0009); a CI test renders every queued email for the seed and greps for seeded child data. |
| Retention | NFR-3, FR-8 | Per table, nightly, lag ≤ 24 h; backups ≤ 35 d; logs per §8.5 | Per-table policy in §4.4 (DELETE by indexed `local_date`; partitions only past a volume trigger); erasure ledger replayed after restore; AWS Backup vault ≤ 35 d; audit purge via a `SECURITY DEFINER` function; every log store has a stated retention. |
| Residency and processors | NFR-4 (v1.3) | All primary data in ca-central-1; named processors only | AWS ca-central-1 only; `organizations.data_region = 'ca'` carried in the request context for a later cell; CloudFront static assets only; SES in region; push payloads carry no child data. |
| No third-party SDKs | NFR-5 | 0 analytics/crash SDKs | Self-hosted metrics (CloudWatch, in region); CI dependency allow-list; egress test of child apps. |
| Tenant isolation | NFR-6 | Cross-family read → 404; no code path sees two families by default | **Fail-closed scope** (no scope matches nothing; `'*'` only for `rd_system` inside `withSystemScope`), `organization_id` + FORCE RLS on every family table, composite FKs, route audiences (allow-list), one isolation test per endpoint and per cross-family job (ADR-0014). |
| Integrity of rules | NFR-7, FR-29 | Unsigned, old or expired rules rejected; revocation ≤ 60 s; key rotatable without re-enrolment | Ed25519 envelope with a pinned **key set**, `key_id`, payload `type`/`schema`, monotonic revision, `issued_at`/`not_after`, signed lifecycle state; revision floor in service-owned storage; device-credential cache TTL 60 s (ADR-0008). |
| Security controls | NFR-8 | ASVS L2 auth; MFA; rate limits | Existing session cookie, CSRF header `x-rd-csrf`, TOTP + recovery codes; AWS WAF on the ALB; per-credential limits on device routes in a shared store (§8.1). |
| Audit | NFR-9, FR-47 | Every sensitive action audited | `audit_logs` (1 y, purged by a definer function); `view_log` for "who looked"; `data_access_log` for operator, export and bulk reads (§8.4). |
| Breach detection and response | NFR-26 | Detect, scope and notify a serious incident; ≤ 72 h target | CloudTrail (org trail to a locked log-archive account), GuardDuty (RDS, S3, ECS runtime), Security Hub; affected-families query; containment levers; regime notification matrix; incident register; drill before the beta (§8.4, ADR-0015). |
| Performance | NFR-10 | API p95 ≤ 300 ms with 10k families; LCP ≤ 2.5 s | Daily pre-aggregated usage tables, indexes on `(organization_id, child_id, local_date)`; server components with streaming; no client chart libraries on first paint; 2xx device calls not logged. |
| Propagation | NFR-11, FR-29, FR-36 | Rule/answer → device p95 ≤ 60 s; request → parent p95 ≤ 10 s | Long-poll `/v1/device/sync` fed by `LISTEN rules_changed` (rules) and `LISTEN child_inbox` (answers, alerts); push nudges on mobile; notification written in the request's transaction. |
| Tamper | NFR-12, FR-38, FR-57 (v1.3) | ≤ 35 min (silence), ≤ 5 min (reported) | Extension state from **installation** per browser plus an explicit uninstall signal; liveness window 60 s while the browser runs; heartbeat 60 s **plus an out-of-cycle heartbeat on any state change**; case (b) alert written **inline** in the heartbeat handler; silence sweep every minute. Budget: detect ≤ 90 s + deliver ≤ 5 s + write ≤ 5 s (§6.7). |
| Availability | NFR-13, NFR-14 | 99.5 %/month; RPO ≤ 24 h, RTO ≤ 4 h; offline ≥ 7 d | Multi-AZ RDS with PITR; cross-account AWS Backup vault; quarterly restore drill; ECS across 2 AZs with liveness (`/livez`) separate from readiness; devices enforce cached signed rules until `not_after` (8 d) and then a defined stale state. |
| Accessibility, i18n, design | NFR-15, NFR-16, NFR-22 | WCAG 2.2 AA, EN/FR parity, board match | Server returns **facts**, clients render text in the reader's language (ADR-0006); catalogue parity check in CI; axe in Playwright. |
| Maintainability | NFR-25 | Versioned contracts; legal outcomes as configuration | `packages/contracts` is the only wire definition; **contract policy** (§5.1): `schema` tags, additive minors, `min_client_version`, API-first deploys; JSON Schema exported from zod and validated against **Rust** (E1), Kotlin and Swift fixtures; `config_flags` and `jurisdiction_rules` for legal outcomes, written only through `/platform` with two-person approval. |
| Observability | NFR-23 | Named metrics; no child data in logs; actionable alerts | §9: pino redaction + log-scrubbing test that also greps the **Postgres log**; Postgres logs without parameters; alarms codified in Terraform with severity and runbook, Sev-1 paged. |

## 3. Containers and components

### 3.1 Container view

```mermaid
flowchart LR
  subgraph AWS["AWS ca-central-1 (VPC, 2 AZs)"]
    ALB["ALB (TLS)"]
    CF["CloudFront<br/>static assets only"]
    subgraph ECS["ECS Fargate"]
      WEBC["web: Next.js 16<br/>parent PWA + /platform"]
      APIC["api: Fastify 5"]
      WRK["worker: same codebase<br/>jobs + schedulers"]
    end
    RDS[("RDS PostgreSQL 16<br/>Multi-AZ, RLS")]
    S3[("S3 (SSE-KMS)<br/>consent forms, exports")]
    SM["Secrets Manager<br/>signing key, Stripe, VAPID, FCM, APNs"]
    CW["CloudWatch logs/metrics/alarms"]
    SESC["SES"]
  end
  Browser["Parent browser / installed PWA"] --> CF
  Browser --> ALB
  ALB -- "/*" --> WEBC
  ALB -- "/v1/*, /platform/v1/*" --> APIC
  WEBC -- "server-side fetch /v1" --> APIC
  Devices["Child apps"] --> ALB
  APIC --> RDS
  WRK --> RDS
  APIC --> S3
  WRK --> S3
  WRK --> SESC
  WRK --> PUSHX["Web Push · FCM · APNs"]
  APIC --> SM
  WRK --> SM
  APIC -.-> CW
  WRK -.-> CW
  APIC --> STR["Stripe"]
```

The `api` service connects as `rd_app` (parent and device routes) and, for `/platform/v1/*` only, through a second pool as `rd_platform`. The `worker` connects as `rd_system`. None of the three is a superuser, has `BYPASSRLS` or owns a table (ADR-0014).

### 3.2 Container catalogue

| # | Container | Technology | Responsibilities | Owned data | Epic | Trace |
|---|---|---|---|---|---|---|
| C1 | **Parent web app / PWA** (`apps/web`) | Next.js 16, React 19, CSS modules with the Apple HIG design tokens (`docs/design/design-system.md`, ADR-0017; light and dark), the system font stack with a self-hosted, subset Inter, service worker, web manifest | The seven E1 screens (Today, a child's day, Rules, Requests and alerts, Activity under-13 and teen, Add a child, Connect devices); the `/connect` approval page; offline read-only Today; the HIG look: inset grouped lists on `#F2F2F7`, large titles, sheets with a filled bottom confirm button, the HIG tab bar on phones and the 260 px HIG sidebar at ≥ 1024 px; no drawn status bar or home indicator. Renders server-provided **facts and tier-shaped DTOs only**; it never decides what a teen's parent may see. Data fetching and facts rendering live in a framework-agnostic `packages/client` so a later native parent app reuses them (REC-8 seam). | None (session cookie; a read-only cache of the last Today in the service worker) | **[E1]** | FR-13, FR-17, FR-21–FR-26, FR-30–FR-32, FR-36, FR-37, FR-43, FR-44, NFR-14, NFR-15, NFR-21, NFR-22 |
| C2 | **API** (`apps/api`, HTTP entry) | Fastify 5, TypeScript, zod from `packages/contracts`, `pg` | Auth (user, device, platform), route audiences, consent gate, visibility enforcement, rules, ingestion, requests, alerts, who-looked, device linking with attestation, signed rules, long-poll sync. Keeps **no in-process state in device routes** other than the `sync` revision cache, so the device traffic class can be split out later (REC-6 seam). | All Postgres tables (through RLS) | **[E1]** for modules marked below | FR-2–FR-6, FR-13–FR-47, FR-77–FR-79, NFR-1–NFR-11 |
| C3 | **Worker** (`apps/api/src/worker.ts`) | Same codebase; Postgres job queue (`docs/adr/0002`); **2 tasks** in production (claims with `SKIP LOCKED`) | Request expiry, pending-downgrade apply, retention, audit purge, notification fan-out (email, push), tamper silence sweep, teen switch and aged-out jobs, Stripe lifecycle, erasure-ledger replay. Cross-family jobs select ids in `withSystemScope`, then process **each family inside `withScope(org)`**. | `jobs` | **[E1]** (expiry, downgrade apply, retention, notify fan-out with generic email); **[E2]** silence sweep; **[E3]** teen switch, aged-out, billing | FR-4, FR-8, FR-16, FR-16b, FR-36, FR-38, FR-39, FR-80, NFR-3 |
| C4 | **PostgreSQL** | RDS PostgreSQL 16, Multi-AZ, KMS-encrypted, RLS (`rd_org_visible`, fail-closed from 031) | System of record; tenant isolation; detail/protected triggers; `LISTEN/NOTIFY` for revisions and inboxes. Parameter group logs durations and statement text with placeholders only (§8.5). | Everything in §4 | **[E1]** migrations 031–037 | NFR-1–NFR-3, NFR-6, NFR-13 |
| C5 | **Child computer app** (`agent/`) | Rust workspace (`rd-agent-core`, `rd-agent`, `rd-agent-desktop`/Tauri tray), SQLite outbox, OS keyring / service-owned store (the removal secret only in the SYSTEM/root store, never a per-user keyring; §16.1) | First-run, sign-in and weekly notices; tray home ("What Ana can see"); enforcement (budget, routines, lock, always-allowed, protected); heartbeat 60 s plus out-of-cycle on change; usage aggregation per local day; ask for more; offline until `not_after`; clock-change detection; native-messaging host for the extension. **E1 slice 1** adds a `FamilyRulesDocument` type and verifier (key set, `type`, `schema`, `not_after`), the `family-rules` fetch, the `sync` long-poll, a minimal `usage.v1` producer (total and categories from its existing aggregation) and request/answer display; the family mode never starts Track capture. | Local cache of signed rules, revision floor (service-owned), outbox | **[E1]** slice 1; **[E2]** the rest | FR-1, FR-7, FR-29, FR-53–FR-57, FR-81–FR-83 |
| C6 | **Browser extension** (`agent/browser-extension`) | MV3, Chrome + Edge (Firefox FR-55b) | Category check via the family resolver (DoH) with a local verdict cache; **gambling blocked locally from the signed `gambling` list** (the resolver has no gambling category, ADR-0005); domain block/allow lists; SafeSearch/Restricted Mode; block page with "Ask to unblock"; **detail tier only:** site minutes and YouTube titles (flag); **category tier:** maps domain → category locally from the signed category map and reports category minutes only; liveness ping every 30 s to the native host; `chrome.runtime.setUninstallURL` registered with a per-install nonce (explicit uninstall signal, §6.6); local-only `protected_focus` on/off to the native host (never uploaded) so protected time is not counted. | Verdict cache (memory) | **[E2]** | FR-26, FR-26b, FR-35, FR-42, FR-55, FR-77, FR-81 |
| C7 | **Android child app** | Kotlin, foreground service, UsageStatsManager, AccessibilityService (foreground detection + overlay only), VpnService (DNS only), FCM, Fused Location | Same contracts as C5; `isMonitoringTool=child_monitoring`; persistent notification; permission states in heartbeat; sites "visited, no minutes". | Local cache, outbox | **[R2]** | FR-18, FR-19, FR-58–FR-62, FR-64–FR-67 |
| C8 | **iOS app** (child mode + parent mode) | Swift, FamilyControls (`.child`), ManagedSettings, DeviceActivity monitor + report extensions, Core Location, APNs | Shields and schedules on device; sends threshold events and totals only; parent mode renders DeviceActivityReport per tier. | On device only | **[R3]** | FR-68–FR-73 |
| C9 | **Family DNS resolver** | CIRA Canadian Shield **Family** (DoH) — chosen; fallback: self-hosted resolver on ECS in ca-central-1, **built and load-tested before the beta** | Blocks the resolver's own set (malware, phishing, adult content). Protected domains are never sent to it: the extension skips the DoH query and the browser resolves them through the OS resolver; Openkin sends and stores nothing about them. Endpoint chosen from a **signed, built-in list** delivered in the rules. | None in Openkin | **[E2]** config; **[R2]** Android; **[beta gate]** fallback | FR-26, FR-60, FR-77, LQ-6, ADR-0005 |
| C10 | **Email** | Amazon SES v2 (`infra/terraform/modules/email`), templates in `apps/api/src/email/templates.ts` | **Family emails:** a fixed set of generic templates (`new_request`, `needs_attention`, `account_security`, `consent_status`) in EN/FR with a link to a generic page; never a child name, family name, note, site, app or category (§5.6). | `notifications.email_template` | **[E1]** (the guard and templates); E3 adds the remaining account emails | FR-39, FR-41, NFR-4 |
| C11 | **Push** | Web Push (VAPID, sent by the worker), FCM HTTP v1, APNs token auth | Data-only nudges: `{"t":"sync"}` / `{"t":"inbox"}`; the client then fetches over the API. | `push_subscriptions` | **[E3/C]** web push (FR-40); **[R2]** FCM; **[R3]** APNs | FR-29, FR-40, FR-62, NFR-4, ADR-0009 |
| C12 | **Stripe** | Hosted Checkout (`payment_method_types=['card']`), Customer Portal, Stripe Tax, email receipts, webhooks (`/v1/webhooks/billing/stripe` exists) | Founding-family subscription; a **paid card charge** is the VPC record source; disputes and refunds feed consent state (ADR-0004). | `subscriptions`, `billing_webhook_events`, `consent_records` (ref only) | **[E3]** | FR-50, FR-79, FR-80, ADR-0004 |
| C13 | **Operator console** (`/platform`, exists) | Next.js + `platform` routes on the `rd_platform` pool | Misuse queue, consent-form review, device suspension, data rights, global-table editors (two-person approval), incident register. Family data only inside an active support grant (`withGrantScope`), logged to `data_access_log`. | `misuse_reports`, consent review fields, `incident_register` | **[E3]** (editors and register **[beta gate]**) | FR-9, FR-51, FR-79, NFR-26 |
| C14 | **Object storage** | S3 (SSE-KMS), MinIO locally; consent forms in a **separate versioned bucket with object lock** (governance, account + 3 y) | Signed consent forms, data exports (7-day expiry) | — | **[E3]** | FR-51, FR-79 |
| C15 | **Security baseline** (new Terraform module `security-baseline`) | Organisation CloudTrail → log-archive account (S3 object lock, 1 y), GuardDuty (RDS, S3, ECS runtime), Security Hub + AWS Config (FSBP), AWS WAF on the ALB, AWS Backup vault in a separate account | Detection, investigation, edge protection, backup isolation (§8.4). | Logs and backups only | **[beta gate]** | NFR-8, NFR-13, NFR-26 |

### 3.3 API components (modules in `apps/api/src/modules`)

ADR inherited: modules are folders exporting a service and a route plugin (`docs/adr/0001`). New modules are listed in bold.

| Module | Status | Responsibility | Epic | Trace |
|---|---|---|---|---|
| `auth` | built → reworked | Sessions, MFA, password reset, device credential auth. E1: lookups go through allow-listed `SECURITY DEFINER` functions (`rd_auth_device`, `rd_auth_session`, `rd_login_lookup`, `rd_email_exists` replacing `existsAnywhere`), 60-s credential cache, credential rotation via heartbeat. | **[E1]** | NFR-6, NFR-7, NFR-8 |
| `family` | built → reworked | Children CRUD (`createChild` sets `tracking_enabled = false`, `family/service.ts:126`), rules documents with `always_allowed_apps`, resolver resolved **per sub-field** for `web` and `daily_budget.<weekday>` and unioned with `rule_grants`; per-document `version`; downgrade protection; `childDay` replaces `childToday` (the `/today` route is deleted). | **[E1]** | FR-4, FR-13, FR-14, FR-21–FR-28, FR-32 |
| **`visibility`** | new | `tierAt(child, instant)` reading `child_profiles.category_tier_from` (the only tier implementation; `ChildDTO.teen` and the trigger use the same column); `shape*()` builders per surface, including **`shapeAlert`, `shapeNotification`, `shapeSummary`, `shapeExport`** for stored artefacts; the ingestion filter. Every parent, device, notification and export read of child data calls it. | **[E1]** | FR-5, FR-31, FR-32, FR-37, FR-43–FR-45, FR-51, NFR-2, ADR-0006 |
| **`facts`** | new | Builds `RuleFactsDTO` (structured facts with coverage qualifiers, including `apps_always`, `web.gambling: 'openkin_list'`) and `TransparencyDTO` for the parent preview, the device endpoint and summaries. | **[E1]** | FR-2, FR-30, FR-82, NFR-16 |
| **`protected`** | new | Server-owned protected-resources list per jurisdiction (EN/FR names); block-list refusal (422); ingestion drop; included in signed rules. | **[E1]** | FR-77, LQ-8, ADR-0012 |
| **`categories`** | new | Global `category_map` and signed lists (`category_map`, `gambling`) with versions; curator write path through `/platform`. | **[E1]** | FR-26, FR-31, FR-37, FR-43, FR-44, ADR-0011 |
| `ingestion` (Track) | built, **not in the family audience** | Track's `/v1/ingestion/event-batches` and sessions are `audience: 'business'`; a family device gets 403 `not_available`, which the agent treats as "discard the batch and stop Track capture". | **[E1]** | FR-6, NFR-1 |
| **`usage`** | new | `POST /v1/device/usage` (`usage.v1` day snapshots and `limit_events`); trigger exceptions caught per row (§5.4). | **[E1]** | FR-6, FR-42, FR-48 |
| **`requests`** | new | Child requests, first-answer-wins answers, expiry; approvals write `daily_bonuses` (time) or `rule_grants` (unblock site/app), never the parent's rules document. | **[E1]** | FR-28, FR-33, FR-34–FR-36 |
| **`alerts`** | new | `family_alerts` writer and reader. Writes **structured, tier-appropriate `data`**; teen per-app limit alerts are resolved from a **rule reference** to `{rule_kind, category}` (no app on the wire, §5.4); reads go through `visibility.shapeAlert`. Dedupe; "Back online" closure; case (b) tamper alerts written inline by the heartbeat handler. | **[E1]**; **[E2]** tamper producers | FR-37, FR-38 |
| **`views`** | new | "Who looked" logging and listing. | **[E1]** | FR-47, NFR-9 |
| **`consent`** | new | `consent_records`, `guardian_attestations`; `assertConsent(org)` gate; methods are plug-ins chosen by `config_flags` (`seeded` and `text_plus` refused in production by code unless counsel's flag is set). Revocation semantics in ADR-0004. | **[E1]** gate + seeded record; **[E3]** methods | FR-3, FR-10, FR-79, NFR-17, LQ-1 |
| `devices` | built → extended | Link requests (`links.ts`), enrollment with a device key pair and a pinned key set, heartbeat. E1: `android`/`ios`, device attestation (FR-78), one-device-one-child (409), one-device-one-family via a server-peppered fingerprint, link-request view/deny only with the signed nonce from `approve_url`, TTL 5 min, network comparison on approval; account type and extension state in heartbeat; online = seen within 10 min. | **[E1]** | FR-17, FR-18, FR-78, FR-82 |
| `policy` | built → guarded | Track policy resolver and Ed25519 signing. `resolveFor` forces `screenshots.enabled`, `capture_domains` and `capture_window_titles` to false whenever `organizations.kind = 'family'`, whatever the plan; `/v1/device/policy` is not in the family audience. Signing moves to a **signer** (§7.2). | **[E1]** guard; **[beta gate]** signer | FR-6, FR-29, NFR-7 |
| **`sync`** | new | `GET /v1/device/sync` long-poll; revision cache fed by `LISTEN rules_changed` and `LISTEN child_inbox` (answers no longer bump the rules revision unless they change signed content). | **[E1]** server and agent | FR-29, FR-36, NFR-11 |
| `engine/notify` | built → reworked | In-app notifications. For family orgs: `notify()` requires an `emailTemplate` and stores **references, not text** (`ref_type`, `ref_id`, generic title key); `listNotifications` renders the bell through `visibility.shapeNotification`; `sendNotificationEmail` uses only the template (§5.6). | **[E1]** | FR-37, FR-39, FR-40, NFR-4 |
| `audit` | built | `audit_logs`; purge older than 1 y via `rd_audit_purge()` (definer, logs its own row). | **[E1]** purge | NFR-9 |
| **`dataaccess`** | new | `data_access_log` writer for platform reads, exports, bulk reads and support grants; the affected-families query (§8.4). | **[E1]** table and writer; **[beta gate]** query | NFR-26 |
| `retention` | built → extended | Adds the family tables, log-free deletes by `local_date`, misuse and consent-object purges, `erasure_ledger` replay. | **[E1]** | FR-8, NFR-3 |
| `privacy`, `lifecycle`, `exports` | built → **reworked** | `erasePerson` gains a **family branch** (`eraseChild`): deletes every family table by `child_id`, ignores `legal_holds` for `org_role = 'child'`, keeps only the **keep-list** (consent records, guardian and device attestations, acknowledgements — tables with no FK to `child_profiles` or `devices`, so no cascade reaches them; v1.1.1, RC-7), writes `erasure_ledger` with a `certificate_id`. A **table registry test** fails CI when a table with a `child_id` column is in neither the erasure list nor the keep-list. Family exports are built by `exports/family.ts` from the visibility builders; `lifecycle/tables.ts tableCsv` refuses family tables. | **[E1]** erasure; **[E3]** export flows | FR-14, FR-16b, FR-51 |
| `billing` | built (Track) | Subscriptions, Stripe client, webhook. E3: card-only checkout, dispute/refund handling, receipts, family price and return URLs. | **[E3]** | FR-49, FR-50, FR-80 |
| **`entitlements`** | new | `plan_entitlements`; `assertEntitled(org, 'location')` → 402. | **[R2]** | FR-49, FR-65, FR-74, ADR-0010 |
| **`location`** | new | Latest position only, places, place events; P4 columns envelope-encrypted (R2). | **[R2]** | FR-65–FR-67, FR-73, FR-74 |
| **`misuse`** | new | Public report form and operator queue; urgent reports page on-call; reporter data never in family-visible records. | **[E3]** | FR-9 |
| Track workforce modules (`timesheets`, `scheduling`, `corrections`, `webhooks`, `screenshots`, workforce routes) | residual | `audience: 'business'`; unreachable for family orgs by the audience allow-list (§5.1). Removed in the Track trim (§13.2). | **[E1]** route × audience test | RK-9, RK-12 |

## 4. Data model

### 4.1 Overview

Every new family table hangs off **`child_profiles`**, not `users` (ADR-0013), and carries `organization_id` with a composite foreign key, so a row can never pair one family's `organization_id` with another family's child or device.

```mermaid
erDiagram
  organizations ||--o{ users : "parents (org_admin) and children (child)"
  users ||--o| child_profiles : "child identity (ADR-0013)"
  organizations ||--o{ child_profiles : "(organization_id, user_id) unique"
  organizations ||--o{ family_rules : "family doc + one per child"
  child_profiles ||--o{ rule_grants : "approved unblocks"
  child_profiles ||--o{ devices : "child's devices"
  organizations ||--o{ consent_records : VPC
  users ||--o{ guardian_attestations : parent
  devices ||--o{ device_attestations : "FR-78"
  child_profiles ||--o{ screen_time_days : child
  child_profiles ||--o{ usage_category_days : child
  child_profiles ||--o{ usage_app_days : "detail tier"
  child_profiles ||--o{ activity_sites : "detail tier"
  child_profiles ||--o{ video_views : "detail tier"
  child_profiles ||--o{ blocked_attempts : child
  child_profiles ||--o{ time_requests : child
  child_profiles ||--o{ family_alerts : child
  child_profiles ||--o{ view_log : "child viewed"
  child_profiles ||--o{ pending_profile_changes : child
  child_profiles ||--o| location_latest : "R2"
  organizations ||--o{ places : "R2"
  jurisdiction_rules ||--o{ child_profiles : "teen age, flags"
  category_map }o--o{ usage_app_days : "categorises"
  protected_resources }o--o{ activity_sites : "never stored"
```

### 4.2 Existing tables that family mode uses (migrations 001–030)

| Table | Family use | Change in E1 (migration) | PII class | Retention | Trace |
|---|---|---|---|---|---|
| `organizations` | `kind = 'family'` (030); `policy_revision` is the device-delivery revision | Add `data_region text NOT NULL DEFAULT 'ca'` (031), read into the request context (REC-5) | P1 (family name) | Account life + 30 d | FR-10, NFR-4 |
| `users` | Parents `org_admin`; children `org_role = 'child'` (never sign in, reserved `@family.invalid` address); `timezone`, `locale` | Children get their own `locale` and `timezone` (031). **CHECKs:** `org_role <> 'child' OR (password_hash IS NULL AND tracking_enabled = false)`. Migration sets `tracking_enabled = false` for every existing child; `createChild` inserts `false` (today `true`, `family/service.ts:126`). | Parent P1; child P2 | Child: until removal or 18, then ≤ 30 d | FR-13, FR-14, FR-16b, NFR-1 |
| `child_profiles` | Birth year/month, colour | `region` (CHECK enum in 030) → **`jurisdiction text`** with ISO 3166-1/-2 format CHECK `^[A-Z]{2}(-[A-Z0-9]{1,3})?$` and FK to `jurisdiction_rules`; add **`category_tier_from date NOT NULL`** (first day of the teen month in the child's timezone, maintained by create/edit and `profile.apply_pending`); `UNIQUE (organization_id, user_id)` as the target of composite FKs (031) | P2 | As `users` | FR-3, FR-4, FR-13 |
| `family_rules` | Family document (`child_user_id IS NULL`) + per child | Add `version integer NOT NULL DEFAULT 0`; contract gains `always_allowed_apps` (031) | P2 | Until removal | FR-21, FR-25, FR-29 |
| `devices` | Child devices; `credential_status`, `last_seen_at`, `permissions`, `browser_extensions`, `clock_skew_detected` | `os` CHECK gains `android`, `ios`; add `account_type`, `extension_state jsonb`, `going_offline_at`, `install_fingerprint_hmac` (server-peppered, unique among active family devices), `device_public_key`, `credential_rotated_at`, `revision_floor`, `last_pulse_week`, `uninstall_nonce_hash`; `credential_status` gains `suspended`; `UNIQUE (organization_id, id)` (032) | P2 | Deleted with the child, or 90 d after revocation | FR-17, FR-18, FR-57, FR-78, FR-82 |
| `device_link_requests` | Sign in to connect (pre-auth; read only through `rd_link_request()`) | `os` CHECK extended; TTL 5 min; add `install_fingerprint_hmac`, `attestation_version`, `approve_nonce_hash`, `requester_net` (/24 or /48 prefix, deleted with the row) (032) | P2 | 24 h after expiry | FR-18, FR-78, E13 |
| `enrollment_codes`, `policy_receipts` | Enrollment; applied revision receipts | — | P0 | 30 d | FR-29, NFR-11 |
| `subscriptions`, `billing_webhook_events` | Plan `family`; Stripe ids | (E3) `founding` plan metadata | P1 | Account + 7 y for tax records (counsel) | FR-50, FR-80 |
| `notifications`, `notification_preferences`, `domain_events` | In-app bell; per-category prefs | Add `email_template text` (CHECK in the family template set), `ref_type`, `ref_id`; CHECK: a family-org row has `email_template` set and generic `title`/`body` keys only (034). Family categories (`family_requests`, `family_alerts`) are **not** in `MANDATORY_CATEGORIES` (`packages/contracts/src/engine.ts:50`). | P1 (no child text is stored) | 90 d | FR-37, FR-39, FR-12 |
| `audit_logs` | All sensitive actions | Purge older than 1 y through `rd_audit_purge()` | P1/P2 (ids, field names) | 1 y | NFR-9 |
| `jobs` | Queue | — | P0 | 14 d after completion | — |
| `erasure_requests`, `deletion_certificates`, `data_exports` | Child removal, data rights | — | P1 | Certificates: account + 3 y | FR-14, FR-51 |
| `app_usage`, `activity_buckets` (`keyboard_count`, `mouse_count`), `work_sessions`, `ingest_events`, `screenshots`, `data_gaps`, `app_categories` | **Not used for family orgs**; their routes are `audience: 'business'`. `app_categories` (Track work categories, 007) is not the family `category_map`. | Unreachable from E1. **Dropped by the beta gate** in the Track trim migration (expand/contract, §7.2). | — | Existing until dropped | NFR-1, FR-6, R1-15 |

### 4.3 New tables (migrations 031–037)

**Rules for every family table (R2-4, ADR-0013, ADR-0014):** `organization_id uuid NOT NULL`; `ENABLE` + `FORCE ROW LEVEL SECURITY` with `tenant_isolation USING (rd_org_visible(organization_id))`; composite FK `(organization_id, child_id) → child_profiles(organization_id, user_id) ON DELETE CASCADE` and, where present, `(organization_id, device_id) → devices(organization_id, id)`. A **migration lint** in CI fails when a table with `child_id`, `device_id` or `organization_id` lacks FORCE RLS or the composite FK and is not on the global allow-list (`category_map`, `signed_lists`, `protected_resources`, `config_flags`, `jurisdiction_rules`, `plan_entitlements`, `pulse_aggregates`, `misuse_reports`, `incident_register`, `erasure_ledger`, `account_bans`, and since v1.1.1 `data_access_log` and `child_tombstones`; RC-11).

**Keep-list exception (v1.1.1, RC-7):** `consent_records`, `guardian_attestations`, `device_attestations` and `child_acknowledgements` must outlive a child's erasure (account + 3 y). They keep `organization_id NOT NULL` and FORCE RLS but carry **no FK to `child_profiles` or `devices`** (a cascade would delete the legal record); their `child_id`/`device_id` are checked at insert by the trigger `family_assert_same_org`. The lint fails if a keep-list table has such an FK or any `ON DELETE CASCADE`. A registry test asserts that erasing a child leaves these rows in place. Indexes lead with `(organization_id, child_id, local_date)`.

PII classes: **P0** none; **P1** parent personal data; **P2** child identity and settings; **P3** child behavioural detail (apps, sites, titles); **P4** child location. P3 and P4 never appear in logs, emails, push, or Stripe.

| Table | Key fields (all family tables also carry `organization_id`) | Tier | PII | Retention | Epic | Trace |
|---|---|---|---|---|---|---|
| `screen_time_days` | `(child_id, device_id, local_date)` PK, `minutes`, `bonus_applied`, `updated_at` | both | P2 | 30 d | E1 | FR-22, FR-31, FR-32, FR-70 |
| `usage_category_days` | `(child_id, device_id, local_date, category)` PK, `minutes` | both | P2 | 30 d | E1 | FR-5, FR-31, FR-32, FR-44 |
| `usage_app_days` | `(child_id, device_id, local_date, app_id)` PK, `app_name`, `category`, `minutes` | **detail only** (trigger) | P3 | 30 d | E1 | FR-31, FR-32, FR-43 |
| `activity_sites` | `(child_id, device_id, local_date, domain)` PK, `category`, `minutes NULL`, `visits`; `domain` CHECK `^[a-z0-9.-]+$` | **detail only** (trigger) | P3 | 30 d | E1 | FR-43, FR-46, FR-60 |
| `video_views` | `id`, `child_id`, `device_id`, `local_date`, `title` (≤ 200), `category`, `minutes`, `started_at` | **detail only**, flag on | P3 | 30 d | E1 (seeded) | FR-43b, LQ-2 |
| `blocked_attempts` | **`(child_id, device_id, local_date, kind, target)` PK**, `count`; teen rows store `target = '*'`; summed across devices at read | both | P3 (detail) / P2 (teen count) | 30 d | E1 | FR-43, FR-44, FR-42 |
| `rule_grants` | `id`, `child_id`, `kind` (`domain`/`app`), `target`, `request_id`, `granted_by`, `created_at`, `revoked_at`; the resolver **unions** active grants with the effective `allowed_domains`/`always_allowed_apps`, so an approval never creates a child override of `web` | detail of target | P3 (target) | Until revoked or the child is removed | E1 | FR-25, FR-36 |
| `category_map` | `(key_type, platform, key)` PK, `category` (8 values), `source` (`store`/`ut1`/`curated`), `version` — **global, no RLS; `rd_app` SELECT only, writes via `rd_platform` (curator)** | — | P0 | Kept | E1 | FR-31, FR-43, FR-44, ADR-0011 |
| `signed_lists` | `(list, version)` PK, `entries` (compressed), `sha256` — `gambling` list today (UT1, CC BY-SA 4.0, attribution in the app); room for an on-device blocklist (REC-7) | — | P0 | Last 3 versions | E1 table / E2 use | FR-26, ADR-0005, ADR-0011 |
| `protected_resources` | `id`, `jurisdiction`, `domain` or `app_id`, `name_en`, `name_fr`, `kind`, `reviewed_at` — global; `rd_app` SELECT only; writes via `/platform` with two-person approval | — | P0 | Kept; reviewed quarterly | E1 | FR-77, ADR-0012 |
| `jurisdiction_rules` | `code` PK (ISO 3166-1/-2, plus `EU` and `ZZ` as fallbacks), `parent_code` (fallback chain `CA-QC → CA`, `FR → EU → ZZ`), `teen_age`, `vpc_methods`, `youtube_titles`, `teen_ack_blocking`, `protected_list`; global; written only through `/platform` with two-person approval | — | P0 | Kept | E1 | FR-4, FR-13, FR-43b, FR-79, REC-5 |
| `time_requests` | `id`, `child_id`, `device_id`, `kind`, `minutes`, `target`, `proposal jsonb` (fixed set), `note` (≤ 140), `status`, `answer_minutes`, `answer_note`, `answered_by`, `created_at`, `answered_at`, `expires_at`; partial unique index: one `open` `more_time` per child | both | P2 + P3 (note, target) | 90 d | E1 | FR-34–FR-36, E7 |
| `daily_bonuses` | `(child_id, local_date)` PK, `minutes`, `source`, `by` | both | P2 | 30 d | E1 | FR-33, FR-36 |
| `family_alerts` | `id`, `child_id`, `device_id`, `kind` (§5.5), `data jsonb` (structured, schema per kind and **per tier**; category tier never holds `app`, `domain`, `browser` or `minutes`), `tier_at_write`, `dedupe_key` unique, `created_at`, `closed_at`, `closed_reason`. **Rendered only through `visibility.shapeAlert`.** | both | P2/P3 | 90 d | E1 | FR-37, FR-38, FR-81, FR-82 |
| `view_log` | `(child_id, viewer_id, surface, bucket_start)` PK, `first_at` | both | P1+P2 | 90 d | E1 | FR-47, NFR-9 |
| `pending_profile_changes` | `id`, `child_id`, `changes jsonb`, `requested_by`, `requested_at`, `acknowledged_at`, `effective_at` (+7 d), `applied_at` | — | P2 | 90 d after applied | E1 | FR-4, E14 |
| `child_acknowledgements` | `id`, `child_id`, `device_id`, `kind`, `version`, `at` | — | P2 | Account + 3 y | E1 / E3 | FR-4, FR-16c, LQ-4 |
| `child_tombstones` | `id`, `install_fingerprint_hmac`, `tier`, `deleted_at` — written when a category-tier child is removed; a new child bound to that fingerprint within 90 d goes through FR-4 downgrade protection | — | P0 (HMAC only) | 90 d | E1 | FR-4, R2-9 |
| `consent_records` | `id`, `parent_id`, `method`, `status` (`pending`/`verified`/`rejected`/`revoked`), `stripe_payment_intent_id`, `form_object_key`, `reviewed_by`, `notice_version`, `receipt_sent_at`, `verified_at`, `revoked_reason`, `created_at`; never card data | — | P1 | Account + 3 y | E1 table + gate; E3 methods | FR-79, NFR-17 |
| `guardian_attestations` | `id`, `user_id`, `statement_version`, `context`, `at` | — | P1 | Account + 3 y | E1 table; E3 flows | FR-3, FR-10, FR-11 |
| `device_attestations` | `id`, `device_link_request_id`, `device_id`, `child_id`, `parent_id`, `statement_version`, `at` | — | P1+P2 | Account + 3 y | E1 | FR-78 |
| `config_flags` | `(key, jurisdiction, platform)` PK, `value jsonb`, `changed_by`, `approved_by` — global; `rd_app` SELECT only; changes through `/platform` with TOTP and a **second operator's approval**, an `audit_logs` row and a `config_flag_changes_total` alert | — | P0 | Kept | E1 | FR-17, FR-43b, FR-79, NFR-25 |
| `plan_entitlements` | `(plan, entitlement)` PK, `value jsonb`; `rd_app` SELECT only | — | P0 | Kept | E1 table / R2 use | FR-49, ADR-0010 |
| `push_subscriptions` | `id`, `owner_type`, `owner_id`, `kind`, `endpoint_or_token`, `p256dh`, `auth`, `created_at` | — | P1/P2 | Until device removal or 60 d unused | E3/R2 | FR-40, FR-62, NFR-4 |
| `data_access_log` | `id`, `actor_type` (`operator`/`export`/`job`), `actor_id`, `organization_id`, `child_id NULL`, `surface`, `grant_id`, `row_count`, `at` | — | P1 | 2 y (PIPEDA breach-record horizon) | E1 | NFR-26, R2-3 |
| `incident_register` | `id`, `opened_at`, `discovered_at`, `kind`, `description`, `affected_count`, `regimes`, `risk_assessment`, `notified_regulators_at`, `notified_persons_at`, `closed_at` — global, `rd_platform` only | — | P0/P1 | ≥ 5 y (Law 25 register regulation; counsel confirms) | E3 **[beta gate]** | NFR-18j, NFR-26 |
| `erasure_ledger` | `(subject_type, subject_id)` PK, `erased_at` — ids only, global, `rd_system` only; replayed after any restore | — | P0 | 35 d past the last backup that could contain the subject | E1 | FR-14, R2-14 |
| `account_bans` | `id`, `card_fingerprint_hmac`, `payer_email_hmac`, `reason_code`, `at` — global, `rd_platform` only | — | P0/P1 (HMAC) | 3 y | E3 | FR-9, R2-9 |
| `misuse_reports` | `id`, `received_at`, `reporter_contact`, `text`, `device_hint`, `status`, `urgent`, `handled_by` — global; `rd_platform` only (no `rd_app` grant) | — | P1 | 2 y, deleted by `retention.run` | E3 | FR-9 |
| `platform_waitlist` | `(organization_id, platform)` PK, `email_sent_at` | — | P1 | Until sent + 30 d | Later | FR-17b |
| `pulse_aggregates` | `(iso_week, jurisdiction, answer)` PK, `count` — **no child or family id** | — | P0 | Kept | E2 | FR-83 |
| `location_latest` | `child_id` PK (one row, overwritten), `lat`, `lng` (envelope-encrypted), `accuracy_m`, `at`; plus `parent_location_latest` (teen two-way) | — | P4 | Child: deleted 7 d after `at`; **parent row: 24 h**; at once on lapse or sharing off | R2 | FR-65, FR-67, FR-80 |
| `places` | `id`, `name`, `lat`, `lng` (envelope-encrypted), `radius_m` (≤ 10 per family) | — | P4 | Until deleted | R2 | FR-66 |
| `place_events` → `family_alerts` kinds `place_arrive`/`place_leave` | — | — | P4 | 90 d | R2 | FR-66 |

**Partitioning deferred (REC-3, R2-12).** v1 planned weekly partitions in E1. At beta volume (~100k rows) they buy nothing and the worker role cannot create or drop them (`db-role.mjs` refuses ownership). Retention deletes by `local_date` through the leading index. **Trigger to partition:** any usage table > 5 M rows or the start of R2. When introduced: partitions pre-created ≥ 8 weeks ahead by the `migrate` task (owner role) on every deploy, a weekly `partition.maintain` ECS task as the owner role, a `DEFAULT` partition with an alarm on non-zero rows, and `partitions_ahead_weeks` alerting at < 2.

**Defence-in-depth triggers (E1 migration 035):** `BEFORE INSERT OR UPDATE` on `usage_app_days`, `activity_sites`, `video_views`, and on `blocked_attempts` when `target <> '*'`, calls `family_assert_detail_allowed(child_id, domain)`. It raises `teen_detail_forbidden` when `now()::date >= category_tier_from` (the same column `tierAt` reads) and `protected_resource` if the domain matches. The raised message is **the code only** — no domain, app or id in `MESSAGE`, `DETAIL` or `HINT` (v1.1.1, RC-10). The `usage` module catches either error **per row** (savepoint), drops that row, stores the rest, increments `db_trigger_violations_total{reason}` and pages, because a raise means the API filter has a bug (R1-21).

**Re-enrolment budget fold (counsel §2).** A re-linked device gets a new `device_id`. When FR-78 revokes the old credential of a device with the same fingerprint **in the same family**, the server records `devices.replaced_by`; today's budget sums `max()` over the old and new device for that local date instead of adding both, so a re-enrolment never double-counts the shared budget.

### 4.4 Retention schedule (the `retention.run` job, nightly, lag ≤ 24 h)

| Data | Period | Mechanism | Trace |
|---|---|---|---|
| Usage, sites, titles, categories, blocked attempts, bonuses | 30 d | DELETE by `local_date` per family in `withScope(org)` | FR-8, NFR-3 |
| Location: child `location_latest` / parent `parent_location_latest` | 7 d / 24 h after `at` | Delete | FR-8, FR-65 |
| Alerts, requests and notes, notifications, `view_log` | 90 d | Delete | FR-8, FR-37, FR-47 |
| Audit log | 1 y | `rd_audit_purge()` (definer; the append-only trigger stays for every other path) | NFR-3 |
| `data_access_log` | 2 y | Delete | NFR-26 |
| Consent records, attestations, acknowledgements; consent forms in S3 | Account + 3 y | Delete; S3 object lock expiry then lifecycle delete | NFR-3, NFR-17 |
| Misuse reports | 2 y | Delete | FR-9 |
| Removed or aged-out child | Immediate (inline `eraseChild`), certificate ≤ 30 d | Erasure + `erasure_ledger` | FR-14, FR-16b |
| **Detail at teen switch** | At the switch (≤ 24 h) — **reads are already category-shaped from `category_tier_from`** | `family.teen_switch`, one transaction per child: delete `usage_app_days`, `activity_sites`, `video_views`, blocked `target <> '*'` rows (folded into teen counts); rewrite detail-tier `family_alerts.data` to the category form (`app → category`, drop minutes, domain, browser) or delete kinds with no category form; delete open non-request detail; notifications hold references only, so nothing to rewrite | FR-16, FR-5, NFR-2 |
| Backups | RDS automated 14 d + PITR; AWS Backup vault ≤ 35 d (cross-account, vault lock); `delete_automated_backups = true`; manual snapshots expire ≤ 35 d; the final snapshot on instance deletion is a documented exception agreed with counsel | RDS + AWS Backup | NFR-3, NFR-13 |
| Logs | Per §8.5 | CloudWatch retention / S3 lifecycle | NFR-23, NFR-3 |
| Push tokens | Deleted with the device | FK cascade + job | NFR-4 |

## 5. Interfaces

### 5.1 Conventions

- **Base:** `/v1`. JSON. Wire shapes are zod schemas in `packages/contracts` (`family-api.ts`; device contracts in `family-device.ts`). Inbound schemas are `z.strictObject` within a schema version (see the contract policy).
- **Auth modes** (existing `config.auth` per route): `user` = session cookie + `x-rd-csrf: 1` on writes, MFA per org policy, role `org_admin` of a `family` org; `device` = `Authorization: Device <credential>` plus a request signature by the device key (DPoP-style header `x-ok-sig` over method, path, body hash and a timestamp; E1 server, agent in slice 1), credential active, bound to a child; `public`; `platform` = operator session with TOTP.
- **Audience (new, ADR-0014):** every route also declares `config.audience` ∈ `family | business | shared | platform | public`. `app.ts` refuses to **start** if a route lacks one (an `onRoute` hook), and the auth hook refuses a `family` org on any route whose audience is not `family` or `shared` with 403 `not_available`. This is an **allow-list**: a newly added workforce route is unreachable for families by default. A CI test enumerates every registered route × auth mode × org kind and asserts the status.
- **Tenant scope (fail-closed, ADR-0014):** each request starts in **`NO_SCOPE`** (`tenantScope.run({org: 'none'})` at `app.ts:58–60`, replacing `SYSTEM_SCOPE`); `rd_org_visible('none')` is false. `user` and `device` auth narrow it to the caller's org. **`public` routes never get a tenant scope**: the pre-auth lookups they need go through **seven** allow-listed `SECURITY DEFINER` functions that return the minimum columns (`rd_auth_device`, `rd_auth_session`, `rd_login_lookup`, `rd_email_exists`, `rd_link_request`, `rd_stripe_org`, `rd_uninstall_nonce`; v1.1.1, RC-5); every definer function is **owned by `rd_system`** and pins `search_path` (RC-6); a CI test asserts the set of definer functions in `pg_proc` equals the allow-list (the lookups, `rd_audit_purge`, the public write functions and `rd_incident_scope`). **Public writes (v1.1.1, RC-1):** a `public` route may write tenant rows only after an allow-listed definer function has verified a secret (enrolment code hash, uninstall-nonce hash, Stripe signature reference, signup verification token) and returned exactly one `organization_id`; the route then writes inside `withScope(thatOrg)` in the same transaction. Signup, which creates the org, uses the named definer write function `rd_signup_create_org`. Each public writer has a two-family isolation test. `platform` routes stay in `NO_SCOPE` and read family data only inside `withGrantScope(grant, fn)`, which checks an active support grant, scopes to that org and writes `data_access_log`. The scope is set **transaction-locally** (`set_config('rd.org_id', $1, true)` inside the request's transaction, `db/pool.ts:32`), so a pooled connection never carries a scope to the next request and RDS Proxy can multiplex.
- **Consent gate:** routes marked **[VPC]** call `assertConsent(org)` → 403 `consent_required` unless consent is `verified`.
- **Contract policy (R1-9):**
  1. Every device request and every signed payload carries `schema: "<name>.v<n>"`; signed payloads also carry `type` (`family-rules`, `category-map`, `signed-list`, `key-rotation`, `lifecycle`) for domain separation from Track's policy envelope.
  2. Within a major version, changes are **additive only**. The API accepts the current and previous minor request shapes (strict per shape); new request fields are optional; clients ignore unknown response fields.
  3. The heartbeat response returns `min_client_version` per platform; an older client shows "Update Openkin" and keeps enforcing.
  4. The API deploys before clients; CI fails a client release whose contract version the production API does not accept.
  5. JSON Schema exported from zod is validated in CI against **Rust serde fixtures** (E1 slice 1), and later Kotlin and Swift fixtures; the API signs a payload in CI that the Rust verifier must accept.
- **Error envelope (exists):** `{"error":{"code","message","request_id","details?"}}`.

| Code | HTTP | Meaning |
|---|---|---|
| `validation_failed` | 400 | Schema failure (paths only, never values). **v1.2 (CR1-14):** the code the API has always used is kept and this table is corrected; the stories' "`validation`" means this code. |
| `forbidden_field` | 400 | `url`, `content`, `message`, `keystrokes`, a domain with `/ ? #`, or an `app_id`/`domain` in a category-tier limit event (FR-6) |
| `unauthenticated`, `device_revoked` | 401 | No or bad session/credential; revoked device (the device keeps enforcing until a signed `ended`, §6.6) |
| `entitlement_required` | 402 | Plan lacks the feature |
| `forbidden`, `not_family`, `not_available` | 403 | Role, org kind, or a route outside the family audience |
| `consent_required` | 403 | No verified VPC |
| `requests_disabled`, `teen_only` | 403 | FR-28, FR-35b |
| `not_found` | 404 | Includes other families' ids |
| `stale_revision`, `already_answered`, `request_open`, `family_full`, `device_bound` | 409 | As v1 |
| `link_expired`, `request_expired` | 410 | |
| `adult`, `attestation_required`, `protected_resource`, `child_required`, `rule_conflict` | 422 | `rule_conflict`: an app both blocked and always allowed |
| `rate_limited` | 429 | WAF or per-credential limiter |

### 5.2 Parent endpoints (auth `user`, audience `family`)

| Method · path | Purpose and shape | Errors | Epic | Trace |
|---|---|---|---|---|
| `GET /v1/family` | Family header: name, parents (names), children summary, `consent: {status, methods[]}`, `platforms` availability from `config_flags` | 403 | **E1** | FR-17, FR-31, FR-79 |
| `GET /v1/family/today` | `TodayDTO`: per child a **`ChildCardDTO` union** `{tier:'detail', top_apps[]}` / `{tier:'category', categories[]}`, plus `time_left`, `budget`, `state`, `devices_line`, `open_requests[]` | 403 | **E1** | FR-31, FR-5 |
| `GET /v1/family/children` · `POST` · `GET/PATCH/DELETE /:id` | `childCreate` gains `language`, `timezone`, `jurisdiction` (ISO). `PATCH` that would turn a teen into detail tier → **202** `{pending_change}` (FR-4); binding a device whose fingerprint has a recent category-tier tombstone to a new child does the same, at link approval (v1.1.1: creating a child involves no device; stories S2-2). `DELETE` runs `eraseChild`. | 409 `family_full`, 422 `adult` | **E1** | FR-3, FR-4, FR-13, FR-14 |
| `GET /v1/family/children/:id/day?date=` | `ChildDayDTO` union. Logs `view_log`. **`/v1/family/children/:id/today` is deleted in E1** (no alias). | 404 | **E1** | FR-32, FR-47, FR-5 |
| `GET /v1/family/children/:id/activity?range=today\|7d` | `ActivityDTO` union as v1; category variant has no app/site/title/target fields. Logs `view_log`. | 404 | **E1** | FR-43, FR-43b, FR-44, FR-46, FR-47 |
| `GET /v1/family/children/:id/views` | Who looked, 90 d | 404 | **E1** | FR-47 |
| `GET /v1/family/rules` · `PUT` | `PUT` body gains `version`; schema gains `always_allowed_apps` (≤ 200, default `[]`); an app in both `blocked_apps` and `always_allowed_apps` → 422 `rule_conflict`. Response gains `facts`. Protected domain in `blocked_domains` → 422. Bumps `policy_revision`, `NOTIFY rules_changed`. | 409, 422 | **E1** | FR-21–FR-28, FR-30, FR-77 |
| `GET /v1/family/children/:id/rules` · `PUT` | As above for a child document; `sources` per **sub-field** for `web` and `daily_budget.<weekday>`; active `rule_grants` listed separately ("Allowed after Maya asked", revocable) | as above | **E1** | FR-21, FR-25, FR-26 |
| `DELETE /v1/family/children/:id/grants/:grant_id` | Revoke a grant | 404 | **E1** | FR-36 |
| `GET /v1/family/children/:id/transparency` | `TransparencyDTO` facts (the same builder as the new device endpoint) | 404 | **E1** | FR-2, FR-45 |
| `GET /v1/family/protected-resources` | List for the family's jurisdictions | — | **E1** | FR-77 |
| `GET /v1/family/requests?status=&child=` | `RequestDTO[]` | — | **E1** | FR-36 |
| `POST /v1/family/requests/:id/answer` | `{decision, minutes?, note?}`; single conditional `UPDATE … RETURNING` (first answer wins). Approve time → `daily_bonuses`; approve unblock site/app → `rule_grants` (unioned by the resolver; the parent's documents are untouched); approve a rule change (Should) → only the proposed sub-field of the child document. `NOTIFY child_inbox`; `rules_changed` only when signed content changes. | 409, 410, 422 | **E1** | FR-36, FR-33, E7 |
| `GET /v1/family/alerts?child=&before=` | `AlertDTO[]`, each built by `visibility.shapeAlert(row, tierAt(child, now))` — never from stored text and never trusting `tier_at_write` | — | **E1** | FR-37, FR-5 |
| `GET /v1/me/notifications` (+ read, unread count) | For family orgs each item is built by `visibility.shapeNotification` from its `ref` | — | **E1** (rework) | FR-37, FR-39 |
| `POST /v1/family/children/:id/bonus`, `…/pause` | As v1 | — | E1 stretch | FR-27, FR-33 |
| `GET /v1/devices/link-requests/:id?n=<nonce>` · `POST …/deny` | View or deny only with the signed nonce from `approve_url` and within the approver's session (today any signed-in user of any org can, `devices/links.ts`) | 404 | **E1** | FR-18, R2-8 |
| `POST /v1/devices/link-requests/:id/approve` **[VPC]** | Body `{child_id, nonce, attestation:{confirmed, statement_version}}`. Checks consent, attestation, one device → one child, fingerprint in another family (revoke + `device_reenrolled` to both families with `{device_name}` only), tombstones (FR-4). Compares the request's network prefix with the approver's; when they differ the page asks an extra confirmation ("Only approve if this code is on the screen in front of you"). Writes `device_attestations`; notifies the other parent ("New device connected for Maya"). | 403, 409, 410, 422 | **E1** | FR-18, FR-78, FR-79, E13, E15, E16 |
| `DELETE /v1/family/devices/:id` | Revoke: issues a signed `ended` lifecycle state first (§6.6) | 404 | E3 (Should) | FR-20 |
| `GET /v1/family/exports` · `POST` | Family export (FR-51) built by `exports/family.ts` from the visibility builders, one JSON section per surface; logged to `data_access_log` | — | E3 | FR-51, FR-5 |
| Consent, push subscription, location, places | As v1 | — | E3, R2 | FR-40, FR-50, FR-65, FR-66, FR-79 |

### 5.3 Device endpoints (auth `device`, audience `family`, all **[VPC]** unless noted)

**Consent gating (v1.2, CR2-4, ADR-0004 v1.2):** `family-rules`, `sync`, `heartbeat` and `lifecycle-ack` are **[VPC: rule delivery]**: served while consent is verified and also after a once-verified family's consent is revoked or rejected, so connected devices keep receiving signed rules and a signed `ended` (§6.6). Every other device route is **[VPC]**: verified only. The family's consent state is the latest decision (ADR-0004 v1.2).

Every `/v1/device/*` route has a per-credential limit in a shared Postgres token bucket (heartbeat 2/min, usage 1/min, sync 1 concurrent, requests 10/day, reads 30/min).

**Batch 2 review fixes (v1.2.6, 2026-11-03), contract decisions shared by the server and the agent:**
- **D1 (CR2b-1), the signing clock.** A refused device signature (missing, malformed, wrong key, or `t` outside ±300 s) answers 401 `{error: '<code>', code, message, request_id, server_time}`, and every response carries the standard `Date` header from the clock that checks signatures, so a device on a wrong clock learns its offset from the refusal and signs its retry. The window stays ±300 s with no replay cache (CR2b-7, accepted; §8.2 S3).
- **Keys (CR2b-3).** A family organisation's device without a stored key is 401 `device_key_required`; only business (Track) devices are served unsigned.
- **Limits (CR2b-5).** `POST /v1/device/requests` 10 a minute and the request reads 30 a minute per device, besides the 10 a day per child; the token of an ask, a read or a usage upload is spent before the work, so a refusal still counts. **D4:** the heartbeat counts as a state change only when the applied revision, protection, extension state or account type differs from the stored heartbeat, whatever `trigger` says; `clock_skew_s` is stored clamped to ±365 days.
- **Requests (D2, D3; CR1b-6).** `device-request.v1` minor 1 adds `client_request_id` (a repeat from the same device within 7 days answers the original 201, same id, nothing new stored) and `local_date` (a `more_time` from an earlier local day is 422 `request_stale`). **v1.2.7 (CCb-3):** a body carrying either declares `minor: 1` (strict per minor, §5.1 rule 2; `DEVICE_REQUEST_V1_FIELD_MINORS`); minor 0 or none with them is 400 `validation_failed` at `minor`, a higher minor than the server reads is 400 `unsupported_minor {max_minor}`, and the agent never resends with fewer fields. The contract gate checks that every fixture case declares the minor its fields need (`CONTRACT_FIELD_MINORS`).
- **One computer, one child (CR1b-1).** Approval and enrolment lock the computer's fingerprint HMAC; enrolment re-checks; a partial unique index keeps one active device per computer in a family. **Networks differ (CR2b-9):** a family's approval from another network needs `nearby: true` (422 `presence_required`).

| Method · path | Purpose | Errors | Epic | Trace |
|---|---|---|---|---|
| `POST /v1/devices/link-requests` · `POST …/:id/token` · `POST /v1/devices/enroll` (public) | `os` adds `android`/`ios`. The client sends `install_fingerprint = SHA-256(os_machine_id ‖ "openkin-device-v1")` (`IOPlatformUUID` on macOS, `MachineGuid` on Windows); the server stores `HMAC(pepper, fingerprint)` with the pepper in Secrets Manager and never returns it. Enrollment takes the **device public key** and returns `{device_credential, signing_keys: [{key_id, public_key, status: current\|next}]}` — a key **set** pinned from the first beta device (REC-4). | 410, 429 | **E1** | FR-18, FR-78, NFR-7 |
| `GET /v1/device/family-rules` | Signed envelope `{payload_b64, signature_b64, key_id}`. Payload: `type:'family-rules'`, `schema:'family-rules.v1'`, `revision`, `issued_at`, `not_after` (issued + 8 d), `server_time`, `device_id`, `lifecycle {state: active\|ending\|ended, ends_at?, reason?}` (v1.2.1: also `paused` and `released`, plus the removal fields of §16.1), `rules` (incl. `always_allowed_apps`, grants unioned), `protected_domains[]`, `protected_apps[]`, `category_map_version`, `signed_lists {gambling: version}`, `resolver {endpoint_id}` (from a built-in list), `child {tier, language, timezone, adults: [{name}]}` (**names only, no email**), `facts`, `bonus {local_date, minutes}`. | 401, 403 | **E1** | FR-1, FR-2, FR-29, FR-77, ADR-0008 |
| `GET /v1/device/category-map?version=` · `GET /v1/device/lists/:name?version=` | Signed category map and signed lists (304 if current) | 304 | **E1** | FR-26, FR-44, FR-55 |
| `GET /v1/device/sync?revision=&inbox=` | Long-poll ≤ 25 s on `rules_changed` (org) and `child_inbox` (child) | 401 | **E1** (server + agent slice 1) | FR-29, FR-36, NFR-11 |
| `POST /v1/device/heartbeat` | Body gains `extension_state: {chrome\|edge: installed_enabled\|installed_disabled\|missing, alive: bool}`, `account_type`, `going_offline`, `unsupported_browsers_seen[]`, `clock_changed`, `applied_policy_revision`, `revision_floor`, `trigger: 'interval'\|'state_change'`, and (v1.2.2, RC14-3) `protection: {state: 'on'\|'off'\|'unsupported', reason}`, the device's effective removal protection, stored on the device row and read by the facts DTO (§16.1). Sent every 60 s **and at once on any state change**. Case (b) alerts are written **in this handler**, inline. Response: `server_time`, `policy_revision`, `category_map_version`, `min_client_version`, `rotate_credential?`, `key_rotation?` (signed). Server alerts `rules_stale` when `applied_policy_revision` lags > 10 min while heartbeating, and `rules_replay` when it goes **down**. | 400, 401 | **E1** contract + inline alert; **E2** producers | FR-38, FR-57, FR-81, FR-82 |
| `POST /v1/x/u/:nonce` (public, audience `public`) | **Extension uninstall signal**: the page opened by `chrome.runtime.setUninstallURL`. Looks up `uninstall_nonce_hash` through a definer function, writes `extension_off` for that device inline, and shows the child "Web rules are off in this browser. Your parent has been told." No cookies, no scope. | 404 | **E1** server; **E2** extension | FR-38, FR-81, NFR-12 |
| `POST /v1/device/usage` | `usage.v1`, §5.4 | 400, 403 | **E1** | FR-42, FR-6, FR-70, FR-77 |
| `POST /v1/device/requests` | `{kind, minutes?, target?, proposal?, note?}` | 403, 409, 400 | **E1** | FR-34, FR-35 |
| `GET /v1/device/requests` · `/alerts` · `/activity` · `/day` · `/views` · `/transparency` | The same builders as the parent endpoints (FR-45). **`/transparency` is new in E1** (today `transparency()` is parent-only). Reads limited to what the tray renders, rate-limited, logged to `data_access_log` when a credential exceeds the tray's normal pattern. | 401 | **E1** | FR-2, FR-45 |
| `POST /v1/device/acknowledgements` | `{kind, version}` | 404 | **E1** | FR-4, FR-16c |
| `POST /v1/device/pulse` | Increments `pulse_aggregates`; once per ISO week enforced on the device and by `devices.last_pulse_week` (a device id, never linked to the answer) | 409 | E2 | FR-83 |
| `POST /v1/device/lifecycle-ack` | Device confirms it received `ended`; then the credential is revoked | — | **E1** | FR-14, FR-16b, FR-80 |
| `PUT /v1/device/push-token`, location, place events | As v1 | 402 | R2/R3 | FR-62, FR-65, FR-66 |
| Track device routes (`/v1/ingestion/event-batches`, `/v1/sessions*`, `/v1/screenshots/*`, `/v1/device/projects`, `/work-limits`, `/schedule-today`, `/policy`, `/update`) | `audience: 'business'` → **403 `not_available`** for every family device | — | **E1** test | FR-6, NFR-1, RK-9 |

### 5.4 Ingestion contract `usage.v1` (FR-42), for every client

Each upload is a **snapshot of whole local days** for one device; replaying it replaces that device's rows for the day. Desktop uploads every 5 minutes and on reconnect; Android every 15 minutes; iOS on DeviceActivity threshold events.

```jsonc
POST /v1/device/usage
{
  "schema": "usage.v1",
  "minor": 0,                          // v1.2 (F6)
  "seq": 1042,                         // v1.2 (F4): per-device, monotonic
  "sent_at": "2026-11-02T20:05:00Z",
  "days": [{
    "local_date": "2026-11-02",
    "total_minutes": 155,                 // protected time excluded (protected_focus on the desktop)
    "categories": [{ "category": "games", "minutes": 70 }],
    "apps":   [{ "app_id": "com.mojang.minecraft", "name": "Minecraft", "category": "games", "minutes": 70 }],  // detail tier
    "sites":  [{ "domain": "roblox.com", "category": "games", "minutes": null, "visits": 2 }],              // detail tier
    "videos": [{ "title": "How to build a redstone door", "category": "gaming", "minutes": 14, "started_at": "…" }], // detail + flag
    "blocked": [{ "kind": "site", "target": "roblox.com", "count": 2 }],  // teen: {"kind":"site","count":2}
    "limit_events": [{ "rule": "app_limit", "rule_index": 0, "revision": 42, "at": "…" }],  // all tiers; detail tier may add "app_id"
    "ios_thresholds": [{ "event": "budget_75", "at": "…" }]
  }]
}
→ 200 { "accepted_days": 1, "stored": { "apps": 1, "sites": 1, "videos": 1 }, "server_time": "…" }
```

Server rules, in order (one transaction; each row write under a savepoint, `apps/api/src/modules/usage`):
1. **Schema:** strict per accepted schema version; forbidden keys → 400 `forbidden_field`; registrable-domain regex; `title` ≤ 200; minutes 0–1440. A **category-tier** child's `limit_events` containing `app_id` or `domain` → 400 `forbidden_field`.
2. **Consent:** no verified consent → 403.
3. **Time window:** `local_date` more than 8 days in the past, **later than the child's local today** (10-min tolerance across midnight), or a `started_at` more than 10 min in the future → that day rejected.
4. **Tier:** `visibility.tierAt(child, now)` from `category_tier_from`. Category tier: `apps`, `sites`, `videos` and blocked `target` discarded before any SQL.
5. **Flags:** `videos` dropped unless `jurisdiction_rules`/`config_flags` `youtube_titles` is on.
6. **Protected resources:** matching `domain`/`app_id` dropped.
7. **Categories:** missing `category` filled from `category_map`, else `other`.
8. **Write:** upsert per `(child, device, local_date)` with replace semantics, including `blocked_attempts` keyed by device. A trigger raise drops that row only (savepoint), counts `db_trigger_violations_total` and pages.
9. **Limits:** each `limit_event` is resolved against the signed rules of its `revision` (kept 8 days in `policy_receipts`/rules history): `app_limit[rule_index]` → app → `category_map` → `family_alerts` `limit_reached` with `{rule_kind, category}` for the category tier, `{rule_kind, app, minutes}` for the detail tier. Budget thresholds are computed on the server from totals. Dedupe per child/day/rule.

The response never echoes dropped values; logs record counts only.

**v1.2 amendments after the Batch 1 code reviews (CR1-1, CR1-16, CR2-8, counsel F3–F7):**
- **Normalisation (F3):** every domain and app id goes through one normaliser (`@openkin/contracts` `targets.ts`): lower case, no trailing dot, IDN as A-labels, never a scheme, port, path, query or fragment. `sites[].domain`, `blocked[].target` (a domain for `kind:'site'`, an app id for `kind:'app'`) and `limit_events` are normalised; a URL-shaped value is 400 `forbidden_field`. The database guard matches the host of what is written and CHECKs keep only canonical forms. A confusable look-alike is a different domain.
- **Ordering (F4):** the body carries a required per-device monotonic `seq`. A day already stored from an equal or higher `seq` is not overwritten (`rejected_days[].code = 'stale_snapshot'`). Uploads of one device serialise on an advisory lock.
- **Item tolerance (F5):** each list item is validated alone; an invalid one is dropped and reported in `rejected_items` (path and code). Unknown keys and URL shapes stay a whole-request `forbidden_field`. Minutes are clamped to 1,440; a title is NFC, stripped of C0/C1 control and bidi characters and cut to 200 Unicode code points; a video starting > 10 min ahead drops alone (`future_start`).
- **Cost (CR2-8):** per day at most 300 apps, 500 sites, 100 videos, 300 blocked; per request at most 9 days and 5,000 items; route body limit 1 MiB. Over either: 413 `payload_too_large`.
- **Retry classes (F5, `USAGE_ERROR_CLASSES`):** retry with backoff on 5xx, 429 `rate_limited`, 503; hold on 403 `consent_required`; split by day on 413; drop on 400 `forbidden_field`, `validation_failed`, `date_window`, `unsupported_minor`; on 200 drop `rejected_days` and `rejected_items`.
- **Versions (F6):** every schema is `<name>.v<major>` plus an integer `minor` (default 0); a minor only adds optional fields. Server → device (`family-rules.v1`): the agent ignores unknown fields; a safety-relevant new field is also named in a `requires` list so an older agent reports `unsupported`. Device → server (`usage.v1`): strict relative to the minor the server reads; a higher minor is 400 `unsupported_minor`; `family-rules.v1` advertises `accepts: {"usage.v1": <max minor>}`.
- **Time (F7):** the child's day — `local_date`, budget days, routines, `bonus.local_date` — is the calendar date in the child's **profile** timezone (`child.timezone` in the signed document), never the device's OS zone, judged on the server's clock (`server_time`); the agent keeps trusted time (OK-115b).

```jsonc
→ 200 { "accepted_days": 1, "rejected_days": [], "rejected_items": [], "stored": { … }, "server_time": "…" }
```

### 5.5 Events and internal contracts

| Contract | Producer → consumer | Notes | Trace |
|---|---|---|---|
| `NOTIFY rules_changed, '<org_id>:<revision>'` | API (rules PUT, approved grants, pause, downgrade apply, lifecycle) → `sync` | ids only | FR-29, NFR-11 |
| `NOTIFY child_inbox, '<child_id>'` | API (answers, alerts, bonuses) → `sync` | The inbox signal; answers do not move the org-wide revision unless signed content changes (counsel §4.4) | FR-36 |
| Jobs | API/scheduler → worker | Payloads are ids only. **Tenant jobs** carry `organization_id` and run in `withScope(org)`. **System jobs** are an explicit registry (`SYSTEM_JOBS` in `jobs/runner.ts`): `requests.expire`, `profile.apply_pending`, `retention.run`, `audit.purge`, `tamper.sweep`, `family.teen_switch`, `family.aged_out`, `billing.lifecycle`, `erasure.replay`; each selects org ids inside `withSystemScope(reason)` and processes each family in `withScope(org)`. A job with no org that is not in the registry fails (today `handleJob` falls back to `'*'`, `jobs/runner.ts:21`). | FR-4, FR-16, FR-36, FR-38, NFR-3, NFR-6 |
| Alert kinds | `alerts` | As v1, plus `rules_stale`, `rules_replay`, `credential_anomaly`, `resolver_degraded`, `consent_changed`. `data` schema per kind **and tier**: category-tier `limit_reached` = `{rule_kind, category}`; category-tier `unsupported_browser` = `{}` ("an unsupported browser"); `device_reenrolled` = `{device_name}` only, never another family's fields. | FR-37, FR-38, FR-81, FR-82 |
| `RuleFactsDTO` | `facts` → web, child clients, summary | As v1, plus `{group:'apps_always', apps:[…]}` and the web group's coverage `{adult:'resolver', malware:'resolver', phishing:'resolver', gambling:'openkin_list'}` | FR-2, FR-30, NFR-16 |

### 5.6 Family notifications and email (R1-1, R1-2)

Today, `notify()` stores rendered `title` and `body` (`engine/notify.ts:42–89`), queues `notification.email` when the preference is on (`:85`), and `sendNotificationEmail` sends that stored title as the subject and the body as text (`:92–107`, `email/templates.ts:27–45`, `subject: p.title`). E1 changes this before any family notification exists:

| Where | Change |
|---|---|
| `packages/contracts/src/engine.ts` | `FAMILY_EMAIL_TEMPLATES = ['new_request', 'needs_attention', 'account_security', 'consent_status']`. Family categories are not added to `MANDATORY_CATEGORIES` (`:50`). |
| Migration 034 | `notifications.email_template`, `ref_type`, `ref_id`; CHECK: rows of a family org have `email_template IS NOT NULL` and `title`/`body` equal to catalogue keys, not text. |
| `engine/notify.ts` `notify()` | For `organizations.kind = 'family'`, `NotificationInput` must carry `emailTemplate` and `ref` (request or alert id); it stores keys and the reference, **no child name or text**. |
| `engine/notify.ts` `sendNotificationEmail()` | Selects `email_template` and the recipient only — **never `title` or `body`**. A family-org row without a template is not sent: it is marked `email_refused`, counted (`email_refused_total`) and alarmed. |
| `email/templates.ts` | New `familyNotificationEmail({to, template, l, webUrl})`: subject and body from catalogue keys `email.family.<template>.{subject,body}` (EN/FR), sender and footer "Openkin" (**no organisation name**, which is often the child's surname), link to a generic page (`/family/requests` or `/family/alerts`, no child id). `notificationEmail()` stays for non-family orgs only. |
| `engine/notify.ts` `listNotifications()` | For family orgs, each item is rebuilt at read by `visibility.shapeNotification(row, tierAt(child, now))` from its reference (child name allowed in-app; app/site/minutes only for the detail tier **at read time**). |
| `email/sender.ts` (v1.1.1, RC-10) | **Every** email to a member of a family org — not only notifications — must be built by `familyEmail({template, l, webUrl, token?, certificateId?})` from a key in `FAMILY_EMAIL_TEMPLATES`, which becomes the registry of every family email (`new_request`, `needs_attention`, `account_security`, `consent_status`, `deletion_certificate`, and reserved E3/E7 keys: `verify_email`, `password_reset`, `invite`, `export_ready`, `weekly_summary_ready`, `payment`, `platform_available`). The parameter type has no free-text field. Anything else (`actionEmail`, `invoiceEmail`, `certificateEmail`, which render the organisation name) is refused for family recipients and counted in `email_refused_total{template}`. |
| Deletion certificate (v1.1.1) | Today `certificateEmail` puts the organisation name in the subject (`templates.ts:136`). For family orgs the email is `deletion_certificate`: a generic subject, no organisation or child name, no certificate text; the certificate is shown in-app behind sign-in. |
| CI test `apps/api/test/integration/family-email-privacy.test.ts` | Runs the seed and renders **every sendable registry key** in EN and FR (notifications, account, consent, the deletion certificate), and asserts that no seeded child name, family name, note, domain, app, title, category, device name or id appears in subject, text, HTML, the sender display name, headers or SES tags. A completeness test fails if an email function reachable for a family recipient has no registry key. |

## 6. Key flows

### 6.1 Signup with verifiable parental consent (Stripe card check)

Signup and checkout are E3; the gate and the "Confirm you're the parent" state on Connect devices are E1 (seeded consent in demo).

```mermaid
sequenceDiagram
  autonumber
  actor P as Parent (PWA)
  participant W as Web (Next.js)
  participant A as API
  participant DB as Postgres
  participant S as Stripe
  participant Q as Worker

  P->>W: Become a founding family (email, password, language)
  W->>A: POST /v1/signup {kind:family, attestation:{version}, terms_version, notice_version}
  A->>DB: signup_requests (+ attestation pending)
  A-->>P: verify email (SES, generic)
  P->>A: POST /v1/signup/verify
  A->>DB: organizations(kind=family), users(org_admin), guardian_attestations, audit
  P->>W: Add a child (Maya, 2014-05, CA-QC, fr)
  W->>A: POST /v1/family/children
  A->>DB: users(child) + child_profiles (only what the parent typed)
  P->>W: Connect devices
  W->>A: GET /v1/family
  A-->>W: consent.status = none, methods = [card, signed_form]
  W-->>P: "Confirm you're Maya's parent"
  P->>W: Pay as a founding family
  W->>A: POST /v1/family/consent/checkout
  A->>DB: consent_records(method=card, status=pending)
  A->>S: Checkout Session (subscription, CAD, Stripe Tax, metadata: org_id only)
  S-->>P: hosted card page
  P->>S: card details (never touch Openkin)
  S->>A: webhook checkout.session.completed (signature verified; payment_status = paid, card)
  A->>DB: billing_webhook_events (idempotent), subscriptions(active)
  A->>DB: consent_records status=verified, payment_intent_id, verified_at; audit consent.verified
  A->>Q: enqueue notification (in-app)
  W->>A: GET /v1/family (on return)
  A-->>W: consent.status = verified
  Note over A,DB: Until verified: link approval, every /v1/device/* → 403 consent_required (E9)
  alt card fails or parent prefers a form
    P->>A: POST /v1/family/consent/forms (signed PDF → S3)
    A->>DB: consent_records(method=signed_form, pending)
    Note over A: operator reviews in /platform ≤ 1 business day → verified or rejected
  end
```

### 6.2 Connect a device (computer, R1; Android R2 and iOS R3 use the same link)

```mermaid
sequenceDiagram
  autonumber
  participant D as Child computer app
  participant A as API
  participant DB as Postgres
  actor P as Parent (browser on the child's computer)
  participant W as Web /connect

  D->>A: POST /v1/devices/link-requests {device_name, os, install_fingerprint}
  A->>DB: device_link_requests (5-min TTL, secret hash, fingerprint HMAC, network prefix)
  A-->>D: {request_id, user_code, poll_secret, approve_url (carries a signed nonce)}
  D->>P: opens approve_url, shows user_code
  P->>W: signs in (password + MFA)
  W->>A: GET /v1/devices/link-requests/:id?n=nonce
  W-->>P: "Is this code ABCD-EFGH? Only approve if it is on the screen in front of you." + child picker + attestation text (extra confirmation if the networks differ)
  P->>W: picks Maya, ticks "used by my child, Maya, who is under 18"
  W->>A: POST …/:id/approve {child_id, nonce, attestation:{confirmed, version}}
  A->>DB: assertConsent(org) else 403 consent_required
  A->>DB: one device → one child; fingerprint active in another family?
  alt fingerprint active elsewhere (E16)
    A->>DB: revoke old credential; family_alerts device_reenrolled {device_name} in both families
  end
  A->>DB: approve request, device_attestations, audit device.link_approved; notify the other parent
  A-->>W: approved
  loop every 2 s
    D->>A: POST …/:id/token {poll_secret}
  end
  A-->>D: enrollment_code (once)
  D->>A: POST /v1/devices/enroll {code, os, os_version, device_public_key}
  A->>DB: devices (user_id = Maya, credential hash)
  A-->>D: {device_credential, signing_keys: [current, next]}  (key set pinned)
  D->>A: GET /v1/device/family-rules
  A-->>D: signed rules (type family-rules, schema v1, not_after) incl. adults' names, protected list
  D-->>D: full-screen first-run notice naming Ana (FR-1); account-type check (FR-82)
  D->>A: POST /v1/device/heartbeat {account_type, extension_state}
  W->>A: GET /v1/family/children/:id/day (poll on focus)
  A-->>W: device "online" (seen < 10 min) → "Connected"
```

### 6.3 Rule change → signed rules → device

```mermaid
sequenceDiagram
  autonumber
  actor P as Parent
  participant W as Web (Rules)
  participant A as API (family + facts + protected)
  participant DB as Postgres
  participant SY as API sync (LISTEN)
  participant D as Child device

  D->>A: GET /v1/device/sync?revision=41 (long-poll, held ≤ 25 s)
  P->>W: edit Maya: allowed_domains += khanacademy.org; save
  W->>A: PUT /v1/family/children/:id/rules {rules, version: 7}
  A->>A: zod strict; domain regex; protected-resource check (422 if a blocked domain is protected)
  A->>DB: UPDATE family_rules SET document, version=8 WHERE version=7
  alt 0 rows
    A-->>W: 409 stale_revision → "These rules changed since you opened them"
  end
  A->>DB: organizations.policy_revision = 42; audit family.rules_changed (field names only)
  A->>DB: NOTIFY rules_changed 'org:42'
  A-->>W: 200 {document, resolved, sources, facts, version: 8}
  W-->>P: "Saved. Maya's devices will use the new rules within a minute."
  DB-->>SY: notification
  SY-->>D: 200 {policy_revision: 42}
  D->>A: GET /v1/device/family-rules
  A->>DB: resolveFamilyRules(family, child) + protected + child facts
  A-->>D: {payload_b64, signature_b64, key_id}
  D->>D: verify Ed25519 with the pinned key set (key_id); check type, schema, device_id, not_after; reject revision < floor; equal revision must be identical bytes
  D->>D: apply; raise the revision floor (service-owned store); home screen re-renders facts
  D->>A: POST /v1/device/heartbeat {applied_policy_revision: 42}
  A->>DB: devices.applied_policy_revision; policy_receipts (propagation metric)
  Note over D: Android/iOS: an FCM/APNs data-only nudge replaces the long-poll
```

### 6.4 The time-request round trip

```mermaid
sequenceDiagram
  autonumber
  actor C as Maya (computer)
  participant D as Child app
  participant A as API (requests)
  participant DB as Postgres
  participant Q as Worker
  actor P1 as Ana (PWA)
  actor P2 as Marc (PWA)

  C->>D: Ask for more: 15 min, "Finishing my build"
  D->>A: POST /v1/device/requests {kind:more_time, minutes:15, note}
  A->>DB: assertConsent; allow_requests? one open per child? ≤ 10 today?
  A->>DB: INSERT time_requests (expires = max(local midnight, now+30 min))
  A->>DB: notifications (in-app, both parents: reference + template key, no text) in the same tx
  A->>Q: enqueue notification.email (template new_request) / notification.push (data-only)
  A-->>D: 201 → "Asked. Your parent will see it now."
  Q-->>P1: email "There's a new request in Openkin" + optional push nudge
  P1->>A: GET /v1/family/today → banner
  P1->>A: POST /v1/family/requests/:id/answer {approve, minutes:15, note:"Then dinner!"}
  P2->>A: POST /v1/family/requests/:id/answer {approve, minutes:30}
  A->>DB: UPDATE time_requests SET status='approved' … WHERE id=$1 AND status IN ('open','talking') RETURNING
  Note over A,DB: Ana's update wins; Marc's returns 0 rows
  A-->>P2: 409 already_answered {answered_by_name:"Ana", answer:"+15 min"}
  A->>DB: daily_bonuses += 15 (Maya, local date); audit request.answered
  A->>DB: NOTIFY child_inbox 'maya'; NOTIFY rules_changed
  A-->>P1: 200
  A-->>D: (sync wakes) → GET /v1/device/requests + family-rules (bonus {local_date, minutes})
  D-->>C: "Your parent said yes: +15 min"
  Note over Q: requests.expire job (every minute): open/talking past expires_at → expired; both sides see "Not answered"
```

### 6.5 Activity view with teen category-only enforcement done server-side

```mermaid
sequenceDiagram
  autonumber
  participant D as Sam's laptop (teen)
  participant A as API
  participant V as visibility module
  participant DB as Postgres
  actor P as Ana (PWA)

  D->>A: POST /v1/device/usage (client already sends categories only)
  A->>V: tierAt(Sam, now) = category
  V-->>A: drop apps/sites/videos/blocked targets (even if present or back-dated)
  A->>DB: upsert usage_category_days, screen_time_days, blocked_attempts(target='*')
  Note over DB: trigger family_assert_detail_allowed would refuse any detail row for Sam
  P->>A: GET /v1/family/children/:sam/activity?range=today
  A->>V: tierAt(Sam, now)
  V->>DB: SELECT from usage_category_days, screen_time_days, blocked_attempts only
  V-->>A: TeenActivityDTO {tier:'category', badge:{age:15}, total, categories[], blocked_count}
  Note over V: the DTO type has no apps/sites/videos fields — the compiler forbids them
  A->>DB: view_log (Ana, Sam, activity, 10-min bucket); audit
  A-->>P: 200 TeenActivityDTO
  D->>A: GET /v1/device/activity?range=today
  A->>V: same builder for Sam's device
  A-->>D: identical DTO (FR-45), "Ana viewed your activity at 19:12"
  Note over P,A: Maya (detail tier) gets ActivityDTO {tier:'detail', sites, apps, videos?}, still without protected domains
```

### 6.6 Device lifecycle states (R1-16, R2-6, R2-10)

A device stops enforcing **only on a verified signed instruction or a long, stated expiry**, never on a bare 401, which a child with a local proxy could forge. **The same rule governs removal protection (v1.2.1, ADR-0016 rev 1, §16.1):** protection lifts only on a verified `ended`, a verified `released` (misuse suspension only), the lapse (`not_after` + 7 days) or `protection_until`, or (v1.2.2) a verified `removal_protection: 'off'`, which keeps the rules enforcing; **a bare 401 never releases it**, and neither does `paused`. The lapse and `protection_until` are evaluated on **trusted time** (§16.1), not the wall clock.

| Situation | What the server does | What the device does |
|---|---|---|
| Normal | Signed rules with `lifecycle.state = 'active'`, `not_after = issued_at + 8 d` | Enforces; re-fetches on nudge |
| Child removed, device removed, aged out (FR-14, FR-20, FR-16b); approved removal (`removal-started`, FR-87; v1.2.1) | Issues `state: 'ended'` **before** revoking; keeps the credential valid for `family-rules` and `lifecycle-ack` only, until the ack or 7 days | Verifies `ended`, turns removal protection off first, stops enforcing and collecting, shows "Openkin is off on this device", acks; uninstall needs no code |
| Subscription lapse (FR-80) | `state: 'ending'`, `ends_at = +30 d`, then `ended` | Keeps the last rules, shows the end date, then stops |
| Consent revoked (dispute, rejected form, refund) | Ingestion and new links refused with 403 `consent_required`; **v1.2.1 (V14-2, rev 2):** devices keep receiving signed rules over the [VPC: rule delivery] routes (ADR-0004: a chargeback doesn't free a child), and those rules carry `removal_protection: 'off'` (release row (e), §16.1), which the server keeps while consent is revoked or rejected, refusing `PUT …/removal-protection {on}` with 403 `consent_required` (v1.2.2, RC14-1); **no tamper alerts** for consent-gated devices; parents told (ADR-0004) | Keeps enforcing; removal protection off, so Openkin can be uninstalled without a parent; uploads stop |
| Operator suspends a stalkerware enrolment (FR-9) | **v1.2.1:** issues a signed `lifecycle.state = 'released'` **before** setting `credential_status = 'suspended'` (as `ended` comes before revocation); `released` is issued for a misuse suspension **only**; urgent misuse reports page on-call; closing the account then issues `ended` | On a verified `released`: removal protection off at once, then as "ended" (stops enforcing and collecting; uninstall needs no code). The server starts no erasure until the operator closes the case |
| Device kept offline (by a child or by an abuser) | — | After `not_after`: **stale** — keeps the last restrictions, stops uploading, shows "Openkin can't reach the server; rules from <date> still apply", with the device's FR-7 protection line. **At `not_after` + 7 days on trusted time (at most 15 days without the server while the device is on; v1.2.1, v1.2.2):** removal protection lapses (on iOS Apple's gate stays: no `revokeAuthorization`, §16.1); the device keeps enforcing, shows "Openkin can now be removed: it hasn't reached your family's server for 15 days", and alerts when back online. After a further 30 days stale, stops enforcing. Parents get `rules_stale` from the server side. |
| Bare 401 / network failure | — | Keeps enforcing **and keeps removal protection as it is** (never a release), shows "Can't reach Openkin" |
| 18th-birthday month reached on the device (v1.2.1) | Every signed rules document carries `protection_until` | Lifts removal protection locally on that date, even offline; the server's FR-16b path still ends the profile |
| Global containment (incident, §8.4) | `credential_status = 'suspended'` for an org or all, signed `lifecycle.state = 'paused'`; **never `released`** (it stops sync only) | Keeps last rules and removal protection, shows "Openkin is paused", uploads stop |

### 6.7 Extension removed or disabled → parent alert ≤ 5 min (R1-11)

```mermaid
sequenceDiagram
  autonumber
  participant X as Extension (Chrome)
  participant H as Agent (native host)
  participant A as API (heartbeat handler)
  participant DB as Postgres
  actor P as Parent

  Note over H: Every 30 s: read installation state per browser from profile Preferences / Secure Preferences and ExtensionInstallForcelist
  X-->>H: liveness ping every 30 s (only meaningful while the browser process runs)
  alt extension uninstalled
    X->>A: browser opens setUninstallURL /v1/x/u/<nonce> (explicit signal, no credential)
    A->>DB: family_alerts extension_off (inline) + NOTIFY child_inbox
    H->>H: next 30-s scan sees "missing"
  else extension disabled, or browser running with no ping for 60 s
    H->>H: state change detected (≤ 60 s)
  end
  H->>A: POST /v1/device/heartbeat {trigger: state_change, extension_state}
  A->>DB: extension_off written inline in the handler (dedupe 24 h)
  A->>P: in-app notification + email template needs_attention (worker, ≤ 60 s)
  Note over H,A: Detection ≤ 90 s + delivery ≤ 5 s + write ≤ 5 s + email ≤ 60 s → well inside 5 min. A closed browser is not "off": liveness counts only while its process runs (G-3 false alerts).
```

The silence case (a) stays a 1-minute worker sweep over `last_seen_at` (30 min threshold). FR-57 in PRD v1.3 reads "heartbeat every ≤ 60 s, plus at once on any state change"; the NFR-12 targets do not change.

### 6.8 Teen switch (FR-16; reads are correct before the job runs)

1. From `category_tier_from`, every read (`tierAt`) already returns the category shape: Today, a child's day, Activity, **alerts, notifications, the weekly summary and exports**, for parent and device. Ingestion is category-only from the same instant.
2. `family.teen_switch` (daily, E3, runs in `withScope(org)` per family) then, **in one transaction per child**: deletes `usage_app_days`, `activity_sites`, `video_views`; folds `blocked_attempts` with a target into teen counts and deletes the targets; rewrites detail-tier `family_alerts.data` into the category form or deletes kinds without one; writes the T and CA-QC notices; audits.
3. The weekly privacy query (§9) checks, for every category-tier child: 0 detail rows, 0 `family_alerts.data ?| array['app','domain','minutes','browser']`, 0 family notifications with non-key text, and an export sample with no app strings. Integration test: seed an under-13 limit alert, cross the boundary, assert the alerts DTO, notifications and export carry no app string before and after the job.

## 7. Deployment

### 7.1 Environments

| Env | Where | Data | Notes |
|---|---|---|---|
| Local | `infra/docker-compose.yml` (Postgres 16, MinIO); `pnpm dev:api`, `dev:worker`, `dev:web`; the Rust agent against the local API | `pnpm db:seed` — "The Moreno family" through the ingestion service (FR-48), plus a **real agent run** in slice 1 | `STORAGE=local`, Stripe test keys optional |
| CI | GitHub Actions; Postgres service container | Fresh DB per run | typecheck, lint, unit, integration (real Postgres, as `rd_app`/`rd_system`/`rd_platform`), build, Playwright desktop + mobile, axe, i18n parity, forbidden-field, isolation, **route × audience**, **migration lint**, **table registry**, **email privacy**, **log scrubbing (app + Postgres log)**, **Rust contract tests** (NFR-24) |
| Staging | `infra/terraform/envs/staging`, ca-central-1 | Seeded demo families only; Stripe test mode | Same topology at small sizes; restore drills run here first |
| Production | `infra/terraform/envs/production`, ca-central-1 | Real families | Gated by the beta gate (PRD §7.3) and the **[beta gate]** items here |

### 7.2 Production topology (ca-central-1)

```mermaid
flowchart TB
  R53["Route 53"] --> CFD["CloudFront (static assets only)"]
  R53 --> WAF["AWS WAF (managed rules, IP reputation, rate rules)"] --> ALBX["ALB + ACM (public subnets, 2 AZs)"]
  subgraph Private["Private subnets (2 AZs)"]
    WEBX["ECS web ×2"]
    APIX["ECS api ×2–6 (rd_app; rd_platform pool for /platform)"]
    WRKX["ECS worker ×2 (rd_system)"]
    SIGN["ECS signer ×1 (no ingress; only it reads the signing keys)"]
    MIG["ECS migrate (one-off, owner role)"]
    RDSX[("RDS PostgreSQL 16 Multi-AZ<br/>KMS, PITR 14 d, no-parameter logging")]
  end
  ALBX --> WEBX
  ALBX --> APIX
  APIX --> RDSX
  APIX --> SIGN
  WRKX --> RDSX
  NAT["NAT gateway"] --> EXT["Stripe · push services · SES endpoint"]
  APIX --> NAT
  WRKX --> NAT
  S3X[("S3 SSE-KMS: exports (7 d), logs (30 d)")]
  S3C[("S3 consent bucket: versioned, object lock")]
  APIX --> S3X
  APIX --> S3C
  subgraph Sec["Security baseline (separate accounts)"]
    CT["CloudTrail org trail → log-archive (object lock 1 y)"]
    GD["GuardDuty · Security Hub · Config"]
    BK["AWS Backup vault (vault lock, ≤ 35 d)"]
  end
  RDSX -.-> BK
  S3C -.-> BK
```

- **Existing Terraform modules** (network, security groups, ALB, ECS, RDS, KMS, Secrets Manager, S3, SES, ECR, monitoring, GitHub OIDC). **E1 adds:** CloudFront for static assets; the ALB idle timeout ≥ 30 s for `sync` (the default is 60 s); `/livez` (process only) for ALB/ECS health and `/healthz` (DB) for readiness and smoke checks, so an RDS failover no longer drains healthy tasks; `worker_count = 2`; the Postgres parameter changes in §8.5; log retentions in §8.5; alarms in §9. **Beta gate adds:** the `security-baseline` module (C15), WAF, the separate consent bucket, AWS Backup cross-account, `delete_automated_backups = true` (today `false`, `modules/database/main.tf:112`), the signer service.
- **Database roles** (created by `modules/ecs/db-role.mjs`, extended): `rd_app` (API; DML on tenant tables; SELECT only on global tables; no `misuse_reports`, `incident_register`, `erasure_ledger`, `account_bans`), `rd_platform` (`/platform` pool; writes to global tables), `rd_system` (worker; tenant DML; the only role for which `'*'` is visible). Owner role used only by `migrate`.
- **Signing:** Ed25519 signing moves out of the internet-facing API into a **signer** task with no ingress whose role alone can read the keys (AWS KMS asymmetric signing if Ed25519 is available in ca-central-1, verified before the beta; otherwise keys in Secrets Manager readable only by the signer). The API asks it to sign over a private service endpoint. Two keys live at all times (`current`, `next`), matching the pinned key set (ADR-0008). **[beta gate]**
- **Secrets** (Secrets Manager): signing keys (signer only), fingerprint pepper, database roles, Stripe keys and **two** webhook secrets during rotation, VAPID key pair, FCM (R2), APNs (R3). Production tfvars set `billing_provider = "stripe"` and the family price before the beta (today `manual`).
- **CI/CD:**
  - **Expand → deploy → contract** across two releases for every migration (written into `apps/api/src/db/migrations/README.md`); a CI job runs the **previous** image's integration tests against the new schema, so the ECS circuit breaker's rollback is always safe. Rollback runbook: redeploy the previous task definition; PITR only for data corruption.
  - **Supply chain:** `pnpm audit --prod`, `cargo deny`, gitleaks, CodeQL and an SBOM (syft) are required checks; deploy blocks on critical ECR scan findings.
  - **Agent releases:** `agent.yml` **fails** a release tag when the code-signing or updater secrets are missing (today it builds unsigned); the updater key is kept offline or in a KMS-backed signer.
  - The privacy suites listed in §7.1 are **required** checks on `main`.
- **Child app distribution:** as v1 (Authenticode/EV, Developer ID notarisation, Chrome Web Store, Edge Add-ons, Google Play, App Store with the Family Controls entitlement). The Rust agent and the extension use **bundled roots** (rustls `webpki-roots`), so a child-installed root CA cannot intercept them.
- **Configuration that encodes legal outcomes** (`config_flags`, `jurisdiction_rules`): changes need no deploy but go through `/platform` with two-person approval and an alert (R2-5).

## 8. Security and privacy

### 8.1 Authentication and authorisation

| Principal | Authn | Authz | Trace |
|---|---|---|---|
| Parent | Email + password, TOTP MFA + recovery codes, HttpOnly session cookie, CSRF header | `org_admin` of a `family` org; audience `family`/`shared` only; RLS by `rd.org_id`; both parents equal | NFR-8, FR-11 |
| Child device | Opaque device credential (hash stored), issued only through a parent-approved link; **bound to a device key pair** (signed requests); **rotated every ≤ 30 days** via the heartbeat; key-set-pinned rule verification | Bound to one child; audience `family`; consent gate; credential cache ≤ 60 s; reads limited to tray surfaces; concurrent use from two networks → `credential_anomaly` alert | FR-18, FR-79, NFR-7 |
| Operator | Separate `/platform` session with TOTP every sign-in | `rd_platform` pool in `NO_SCOPE`; family data only inside `withGrantScope` (an active, time-boxed, audited support grant), logged to `data_access_log`; global-table writes need a second operator's approval | FR-9, FR-51, NFR-26 |
| Worker | IAM task role; `rd_system` DB role | Tenant jobs in `withScope(org)`; system jobs only from the `SYSTEM_JOBS` registry, entering `'*'` through `withSystemScope(reason)` (logged with reason, job and row counts; metric `system_scope_entries_total{reason}`) to select ids only | NFR-6 |
| Public | — | **No tenant scope.** Link-request create/poll, enroll, uninstall signal, Stripe webhook, misuse report: only the allow-listed definer lookups. AWS WAF rate rules on `/v1/auth/*`, `/v1/devices/link-requests`, `/v1/misuse`; misuse form uses proof-of-work (no third-party CAPTCHA) | FR-9, NFR-5, NFR-8 |

### 8.2 STRIDE threat model

| # | STRIDE | Threat | Mitigation | Residual / owner | Trace |
|---|---|---|---|---|---|
| S1 | Spoofing | An adult enrols another adult's computer as a "child" (stalkerware). | As v1 (minors-only, attestations, VPC, named notices, misuse form) **plus** link-flow anti-phishing (nonce, network comparison, other-parent notice), suspension → signed `released` then `ended` (§6.6); **an adult with the computer's admin password can always uninstall Openkin with no parent code** (FR-7b, v1.2.1), and the uninstaller links to the misuse form; removal protection lapses after at most 15 days without the server; urgent reports page on-call. | Made visible, attributable, reportable. T&S advisor (D-10). | FR-1, FR-3, FR-9, FR-78, FR-79 |
| S2 | Spoofing | Faked parental consent. | Card-only Checkout, `payment_status = paid`; disputes `fraudulent`/`unrecognized` → consent `rejected`; Stripe receipts recorded; signed-form review. | Accepted (regulatory standard). | FR-79, LQ-1 |
| S3 | Spoofing | Stolen device credential used to read a child's data or forge usage. | Device-key binding (a copied token alone fails), rotation ≤ 30 d, anomaly alert, tray-only reads, rate limits, bundled TLS roots, revocation ≤ 60 s. Adults' emails are no longer in the signed payload. | Copying both key and token from an admin account remains possible; alerted on concurrent use. **Desktop deviation (v1.2.6, CR2b-6; owners OK-220, OK-221):** until the service or daemon holds the key, it sits in the child's own data directory on a standard account too, so key binding is not effective on desktop. A signed request can be replayed within ±300 s (no replay cache; CR2b-7, accepted; narrowing: OK-407). | NFR-7 |
| S4 | Spoofing | Parent account takeover then enrolment. | MFA, WAF rate rules, session list, email on new sign-in (template `account_security`). | — | NFR-8 |
| S5 | Spoofing | Link-flow phishing (RFC 8628 §5.4): an attacker sends a parent the `approve_url` of a request on the attacker's machine. | 5-min TTL; "only approve if this code is in front of you"; network comparison with an extra confirmation; other parent notified; view/deny need the nonce. | Residual social engineering; disclosed. | FR-18 |
| T1 | Tampering | Child tampers with the agent, or removes it. | As v1, plus installation-based extension state, uninstall signal, out-of-cycle heartbeat. **v1.2.1 (§16.1, ADR-0016 rev 1):** removal protection on a standard account (desktop: the service or daemon holds the elevation, and removal needs a parent approval or code; store-hosted extensions force-installed in the child's own policy scope, Guest mode and new profiles off); the `removal_attempt` event (case (d)); the hardened parent code (current step only, monotonic lockout, secret only in the SYSTEM/root store or Keystore, step-up, anti-replay); release only on signed `ended`/`released`, the lapse or `protection_until`, never a bare 401. | Bypass on admin accounts is by design and disclosed (FR-30, FR-82); an admin uninstall is reported as case (d). Android (v1.2.4, ADR-0016 rev 4): device admin plus the accessibility removal guard on Openkin's own Settings and installer screens; safe mode, factory reset, adb and Developer options are residual, detected by FR-38/FR-61. Factory reset and safe mode fall to silence. | FR-7, FR-7b, FR-38, FR-81, FR-82, FR-87 |
| T2 | Tampering | Forged or replayed rules. | Key-set verification with `key_id`; `type` and `schema` for domain separation; `device_id`; reject `revision < floor`, equal revision only with identical bytes; `not_after`; floor in a service-owned store and reported in the heartbeat; server alerts on lag and on a decrease. | A cache reset on an admin account still possible; detected (`rules_replay`). | NFR-7, ADR-0008 |
| T3 | Tampering | Detail for a teen, protected domains, a URL, or a teen app id in a limit event. | Strict schemas; tier at ingestion; limit events by rule reference; protected filter; triggers (per-row catch + page). | — | FR-5, FR-6, FR-77, NFR-1, NFR-2 |
| T4 | Tampering | Concurrent parents overwrite each other. | Per-document `version`; first-answer-wins; grants are separate rows. | — | FR-21, FR-36 |
| T5 | Tampering | A writer flips a legal switch (`vpc_methods: seeded`, `resolver_endpoint`). | `rd_app` has no write on global tables; `/platform` two-person approval + audit + alert; code refuses `seeded`/`text_plus` in production without counsel's flag; resolver endpoint chosen from a built-in signed list. | — | FR-79, NFR-25 |
| R1 | Repudiation | A parent denies enrolling or consenting; a teen disputes a downgrade. | Attestation and consent records; `audit_logs` 1 y (purge function); CloudTrail for AWS actions. | — | NFR-9, FR-4, FR-78 |
| I1 | Information disclosure | Teen detail leaks through a surface (Today, alert, notification, email, push, summary, export). | Read-time shaping of **stored artefacts** (§6.8), generic email templates (§5.6), exports from builders, triggers, typed unions, DOM and contract tests. | — | FR-5, FR-37, FR-39, NFR-2 |
| I2 | Information disclosure | A crisis or health visit outs a child. | As v1, plus protected focus pauses budget counting on desktop. | LQ-8 may require an aggregate count. | FR-77 |
| I3 | Information disclosure | Cross-family read (IDOR), including from public, operator and worker paths. | Fail-closed scope; `organization_id` + FORCE RLS + composite FKs on every family table; audience allow-list; definer allow-list; `withGrantScope`; per-endpoint and per-job isolation tests. | — | NFR-6, ADR-0014 |
| I4 | Information disclosure | Child data in emails, push, logs (app **and database**), Stripe metadata, CDN caches. | Template-only family emails; data-only push; pino redaction; **Postgres logs without parameters or error detail**; scrubbing test greps both; Stripe metadata `organization_id` only (contract test); no API edge caching. | — | FR-39, NFR-4, NFR-23 |
| I5 | Information disclosure | DNS lookups reveal browsing to the resolver. | CIRA (Canadian, no account identifiers); protected domains never sent to it; fallback with no query logging and unlinkable rotating tokens; on-device filtering under evaluation (REC-7). | LQ-6. | NFR-4, ADR-0005 |
| I6 | Information disclosure | Abuse against adults in separation. | As v1; `device_reenrolled` alert carries the device name only; parent location kept 24 h. | Two households unsupported in R1 (FR-86). | FR-11, FR-47, FR-65 |
| I7 | Information disclosure | Operator insider browses family data. | `withGrantScope` only; `data_access_log`; grants shown to the family; MFA every sign-in. | — | NFR-8, NFR-9 |
| D1 | Denial of service | Ingestion or long-poll floods. | WAF; per-credential limits in a shared store; body limits; 1 long-poll per device; autoscaling. | — | NFR-13 |
| D2 | Denial of service | Server or resolver outage stops enforcement or browsing. | Cached rules to `not_after`; resolver fail-open after a short timeout for uncached category checks (parent lists and known-bad cache still apply) with a `resolver_degraded` alert and a facts note; built fallback resolver. | — | NFR-14, FR-26 |
| D3 | Denial of service | A child spams requests. | One open request, 10/day, `allow_requests`. | — | FR-28, FR-34 |
| E1 | Elevation of privilege | A device calls parent routes; a family org reaches workforce routes. | Auth mode **and audience** per route, both enforced in `app.ts`; startup refuses a route without an audience. | — | RK-9 |
| E2 | Elevation of privilege | Child with OS admin rights disables enforcement. | Setup guide; qualified summary; alert. | Disclosed. | FR-82 |

### 8.3 Data protection

- **Encryption:** TLS 1.2+ at the ALB; RDS, S3 and backups with the KMS CMK. **Application-level envelope encryption** (a data key per family, wrapped by KMS) for P4 location columns ships with R2 location; for P3 notes and titles it is deferred with a trigger (see Appendix A, R2-21).
- **Minimisation by design:** daily aggregates; registrable domains only; titles only behind a flag; latest location only; no adults' emails on child devices; push tokens deleted with the device.
- **Privacy by default (NFR-18e):** location off, web push off, titles off unless flagged, email on only for requests and tamper alerts, "who looked" always on.
- **Processor and AWS-service inventory for the PIA** (R2-26): SES, Stripe, CIRA, push services, plus CloudWatch Logs, X-Ray, Performance Insights (normalised SQL), ALB and S3 access logs (IPs, UUID paths), VPC flow logs, CloudTrail, GuardDuty — each with data class and retention in §8.5.

### 8.4 Breach detection and response (R2-3, NFR-26, ADR-0015) **[beta gate]**

**Detection sources and paging**

| Source | What it catches | Route |
|---|---|---|
| GuardDuty (with RDS Protection, S3 Protection, ECS Runtime Monitoring) | Credential exfiltration, anomalous RDS logins, S3 data access anomalies, crypto-mining, reverse shells | EventBridge severity ≥ 7 → Sev-1 page; 4–6 → ticket |
| CloudTrail org trail (management + S3 data events on the consent and export buckets) → log-archive account, object lock 1 y, log-file validation | Who did what in AWS; IAM, KMS, Secrets Manager and RDS snapshot actions | Security Hub findings; CloudTrail Lake queries in an investigation |
| Security Hub + AWS Config (FSBP) | Drift: public buckets, open security groups, disabled logging | Ticket; critical → page |
| App metrics | `db_trigger_violations_total`, `auth_failures_total` spike, `credential_anomaly_total`, `config_flag_changes_total`, `system_scope_entries_total` outside the registry, `email_refused_total`, `data_access_log` volume per operator | Page or notify per §9 |
| `data_access_log` | Every operator read under a grant, every export, every job or credential reading more than one family or an unusual volume | Daily review; anomaly → page |
| External | Misuse form, security@ mailbox, researcher reports | Triage ≤ 1 business day; urgent → page |

**Incident runbook (outline; the full runbook is an E3 document, drilled before the beta)**

1. **Triage (≤ 1 h of a Sev-1 page):** on-call opens an `incident_register` row (`discovered_at`), assigns an incident lead and the privacy officer (NFR-18a), and starts a timeline.
2. **Contain:** use the levers below that match the scope; preserve evidence (snapshot, CloudTrail export) before destructive steps.
3. **Scope — the affected-families query:** joins `audit_logs`, `view_log`, `data_access_log`, `devices` (credential use by network), CloudTrail (principal, time window, resources) and `jobs` to produce, for the incident window, the set of `organization_id`s and `child_id`s whose P2–P4 data was readable by the compromised principal, and the data classes involved. Output feeds the notification lists; ids only. **Principal (v1.1.1, RC-2):** the query is the definer function `rd_incident_scope(window, indicators)`, owned by `rd_system`, with EXECUTE granted only to the read-only role `rd_incident`; it runs only from the `SYSTEM_JOBS` entry `incident.scope`, started from `/platform` with TOTP and a second operator's approval, and writes `audit_logs` and `data_access_log` rows before results are shown. `'*'` remains true for `rd_system` only.
4. **Assess harm** (Law 25 "risk of serious injury"; PIPEDA "real risk of significant harm"): sensitivity (children's data is sensitive by default), probability of misuse, number of families.
5. **Notify** per the matrix below, target **≤ 72 h after discovery** (NFR-26).
6. **Recover and learn:** rotate what was exposed, restore if needed (with `erasure_ledger` replay), post-incident review within 10 business days, register entry closed.

**Containment levers**

| Lever | Mechanism | Time to effect |
|---|---|---|
| Revoke all parent sessions (org or global) | `DELETE FROM user_sessions` via `/platform` (two-person); forced password reset email (`account_security`) | Immediate |
| Suspend devices (org or global) | `credential_status = 'suspended'` + signed `lifecycle.state = 'paused'` (§6.6); devices keep the last rules and stop uploading | ≤ 60 s for online devices |
| **Bulk device credential rotation** | Set `rotate_required_before = now()`; each device's next heartbeat gets `rotate_credential`, and the new credential is issued only to a request **signed by the device key**; credentials not rotated within 7 days are revoked (devices re-link) | ≤ 1 heartbeat for online devices |
| Signing-key rotation | Promote `next` to `current` (already pinned on every device), generate a new `next`, deliver a `key_rotation` message signed by the new current key; revoke the old `key_id` | ≤ 1 rules fetch |
| Secrets rotation | DB role passwords, fingerprint pepper (re-HMAC on next link), Stripe webhook secret (dual-secret overlap), VAPID (re-subscribe), SES credentials — each with a scripted runbook step | Minutes |
| Edge block | WAF IP set / rate rule; disable public routes by feature flag | Minutes |
| Freeze writes | Read-only maintenance mode flag on the API | Minutes |

**Notification matrix (counsel confirms wording and timelines before the beta, LQ-1/LQ-9)**

| Regime | When | Whom | Records |
|---|---|---|---|
| Québec Law 25 (s.3.5–3.8) | A confidentiality incident presenting a risk of serious injury | The **Commission d'accès à l'information** (prescribed form) and the persons concerned — for a child under 14, the **holder of parental authority** — promptly; others who can reduce the risk | **Every** incident in the register, kept ≥ 5 years; register available to the CAI on request |
| PIPEDA (s.10.1–10.3) | A breach of security safeguards with a real risk of significant harm | The **Office of the Privacy Commissioner** and affected individuals (parents), as soon as feasible; organisations that can reduce harm | Every breach recorded, kept **24 months** |
| COPPA (2025 amended rule) and US state breach laws (US families, after LQ-1) | Per the state law triggered by the data involved; COPPA requires the written security programme this section belongs to | Parents (and state AGs where required) per state law; FTC as counsel advises | Programme reviewed yearly |
| Processors | Incident at SES, Stripe, CIRA or AWS | Contractual notice to Openkin feeds step 1 | Register |

Notice templates exist in EN and FR for each regime; they name the data classes, the dates, what Openkin did and what parents can do, and carry no other family's data.

**Drill:** one tabletop and one technical drill (credential leak → bulk rotation → affected-families query → draft notices) in staging before the beta, then yearly.

### 8.5 Logging and log retention policy (R2-2, R2-13, NFR-23)

**Postgres** (`infra/terraform/modules/database/main.tf`, parameter group): keep `log_min_duration_statement = 1000`, and add `log_parameter_max_length = 0`, `log_parameter_max_length_on_error = 0` (no bind values in any log line), `log_error_verbosity = terse` (no `DETAIL`, which carries key values such as "Key (email)=(…)"), `log_statement = none`. Code rule enforced by lint: SQL text never interpolates values (only allow-listed identifiers), so statement text with `$n` placeholders carries no child data. The log-scrubbing test runs the seed against a Postgres with logging at 0 ms and greps the server log as well as the app logs.

| Store | Contents | Retention (change) |
|---|---|---|
| ECS app logs (CloudWatch) | JSON: route, status, ids, counts; no bodies; 2xx `heartbeat`/`sync`/`usage` sampled at 1 %, not logged per call | **30 d** (production `log_retention_days` 90 → 30) |
| RDS `postgresql` log group | Durations, statements with placeholders, terse errors | **14 d** (module default 30 → 14) |
| Performance Insights | Normalised SQL, wait events | 7 d (free tier) |
| X-Ray traces | Route, status, ids (attribute allow-list), 5 % sample | 30 d (service) |
| ALB access logs (S3) | IPs, paths with UUIDs | **30 d** (365 → 30) |
| VPC flow logs | IPs, ports | **30 d** (module default 90 → 30) |
| CloudTrail (log-archive account) | AWS API calls; S3 data events on consent/export buckets | 1 y, object lock |
| GuardDuty / Security Hub findings | Resource ids | 90 d in service; exported findings 1 y in log-archive |
| `audit_logs` | Actor, action, target ids, field names | 1 y |
| `data_access_log` | Operator, export and bulk reads | 2 y |
| `incident_register` | Incidents | ≥ 5 y |

No log store holds a child's name, notes, domains, apps, titles or location. Each store is listed in the PIA data map.

## 9. Observability

**Logs:** structured JSON to CloudWatch in ca-central-1, per §8.5. E1 adds redaction of request bodies on all `/v1/device/*` and `/v1/family/*` writes and the log-scrubbing test (app **and** Postgres logs).

**Metrics** (CloudWatch embedded metric format; no third-party SDK):

| Metric | Source | Trace |
|---|---|---|
| `rules_propagation_seconds` p50/p95; `rules_stale_devices`; `rules_replay_total` | API | NFR-11, NFR-7 |
| `request_to_notification_seconds`; `answer_to_device_seconds` | API | NFR-11, FR-36 |
| `parent_push_enabled_share{platform}`; `request_to_answer_seconds{channel}` (v1.1.1, RC-9; REC-8 push reach and per-channel latency) | API, worker | FR-36, FR-39, FR-40 |
| `tamper_alert_latency_seconds{case}`, `tamper_false_alerts_total` | API (case b inline), worker (case a) | NFR-12, G-3 |
| `ingest_days_total{result}`, `ingest_dropped_total{reason}` | API | FR-42, NFR-2 |
| `db_trigger_violations_total{reason}` (**page**) | API | NFR-2 |
| `email_refused_total` (**page**), SES bounce and complaint rates | worker, SES | FR-39 |
| `consent_gate_refusals_total`; `config_flag_changes_total` (notify) | API | FR-79, NFR-25 |
| `auth_failures_total`, `credential_anomaly_total`, `system_scope_entries_total{reason}` | API, worker | NFR-6, NFR-8 |
| `retention_rows_deleted_total{table}`, `retention_last_success_timestamp` | worker | NFR-3 |
| `jobs_oldest_pending_seconds` | worker | NFR-3, NFR-12 |
| `sync_connections`, `sync_wakeups_total` | API | NFR-11 |
| `resolver_errors_total{endpoint}` (from heartbeats) | API | FR-26, LQ-6 |
| `privacy_check_violations` (weekly: teen detail rows, alert `data` keys, notification text, export sample, protected rows) | worker | NFR-2, G-5 |
| `category_other_share` (teen minutes in Other; SLI < 25 %) | worker | ADR-0011 |
| HTTP RED per route; DB pool saturation | ALB/API/RDS | NFR-10, NFR-13 |
| Synthetic canary device in production: rule save → applied, every 5 min | canary task | NFR-11 |

**Traces:** OpenTelemetry → X-Ray in region, 5 % sampled, attribute allow-list.

**SLOs and alerts.** Every alarm is codified in Terraform (`modules/monitoring`) with a severity and a runbook link. **Sev-1 pages** an on-call rotation named before the beta through a paging service that receives alarm names and runbook links only (no child data), with SNS SMS as the fallback; Sev-2 opens a ticket and emails.

| SLO / signal | Target | Alert |
|---|---|---|
| API availability (non-5xx on `/v1/*`) | 99.5 % monthly | Multi-window burn rate (2 % budget in 1 h → Sev-1; 5 % in 6 h → Sev-2) |
| Parent read latency | p95 ≤ 300 ms | > 300 ms for 15 min → Sev-2 |
| Rule/answer propagation | p95 ≤ 60 s | canary or p95 > 60 s for 30 min → Sev-2 |
| Request → notification | p95 ≤ 10 s | > 10 s for 15 min → Sev-2 |
| Tamper latency | ≤ 35 min / ≤ 5 min | breach for 1 h → Sev-2 |
| Retention job | success every 24 h | none in 26 h → Sev-2 |
| Privacy invariants, trigger raises, refused emails | 0 | any → **Sev-1** |
| Security findings | GuardDuty ≥ 7, auth-failure spike, credential anomaly cluster | **Sev-1** |
| Worker | queue lag | `jobs_oldest_pending_seconds` > 120 s for 5 min → Sev-1 (replaces CPU < 1 %) |
| SES reputation | bounce < 5 %, complaint < 0.1 % | approaching thresholds → Sev-2 |

## 10. Scalability and cost

**Load assumptions:** 2.2 children per family, 2 devices per child, desktop heartbeat 60 s (plus state changes), 25-s long-poll with keep-alive, usage upload every 5 min.

| Item (monthly, on-demand, ca-central-1) | Beta / 1k families (4.4k devices) | 10k (44k devices) | 100k (440k devices) |
|---|---|---|---|
| Request rate (heartbeat + sync + usage) | ~260 req/s at 1k | ~2.6k req/s | ~26k req/s |
| RDS PostgreSQL Multi-AZ | m7g.large ~US$350 | r7g.xlarge ~US$1,000 | r7g.4xlarge + read replica ~US$5,500 (after the heartbeat seam) |
| ECS Fargate (web, api, worker ×2, signer) | ~US$270 | ~US$670 | ~US$3,500 (separate device service, ~50 tasks) |
| ALB (LCUs), NAT ×2, CloudFront | ~US$120 | ~US$450 | ~US$1,500 |
| CloudWatch logs/metrics, X-Ray (2xx device calls **not** logged) | ~US$60 | ~US$300 | ~US$1,500 |
| Security baseline (CloudTrail, GuardDuty, Security Hub, WAF, Backup vault) | ~US$80 | ~US$250 | ~US$1,200 |
| SES, S3, Secrets Manager, KMS | < US$20 | ~US$60 | ~US$300 |
| DNS resolver | CIRA free; fallback standby ~US$150 | ~US$150 | self-hosted ~US$1,500–3,000 if CIRA terms do not cover it |
| **Infrastructure total** | **≈ US$1,050 (≈ US$1.05/family at 1k)** | **≈ US$2,900 (≈ US$0.29/family)** | **≈ US$15,000–17,000 (≈ US$0.15–0.17/family)** |

Stripe fees (2.9 % + 30¢, Stripe Tax ~0.5 %) scale with revenue. Non-infrastructure costs dominate in R1: code signing, Apple Developer and D-U-N-S, store fees, counsel.

**Scaling limits and seams (with triggers):**

| Limit | Trigger | Seam |
|---|---|---|
| Heartbeat UPDATEs on the wide `devices` row (~730/s at 10k, ~7k/s at 100k) | > 100/s or autovacuum lag on `devices` | Narrow `device_presence` table written on change or once a minute; `last_seen` buffered in memory and flushed in batches (REC-6) |
| Long-poll memory (~8–10k connections per Node task) sharing tasks with parent reads | > 5k open long-polls or parent p95 > 250 ms | Split `/v1/device/*` to an `api-device` ECS service by ALB path (same codebase) (REC-6) |
| RDS connections | > 60 % of `max_connections` | RDS Proxy (possible because the scope is transaction-local, §5.1) |
| Postgres job queue (~200 jobs/s, `docs/adr/0002`) | > 100 jobs/s sustained | Queue interface → SQS + outbox |
| Usage tables | > 5 M rows or R2 start | Weekly partitions (§4.3) |
| Activity reads | Primary CPU > 60 % from reads | Read replica |
| CIRA volume terms | Before the beta (written confirmation) | Built fallback resolver; on-device lists (REC-7) |

## 11. Failure modes

| Failure | Detection | Degradation | Recovery | Trace |
|---|---|---|---|---|
| API down / region impaired | ALB 5xx burn rate, canary | Devices enforce cached rules until `not_after`, queue usage/requests; PWA shows stale Today | ECS replaces tasks; RDS failover; RTO ≤ 4 h from PITR or the backup vault | NFR-13, NFR-14 |
| Database failover | RDS event | 1–2 min of 5xx on DB routes; `/livez` keeps tasks in service; long-polls reconnect | Automatic | NFR-13 |
| `NOTIFY` lost | `sync_wakeups_total` gap; canary | Device learns the revision at its next heartbeat (≤ 60 s) | Listener re-reads on reconnect | FR-29 |
| Worker stalled | `jobs_oldest_pending_seconds` | Emails, expiry, retention, silence sweep delayed; in-app notices and case (b) tamper alerts still written by the API | Second worker claims; restart | NFR-3, NFR-12 |
| Retention job fails | No success in 26 h | Data held longer | Re-run (idempotent) | NFR-3 |
| Restore from backup | Runbook | Data from up to 14 d ago reappears, including **erased children** | `erasure.replay` re-applies `erasure_ledger` before the API is reopened | FR-14, NFR-3 |
| Stripe outage or webhook delay | Webhook lag | New families wait at "Confirm you're the parent" | Retries; signed-form fallback | FR-79 |
| Stripe dispute (`fraudulent`/`unrecognized`) | Webhook | Consent `rejected`; ingestion 403; devices keep cached rules; no tamper alerts; parents told | Operator review | FR-79, ADR-0004 |
| SES throttled or reputation pause | SES metrics | Email delayed; in-app and push unaffected | Retries with backoff | FR-39 |
| CIRA unreachable | `resolver_errors_total` | Category checks on uncached domains **fail open after a short timeout**; parent lists and the known-bad cache still apply; facts say "filtering limited"; `resolver_degraded` alert to parents | Switch to the built fallback by signed endpoint id | FR-26, LQ-6 |
| Signing key compromise | GuardDuty / CloudTrail on the signer; out-of-band | Attacker could sign rules | Promote the pinned `next` key, deliver `key_rotation`, revoke the old `key_id` (§8.4) | NFR-7 |
| Device credential leak (bulk) | Anomaly metrics | — | Bulk rotation with device-key proof (§8.4) | NFR-7 |
| Clock skew on a device | `clock_offset_ms` | Budget anchored to server time + monotonic counter | `clock_changed` alert | FR-56 |
| Two offline devices overspend | Upload on reconnect | Each enforced its remaining budget at last sync | Reconciliation line | FR-22 |
| Re-enrolled device | FR-78 approval | Old and new `device_id` on the same day | Budget fold (§4.3) | FR-22, FR-78 |
| Teen-switch job late | Weekly privacy query | **Reads are already category-shaped**; stored detail waits ≤ 24 h | Job re-runs | FR-16, NFR-2 |
| Trigger raise in ingestion | `db_trigger_violations_total` (page) | The offending row is dropped; the rest is stored; the device does not retry forever | Fix the API filter | NFR-2 |
| A family email without a template | `email_refused_total` (page) | Not sent; in-app still works | Fix the producer | FR-39 |
| Category map missing an entry | `category_other_share` | Shown as "Other" | Curator update; version bump | ADR-0011 |
| Bad migration | CI (previous image vs new schema) + staging | — | Expand/contract means the previous image still works; redeploy previous task definition | NFR-24 |

## 12. Decisions (ADRs)

| ADR | Title | v1.1 | Main trace |
|---|---|---|---|
| [0001](02-adrs/0001-keep-track-stack.md) | Keep the Track-derived stack | Amended: audience allow-list replaces the deny-list guard; Track capture surface removed by the beta gate | NFR-6, NFR-24, NFR-25 |
| [0002](02-adrs/0002-parent-pwa-first.md) | Parent app as a PWA first | Amended: React Native/Expo as the named native option; push-reach gate; parent location staleness | NFR-21, FR-40, FR-65 |
| [0003](02-adrs/0003-native-child-apps.md) | Native Kotlin and Swift child apps | Amended: contract tests include the Rust agent from E1 | FR-58–FR-73, NFR-25 |
| [0004](02-adrs/0004-verifiable-parental-consent.md) | Verifiable parental consent | Amended: card-only, paid charge, disputes and refunds, revocation effects on devices | FR-79, NFR-17 |
| [0005](02-adrs/0005-dns-filtering-resolver.md) | DNS filtering through CIRA | Amended: real category set, gambling from a signed list, fail-open, fallback built before beta, on-device option | FR-26, FR-77, LQ-6 |
| [0006](02-adrs/0006-server-side-visibility-by-age-band.md) | Visibility enforced server-side | Amended: stored artefacts shaped at read; exports via builders; one tier column | FR-5, NFR-2 |
| [0007](02-adrs/0007-activity-data-model-and-retention.md) | Activity as daily aggregates | Amended: `blocked_attempts` keyed by device; partitions deferred; re-enrolment fold | FR-42, NFR-3 |
| [0008](02-adrs/0008-signed-rules-delivery.md) | Signed rules delivery | Amended: key set before beta, signer, `type`/`schema`, `not_after`, lifecycle, revision rule, honest agent scope | FR-29, NFR-7 |
| [0009](02-adrs/0009-push-notifications.md) | Data-only push; email without child data | Amended: generic family email in **E1** | FR-39, NFR-4 |
| [0010](02-adrs/0010-location-paid-entitlement.md) | Location as a paid entitlement | Unchanged (parent row 24 h noted in §4.3) | FR-65 |
| [0011](02-adrs/0011-category-map.md) | Category map | Amended: sources, licence, owner, write path, size budget, limit events by rule reference | FR-37, FR-43, FR-44 |
| [0012](02-adrs/0012-protected-resources.md) | Protected resources | Amended: resolver wording; protected focus on desktop | FR-77 |
| [0013](02-adrs/0013-family-identity-and-tenancy.md) | **Family identity and tenancy** (new) | New | FR-13, FR-85, FR-86, NFR-6 |
| [0014](02-adrs/0014-fail-closed-tenancy-and-route-audiences.md) | **Fail-closed tenant scope and route audiences** (new) | New | NFR-6, RK-9 |
| [0015](02-adrs/0015-security-monitoring-and-incident-response.md) | **Security monitoring and incident response** (new) | New | NFR-26, NFR-18j |
| [0016](02-adrs/0016-removal-protection.md) | **Removal protection** (v1.2; rev 1 in v1.2.1; rev 3 in v1.2.2) | New; §16.1 | FR-7, FR-7b, FR-87, FR-38 (d), RK-19, RK-20 |
| [0017](02-adrs/0017-apple-hig-design-system.md) | **Apple HIG design system** (v1.2; rev 1 in v1.2.1) | New; §16.2 | NFR-22 |

## 13. Evolution

### 13.1 Gaps between today's code and the PRD that E1 closes

| Today (file) | PRD | E1 change |
|---|---|---|
| Every request starts in `SYSTEM_SCOPE = '*'` (`app.ts:58–60`, `db/tenant-scope.ts`); jobs without an org run in `'*'` (`jobs/runner.ts:21`); `rd_org_visible('*')` is true for any role (migration 003) | NFR-6 | `NO_SCOPE` default; `'*'` only for `rd_system` in `withSystemScope`; definer allow-list; `SYSTEM_JOBS` registry (ADR-0014) |
| Workforce routes reachable by family orgs unless a guard denies them | RK-9, NFR-1 | `config.audience` allow-list, enforced at startup and per request |
| Children created with `tracking_enabled = true` (`family/service.ts:126`), so today's agent would upload `keyboard_count`/`mouse_count` | NFR-1, FR-6 | `false` in `createChild`, migration for existing children, CHECK |
| `notify()` stores rendered text; the email job sends the title as subject and the body (`engine/notify.ts:85, 92–107`; `email/templates.ts:45`) | FR-39, NFR-4 | Template-only family email (§5.6) |
| Exports use `tableCsv` (`SELECT *`, `lifecycle/tables.ts:7–8`) | FR-5, FR-51 | `exports/family.ts` from builders; `tableCsv` refuses family tables |
| `erasePerson` deletes a fixed list of Track tables and honours legal holds (`lifecycle/person.ts:200–227`) | FR-14 | `eraseChild` family branch + table registry test |
| `childToday` returns `apps` for teens and reads Track `app_usage` | FR-5, FR-31, FR-32 | `/today` deleted; `ChildDayDTO`/`ChildCardDTO` unions over family tables |
| `transparency()` is parent-only and returns strings (`family/service.ts:378`) | FR-2 | `TransparencyDTO` facts; new `GET /v1/device/transparency` |
| `familyRulesSchema` has no `always_allowed_apps` (`contracts/src/family.ts:52–74`); the resolver overrides whole top-level fields (`:96–110`) | FR-25, FR-36 | Field added; sub-field resolution for `web` and budget; `rule_grants` |
| `policy` forces screenshots off only through the `family` plan's `policyScope` (`contracts/src/plans.ts:92–105`) | FR-6 | Forced by `organizations.kind = 'family'` in `resolveFor`; `/v1/device/policy` not in the family audience |
| `approveLinkRequest`: no consent gate, attestation or one-family check; `viewLinkRequest`/`denyLinkRequest` have no ownership check | FR-18, FR-78, FR-79 | §5.2 |
| The Rust agent's `PolicyDocument` needs `user_id`, `project_id`, `settings` (`rd-agent-core/src/policy.rs:411–428`), so it cannot read the family payload; it accepts an equal revision only by `<` (`:612`) | FR-29, FR-21 | Slice 1: new `FamilyRulesDocument` type, key-set verifier, fetch, `sync`, minimal `usage.v1`; revision rule per §6.3 |
| Extension presence = heard within `SEEN_SECONDS = 300` per browser family (`rd-agent-core/src/browser.rs:35`) | FR-38, NFR-12 | Installation state per browser + 60-s liveness + uninstall signal (E2; contract in E1) |
| Postgres slow-query log exports bind parameters for 90 d (`modules/database/main.tf:47`, `log_retention_days`) | NFR-23 | §8.5 |
| `region` is a CHECK enum including `EU` and `OTHER` (030) | FR-13 | ISO `jurisdiction` + `jurisdiction_rules`; seed data only to migrate (no real families yet) |
| `ONLINE_WINDOW_MS = 5 min`; `childCreate` lacks language/timezone; protected domains blockable; no PWA | FR-17, FR-13, FR-77, NFR-14 | As v1 |

### 13.2 Epic 1 order: thin first, then wide (REC-3)

| Step | Scope | Exit check |
|---|---|---|
| **Slice 0 — foundations** | Migration 031 (fail-closed `rd_org_visible`, DB roles, definer functions, `jurisdiction`, `data_region`, child CHECKs, `category_tier_from`); route audiences; transaction-local scope; template-only family email; `organization_id` + FORCE RLS + composite FK lint | Isolation, route × audience, migration-lint and email-privacy suites green |
| **Slice 1 — one child, end to end through the existing Rust agent** | Connect (link with nonce, enroll with device key and **key set**) → Rules for one child (`family-rules.v1` with `not_after`, lifecycle) → agent `FamilyRulesDocument` verifier, fetch and `sync` long-poll → minimal `usage.v1` (total and categories from the agent's existing aggregation) → **Today** for that child; and **ask → answer → +15 min** on the agent | A rule saved in the web app is applied by a real agent ≤ 60 s; an answer reaches the tray; **cross-language contract tests** (zod → JSON Schema vs Rust serde fixtures; a CI-signed payload verified by Rust) required in CI |
| **Slice 2 — wide** | Remaining screens and states: a child's day, Activity (detail and teen), Requests and alerts (with `shapeAlert`/`shapeNotification`), Add a child, Connect devices states; `view_log`; protected resources; category map seed; erasure family branch; retention | E1 FR acceptance tests; DOM tier tests on every page |
| **E1 exit** | Seed through ingestion (FR-48); log scrubbing incl. Postgres; privacy query; table registry | NFR-24 suites required on `main` |

**Beta gate items that are not E1 stories but must close before the first real family:** security baseline (C15) and the incident drill, signer service, CIRA written confirmation and the built fallback resolver, AWS Backup cross-account and a restore drill, WAF, paging rotation, Stripe card-only/disputes/receipts, Track capture columns dropped, device-key binding and credential rotation in the agent, revision floor in a service-owned store, `/platform` two-person editors and the incident register.

### 13.3 Next, and where the seams are

- **E2 (computer app):** the rest of the family client (tray, enforcement, installation-based extension state, uninstall signal, `protected_focus`, limit events by rule reference), silence sweep, extension DoH and the gambling list. **R1.x:** system-wide DNS on desktop.
- **E3:** VPC methods, Stripe founding plan, misuse queue, teen-switch and aged-out jobs, remaining account emails, family-shaped exports, incident runbook and register.
- **R2:** Android on the same contracts; FCM; `entitlements` + `location` with envelope-encrypted P4; permission states.
- **R3:** iOS on Family Controls; APNs; native parent mode.
- **Track trim:** drop `activity_buckets.keyboard_count`/`mouse_count`, `screenshots`, `app_usage`, `work_sessions`, `ingest_events`, `webhook_endpoints.url` and the workforce modules (expand/contract) **by the beta gate**; until then they are unreachable for family credentials.
- **Later product seams:** per-OS-user binding (FR-84) → `device_bindings`; two households (FR-86) and a teen graduating (FR-85, FR-16b) follow ADR-0013 (guardianships, child-scoped RLS) as a policy change; a licensed URL-category database would replace `category_map` behind `categories`.

### 13.4 Counsel recommendations deferred to later ("Consider later")

| Rec | What | Why later | Trigger / decision point | Seam kept now |
|---|---|---|---|---|
| REC-2 (migration part) | Move from `users`-based children to person / guardianship / household with `rd_child_visible(child_id)` | Not needed for one-household R1; FKs and CHECKs (done now) make it a policy change | FR-86 or FR-85 enters a release, or D-7 shows demand | New tables FK to `child_profiles`; ADR-0013 target model |
| REC-5 (EU cell) | A separate EU deployment | EU families can likely be served from ca-central-1 under adequacy (counsel to confirm before the DPIA) | First EU launch decision | `organizations.data_region`; ISO jurisdictions |
| REC-6 | Separate `api-device` ECS service; `device_presence` table | Unneeded at ~130 beta devices | > 5k open long-polls, heartbeat > 100/s, or parent p95 > 250 ms | No in-process state in device routes except the `sync` cache; transaction-local scope |
| REC-7 | On-device filtering as the primary DNS strategy, CIRA as the online fallback | Needs a spike on list sourcing, licensing, size and over/under-blocking | **Decide before E2 builds the extension's DoH path** (ADR-0005 amendment) | Generic `signed_lists` channel already carries the gambling list |
| REC-8 | React Native/Expo parent app | The two-tap loop depends on push; decide on beta data | Beta midpoint: share of iOS parents with a home-screen install and push on, and request → answer latency by channel (metrics in E1) | `packages/client` boundary (C1) |

## 14. Traceability summary (E1)

| E1 FR | Components | Endpoints | Tables |
|---|---|---|---|
| FR-2 (rework) | facts, visibility | `GET …/transparency` (parent), `GET /v1/device/transparency` (new) | `family_rules` |
| FR-4 | family, visibility, worker `profile.apply_pending` | `PATCH …/children/:id`, `POST /v1/device/acknowledgements` | `pending_profile_changes`, `child_acknowledgements`, `child_tombstones`, `child_profiles.category_tier_from` |
| FR-5 | visibility (incl. `shapeAlert`, `shapeNotification`, `shapeExport`), notify, web | all child-data reads, notifications, exports | tier tables + trigger |
| FR-6, NFR-1 | usage, contracts, audience | `POST /v1/device/usage`, all device writes; Track routes 403 | no URL/content/input columns reachable; `users` CHECK |
| FR-13 | family, web AddChild | `POST /v1/family/children` | `users`, `child_profiles`, `jurisdiction_rules` |
| FR-14 (rework) | lifecycle `eraseChild` | `DELETE …/children/:id`, `POST /v1/device/lifecycle-ack` | all family tables, `erasure_ledger` |
| FR-17 | devices, web ConnectDevices | `GET /v1/family`, `GET …/day` | `devices`, `config_flags` |
| FR-18 (rework), FR-78 | devices | link requests, approve, enroll | `device_link_requests`, `devices`, `device_attestations` |
| FR-21–FR-26, FR-30 | family, facts, protected, categories, web Rules | rules GET/PUT, grants | `family_rules`, `rule_grants`, `signed_lists` |
| FR-29 (API built; agent client in slice 1) | sync, policy signer, agent | `family-rules`, `sync` | `organizations.policy_revision`, `policy_receipts` |
| FR-31, FR-32 | visibility, views, web | `today`, `…/day` | usage tables, `view_log` |
| FR-34–FR-36 | requests, sync, notify, worker expiry | request endpoints | `time_requests`, `daily_bonuses`, `rule_grants`, `notifications` |
| FR-37 | alerts, visibility, categories | `GET /v1/family/alerts`, `GET /v1/device/alerts` | `family_alerts`, `category_map` |
| FR-39 (guard) | notify, email templates | — | `notifications.email_template` |
| FR-42, FR-48 | usage, visibility, protected, categories, seed | `POST /v1/device/usage` | usage tables |
| FR-43–FR-45, FR-47 | visibility, views, web | `…/activity`, device mirrors, `…/views` | usage tables, `view_log` |
| FR-77 | protected | rules PUT, usage, family-rules | `protected_resources` |
| FR-79 | consent | link approve, all `/v1/device/*` | `consent_records` |

## 15. PRD findings raised by the architecture (for the product owner)

| # | Finding | Position in v1.1 | PRD v1.3 |
|---|---|---|---|
| A-1, A-2 | Site categories have no source; teen browsers send no domains | Curated, signed `category_map` from store categories, UT1 lists (CC BY-SA 4.0) and a hand-curated top-500 Canadian list; owner and curator named; categorised on the device (ADR-0011) | No change |
| A-3 | FR-57 "≤ 5 min" heartbeat vs the 5-min reported alert | Installation-based state, uninstall signal, 60-s liveness, out-of-cycle heartbeat, inline alert (§6.7) | **FR-57 amended** |
| A-4 | FR-29 "built" | API built; the agent client is new work (slice 1); FR-2, FR-14, FR-18 also rework | **FR-2, FR-14, FR-18, FR-29 E1 column and §9.2 corrected** |
| A-5 | NFR-1 vs Track tables | Children never tracked (CHECK); Track capture unreachable; columns dropped by the beta gate | **NFR-1 amended** |
| A-6 | PWA background location | Accepted limit: "last shared position" with its age, "Share my location now", parent row kept 24 h, disclosure before turning sharing on; native companion is the REC-8 decision | **FR-65 and journey T3 reworded** |
| A-7 | FR-78 device identity | Client hash of the OS machine id + server pepper HMAC; residual risk (OS reinstall) in the PIA | No change |
| A-8 | Protected lookups and the resolver | The extension never queries DoH for protected domains; the browser uses the OS resolver; Openkin sends and stores nothing (ADR-0005, ADR-0012) | No change |
| A-9 | CIRA terms unverified | Written confirmation and a built fallback are beta-gate items | No change |
| A-10 (new) | FR-26 gambling is not in CIRA's set | Blocked locally from a signed gambling list; facts name the source | **FR-26 clarified** |
| A-11 (new) | FR-13 region list cannot express EU member states | ISO 3166 codes with fallbacks | **FR-13 amended** |
| A-12 (new) | FR-39 generic email must ship with the first family notification | Guard and templates in E1 | **FR-39 E1 column** |
| A-13 (new) | FR-81 alert for a teen would name a browser | Category tier says "an unsupported browser" | **FR-81 clarified** |

---

## 16. v1.2 amendment: removal protection and the design system (PRD v1.4)

This section adds to §§3–8 without changing them; where it conflicts, it wins.

### 16.1 Removal protection (ADR-0016; FR-7, FR-7b, FR-87)

**v1.2.1 (after the PRD v1.4 gate review, V14-1 – V14-12, V14-22, V14-23, V14-25):** release only on signed states, the lapse and `protection_until`; `released` for a misuse suspension; `removal-started`; step-up and an idempotent code route; the code hardening; the desktop admin escape; Android as a speed bump plus an alert; no Device Owner.

**v1.2.2 (after the PRD v1.4 recheck, RC14-1 – RC14-9; ADR-0016 rev 3):** release row (e); step-up on the protection toggle; the effective protection state from the heartbeat; no iOS `revokeAuthorization` on a lapse; trusted time; `removal-started` for a code removal; the macOS profile to verify in the lab; `REMOVAL_PROTECTION_DEFAULT`; migration 051. The server side is OK-163a (Batch 2) and OK-163b (Batch 2b: the case (d) alert and the `removal` request).

**v1.2.3 (after the v1.2 code reviews, `04-code-review1-v1.2.md`, `04-code-review2-v1.2.md`):** the two routes OK-164 added (`POST /v1/auth/step-up`, `GET /v1/family/devices`); the **lifecycle-only** signed document for an `ended`, `released` or `paused` device, issued before any revoke on child removal, device revocation and an approved removal; `protection_until` monotonic on the server and latched on the device; the code's step from `max(trusted, wall)`; `removal-started {via:'code'}` with the code itself; 403 `consent_required` on the toggle; `removal_allowed_issued_at`; the lapse inclusive at `not_after` + 7 days; migrations 053 and 054.

**v1.2.4 (PRD v1.4.3, ADR-0016 rev 4; owner decisions 2026-11-02):** Android parity through device admin plus the accessibility removal guard, with its narrow, recorded exception to the no-text rule (Clients below); protection for minors only, and no LQ-10 gate on the client builds; `REMOVAL_PROTECTION_DEFAULT` defaults to `on`.

**v1.2.6 (Batch 2 code review fixes, CR2b-6): recorded deviation on the device key.** The desktop agent keeps its device key and credential in the child's own data directory (`~/.local/share/rd-agent/secrets/`, `0600`, or the user's keychain, off by default) on a **standard** account, as it does the removal secret until OK-220 and OK-221. A child can then copy both, which defeats §8.2 S3's "device-key binding (a copied token alone fails)" on desktop. Owners: **OK-220 and OK-221** move the key with the removal secret into the service-only store (DPAPI LocalMachine, the System keychain, a root-owned `0600` file). Until then the beta gate states that key binding is not effective on desktop.

**v1.2.7 (code counsel Batch 2, `04-code-counsel-batch2.md` CCb-1 and CCb-2): what a device reports, and which day it is.**
- **Protection is reported only where it holds (CCb-1).** The agent's `RemovalGuard` computes what the **signed policy** asks for on trusted time and enforces it, failing closed. What the heartbeat reports also needs a **platform guard** (`PlatformGuard`: the Windows service and its ACLs, OK-220; the macOS daemon, OK-221; Android's device admin, OK-511) that confirms it holds. No platform guard (`NoGuard`, every desktop build until OK-220 and OK-221): `protection {state: 'unsupported', reason: 'platform_guard_missing'}`, whatever the policy says. A guard-state error is reported `off` (`guard_error`), never `on`.
- **Minimum agent version for protection `on` (server, CCb-1).** `FAMILY_PROTECTION_MIN_VERSIONS="windows=<v>,macos=<v>,linux=<v>"` names, per desktop platform, the first family agent whose platform guard holds protection. A heartbeat reporting `on` from a `windows`, `macos` or `linux` agent below it, or on a platform with no entry (unset means "none yet", which is every desktop today), is stored as `unsupported` with reason `agent_version`; the D4 state-change comparison sees the stored value. So an old or forged agent can't light the parent's "Protected" line (CCb-8 narrows this further with `key_store` in OK-407). OK-220 and OK-221 set the entry when they ship. The parent's Protection screen shows the effective state: "Not supported on this computer yet" with a "Not supported yet" status, never "Protected".
- **`day_now()`: the child's day after an offline boot (CCb-2).** Trusted time stops while the computer is off, so after an offline boot it is still last night. The agent reads the child's **day** on `day_now()`: trusted time once a document has been verified since the process started; otherwise `max(trusted, wall)`, at most trusted + 7 days (the FR-56 window). It is used **only** for day bucketing: the child's local date, an ask's `local_date` and the D3 stale check, usage day buckets, today's budget and bonus, and the midnight re-fetch. `not_after`, the lapse, `protection_until`, the latch, code steps and lockouts, and the request queue's 7-day ageing stay on trusted time. A clock set back never moves the day. Residual (OK-206 accepts or tightens): a wall clock set forward while offline after a boot can start the next day early, by at most 7 days; `clock_skew_s` reports it.

**v1.2.5 (after the v1.2 code counsel, `04-code-counsel-v1.2.md` CC-1 – CC-5; the slice 2g UAT findings DEF-UAT-2G-01 and -02):**
- **One signing clock (CC-1).** `approved_at`, `removal_allowed_until`, a shown code's step and window, the `removal-started` checks, and every document's `issued_at` and `server_time` come from the **database** clock, read in the same transaction (`clock_timestamp()`, the signing transaction's first statement, so its snapshot can't hold a later approval). A document is signed with `issued_at = max(db_now, approved_at)`. An API instance whose own clock is more than 60 s off the database's refuses to sign: 503 `signer_clock_skew`, an error log line and `signer_clock_skew_total{route}` (paged in the E4 ops story, CC-11). Two instances a few hundred milliseconds apart can no longer sign a document older than the approval it carries, and one with a wrong clock can't push devices' trusted time forward.
- **The effective state (CC-2).** `heartbeat` accepts `protection {state: 'on' | 'off' | 'unsupported', reason?}` (a short code) into `devices.protection_state` / `protection_reason` (migration 053). `GET /v1/family/devices` adds `effective`: `on` (the signed switch is on and the device says it holds), `waiting` (on, not confirmed: no report, an agent from before OK-163, or a report of `off`), `off` (the switch is off, the parent's or consent's) or `unsupported` (the device says it can't hold it). The parent's "Protected…" line and the child's "Only a parent…" line (`childProtectionLine`, `packages/contracts`) appear only for `on`.
- **The default at enrolment only (CC-3).** `REMOVAL_PROTECTION_DEFAULT` applies when a family device is enrolled (`enrolFamilyDevice`: the enrolment route, the seed), with an audit row `removal_protection.default_applied {from: null, to, reason: 'default'}` (system actor). Issuing or rotating a removal secret never changes `removal_protection`, so a device enrolled before 051 keeps its state. The value is pinned (`on`, the owner's decision) in every deploy config, and logged at startup.
- **The ±1-step window (CC-4).** The device accepts the code of step N (of `max(trusted, wall)`), of N − 1 during the first 120 s of N and of N + 1 during the last 120 s of N; a code is still accepted once (above the highest accepted counter) and the lockout is unchanged. The parent app shows the next code from 120 s before the step ends (the same edge), and a shown step's `removal-started` window is its step + 120 s + 10 min. Shared vectors: `removal-code.v1.json` `acceptance` and `verify` (TypeScript and Rust).
- **`RemovalGuard` and its state file (CC-5).** `rd-agent-core::removal_guard::RemovalGuard` is the one device-side façade (the Kotlin and Swift ports mirror it): per document, verify (signature, device, floor, and `not_after` on **trusted** time: `FamilyRulesStore::apply` takes a `TrustedNow`, read only from a `TrustedClock`) → trusted time → latch → protection state; `tick()` persists trusted time on a timer; a code's outcome, a wrong try included, is persisted before it is returned. Trusted time, the latch, the code entry (highest counter, failures, lockout) and the last verified document's protection fields live in **one** versioned file (`"v": 1`; temporary file, `fsync`, rename), not four. Scenario vectors: `removal-scenarios.v1.json` (the wall clock a year forward while online, a kill after each wrong code, a restart, 8 h asleep then a valid code, a daily reboot, a stale document).
- **Consent changes the signed document (DEF-UAT-2G-01).** Recording or changing a consent decision bumps the family's rules revision (`consent`), which wakes held syncs, so `removal_protection` goes `off` (or back) on the devices at once; the protection toggle's 403 `consent_required` carries `error.removal_protection_consent_required`, in the parent's language (DEF-UAT-2G-02).

**Signed rules.** `family-rules.v1` gains these optional, additive fields. The contract stays at v1: verifiers ignore unknown fields (§6.4), and an old agent treats them as absent.

| Field | Type | Meaning |
|---|---|---|
| `removal_protection` | `'on' \| 'off'` | A new device's value comes from the server flag `REMOVAL_PROTECTION_DEFAULT` (v1.2.2, RC14-9), which defaults to `on` (v1.2.4, owner decision 2026-11-02); enrolment always writes it, and the column default `'off'` is only a safe fallback. The parent can turn it off or on for one device (step-up); the server sets and keeps `'off'` while consent is revoked or rejected. `'off'` is release row (e). |
| `removal_allowed_until` | ISO timestamp, ≤ `issued_at` + 10 min | Present only after a parent approval for **this** device. It opens one 10-minute removal window on that device and nothing else. |
| `removal_secret_version` | integer | Which `removal_secret` the device should use for parent codes. |
| `protection_until` | ISO date (v1.2.1) | The first day of the month of the child's 18th birthday. On that date the device lifts protection locally, even with no server (FR-7 (d)). **Monotonic (v1.2.3):** stored on `child_profiles` when the child is created, and a birth-date edit may move it earlier, never later; the device keeps the earliest date it has verified and, once trusted time reaches it, persists a latch so no later document protects it again (RK-20). |
| `removal_allowed_issued_at` | ISO timestamp (v1.2.3) | The approval's own `issued_at`, next to `removal_allowed_until`. The device honours the window only while `removal_allowed_until ≤ removal_allowed_issued_at + 10 min` and the approval is not later than the document. |
| `lifecycle.state = 'released'` | lifecycle state (v1.2.1) | Issued **only** for a misuse suspension (FR-9), before the credential is suspended. Never issued by incident containment (`paused`). |

Every document already carries `issued_at` (§5.3). **Anti-replay:** the device rejects any approval or signed document older than the highest `issued_at` it has verified, and records the last accepted code counter.

**Data model.** The changes are in migration **051** (v1.2.2: 045 was already taken), in E1 Batch 2 (OK-163a).

`devices` gains these columns:
- `removal_secret_enc bytea`: AES-GCM with the KMS data key, as for other device secrets;
- `removal_secret_version int`;
- `removal_protection text CHECK (... IN ('on','off')) DEFAULT 'off'` (v1.2.2): enrolment writes the value of `REMOVAL_PROTECTION_DEFAULT`, so the default lives in configuration, not in the schema;
- `protection_state text CHECK (... IN ('on','off','unsupported'))` and `protection_reason text`, from the heartbeat (v1.2.2, RC14-3); no default, NULL meaning "not reported yet" (added in migration **053**, v1.2.3; OK-129 fills them);
- `protection_until date` (v1.2.3): the device's own copy, stamped when it is ended, so its lifecycle-only `ended` still carries the date after the child's profile is deleted; `child_profiles.protection_until date` holds the monotonic value (a trigger, as 047 does for the teen boundary);
- the lifecycle gains the state `released` and the ended reason `removed_with_approval` (v1.2.1).

A new table, `device_removal_approvals`, has the columns `organization_id`, `device_id`, `approved_by`, `approved_at` (the `issued_at` sent to the device), `expires_at`, `via ('app'|'code')`, `request_id` and `started_at` (set by `removal-started`; v1.2.1). It has FORCE RLS and composite FKs, and is not on the keep-list.

The audit log records approvals, every code view **with the actor**, code uses, `removal-started` and protection toggles **with the actor** (NFR-9).

**Interfaces.**

| Route | Audience | Purpose |
|---|---|---|
| `POST /v1/family/devices/:id/removal-approvals` | user (parent), **step-up** | Approve for 10 min. Needs a fresh parent authentication within the last 5 minutes (password, passkey or MFA); otherwise 403 `step_up_required`. Bumps the rules revision so the device gets `removal_allowed_until` within ≤ 60 s (long-poll). 404 if the device is another family's; 409 if it is ended. |
| `POST /v1/family/devices/:id/removal-code` | user (parent), **step-up** | Returns the code for the **current** 10-minute step and its expiry, computed server-side from the secret; with under 2 minutes left in the step it also returns the next step's code. **Idempotent:** within one step it returns the same code. Every view is audited with the actor, and the co-parent gets the notice "A removal code was viewed". The response is never logged. 409 for an iOS device (no code entry on iOS). Same step-up rule as above. |
| `PUT /v1/family/devices/:id/removal-protection` | user (parent), **step-up** (v1.2.2, RC14-2) | `{ state: 'on' \| 'off' }`; changes the rules revision. Same step-up rule as above: a fresh parent authentication within the last 5 minutes, otherwise 403 `step_up_required`. Audited with the actor; the co-parent gets "Removal protection was turned off for a device" (or "…turned on…"; template `removal_protection_changed`, no names in the email; v1.2.3). While consent is revoked or rejected, `{state:'on'}` → **403 `consent_required`**, the gated code with its EN/FR message (RC14-1; v1.2.3 fixed the build, which answered 409). |
| `POST /v1/auth/step-up` | user, audience shared (v1.2.3, built in OK-164) | "Confirm it's you": `{password, code?}` (the TOTP when the account has MFA) sets the session's `authenticated_at` to now. Wrong password or code → 401 `step_up_failed`, missing code → 401 `mfa_code_required` (never `unauthenticated`, so the app keeps the parent signed in); API tokens → 403; rate-limited per session like sign-in; every try audited (`auth.step_up`). `authenticated_at` is also set by every sign-in path that proves the person (password sign-in, invite acceptance, signup, MFA verify and enrolment, a recovery code, a password or email change with the current password), never by a session refresh. |
| `GET /v1/family/devices` | user (parent), no step-up (v1.2.3, built in OK-164) | The family's children's active devices for the Removal protection screen and the Rules row: per device `protection` (`protected`, `not_protected`, `turned_off` with its time), `parent_code` (a secret, not iOS) and an open approval's end; `protection_locked: 'consent'` while consent is revoked or rejected. It holds no removal attempt (OK-164 AC6). |
| `POST /v1/device/events` (existing ingestion) | device | New event type `removal_attempt { kind: 'uninstall' \| 'stop_service' \| 'extension' \| 'permission' \| 'vpn' \| 'device_admin' \| 'admin_uninstall', at }`, stored as it arrives (OK-163a), and turned into alert case (d) inline (≤ 5 min; OK-163b). A repeat within 24 h is counted on the open alert, not dropped. For a teen, the alert text names no app or setting. `at` older than 7 days or more than 5 minutes ahead → 422 `event_time_out_of_range`; rate-limited per device (`DEVICE_EVENTS_RATE_LIMIT_PER_MINUTE`, v1.2.3). |
| `POST /v1/device/removal-code-used` | device | `{ counter }`: the device reports a code it accepted offline, for the audit. |
| `POST /v1/device/removal-started` | device (v1.2.1) | Called when the device starts an approved uninstall, within the approval window. The server marks the device `ended (removed_with_approval)`, runs the FR-20 path (revoke, retention) and closes its silence monitoring. **v1.2.2 (RC14-7):** a removal unlocked by a parent code sends `{via: 'code', counter}`; the server verifies that the counter is an unused TOTP step of that device's secret, records it (as `removal-code-used` would) and ends the device the same way. 409 only when there is neither an open approval nor a valid counter. **v1.2.3 (CR2v-4):** the body is `{via: 'code', counter, code}`: the server recomputes the code from the device's sealed secret for that counter and compares in constant time, and only for a step a parent was shown, still within its window and above the last used counter; a wrong code → 409 and a `denied` audit row (never with the code). `{via: 'approval'}` never accepts a shown code's row. If the call never arrives, the next silence alert reads "<device> stopped checking in after you allowed its removal" and is informational. |

**Requests.** "Ask a parent" creates a request of kind `removal` with an optional note. It uses the existing request model (FR-34, OK-122), and the Requests screen shows it with "Review", which opens Allow removal. **v1.2.1 (V14-23):** a `removal` request is exempt from the FR-28 toggle and from the one-open limit; at most one `removal` request is open per device; it still counts toward the 10 a day.

**Code scheme.**
- **Algorithm:** TOTP (RFC 6238), HMAC-SHA-256, 8 digits, 600-s step. ~~Only the current step is accepted (v1.2.1)~~ **v1.2.5 (CC-4):** the current step, plus the previous one during the first 120 s of a step and the next one during the last 120 s, so a code works for at most 14 minutes; the parent app shows the next step's code in the last 2 minutes of a step.
- **The step on the device (v1.2.3, CR1v-3 / CR2v-2):** the step of `max(trusted time, wall clock)`, never earlier than trusted time. Trusted time stands still while a device sleeps or is off, so it alone would refuse the parent's current code after a night offline; moving the wall clock forward gains nothing without the secret, and moving it back is floored by trusted time and the last accepted counter. The single use and the lockout stay on trusted time.
- **Device side:** it remembers the highest accepted counter, so a code works once. It verifies the code offline.
- **Lockout (v1.2.1):** 5 failures lock entry for 15 minutes. The failure counter is persisted, and the lock is **monotonic**: it uses uptime plus the stored server time, keeping the highest timestamp ever seen, so a clock change or a reboot can't clear it.
- **Storage (v1.2.1):** the secret is generated at enrolment (OK-111; v1.2.3: today's `POST /v1/devices/enroll` issues it for a family child's device, in its transaction, and returns it once as `removal_secret {secret_b64, version}`), returned once, and received and stored **only** by the service or daemon: Windows DPAPI LocalMachine with an ACL for SYSTEM only; a macOS System keychain item owned by root; the Android Keystore. It is never in a per-user keyring, and on desktop enrolment of the secret never runs in the user-session app.
- **Rotation:** rotating the secret increments `removal_secret_version`.

**Release (v1.2.1; row (e), trusted time and the iOS rule in v1.2.2).** It extends §6.6. On any row below, the client sets protection off before anything else, so uninstall needs no code. On iOS the client also calls `AuthorizationCenter.shared.revokeAuthorization` on rows (a), (b) and (d) **only**, never on (c) or (e): revoking would withdraw Openkin's Screen Time authority and stop enforcement, and Apple's gate already needs a Family Sharing child account, which Apple ties to a minor (RC14-4).

| # | Trigger | When | Client behaviour |
|---|---|---|---|
| (a) | Verified signed `lifecycle.state = 'ended'` | Child or device removed, aged out, approved removal (`removal-started`). (Consent revoked or rejected: not `ended` — rules continue with `removal_protection: 'off'`, ADR-0004.) | Protection off; then as §6.6 "ended" |
| (b) | Verified signed `lifecycle.state = 'released'` | Misuse suspension (FR-9) **only**, issued before the suspension | Protection off; then as §6.6 |
| (c) | Lapse | Trusted time is past the last verified document's `not_after` (≤ 8 d) + 7 days | Protection off locally; keeps enforcing the last rules (FR-56); "Openkin can now be removed: it hasn't reached your family's server for 15 days"; alerts when back online. **iOS:** no `revokeAuthorization`; Apple's gate stays and the child sees "Ask a parent in Family Sharing to approve removing Openkin" |
| (d) | `protection_until` reached | Trusted time reaches the date in the last verified document | Protection off locally, even offline |
| (e) | Verified signed `removal_protection: 'off'` (v1.2.2, RC14-1) | The parent's toggle (step-up); or set by the server while consent is `revoked` or `rejected` | Protection off; **the rules keep enforcing**. iOS: no `revokeAuthorization` (Apple's gate stays) |
| — | Bare `401 device_revoked`, network failure | — | **No release**: enforcement and protection stay as they are |
| — | Signed `paused` (incident containment) | — | **No release**: keeps the last rules and protection |

**The lifecycle-only document (v1.2.3, CR2v-3, CR2v-6).** A device whose `lifecycle_state` is `ended`, `released` or `paused` gets, from `GET /v1/device/family-rules`, a `family-rules.v1` with the same signer and payload type that carries only `type`, `schema`, `minor`, `device_id`, `revision`, `issued_at`, `not_after`, `server_time`, `lifecycle`, `removal_protection` (`off` for `ended`/`released`; the device's own value for `paused`), `removal_secret_version` and `protection_until`: no rules, lists, budgets, names or other ids (contract `familyRulesLifecycleV1`; the Rust verifier accepts a document without rules only in those three states and keeps the last rules in force for `paused`). Child removal (`endAccess`), device revocation (`revokeDevice`) and an approved removal set `lifecycle_state = 'ended'` with its reason (`child_removed`, `device_removed`, `removed_with_approval`) in the same statement as the revoke, and stamp the device's `protection_until`; device authentication serves that route for 7 days even though the child user is deactivated and the profile deleted. Aging out (FR-16b) uses the same helper when it is built. The lapse (row (c)) releases **at** `not_after` + 7 days, inclusive.

**Trusted time (v1.2.2, RC14-5).** Rows (c) and (d) never read the wall clock. Trusted time is the highest verified `issued_at` plus the monotonic uptime elapsed since that document was seen. The client persists it, never lets it decrease, and doesn't advance it while the device is off (uptime restarts at boot from the persisted value). Moving the wall clock forward has no effect; a device that is often off lapses later than 15 calendar days (accepted, PRD RK-20). The parent-code lockout uses the same clock.

**The child's line (v1.2.2, RC14-3, RC14-6).** The facts DTO (OK-129) derives the `protection` fact from the signed `removal_protection` **and** the heartbeat's `protection {state, reason}`, never from platform and account type alone. "Only a parent" lines appear only when the state is `on`: a computer's standard account, "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it."; an iOS child, "Removing Openkin needs your parent's approval in Family Sharing.". Otherwise: "Your parent is told if Openkin is removed.", followed on an OS admin account by "An adult with this computer's admin password can remove Openkin."

A contract test asserts that a bare 401 and a `paused` leave protection on, that a signed `removal_protection: 'off'` lifts protection without stopping enforcement, and that a wall clock moved forward (16 days, or past the 18th birthday) with no new document releases nothing. Each client (E2, E5, E8) has a lab test for each of rows (a)–(e).

**Clients.** These are built in E2, E5 and E8; the per-platform mechanisms are in ADR-0016 (rev 1; Android rev 4). **v1.2.4:** the desktop and Android protection builds are not gated on counsel; LQ-10 is a non-blocking advisory (owner decision 2026-11-02). Protection applies only to minors and lifts at `protection_until`.
- **C5 agent, Windows:** a LocalSystem service with recovery (no custom service ACL: standard users already can't stop it); standard-account removal through the service, which holds the elevation, with a parent approval or code; **an OS admin can always uninstall with the admin password alone**, reported as case (d) (`admin_uninstall`), with a "Report misuse" link in the uninstaller. Browser policy goes to the **child's** policy hive (`HKU\<child SID>\Software\Policies\…`): store-hosted extensions only, `BrowserGuestModeEnabled=false`, `BrowserAddPersonEnabled=false`, private windows off.
- **C5 agent, macOS:** a LaunchDaemon (root) and a root-owned bundle; the same standard-account and admin rules; a configuration profile user-scoped to the child's account, installed with the admin's approval at setup. Whether a standard user can remove that profile is **to verify in the lab** (OK-220; v1.2.2, RC14-8); if they can, the path is "alert only" (FR-38 (b)). Setup shows macOS's "managed" notice and explains it to the parent and the child. Safari stays under FR-81.
- **C6 extension:** force-installed by that policy where possible; the uninstall signal (§6.7) remains for computers where it can't be.
- **Android (E5; v1.2.4, parity, Q-19 closed):** a child can't remove Openkin or turn off its device admin, accessibility service, usage access or VPN without a parent approval (10-minute window) or the one-time parent code typed on the device (Keystore secret, the same TOTP and lockout as desktop).
  - **Device admin:** must be deactivated before uninstall; `onDisableRequested` and `onDisabled` stay as the backstop and raise case (d) (`device_admin`).
  - **Removal guard (in the FR-59 accessibility service):** on a window event from `com.android.settings`, `com.google.android.packageinstaller`, `com.android.packageinstaller` or an OEM equivalent on the device lab's list, it walks that window's nodes and compares node text and view ids against Openkin's own app label (all shipped locales) and package name only. A match means the screen is about Openkin (device-admin deactivation, App info, the uninstall prompt, or Openkin's accessibility, usage access or VPN page), and the guard draws the "Only a parent can remove Openkin" sheet (Ask a parent / Enter parent code) over it and sends `removal_attempt` (`uninstall`, `device_admin`, `permission` or `vpn`). **Exception limits (ADR-0016 rev 4):** the matcher is a pure function returning a boolean; it runs on the device; no node text is stored, logged, put in an event or sent; events from any other package are ignored before any node is read. A unit test with fake accessibility trees and a code-review checklist item ("no text other than Openkin's label or package is read") enforce this.
  - **Stand-down:** the guard is off while the effective protection is off (signed `removal_protection: 'off'`, `ended`, `released`, the lapse, `protection_until`) and during an open removal window; release rules are unchanged.
  - No Device Owner and no `DISALLOW_*` restrictions. Heartbeat `protection.state` is `on` only while device admin and the accessibility service are both active. If the Play pre-review refuses the guard (RK-19), the build ships the v1.2.1 design (device admin, warning, alert) and reports `protection.state` `unsupported` with a reason, so the child line falls back to "Your parent is told if Openkin is removed."
- **iOS (E8):** Apple's `.child` gate; no parent-code entry; `revokeAuthorization` on rows (a), (b) and (d) only, never on the lapse (v1.2.2, RC14-4).

**Threat model.** §8.2 T1 carries these mitigations (v1.2.1): removal protection on a standard account, the attempt event, force-installed store extensions in the child's own policy scope, the hardened parent code and the release rules.

Residual risks:
- an OS admin account: removal by an admin is allowed by design and reported (FR-82, FR-7b);
- factory reset or reinstall of the OS (detected by silence and FR-78);
- Android (v1.2.4): safe mode, a factory reset, adb and Developer options (detected by silence and the permission heartbeat, FR-38 and FR-61), and OEM Settings screens not yet on the lab's list;
- a child who reaches an unlocked parent session: step-up on every route that can lift protection (approvals, codes and, from v1.2.2, the protection toggle) limits it to the last 5 minutes of a fresh authentication, and each use notifies the co-parent; device and child removal (FR-20, FR-14) still release protection by `ended` without step-up (RC14-2 suggested it there too; not decided in v1.2.2).

New abuse risk RK-20: the release rules, the desktop admin escape and the FR-9 suspend path (`released`) are the mitigation, with one test per client (E2, E5, E8).

### 16.2 Design system (ADR-0017; NFR-22)

The web app (`apps/web`) moves its design tokens to `docs/design/design-system.md` in OK-162:
- CSS custom properties for light and dark;
- the system font stack;
- the type scale;
- an inset grouped list, a large-title header and a tab bar as shared components.

The move happens before the Batch 2 screens. Batch 1 shipped no new screens, so no screen is redone; the shipped token file and the family email templates are re-based in OK-162 (v1.2.1, V14-14). The native apps map the tokens to platform components:
- **SwiftUI** (E8): `List(.insetGrouped)`, `.tint` and `NavigationStack` with large titles;
- **Tauri** (E2): CSS tokens with macOS and Windows sizing;
- **Android** (E5): the same tokens and layout, with Material-standard switches, back navigation and dialogs (v1.2.1);
- **Windows** (E2): Fluent controls, window chrome and dialogs inside the same layout (v1.2.1).

**v1.2.1:** OK-162 also moves the shipped `apps/web` tokens and the family email templates (`apps/api/src/email/templates.ts`) to the HIG tokens. Production bundles a self-hosted, subset Inter (no Google Fonts request, NFR-5). The PWA puts a sheet's confirming action in a filled bottom button on phones (NFR-21) and uses the 260 px HIG sidebar at ≥ 1024 px. The status bar and home indicator are drawn in the design canvas only.

## 17. v1.2.8 amendment note (Batch 2b Phase 4 gate, lane 1)

Recorded with the owner-default decisions in `04-implementation-notes.md` ("Batch 2b gate fixes, lane 1"); PRD amendment note in §11 of the PRD.

- **Cross-family re-enrolment (CCc-3, CR2c-1, CR2c-6; amends §5.2 `approve`, §6 the re-enrolment flow, ADR-0013, ADR-0016).** `rd_computer_rebound` (102) is dropped: it ended the old family's device at the new family's approval on a self-asserted fingerprint. At approval only `rd_computer_tombstoned` runs (FR-4 tombstone hold). At the new family's **enrolment**, `rd_computer_moved` ends another family's active device on that fingerprint only if that device sent `POST /v1/device/leaving {link_request_id}` (device-signed, within the hour, stored as `devices.leaving_link_request_id`); otherwise it sets `devices.move_held_at` and queues `family.device_move_held` (security notice and email `device_move_held` to the old family's parents; audit `device.move_held`). An old-family parent's removal approval (step-up) on a held device ends it (`reenrolled`). `install_fingerprint` is required on `link-request.create` (422 `fingerprint_required` for an older request). Before R2, mobile keys this on attested device keys (CCc-14).
- **Downgrade delivery (CCc-1, amends §5.3 `heartbeat.v1`, OK-142b).** `heartbeat.v1` minor 1: `capabilities` (`downgrade_notice`). Delivery = a capable device's heartbeat at the notice revision, or the acknowledgement.
- **The teen boundary (CR2c-5, amends 047/101).** The override needs the change applied in the same transaction (`applied_txid = txid_current()`) and the profile's new values to be the change's own. The apply runs only through `rd_apply_pending_change` (worker only), delivery only through `rd_deliver_pending_change`; `rd_app` has no write on `delivered_at`, `effective_at`, `applied_at`, `applied_txid`.
- **Holds (CCc-2).** `pending_profile_changes.reason` (`parent_edit` | `tombstone`); a tombstone hold is not cancellable.
- **Child removal (CR2c-2; closes the §16 open point "device and child removal release protection without step-up").** `DELETE /v1/family/children/:id` needs step-up; the co-parent gets `child_removed`.
- **Retention (CR2c-4, CCc-15).** Seven days after a family device is `ended`/`released`, retention nulls its fingerprint HMAC, device public key and leaving proof (rows of an erased child keep the name "Erased device"); the 90-day tombstone is a separate row. `device.link_approved` audit rows no longer hold the device name (OK-140 finding).

## Appendix A — Review resolution

"Fixed" means v1.1 states the mechanism (section given). "Deferred" gives the rationale and the trigger. No finding is carried silently.

### Review 1 (technical soundness)

| ID | Sev | Resolution |
|---|---|---|
| R1-1 | Critical | **Fixed in E1** (§5.6, C10, ADR-0009). `notifications.email_template` + `ref`; `notify()` stores keys and references only; `sendNotificationEmail` (`engine/notify.ts:92–107`) never reads title/body and refuses a family row without a template; new `familyNotificationEmail()` in `email/templates.ts` with catalogue subject/body, "Openkin" sender, no org name, generic link; family categories not mandatory; CI email-privacy test. The interim "email preference off" step is unnecessary because no family notification is produced before slice 0 lands the guard. |
| R1-2 | Critical | **Fixed** (§3.3 `visibility`, §5.2, §5.6, §6.8, ADR-0006). `shapeAlert`/`shapeNotification`/`shapeSummary`/`shapeExport` at read with `tierAt(child, now)`; teen switch rewrites or deletes detail-tier alerts and purges detail tables in one transaction; weekly summary rendered on read, never stored; FR-51 export from builders, `tableCsv` refuses family tables, FR-51b child export also tier-shaped; privacy query extended; integration test. |
| R1-3 | Major | **Fixed** (§5.4 step 9). `limit_events` by rule reference; server resolves app → category; a teen limit event with `app_id` → 400. |
| R1-4 | Major | **Fixed** (§5.2, §4.2). `always_allowed_apps` in schema, signed payload, `RuleFactsDTO`, unblock answers; overlap with `blocked_apps` → 422 `rule_conflict`. |
| R1-5 | Major | **Fixed** (§4.3 `rule_grants`, §5.2). Option (b) for unblocks (additive grants unioned by the resolver) plus sub-field resolution for `web` and `daily_budget.<weekday>`; resolver test as specified. |
| R1-6 | Major | **Fixed** (§4.3). `device_id` in the `blocked_attempts` PK; summed at read; two-device replay test. |
| R1-7 | Major | **Fixed** (§5.3). Client `SHA-256(machine id ‖ "openkin-device-v1")`, server HMAC with a Secrets Manager pepper; residual risk in the PIA; re-link test. |
| R1-8 | Major | **Fixed** (§3.3 `policy`). Forced off by `organizations.kind = 'family'` whatever the plan; resolver test over every plan id; `/v1/device/policy` outside the family audience. |
| R1-9 | Major | **Fixed** (§5.1 contract policy, ADR-0008, ADR-0003). `schema` and `type` tags, additive minors, `min_client_version`, API-first deploys, Rust contract tests. |
| R1-10 | Major | **Fixed** (§13.1, §13.2, §14; PRD v1.3). FR-29 = API built, agent client in slice 1 (new `FamilyRulesDocument`); FR-2, FR-14, FR-18 listed as E1 rework; link-request view corrected to `auth: 'user'` + nonce. |
| R1-11 | Major | **Fixed** (§6.7, C5, C6). Installation-based state per browser, explicit uninstall signal (`setUninstallURL` nonce), 60-s liveness while the browser runs, out-of-cycle heartbeat, inline alert. **NFR-12 target unchanged; FR-57 amended** in PRD v1.3. |
| R1-12 | Major | **Fixed** (ADR-0011, §4.3). Sources (store categories, UT1 CC BY-SA 4.0 with attribution, hand-curated top-500 Canadian EN/FR, top Windows/macOS executables), owner (product owner) and named curator, monthly review, `other` share SLI < 25 %, migration seed + `/platform` editor with audit and version bump, ≤ 50k keys / ≤ 1 MB gz with deltas, Track `app_categories` excluded, under-13 site meta from rules facts. |
| R1-13 | Major | **Fixed** (C6, ADR-0005, §5.5 facts). Option (a): gambling blocked locally from the signed UT1 `gambling` list; facts name the source; resolver set recorded as malware, phishing, adult. PRD FR-26 clarified. |
| R1-14 | Major | **Fixed** (§3.3 `lifecycle`). `eraseChild` family branch, legal holds ignored for children, keep-list, `erasure_ledger`, table registry test. |
| R1-15 | Major | **Fixed** (§4.2, §5.3, §13.3; PRD NFR-1). `tracking_enabled = false` in `createChild` and by migration, enforced by CHECK, so keystroke and mouse counts are never collected for a child; Track capture routes 403 `not_available` by audience; agent discards the batch and stops capture on 403; Track capture columns dropped by the beta gate; NFR-1 amended with a schema deny-list test. Business-org creation in `/platform` is refused for production. |
| R1-16 | Major | **Fixed** (§6.6, ADR-0004, ADR-0008). Signed lifecycle state (`active`/`ending`/`ended`/`paused`), `ended` before revocation, bare 401 keeps enforcing, consent revocation keeps devices enforcing without tamper alerts; failure-mode rows added. |
| R1-17 | Minor | **Fixed** (§4.3, §15 A-6, ADR-0002; PRD FR-65/T3). Staleness shown, "Share my location now", parent row 24 h, disclosure, R2 trigger. |
| R1-18 | Minor | **Fixed** (§4.2 `category_tier_from`). One persisted boundary in the child's timezone used by `tierAt`, the trigger and `ChildDTO.teen`. |
| R1-19 | Minor | **Fixed** (§5.2). `/today` deleted in E1. |
| R1-20 | Minor | **Fixed** (§6.3, ADR-0008). `revision < floor` rejected; equal revision needs identical bytes; `bonus {local_date, minutes}`. |
| R1-21 | Minor | **Fixed** (§4.3, §5.4). Per-row savepoint, drop, metric, page; test. |
| R1-22 | Minor | **Fixed** (§5.4 step 3). Future `local_date` rejected with a 10-min midnight tolerance. |
| R1-23 | Minor | **Fixed** (§4.3, §8.2 T5). Writes only via `/platform`, two-person approval for `protected_resources`, `config_flags`, `jurisdiction_rules`; owners: privacy officer (flags, jurisdictions), T&S advisor (protected list), product owner (categories). |
| R1-24 | Minor | **Fixed** (§5.3). Device-side once per week + `devices.last_pulse_week`; trade-off stated. |
| R1-25 | Minor | **Fixed** (§5.5; PRD FR-81). Teen alert says "an unsupported browser". |
| R1-26 | Minor | **Fixed** (C6, ADR-0012). Local-only `protected_focus` pauses budget counting (E2). |
| R1-27 | Minor | **Fixed** (C9, ADR-0005, ADR-0012). One statement: no DoH query for protected domains; the browser uses the OS resolver; Openkin sends and stores nothing. |

### Review 2 (ops, security, scalability)

| ID | Sev | Resolution |
|---|---|---|
| R2-1 | Critical | **Fixed** (§5.1, §8.1, ADR-0014; = REC-1). `NO_SCOPE` default at `app.ts:58–60` and in `currentScope()`; `rd_org_visible` honours `'*'` only for `current_user = 'rd_system'`; `withSystemScope(reason)` logged and metered, lint-restricted to the `SYSTEM_JOBS` registry; `handleJob` no longer falls back to `'*'`; public routes get no scope and use six allow-listed definer functions (CI asserts the set); platform reads only via `withGrantScope` + `data_access_log`; workforce routes behind the **audience allow-list**; per-route and per-job isolation tests. |
| R2-2 | Critical | **Fixed** (§8.5). `log_parameter_max_length = 0`, `…_on_error = 0`, `log_error_verbosity = terse`, no value interpolation in SQL (lint), scrubbing test greps the Postgres log; **log retention policy stated** for every store (RDS 14 d, app 30 d, ALB 30 d, flow 30 d, PI 7 d, CloudTrail 1 y). |
| R2-3 | Critical | **Fixed** (§8.4, C15, ADR-0015). CloudTrail org trail to a locked log-archive account, GuardDuty (RDS/S3/ECS runtime), Security Hub/Config, `data_access_log`, affected-families query, containment levers including **bulk device credential rotation** and key rotation, Law 25 / PIPEDA / COPPA notification matrix, `incident_register`, drill before the beta. |
| R2-4 | Critical | **Fixed** (§4.3 rules, ADR-0013). `organization_id NOT NULL`, FORCE RLS and composite FKs to `child_profiles(organization_id, user_id)` and `devices(organization_id, id)` on every family table; migration lint with a global allow-list. |
| R2-5 | Major | **Fixed** (§4.3, §7.2 roles, §8.2 T5). `rd_app` SELECT-only on global tables; `rd_platform` writes with two-person approval, audit and alert; `seeded`/`text_plus` refused in production by code; resolver from a built-in signed list; `misuse_reports` not granted to `rd_app`. |
| R2-6 | Major | **Fixed** (§5.3, §6.3, §6.6, ADR-0008). `issued_at`, `not_after` (8 d), `server_time`; stale state; floor in a service-owned store reported in the heartbeat; `rules_stale` and `rules_replay` alerts; the org-wide revision moving on a sibling's change is stated as benign. |
| R2-7 | Major | **Fixed** (§5.1, §8.1, §8.2 S3). Device key pair at enroll with signed requests; rotation ≤ 30 d; `credential_anomaly`; tray-only reads, rate limits, `data_access_log`; bundled TLS roots; adults' emails removed from the payload. Agent side is a beta-gate item. |
| R2-8 | Major | **Fixed** (§5.2, §8.2 S5). Copy, network comparison with extra confirmation, other-parent notice, 5-min TTL, nonce-gated view/deny. |
| R2-9 | Major | **Fixed** (§4.3, §5.2, §5.5). (a) `child_tombstones` → FR-4 on recreation; (b) `account_bans` checked at checkout and signup (E3); (c) `device_reenrolled` = `{device_name}` with a contract test; (d) misuse procedure: generic suspension reason, reporter data only in `rd_platform` tables, access logged (E3). |
| R2-10 | Major | **Fixed** (§6.6). Suspension issues a signed `ended`; offline devices lapse from `not_after` to stale and stop after 30 more days; urgent misuse reports page on-call; E5 device-matrix cases added for E2. A bare 401 deliberately does **not** stop enforcement (it is forgeable; R1-16). |
| R2-11 | Major | **Fixed** (§5.1, §5.3). Audience allow-list covers every Track device route; route × auth × org-kind test; per-credential limits in a shared store. |
| R2-12 | Major | **Fixed by deferral** (§4.3). Partitioning deferred to a volume trigger; when introduced, owner-role pre-creation, `partition.maintain`, `DEFAULT` partition alarm, `partitions_ahead_weeks`. |
| R2-13 | Major | **Fixed** (§4.4, §8.5). `rd_audit_purge()`; `delete_automated_backups = true`, AWS Backup ≤ 35 d, final-snapshot exception documented with counsel; every log store in the schedule; S3 lifecycle and misuse/consent purges. |
| R2-14 | Major | **Fixed** (§4.4, §7.2, §11; beta gate). Cross-account AWS Backup vault with vault lock in ca-central-1, quarterly and pre-beta restore drills with measured RTO, `erasure_ledger` replay, separate versioned consent bucket with object lock and backup coverage. |
| R2-15 | Major | **Fixed** (C12, ADR-0004; E3, beta gate). Card-only Checkout, `payment_status = paid`, disputes → `rejected` + 403 + parents told + audit, receipts recorded, family price and return URLs, `billing_provider = "stripe"`, dual webhook secrets, metadata contract test. |
| R2-16 | Major | **Fixed** (§9). Paging with a named rotation, alarms in Terraform with severity and runbook, security and integrity metrics, resolver and SES alarms, queue-lag alarm replacing CPU < 1 %, synthetic canary. |
| R2-17 | Major | **Fixed** (§10, §5.1, §8.5). 1k/10k/100k cost table; 2xx device calls sampled; transaction-local scope for RDS Proxy; 100k seams with triggers; keep-alive required on clients. |
| R2-18 | Major | **Fixed** (§7.2). Expand/contract with a previous-image test; `pnpm audit`, `cargo deny`, gitleaks, CodeQL, SBOM, ECR gate; `agent.yml` fails without signing secrets; offline/KMS updater key; rollback runbook; privacy suites required. |
| R2-19 | Major | **Fixed** (C9, §11, ADR-0005; beta gate). Fallback built and load-tested before the beta with no query logging and unlinkable rotating tokens (PIA entry); fail-open after a short timeout with `resolver_degraded`; signed built-in endpoint list; CIRA written confirmation. |
| R2-20 | Major | **Fixed** (§5.3, §7.2, §8.4, ADR-0008; = REC-4). Key set pinned from the first beta device; `key_rotation` message; dedicated signer with no ingress (KMS Ed25519 if available in region); `key_id` metrics; yearly rotation exercise. |
| R2-21 | Minor | **Partly deferred.** Envelope encryption for P4 location ships with R2 location. For P3 notes and titles it is **deferred**: the role split, fail-closed RLS and no-parameter logs remove the main SQL-level paths at beta scale, and per-family keys add work to every read. Trigger: before GA or if an incident shows SQL-level exposure. |
| R2-22 | Minor | **Fixed** with R1-7 (§5.3); trade-off recorded in ADR-0013 and the PIA. |
| R2-23 | Minor | **Fixed** (§7.2). `/livez` for ALB/ECS; `/healthz` for readiness. |
| R2-24 | Minor | **Fixed** (§7.2, §8.1). AWS WAF with rate rules; per-device limits in a shared Postgres store; WAF is the global per-IP limit. |
| R2-25 | Minor | **Fixed** (C3, §9). Two workers; queue-lag alarm. |
| R2-26 | Minor | **Fixed** (§8.3, §8.5). AWS services listed with data class and retention for the PIA; parents' web push endpoints noted. |

### Counsel

| ID | Label | Resolution |
|---|---|---|
| REC-1 | Incorporate now | **Incorporated** (= R2-1; ADR-0014): fail-closed scope, `withSystemScope`, audience allow-list, two-family job tests. |
| REC-2 | Incorporate now (FKs, CHECK, ADR) / later (migration) | **Incorporated:** ADR-0013; every new E1 table keys to `child_profiles` via composite FKs; CHECK `org_role = 'child'` ⇒ `password_hash IS NULL AND tracking_enabled = false`. **Deferred:** the person/guardianship/household migration (§13.4). |
| REC-3 | Incorporate now | **Incorporated** (§13.2): slice 1 through the Rust agent with cross-language contract tests; re-enrolment fold (§4.3); partitioning deferred. |
| REC-4 | Incorporate now | **Incorporated** (= R2-20): key set pinned before the first beta enrolment; server side in slice 1. |
| REC-5 | Incorporate now (schema, config) / later (EU cell) | **Incorporated:** ISO 3166 `jurisdiction`, `jurisdiction_rules`, `organizations.data_region`; PRD FR-13 amended. **Deferred:** EU cell (§13.4). |
| REC-6 | Consider later | **Deferred** to §13.4 with triggers; seam kept (no in-process device state, transaction-local scope). |
| REC-7 | Consider later | **Deferred** to §13.4, decision before E2's DoH path; `signed_lists` channel built now. |
| REC-8 | Consider later | **Deferred** to §13.4; `packages/client` boundary and push-reach metrics in E1; ADR-0002 names RN/Expo. |
| Counsel §2 (re-enrolment double count) | — | **Fixed** (§4.3 budget fold). |
| Counsel §4.4 (org revision as inbox signal) | — | **Fixed** (§5.5): answers use `child_inbox`; `rules_changed` only when signed content changes. |
| Counsel §4.6 (adults' emails on the device) | — | **Fixed** (§5.3): names only. |
