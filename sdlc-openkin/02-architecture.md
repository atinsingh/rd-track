# 02 — Openkin system architecture

**Version:** v1 · **Status:** first draft for Phase 2 reviews · **Date:** 2026-11-02
**PRD:** [01-prd.md](01-prd.md) **v1.2** · **Brief:** [brief.md](brief.md) · **ADRs:** [02-adrs/](02-adrs/) · **Inherited ADRs:** `docs/adr/0001`–`0003` (modular monolith, Postgres job queue, policy resolution)

**How to read this document**
- Every component, table and endpoint names the FR or NFR IDs it serves.
- **[E1]** marks what epic 1 builds or reworks (the parent web app plus the API it needs). **[E2]** is the child computer app, **[E3]** accounts, consent methods, billing and trust operations, **[R2]** Android and location, **[R3]** iOS. **[built]** is in the code today and E1 only keeps its tests green.
- "Child" = any minor profile. "Detail tier" = under the region's teen age (13, or 14 in `CA-QC`). "Category tier" = teen (teen age to 17). The tier is the single input to visibility (ADR-0006).
- Grounding: statements about existing code cite the file (e.g. `apps/api/src/modules/family/service.ts`). §13.1 lists where today's code falls short of the PRD and what E1 changes.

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
| Privacy: no content, no URLs | NFR-1, FR-6 | 0 forbidden fields accepted | Strict zod contracts (`z.strictObject`), `domain`-only fields with a regex that rejects `/ ? #`; no column in a family table can hold content or a URL; a CI test posts forbidden fields to every device endpoint (§5.4). |
| Privacy: teen tier and protected resources | NFR-2, FR-5, FR-77 | 0 teen detail rows; 0 protected rows | Tier evaluated at ingestion time; detail rows dropped before insert; a DB trigger refuses detail inserts for a category-tier child and any protected domain (defence in depth); typed DTOs per tier (ADR-0006). |
| Retention | NFR-3, FR-8 | Per table, nightly, lag ≤ 24 h, backups ≤ 35 d | Per-table policy in §4.4; weekly partitions on high-volume tables; RDS backups 14 d (`envs/production`: `db_backup_retention_days = 14`). |
| Residency and processors | NFR-4 (v1.2) | All primary data in ca-central-1; named processors only | AWS ca-central-1 only; CloudFront static assets only; SES in region; push payloads carry no child data; push tokens deleted with the device. |
| No third-party SDKs | NFR-5 | 0 analytics/crash SDKs | Self-hosted metrics (CloudWatch, in region); CI dependency allow-list; egress test of child apps. |
| Tenant isolation | NFR-6 | Cross-family read → 404 | Existing `rd_org_visible()` RLS on every family table, `FORCE ROW LEVEL SECURITY`, request-scoped `rd.org_id`; one isolation test per endpoint. |
| Integrity of rules | NFR-7, FR-29 | Unsigned/old rules rejected; revocation ≤ 60 s | Ed25519 signature with the key pinned at enrollment; monotonic revision; device-credential cache TTL 60 s (ADR-0008). |
| Security controls | NFR-8 | ASVS L2 auth; MFA; rate limits | Existing session cookie (HttpOnly, first-party via Next rewrite), CSRF header `x-rd-csrf`, TOTP + recovery codes, `@fastify/rate-limit`. |
| Audit | NFR-9, FR-47 | Every sensitive action audited | Existing `audit_logs`; new `view_log` for "who looked" (1 row per viewer/surface/10 min). |
| Performance | NFR-10 | API p95 ≤ 300 ms with 10k families; LCP ≤ 2.5 s | Daily pre-aggregated usage tables, indexes on `(child_id, local_date)`; server components with streaming; no client chart libraries on first paint. |
| Propagation | NFR-11, FR-29, FR-36 | Rule/answer → device p95 ≤ 60 s; request → parent p95 ≤ 10 s | Long-poll `/v1/device/sync` fed by Postgres `LISTEN/NOTIFY`; push nudges on mobile; notification written in the request's transaction. |
| Tamper | NFR-12, FR-38 | ≤ 35 min (silence), ≤ 5 min (reported) | Worker sweep every minute; heartbeat every 60 s on desktop (FR-57 allows ≤ 5 min; 60 s is needed to make the 5-min reported target, §13.2). |
| Availability | NFR-13, NFR-14 | 99.5 %/month; RPO ≤ 24 h, RTO ≤ 4 h; offline ≥ 7 d | Multi-AZ RDS with PITR; ECS across 2 AZs; devices enforce cached signed rules; PWA service worker shows stale Today read-only. |
| Accessibility, i18n, design | NFR-15, NFR-16, NFR-22 | WCAG 2.2 AA, EN/FR parity, board match | Server returns **facts**, clients render text in the reader's language (ADR-0006 §facts); catalogue parity check in CI; axe in Playwright. |
| Maintainability | NFR-25 | Versioned zod contracts; SQL migrations 031+; legal outcomes as configuration | `packages/contracts` is the only wire definition; `config_flags` table for VPC methods, title flag, teen-ack blocking, platform availability, resolver endpoint. |
| Observability | NFR-23 | Named metrics; no child data in logs | §9; pino redaction plus a log-scrubbing test. |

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

### 3.2 Container catalogue

| # | Container | Technology | Responsibilities | Owned data | Epic | Trace |
|---|---|---|---|---|---|---|
| C1 | **Parent web app / PWA** (`apps/web`) | Next.js 16, React 19, CSS modules, Figtree, service worker, web manifest | The seven E1 screens (Today, a child's day, Rules, Requests and alerts, Activity under-13 and teen, Add a child, Connect devices); the `/connect` approval page; offline read-only Today; bottom tab bar on phones. Renders server-provided **facts and tier-shaped DTOs only**; it never decides what a teen's parent may see. | None (session cookie only; a read-only cache of the last Today in the service worker) | **[E1]** (reworks existing `/family/*` pages; adds PWA) | FR-13, FR-17, FR-21–FR-26, FR-30–FR-32, FR-36, FR-37, FR-43, FR-44, NFR-14, NFR-15, NFR-21, NFR-22 |
| C2 | **API** (`apps/api`, HTTP entry) | Fastify 5, TypeScript, zod from `packages/contracts`, `pg` | Auth (user, device, platform), consent gate, visibility enforcement, rules, ingestion, requests, alerts, who-looked, device linking with attestation, signed rules, long-poll sync. | All Postgres tables (through RLS) | **[E1]** for modules marked below | FR-2–FR-6, FR-13–FR-47, FR-77–FR-79, NFR-1–NFR-11 |
| C3 | **Worker** (`apps/api/src/worker.ts`) | Same codebase; Postgres job queue (`docs/adr/0002`) | Request expiry, pending-downgrade apply, retention, notification fan-out (email, push), tamper sweep, teen switch and aged-out jobs, Stripe lifecycle. | `jobs` | **[E1]** (expiry, downgrade apply, retention for new tables, notify fan-out); **[E2]** tamper sweep; **[E3]** teen switch, aged-out, billing | FR-4, FR-8, FR-16, FR-16b, FR-36, FR-38, FR-39, FR-80, NFR-3 |
| C4 | **PostgreSQL** | RDS PostgreSQL 16, Multi-AZ, KMS-encrypted, RLS (`rd_org_visible`) | System of record; tenant isolation; detail/protected triggers; `LISTEN/NOTIFY` for revisions. | Everything in §4 | **[E1]** migrations 031–036 | NFR-1–NFR-3, NFR-6, NFR-13 |
| C5 | **Child computer app** (`agent/`) | Rust workspace (`rd-agent-core`, `rd-agent`, `rd-agent-desktop`/Tauri tray), SQLite outbox, OS keyring | First-run, sign-in and weekly notices; tray home ("What Ana can see"); enforcement (budget, routines, lock, always-allowed, protected); heartbeat 60 s; usage aggregation per local day; ask for more; offline 7 d; clock-change detection; native-messaging host for the extension. Verifies signed rules (exists for `/v1/device/policy`; to be pointed at `/v1/device/family-rules`). | Local cache of signed rules, outbox | **[E2]** (E1 adds only the thin check of FR-21) | FR-1, FR-7, FR-53–FR-57, FR-81–FR-83 |
| C6 | **Browser extension** (`agent/browser-extension`) | MV3, Chrome + Edge (Firefox FR-55b) | Category check via the family resolver (DoH) with a local verdict cache; domain block/allow lists; SafeSearch/Restricted Mode; block page with "Ask to unblock"; **detail tier only:** site minutes and YouTube titles (flag); **category tier:** maps domain → category locally from the signed category map and reports category minutes only; reports its own presence to the native host. | Verdict cache (memory) | **[E2]** | FR-26, FR-26b, FR-35, FR-42, FR-55, FR-77, FR-81 |
| C7 | **Android child app** | Kotlin, foreground service, UsageStatsManager, AccessibilityService (foreground detection + overlay only), VpnService (DNS only), FCM, Fused Location | Same contracts as C5; `isMonitoringTool=child_monitoring`; persistent notification; permission states in heartbeat; sites "visited, no minutes". | Local cache, outbox | **[R2]** | FR-18, FR-19, FR-58–FR-62, FR-64–FR-67 |
| C8 | **iOS app** (child mode + parent mode) | Swift, FamilyControls (`.child`), ManagedSettings, DeviceActivity monitor + report extensions, Core Location, APNs | Shields and schedules on device; sends threshold events and totals only; parent mode renders DeviceActivityReport per tier. | On device only | **[R3]** | FR-68–FR-73 |
| C9 | **Family DNS resolver** | CIRA Canadian Shield **Family** (DoH) — chosen; fallback: self-hosted resolver on ECS in ca-central-1 with an open family blocklist | Category blocking (adult, malware, phishing); protected domains go to the non-filtering tier (or the OS resolver) and are never logged by Openkin. Endpoint is configuration. | None in Openkin | **[E2]** config; **[R2]** Android | FR-26, FR-60, FR-77, LQ-6, ADR-0005 |
| C10 | **Email** | Amazon SES v2 (`infra/terraform/modules/email`), templates in `apps/api/src/email` | Generic notices ("There's a new request in Openkin") with a link; never a child name, note, site, app or category. | `notifications` (in-app copy) | **[E3]** (FR-39); E1 keeps the existing sender | FR-39, FR-41, NFR-4 |
| C11 | **Push** | Web Push (VAPID, sent by the worker), FCM HTTP v1, APNs token auth | Data-only nudges: `{"t":"sync"}` / `{"t":"inbox"}`; the client then fetches over the API. | `push_subscriptions` | **[E3/C]** web push (FR-40); **[R2]** FCM; **[R3]** APNs | FR-29, FR-40, FR-62, NFR-4, ADR-0009 |
| C12 | **Stripe** | Hosted Checkout, Customer Portal, Stripe Tax, webhooks (`/v1/webhooks/billing/stripe` exists) | Founding-family subscription; the payment is the VPC record source. | `subscriptions`, `billing_webhook_events`, `consent_records` (ref only) | **[E3]** | FR-50, FR-79, FR-80, ADR-0004 |
| C13 | **Operator console** (`/platform`, exists) | Next.js + `platform` routes | Misuse queue, consent-form review, device suspension, data rights | `misuse_reports`, consent review fields | **[E3]** | FR-9, FR-51, FR-79 |
| C14 | **Object storage** | S3 (SSE-KMS), MinIO locally | Signed consent forms, data exports | — | **[E3]** | FR-51, FR-79 |

### 3.3 API components (modules in `apps/api/src/modules`)

ADR inherited: modules are folders exporting a service and a route plugin (`docs/adr/0001`). New modules are listed in bold.

| Module | Status | Responsibility | Epic | Trace |
|---|---|---|---|---|
| `auth` | built | Sessions, MFA, password reset, device credential auth (`authenticateDevice`) | built; E1 adds a 60-s credential cache | NFR-7, NFR-8 |
| `family` | built → reworked | Children CRUD, rules documents, resolver, today. E1: child `language` and `timezone`; per-document `version` for optimistic concurrency; downgrade protection; `childDay` replaces `childToday` and goes through `visibility`. | **[E1]** | FR-4, FR-13, FR-14, FR-21–FR-28, FR-32 |
| **`visibility`** | new | `tierAt(child, instant)`; `shape*()` functions per surface that return the tier's DTO; the ingestion filter; the only place the visibility matrix (PRD §5.9) is encoded. Every parent and device read of child data calls it. | **[E1]** | FR-5, FR-31, FR-32, FR-37, FR-43–FR-45, NFR-2, ADR-0006 |
| **`facts`** | new | Builds `RuleFactsDTO` (structured rule facts with coverage qualifiers) and `TransparencyDTO` for parent preview, child home and summaries. Rendering to text happens in each client's catalogue. | **[E1]** | FR-2, FR-30, FR-82, NFR-16 |
| **`protected`** | new | Server-owned protected-resources list per region (EN/FR names); block-list refusal (422); ingestion drop; included in signed rules. | **[E1]** | FR-77, LQ-8, ADR-0012 |
| **`categories`** | new | Global `category_map` (app id / domain → category), its version, and the signed copy delivered to clients so teen clients categorise on device. | **[E1]** | FR-31, FR-37, FR-43, FR-44, ADR-0011 |
| `ingestion` | built (Track events) + **`usage`** new | E1 adds `POST /v1/device/usage` (`usage.v1` day snapshots). Track's session-based `/v1/ingestion/event-batches` is refused for family orgs. | **[E1]** | FR-6, FR-42, FR-48 |
| **`requests`** | new | Child requests (time, unblock site/app, rule change), answers with first-answer-wins, expiry, application of the answer (bonus minutes or always-allowed). | **[E1]** (API, answer, expiry) | FR-28, FR-33, FR-34–FR-36 |
| **`alerts`** | new | `family_alerts` writer and reader; **maps app → category for category-tier limit alerts before the row is written** (FR-37 v1.2); dedupe; "Back online" closure. | **[E1]** read/write + seeded kinds; **[E2]** tamper producers | FR-37, FR-38 |
| **`views`** | new | "Who looked" logging (1 row per viewer/surface/child/10 min) and listing for parent and device. | **[E1]** | FR-47, NFR-9 |
| **`consent`** | new | `consent_records`, `guardian_attestations`; `assertConsent(org)` gate used by link approval and every device endpoint; methods are plug-ins chosen by `config_flags` (card, signed form, text plus). | **[E1]** gate + seeded record; **[E3]** methods | FR-3, FR-10, FR-79, NFR-17, LQ-1, ADR-0004 |
| `devices` | built → extended | Link requests (`links.ts`), enrollment, heartbeat. E1: `android`/`ios` platforms, device attestation (FR-78), one-device-one-child (409), one-device-one-family via an install fingerprint, account type and extension state in heartbeat, online = seen within 10 min. | **[E1]** | FR-17, FR-18, FR-78, FR-82 |
| `policy` | built | Track policy resolver and Ed25519 signing (`signEd25519`, key pinned at enrollment); family org forces screenshots off. Reused by family-rules signing. | built | FR-6, FR-29, NFR-7 |
| **`sync`** | new | `GET /v1/device/sync` long-poll; in-process revision cache fed by `LISTEN rules_changed`. | **[E1]** server; **[E2]** agent use | FR-29, FR-36, NFR-11 |
| `engine/notify` | built → extended | In-app notifications (exists; children never notified, device notices go to parents). E1: family notification kinds with generic titles; push fan-out job hook. | **[E1]** in-app; **[E3]** email/push | FR-37, FR-39, FR-40 |
| `audit` | built | `audit_logs` | built | NFR-9 |
| `retention` | built → extended | Adds the family tables (§4.4). | **[E1]** | FR-8, NFR-3 |
| `privacy`, `lifecycle`, `exports` | built | Erasure (`erasePerson`), exports, deletion certificates — reused for child removal and data rights. | built; **[E3]** family export shape | FR-14, FR-51 |
| `billing` | built (Track) | Subscriptions, Stripe client, webhook. E3 adds the founding-family checkout and its consent hand-off. | **[E3]** | FR-49, FR-50, FR-80 |
| **`entitlements`** | new | `plan_entitlements` table read at request time; `assertEntitled(org, 'location')` → 402. | **[R2]** (table can land in E1) | FR-49, FR-65, FR-74, ADR-0010 |
| **`location`** | new | Latest position only, places, place events. | **[R2]** | FR-65–FR-67, FR-73, FR-74 |
| **`misuse`** | new | Public report form and operator queue. | **[E3]** | FR-9 |
| Track workforce modules (`timesheets`, `scheduling`, `corrections`, `webhooks`, `screenshots`, workforce routes) | residual | A **family-org guard** in the route hook returns 403 `not_business` for every workforce route when `organizations.kind = 'family'`. | **[E1]** guard test | RK-9, RK-12 |

## 4. Data model

### 4.1 Overview

```mermaid
erDiagram
  organizations ||--o{ users : "parents (org_admin) and children (child)"
  users ||--o| child_profiles : "child"
  organizations ||--o{ family_rules : "family doc + one per child"
  users ||--o{ devices : "child's devices"
  organizations ||--o{ consent_records : VPC
  users ||--o{ guardian_attestations : parent
  devices ||--o{ device_attestations : "FR-78"
  users ||--o{ screen_time_days : child
  users ||--o{ usage_category_days : child
  users ||--o{ usage_app_days : "child (detail tier)"
  users ||--o{ activity_sites : "child (detail tier)"
  users ||--o{ video_views : "child (detail tier)"
  users ||--o{ blocked_attempts : child
  users ||--o{ time_requests : child
  users ||--o{ family_alerts : child
  users ||--o{ view_log : "child viewed"
  users ||--o{ pending_profile_changes : child
  users ||--o| location_latest : "child (R2)"
  organizations ||--o{ places : "R2"
  category_map }o--o{ usage_app_days : "categorises"
  protected_resources }o--o{ activity_sites : "never stored"
```

### 4.2 Existing tables that family mode uses (migrations 001–030)

| Table | Family use | Change in E1 (migration) | PII class | Retention | Trace |
|---|---|---|---|---|---|
| `organizations` | `kind = 'family'` (030); `policy_revision` is the device-delivery revision | — | P1 (family name) | Account life + 30 d | FR-10 |
| `users` | Parents `org_admin`; children `org_role = 'child'` (never sign in, reserved `@family.invalid` address); `timezone`, `locale` | Children get their own `locale` and `timezone` set from the form (031) | Parent P1; child P2 | Child: until removal or 18, then ≤ 30 d (anonymised by `erasePerson`) | FR-13, FR-14, FR-16b |
| `child_profiles` | Birth year/month, region, colour | Add `teen_override_until` is **not** added; downgrade is a separate table | P2 | As `users` | FR-3, FR-4, FR-13 |
| `family_rules` | Family document (`child_user_id IS NULL`) + per child | Add `version integer NOT NULL DEFAULT 0` for optimistic concurrency (031) | P2 (rules can reveal interests) | Until removal | FR-21, FR-29 |
| `devices` | Child devices; `credential_status`, `last_seen_at`, `permissions`, `browser_extensions`, `clock_skew_detected` | `os` CHECK gains `android`, `ios`; add `account_type` (`standard`/`admin`/`unknown`), `extension_state jsonb`, `going_offline_at`, `install_fingerprint text` (salted hash; unique among active family devices) (032) | P2 (device name) | Revoked devices deleted with the child, or 90 d after revocation | FR-17, FR-18, FR-57, FR-78, FR-82 |
| `device_link_requests` | Sign in to connect (no RLS; 10-min TTL; pre-auth) | `os` CHECK extended; add `install_fingerprint`, `attestation_version` (032) | P2 (device name) | 24 h after expiry (exists in `createLinkRequest`) | FR-18, FR-78, E13 |
| `enrollment_codes`, `policy_receipts` | Enrollment; applied revision receipts | — | P0 | 30 d | FR-29, NFR-11 |
| `subscriptions`, `billing_webhook_events` | Plan `family`; Stripe ids | (E3) add `founding` plan metadata | P1 (no child data, LQ-5) | Account + 7 y for tax records (counsel) | FR-50, FR-80 |
| `notifications`, `notification_preferences`, `domain_events` | In-app bell; per-category prefs; event dedupe | New family kinds and categories (`family_requests`, `family_alerts`) | P2 in-app text (child name allowed in-app, never in email) | 90 d | FR-37, FR-39, FR-12 |
| `audit_logs` | All sensitive actions | — | P1/P2 (ids, field names, never values) | 1 y | NFR-9 |
| `jobs` | Queue | — | P0 (ids only) | 14 d after completion | — |
| `erasure_requests`, `deletion_certificates`, `data_exports` | Child removal, data rights | — | P1 | Certificates: account + 3 y | FR-14, FR-51 |
| `app_usage`, `activity_buckets`, `work_sessions`, `ingest_events`, `screenshots`, `data_gaps` | **Not used for family orgs.** Track's model is session-based and carries `keyboard_count`/`mouse_count`; the family agent must not send it. Today `childToday` reads `app_usage`; E1 moves reads to the family tables. | Ingestion of Track events returns 403 `not_business` for family orgs | — | Existing | NFR-1, FR-6, §13.1 |

### 4.3 New tables (migrations 031–036; RLS `tenant_isolation` on every family table)

PII classes: **P0** none; **P1** parent personal data; **P2** child identity and settings; **P3** child behavioural detail (apps, sites, titles); **P4** child location. P3 and P4 are the "sensitive" classes: never in logs, emails, push, or Stripe.

| Table | Key fields | Tier | PII | Retention | Epic | Trace |
|---|---|---|---|---|---|---|
| `screen_time_days` | `(child_id, device_id, local_date)` PK, `organization_id`, `minutes`, `bonus_applied`, `updated_at` | both | P2 | 30 d | E1 | FR-22, FR-31, FR-32, FR-70 |
| `usage_category_days` | `(child_id, device_id, local_date, category)` PK, `minutes` | both | P2 | 30 d | E1 | FR-5, FR-31, FR-32, FR-44 |
| `usage_app_days` | `(child_id, device_id, local_date, app_id)` PK, `app_name`, `category`, `minutes` | **detail only** (trigger) | P3 | 30 d | E1 | FR-31, FR-32, FR-43 |
| `activity_sites` | `(child_id, device_id, local_date, domain)` PK, `category`, `minutes NULL` (Android: no minutes), `visits` ; `domain` CHECK `^[a-z0-9.-]+$` | **detail only** (trigger) | P3 | 30 d | E1 | FR-43, FR-46, FR-60, Q-15 |
| `video_views` | `id`, `child_id`, `device_id`, `local_date`, `title` (≤ 200 chars), `category`, `minutes`, `started_at` | **detail only**, and region title flag on | P3 | 30 d | E1 (seeded) | FR-43b, LQ-2 |
| `blocked_attempts` | `(child_id, local_date, kind, target)` PK, `count`; `target` NOT NULL only for detail tier (teen rows store `target = '*'`) | both | P3 (detail) / P2 (teen count) | 30 d | E1 | FR-43, FR-44, §5.9 |
| `category_map` | `(key_type app/domain, platform, key)` PK, `category` (8 values), `source` (curated/import), `version` — **global, no tenant column, no RLS; read-only to the app role** | — | P0 | Kept | E1 | FR-31, FR-43, FR-44, ADR-0011 |
| `protected_resources` | `id`, `region`, `domain` or `app_id`, `name_en`, `name_fr`, `kind` (crisis/health/lgbtq), `reviewed_at` — global | — | P0 | Kept; reviewed quarterly | E1 | FR-77, ADR-0012 |
| `time_requests` | `id`, `organization_id`, `child_id`, `device_id`, `kind` (`more_time`/`unblock_site`/`unblock_app`/`rule_change`), `minutes` (15/30/60), `target` (domain or app id), `proposal jsonb` (rule change, from a fixed set), `note` (≤ 140), `status` (`open`/`talking`/`approved`/`denied`/`expired`), `answer_minutes`, `answer_note`, `answered_by`, `created_at`, `answered_at`, `expires_at`; partial unique index: one `open` `more_time` per child | both | P2 + P3 (note, target) | 90 d | E1 | FR-34–FR-36, E7 |
| `daily_bonuses` | `(child_id, local_date)` PK, `minutes`, `source` (`request`/`parent`), `by` | both | P2 | 30 d | E1 (via answers) | FR-33, FR-36 |
| `family_alerts` | `id`, `organization_id`, `child_id`, `device_id`, `kind` (enum, §5.5), `data jsonb` (structured, schema per kind; for category tier contains `category` and never `app`/`domain`/`minutes`), `dedupe_key` unique, `created_at`, `closed_at`, `closed_reason` | both | P2/P3 | 90 d | E1 | FR-37, FR-38, FR-81, FR-82 |
| `view_log` | `(child_id, viewer_id, surface, bucket_start)` PK (10-min bucket), `organization_id`, `first_at` | both | P1+P2 | 90 d | E1 | FR-47, NFR-9 |
| `pending_profile_changes` | `id`, `child_id`, `changes jsonb` (birth year/region), `requested_by`, `requested_at`, `acknowledged_at`, `effective_at` (+7 d), `applied_at` | — | P2 | 90 d after applied | E1 | FR-4, E14 |
| `child_acknowledgements` | `id`, `child_id`, `device_id`, `kind` (`teen_notice`/`downgrade`), `version`, `at` | — | P2 | Account + 3 y | E1 (downgrade) / E3 (teen notice) | FR-4, FR-16c, LQ-4 |
| `consent_records` | `id`, `organization_id`, `parent_id`, `method` (`card`/`signed_form`/`text_plus`/`seeded`), `status` (`pending`/`verified`/`rejected`), `stripe_payment_intent_id`, `form_object_key`, `reviewed_by`, `notice_version`, `verified_at`, `created_at`; never card data | — | P1 | Account + 3 y (LQ-1) | E1 table + gate; E3 methods | FR-79, NFR-17, NFR-18c |
| `guardian_attestations` | `id`, `organization_id`, `user_id`, `statement_version`, `context` (`signup`/`invite`), `at` | — | P1 | Account + 3 y | E1 table; E3 flows | FR-3, FR-10, FR-11 |
| `device_attestations` | `id`, `organization_id`, `device_link_request_id`, `device_id`, `child_id`, `parent_id`, `statement_version`, `at` | — | P1+P2 | Account + 3 y (LQ-7) | E1 | FR-78 |
| `config_flags` | `(key, region, platform)` PK, `value jsonb` — global configuration: `vpc_methods`, `youtube_titles`, `teen_ack_blocking`, `platform_available`, `resolver_endpoint` | — | P0 | Kept | E1 | FR-17, FR-43b, FR-79, NFR-25, §7.3 |
| `plan_entitlements` | `(plan, entitlement)` PK, `value jsonb` | — | P0 | Kept | E1 table / R2 use | FR-49, ADR-0010 |
| `push_subscriptions` | `id`, `organization_id`, `owner_type` (`user`/`device`), `owner_id`, `kind` (`webpush`/`fcm`/`apns`), `endpoint_or_token`, `p256dh`, `auth`, `created_at`; **deleted with the device or on sign-out** | — | P1/P2 (device identifier, NFR-4 v1.2) | Until device removal or 60 d unused | E3/R2 | FR-40, FR-62, NFR-4 |
| `misuse_reports` | `id`, `received_at`, `reporter_contact` (optional), `text`, `device_hint`, `status`, `handled_by` — no RLS (pre-account); platform-only grants | — | P1 (reporter) | 2 y | E3 | FR-9 |
| `platform_waitlist` | `(organization_id, platform)` PK, `email_sent_at` | — | P1 | Until sent + 30 d | Later (Should) | FR-17b |
| `pulse_aggregates` | `(iso_week, region, answer)` PK, `count` — **no child or family id** | — | P0 | Kept | E2 | FR-83 |
| `location_latest` | `child_id` PK (one row, overwritten: **no trail can exist**), `lat`, `lng`, `accuracy_m`, `at`; plus `parent_location_latest` for teen two-way | — | P4 | Overwritten; deleted 7 d after `at` or at once on lapse/sharing off | R2 | FR-65, FR-67, FR-80 |
| `places` | `id`, `organization_id`, `name`, `lat`, `lng`, `radius_m` (≤ 10 per family) | — | P4 | Until deleted | R2 | FR-66 |
| `place_events` → written as `family_alerts` kind `place_arrive`/`place_leave` | — | — | P4 | 90 d | R2 | FR-66 |

**Partitioning (E1 migration 034):** `screen_time_days`, `usage_category_days`, `usage_app_days`, `activity_sites`, `video_views`, `blocked_attempts` are range-partitioned by `local_date` (weekly). Retention drops whole partitions past 35 days, then deletes the day-granular remainder past 30 days, so the nightly job is cheap (ADR-0007).

**Defence-in-depth triggers (E1 migration 035):** `BEFORE INSERT OR UPDATE` on `usage_app_days`, `activity_sites`, `video_views` and on `blocked_attempts` when `target <> '*'` calls `family_assert_detail_allowed(child_id, domain)`, which raises `teen_detail_forbidden` if the child is category tier **now** (computed from `child_profiles` + `pending_profile_changes`) and `protected_resource` if the domain matches `protected_resources`. The API filters first; the trigger exists so that a bug, a seed script or a future client cannot store what must not exist (NFR-2, G-5).

### 4.4 Retention schedule (the `retention.run` job, nightly, lag ≤ 24 h)

| Data | Period | Mechanism | Trace |
|---|---|---|---|
| Usage, sites, titles, categories, blocked attempts, bonuses | 30 d | Partition drop + delete | FR-8, NFR-3 |
| Location (`location_latest`) | Overwritten; row deleted 7 d after its `at` | Delete | FR-8, FR-65 |
| Alerts, requests and notes, notifications, `view_log` | 90 d | Delete | FR-8, FR-37, FR-47 |
| Audit log | 1 y | Delete | NFR-3 |
| Consent records, attestations, acknowledgements | Account + 3 y (counsel, LQ-1) | Delete after account closure + 3 y | NFR-3, NFR-17 |
| Removed or aged-out child | ≤ 30 d (E1 keeps today's inline `erasePerson`, which is immediate) | Erasure | FR-14, FR-16b |
| Detail at teen switch | At the switch (≤ 24 h lag) | Teen-switch job deletes the child's detail rows | FR-16, NFR-2 |
| Backups | 14 d RDS automated + PITR (≤ 35 d required) | RDS | NFR-3 |
| Push tokens | Deleted with the device | FK cascade + job | NFR-4 (v1.2) |

## 5. Interfaces

### 5.1 Conventions

- **Base:** `/v1`. JSON. Wire shapes are zod schemas in `packages/contracts` (new file `family-api.ts`; device contracts in `family-device.ts`, versioned `*.v1`). Inbound schemas are `z.strictObject` (unknown fields → 400).
- **Auth modes** (existing `config.auth` per route): `user` = session cookie + `x-rd-csrf: 1` on writes, MFA per org policy, role `org_admin` of a `family` org (`assertFamily`); `device` = `Authorization: Device <credential>`, credential active, bound to a child in a family org; `public`; `platform` = operator session with TOTP.
- **Consent gate:** routes marked **[VPC]** call `assertConsent(org)` → 403 `consent_required` when the family has no `verified` consent record (FR-79).
- **Tenant scope:** every authenticated request sets `rd.org_id` (existing `tenantScope`); cross-family ids → 404 (NFR-6).
- **Error envelope (exists):** `{"error":{"code","message","request_id","details?"}}`. Messages are English for logs; clients map `code` to catalogue text.

| Code | HTTP | Meaning |
|---|---|---|
| `validation` | 400 | Schema failure (paths only, never values) |
| `forbidden_field` | 400 | `url`, `content`, `message`, `keystrokes` or a domain with `/ ? #` (FR-6) |
| `unauthenticated` | 401 | No or bad session/credential; revoked device |
| `entitlement_required` | 402 | Plan lacks the feature (location) |
| `forbidden`, `not_family`, `not_business` | 403 | Role or org kind |
| `consent_required` | 403 | No verified VPC (FR-79) |
| `requests_disabled` | 403 | `allow_requests = false` (FR-28) |
| `teen_only` | 403 | `rule_change` from a detail-tier child (FR-35b) |
| `not_found` | 404 | Includes other families' ids |
| `stale_revision` | 409 | Rules document `version` mismatch (FR-21) |
| `already_answered` | 409 | Another parent answered first; `details.answered_by_name`, `details.answer` (FR-36, E7) |
| `request_open`, `family_full`, `device_bound` | 409 | Second open request; sixth child; device bound to another child (FR-34, FR-13, FR-18) |
| `link_expired`, `request_expired` | 410 | Link code or request past expiry |
| `adult`, `attestation_required`, `protected_resource`, `child_required` | 422 | FR-3, FR-78, FR-77 |
| `rate_limited` | 429 | Existing limiter |

### 5.2 Parent endpoints (auth `user`)

| Method · path | Purpose and shape | Errors | Epic | Trace |
|---|---|---|---|---|
| `GET /v1/family` | Family header: name, parents (names), children summary, `consent: {status, methods[]}`, `platforms: {computer, android, ios, chromebook}` availability from `config_flags` | 403 | **E1** | FR-17, FR-31, FR-79 |
| `GET /v1/family/today` | `TodayDTO`: date per child's tz, `open_requests[]` (banner), `children[]` each a **`ChildCardDTO` union**: `{tier:'detail', top_apps[]}` or `{tier:'category', categories[]}`, plus `time_left`, `budget`, `state` (routine/paused/limit), `devices_line` | 403 | **E1** | FR-31, FR-5 |
| `GET /v1/family/children` · `POST` · `GET/PATCH/DELETE /:id` | Exists. `childCreate` gains `language`, `timezone`. `PATCH` that would turn a teen into detail tier → **202** `{pending_change: {effective_at}}` (FR-4) | 409 `family_full`, 422 `adult` | **E1** (extend) | FR-3, FR-4, FR-13, FR-14 |
| `GET /v1/family/children/:id/day?date=` | `ChildDayDTO` union: total vs budget; detail: apps with rule notes; category: categories and rules **without** per-app minutes; devices; links. Logs a `view_log` row (`surface='day'`). Replaces `/today` (kept as an alias for one release). | 404 | **E1** | FR-32, FR-47, FR-5 |
| `GET /v1/family/children/:id/activity?range=today\|7d` | `ActivityDTO` union. **Detail:** `sites[] {domain, category, minutes\|null, blocked, attempts}`, `apps[] {name, category, minutes}`, `videos[]` only if `youtube_titles` flag on for the child's region, `coverage_notes[]`, `sources[]` (devices). **Category:** `badge {age}`, `total`, `categories[] {category, minutes, pct}`, `blocked_count` (integer only), `tips_link`. Logs `view_log` (`surface='activity'`). | 404 | **E1** | FR-43, FR-43b, FR-44, FR-46, FR-47 |
| `GET /v1/family/children/:id/views` | Who looked: `[{viewer_name, surface, at}]`, 90 d | 404 | **E1** | FR-47 |
| `GET /v1/family/rules` · `PUT` | Exists. `PUT` body gains `version`; response gains `facts` (`RuleFactsDTO`). Domains in `blocked_domains` matching a protected resource → 422 `protected_resource` (`details.name`). Bumps `organizations.policy_revision` and `NOTIFY rules_changed`. | 409 `stale_revision`, 422 | **E1** | FR-21, FR-22–FR-28, FR-30, FR-77 |
| `GET /v1/family/children/:id/rules` · `PUT` | As above for a child document; DTO marks `sources` per field ("Maya differs") | as above | **E1** | FR-21, FR-25, FR-26 |
| `GET /v1/family/children/:id/transparency` | Exists, reworked to return `TransparencyDTO` **facts** (the same builder as the device endpoint) | 404 | **E1** | FR-2, FR-45 |
| `GET /v1/family/protected-resources` | List for the family's regions (names, kind) for the Rules line and the child preview | — | **E1** | FR-77 |
| `GET /v1/family/requests?status=open\|recent&child=` | `RequestDTO[]` (kind, child, minutes/target, note, status, created/expires, answer) | — | **E1** | FR-36 |
| `POST /v1/family/requests/:id/answer` | `{decision: 'approve'\|'deny'\|'talk', minutes?: 15\|30\|60, note?: ≤140}`. Single `UPDATE … WHERE status IN ('open','talking') RETURNING` (first answer wins). Approve time → `daily_bonuses`; approve unblock → child `allowed_domains` (+ version bump); approve rule change → child document. `NOTIFY rules_changed`. | 409 `already_answered`, 410 `request_expired`, 422 (kind/decision mismatch; protected) | **E1** | FR-36, FR-33, E7 |
| `GET /v1/family/alerts?child=&before=` | `AlertDTO[]` newest first, rendered from `kind` + `data` (category-tier limit alerts carry `category` only) | — | **E1** | FR-37, FR-37b |
| `POST /v1/family/children/:id/bonus` | `{minutes: 15}` today only | 404 | E1 stretch | FR-33 |
| `POST /v1/family/children/:id/pause` · `DELETE` | Sets/clears `pause_until` in the child document | — | E1 stretch | FR-27 |
| `GET /v1/devices/link-requests/:id` | Exists (public view of a pending link) | 404 | built | FR-18 |
| `POST /v1/devices/link-requests/:id/approve` **[VPC]** | Exists; body becomes `{child_id, attestation: {confirmed: true, statement_version}}`. Checks consent, attestation, one device → one child (409), install fingerprint already active in **another family** → revoke old credential + alert both families (FR-78). Writes `device_attestations`. | 403 `consent_required`, 409 `device_bound`, 410 `link_expired`, 422 `attestation_required`/`child_required` | **E1** | FR-18, FR-78, FR-79, E13, E15, E16 |
| `DELETE /v1/family/devices/:id` | Revoke a device credential | 404 | E3 (Should) | FR-20 |
| `GET /v1/me/notifications` (+ read, unread count) | Exists; the header bell | — | built | FR-37, FR-39 |
| `GET /v1/family/consent` · `POST /v1/family/consent/checkout` · `POST /v1/family/consent/forms` | State; Stripe Checkout session; upload signed form (S3) | 409 already verified | E3 | FR-50, FR-79 |
| `PUT /v1/me/push-subscription` · `DELETE` | Web push subscription | — | E3 (Could) | FR-40 |
| `GET /v1/family/children/:id/location` · `PUT …/location-sharing` · `GET/POST/DELETE /v1/family/places` | Latest point only; sharing toggle; places | **402 `entitlement_required`** | R2 | FR-49, FR-65, FR-66 |

### 5.3 Device endpoints (auth `device`, all **[VPC]**)

| Method · path | Purpose | Errors | Epic | Trace |
|---|---|---|---|---|
| `POST /v1/devices/link-requests` · `POST …/:id/token` · `POST /v1/devices/enroll` | Exist (public). E1: `os` adds `android`/`ios`; request carries `install_fingerprint` (HMAC of the OS machine/install id with a per-install salt the client keeps). Enrollment returns `policy_signing_key` (pinned). | 410, 429 | **E1** (extend) | FR-18, FR-78 |
| `GET /v1/device/family-rules` | Exists. Signed payload gains `protected_domains[]`, `protected_apps[]`, `category_map_version`, `child: {tier, language, timezone, adults: [{name, email}]}`, `facts` (for the tray), `bonus_today`. Same Ed25519 envelope and key. | 401, 403, 404 | **E1** (extend) | FR-1, FR-2, FR-29, FR-77, ADR-0008 |
| `GET /v1/device/category-map?version=` | Signed category map (304 if current); clients categorise on device, which category-tier browsers require | 304 | **E1** | FR-44, FR-55, ADR-0011 |
| `GET /v1/device/sync?revision=&inbox=` | Long-poll ≤ 25 s: returns at once if `policy_revision > revision` or the child has new answers/alerts; else `204` at timeout | 401 | **E1** (server) | FR-29, FR-36, NFR-11 |
| `POST /v1/device/heartbeat` | Exists. Body gains `platform_permissions` (Android/iOS keys), `extension_state: {browser: on\|off\|missing}`, `account_type`, `going_offline: bool`, `unsupported_browsers_seen[]`, `clock_changed: bool`. Response: `server_time`, `policy_revision`, `category_map_version`. | 400, 401 | **E1** contract; **E2** producers | FR-38, FR-57, FR-61, FR-81, FR-82 |
| `POST /v1/device/usage` | **Ingestion contract `usage.v1`**, §5.4 | 400 `forbidden_field`/`validation`, 403 | **E1** | FR-42, FR-6, FR-70, FR-77 |
| `POST /v1/device/requests` | `{kind, minutes?, target?, proposal?, note?}`; rate 10/day/child | 403 `requests_disabled`/`teen_only`, 409 `request_open`, 400 | **E1** | FR-34, FR-35, FR-35b |
| `GET /v1/device/requests` · `/alerts` · `/activity?range=` · `/day` · `/views` · `/transparency` | **The same DTO builders as the parent endpoints** for the device's child (FR-45 parity: deep-equal minus viewer metadata). Device reads do not write `view_log`. | 401 | **E1** | FR-2, FR-45, FR-47 |
| `POST /v1/device/acknowledgements` | `{kind: 'downgrade'\|'teen_notice', version}` | 404 (nothing pending) | **E1** (downgrade) | FR-4, FR-16c |
| `POST /v1/device/pulse` | `{answer: yes\|mostly\|no}` → increments `pulse_aggregates` only | 409 once per week | E2 | FR-83 |
| `PUT /v1/device/push-token` | FCM/APNs token | — | R2/R3 | FR-62, NFR-4 |
| `POST /v1/device/location` · `POST /v1/device/place-events` | Latest point (overwrites); arrive/leave | 402 | R2 | FR-65, FR-66 |
| `POST /v1/ingestion/event-batches` | Track's session ingestion | **403 `not_business` for family orgs** | **E1** guard | FR-6, RK-9 |

### 5.4 Ingestion contract `usage.v1` (FR-42), for every client

Each upload is a **snapshot of whole local days** for one device. Replaying a snapshot replaces the device's rows for that day, so the call is idempotent by device + date + key, and late or repeated uploads are harmless. The desktop app uploads every 5 minutes and on reconnect; Android every 15 minutes; iOS on DeviceActivity threshold events.

```jsonc
POST /v1/device/usage
{
  "schema": "usage.v1",
  "sent_at": "2026-11-02T20:05:00Z",
  "days": [{
    "local_date": "2026-11-02",           // in the child's timezone (signed in the rules)
    "total_minutes": 155,                 // screen time on this device, protected time excluded
    "categories": [{ "category": "games", "minutes": 70 }],          // all tiers
    "apps":   [{ "app_id": "com.mojang.minecraft", "name": "Minecraft", "category": "games", "minutes": 70 }],  // detail tier
    "sites":  [{ "domain": "roblox.com", "category": "games", "minutes": null, "visits": 2 }],              // detail tier; minutes null on Android
    "videos": [{ "title": "How to build a redstone door", "category": "gaming", "minutes": 14, "started_at": "2026-11-02T21:10:00Z" }], // detail tier + flag
    "blocked": [{ "kind": "site", "target": "roblox.com", "count": 2 }],  // teen clients send {"kind":"site","count":2} with no target
    "ios_thresholds": [{ "event": "budget_75", "at": "…" }]               // iOS only (FR-70)
  }]
}
→ 200 { "accepted_days": 1, "stored": { "apps": 1, "sites": 1, "videos": 1 }, "server_time": "…" }
```

Server rules, in order (all inside one transaction, `apps/api/src/modules/usage`):
1. **Schema:** `z.strictObject` everywhere; `url`, `content`, `message`, `keystrokes`, `window_title` and any unknown key → 400 `forbidden_field`; `domain` must match the registrable-domain regex (no `/ ? #`, lower case); `title` ≤ 200 chars; minutes 0–1440 (FR-6, NFR-1).
2. **Consent:** no verified consent → 403 (FR-79).
3. **Time window:** `local_date` more than 8 days in the past or a `started_at` more than 10 min in the future → that day rejected (FR-42, R1-21).
4. **Tier at ingestion time:** `visibility.tierAt(child, now)` — not the event date. Category tier: `apps`, `sites`, `videos` and blocked `target` are **discarded before any SQL** and only category totals and the blocked count are stored (FR-5, ADR-0006).
5. **Flags:** `videos` dropped unless `config_flags.youtube_titles` is on for the child's region and platform (FR-43b, LQ-2).
6. **Protected resources:** any `domain`/`app_id` in `protected_resources` dropped, and its minutes subtracted from nothing (clients already exclude it; the server never counts it) (FR-77).
7. **Categories:** missing `category` is filled from `category_map`, else `other`.
8. **Write:** upsert `screen_time_days`, `usage_category_days`, and (detail tier) `usage_app_days`, `activity_sites`, `video_views`, `blocked_attempts` for `(child, device, local_date)` with replace semantics. Triggers re-check (§4.3).
9. **Side effects:** if a budget threshold is crossed, the `alerts` module writes `limit_reached` (category tier: `{category}` only; detail: `{app?, minutes}`), dedupe per child/day/rule.

The response never echoes dropped values, and logs record counts only (NFR-23).

### 5.5 Events and internal contracts

| Contract | Producer → consumer | Notes | Trace |
|---|---|---|---|
| `NOTIFY rules_changed, '<org_id>:<revision>'` | API (rules PUT, answers, pause, downgrade apply) → API `sync` cache | Wakes long-polls; payload has ids only | FR-29, NFR-11 |
| `NOTIFY child_inbox, '<child_id>'` | API (answers, alerts) → `sync` | Wakes the child's devices | FR-36 |
| Jobs: `requests.expire` (every minute), `profile.apply_pending` (hourly), `retention.run` (nightly), `notification.email` (exists), `notification.push`, `tamper.sweep` (every minute, E2), `family.teen_switch` (daily, E3), `family.aged_out` (daily, E3), `billing.lifecycle` (exists) | API/scheduler → worker | Payloads are ids only (existing rule in `worker.ts`) | FR-4, FR-16, FR-36, FR-38, NFR-3 |
| Alert kinds (`family_alerts.kind`) | `alerts` | `request_answered`, `limit_reached`, `device_silent`, `device_back`, `extension_off`, `unsupported_browser`, `admin_account`, `clock_changed`, `age_notice`, `device_reenrolled`, `routine_started`/`ended` (Should), `permission_revoked` (R2), `place_arrive`/`leave` (R2). `data` schema per kind; **category-tier `limit_reached` stores `{rule_kind, category}` — the app is mapped to its category before insert, and no time is stored** (FR-37 v1.2). | FR-37, FR-38, FR-81, FR-82 |
| `RuleFactsDTO` | `facts` → web, child clients, emails (none), summary | `[{group:'budget', days:{mon:120,…}}, {group:'web', adult:'blocked', coverage:['chrome','edge']}, {group:'protected'}, {group:'qualifier', kind:'admin_account'}]`; each client renders via its catalogue in the reader's language and age register | FR-2, FR-30, NFR-16 |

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
  S->>A: webhook checkout.session.completed (signature verified)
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
  A->>DB: device_link_requests (10-min TTL, secret hash)
  A-->>D: {request_id, user_code, poll_secret, approve_url}
  D->>P: opens approve_url, shows user_code
  P->>W: signs in (password + MFA)
  W->>A: GET /v1/devices/link-requests/:id
  W-->>P: "Is this code ABCD-EFGH? Which child?" + attestation text
  P->>W: picks Maya, ticks "used by my child, Maya, who is under 18"
  W->>A: POST …/:id/approve {child_id, attestation:{confirmed, version}}
  A->>DB: assertConsent(org) else 403 consent_required
  A->>DB: one device → one child; fingerprint active in another family?
  alt fingerprint active elsewhere (E16)
    A->>DB: revoke old credential; family_alerts device_reenrolled in both families
  end
  A->>DB: approve request, device_attestations, audit device.link_approved
  A-->>W: approved
  loop every 2 s
    D->>A: POST …/:id/token {poll_secret}
  end
  A-->>D: enrollment_code (once)
  D->>A: POST /v1/devices/enroll {code, os, os_version}
  A->>DB: devices (user_id = Maya, credential hash)
  A-->>D: {device_credential, policy_signing_key}  (key pinned)
  D->>A: GET /v1/device/family-rules
  A-->>D: signed rules incl. adults' names, protected list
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
  D->>D: verify Ed25519 with pinned key; reject if revision ≤ cached or device_id ≠ self
  D->>D: apply; home screen re-renders facts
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
  A->>DB: notifications (in-app, both parents) in the same tx
  A->>Q: enqueue notification.email / notification.push (generic, no child data)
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
  A-->>D: (sync wakes) → GET /v1/device/requests + family-rules (bonus_today)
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

## 7. Deployment

### 7.1 Environments

| Env | Where | Data | Notes |
|---|---|---|---|
| Local | `infra/docker-compose.yml` (Postgres 16, MinIO); `pnpm dev:api`, `dev:worker`, `dev:web` | `pnpm db:seed` — "The Moreno family" **through the ingestion service** (FR-48) | `STORAGE=local`, Stripe test keys optional |
| CI | GitHub Actions; Postgres service container | Fresh DB per run | typecheck, lint, unit, integration (real Postgres), build, Playwright desktop + mobile, axe, i18n parity, forbidden-field and isolation suites (NFR-24) |
| Staging | `infra/terraform/envs/staging`, ca-central-1 | Seeded demo families only; Stripe test mode | Same topology at small sizes |
| Production | `infra/terraform/envs/production`, ca-central-1 | Real families | Gated by the beta gate (PRD §7.3) |

### 7.2 Production topology (ca-central-1)

```mermaid
flowchart TB
  R53["Route 53"] --> CFD["CloudFront (static /_next/static, icons, manifest only)"]
  R53 --> ALBX["ALB + ACM (public subnets, 2 AZs)"]
  subgraph Private["Private subnets (2 AZs)"]
    WEBX["ECS web ×2"]
    APIX["ECS api ×2–6 (CPU autoscaling)"]
    WRKX["ECS worker ×1–2"]
    MIG["ECS migrate (one-off task)"]
    RDSX[("RDS PostgreSQL 16 Multi-AZ<br/>db.m7g.large, KMS, PITR, 14-d backups")]
  end
  ALBX --> WEBX
  ALBX --> APIX
  APIX --> RDSX
  WRKX --> RDSX
  NAT["NAT gateway"] --> EXT["Stripe · push services · SES endpoint"]
  APIX --> NAT
  WRKX --> NAT
  KMS["KMS CMK"] -.-> RDSX
  SMX["Secrets Manager"] -.-> APIX
  S3X[("S3 SSE-KMS, versioned, lifecycle 35 d on non-current")] 
  APIX --> S3X
```

- **Terraform modules exist** for network, security groups, ALB, ECS (api, worker, web, migrate), RDS, KMS, Secrets Manager, S3, SES, ECR, monitoring, GitHub OIDC. **E1 adds:** CloudFront for static assets only (NFR-4 forbids edge-caching API responses), the `/v1/device/sync` ALB idle timeout ≥ 30 s, and CloudWatch alarms for the new metrics (§9).
- **Secrets** (Secrets Manager, injected as task env): `POLICY_SIGNING_KEY_PEM` + `POLICY_SIGNING_KEY_ID` (required in production, `config.ts`), database app role (non-superuser so RLS applies), Stripe keys and webhook secret, VAPID key pair, FCM service account (R2), APNs key (R3).
- **CI/CD:** GitHub Actions with OIDC to AWS; build images to ECR; run the `migrate` task; rolling ECS deploy; migrations are forward-only plain SQL (031+), each tested against the seed.
- **Child app distribution:** Windows Authenticode/EV and Apple Developer ID notarisation (E2, PRD §7.1); Chrome Web Store and Edge Add-ons; Google Play (R2); App Store with the Family Controls distribution entitlement (R3).
- **Configuration that encodes legal outcomes** (`config_flags`, NFR-25): VPC methods per region, YouTube title flag per region/platform, teen-ack blocking per region, platform availability, resolver endpoint. Changing them needs no deploy (LQ-1, LQ-2, LQ-4, LQ-6).

## 8. Security and privacy

### 8.1 Authentication and authorisation

| Principal | Authn | Authz | Trace |
|---|---|---|---|
| Parent | Email + password (existing hashing), TOTP MFA + recovery codes, HttpOnly session cookie, CSRF header | `org_admin` of a `family` org (`assertFamily`); RLS by `rd.org_id`; both parents equal; billing owner flag for billing only | NFR-8, FR-11 |
| Child device | Opaque device credential (hash stored), issued only through a parent-approved link; key-pinned rule verification | Bound to one child; only that child's data; consent gate; credential cache ≤ 60 s so revocation applies within 60 s | FR-18, FR-79, NFR-7 |
| Operator | Separate `/platform` session with TOTP every sign-in; support access grants (existing, time-boxed, audited) | Platform scope; family data only via a grant | FR-9, FR-51 |
| Public | — | Link-request create/poll, enroll (rate limited 20/min), misuse report (rate limited + CAPTCHA-free proof-of-work to avoid a third-party SDK) | FR-9, NFR-5 |

### 8.2 STRIDE threat model

| # | STRIDE | Threat | Mitigation | Residual / owner | Trace |
|---|---|---|---|---|---|
| S1 | Spoofing | **An adult enrols a partner's or another adult's computer as a "child"** (stalkerware use). | Minors-only profiles (422 at 18); guardian attestation; VPC card payment tied to a named payer; device attestation record per approval; full-screen first-run, sign-in and weekly notices **naming the account holders**; "What Ana can see" home; misuse form without an account from the tray and notice; operator can suspend credentials at once; no stealth flag anywhere in contracts (schema test). | Cannot be prevented technically; made visible, attributable and reportable. T&S advisor review (D-10). | FR-1, FR-3, FR-9, FR-78, FR-79, RK-15 |
| S2 | Spoofing | A teen (or anyone) fakes parental consent (e.g. a parent's card). | Card-holder VPC is the FTC method; consent record links the payment intent; signed-form review; refund/cancel visible to the account email. | Accepted (regulatory standard). | FR-79, LQ-1 |
| S3 | Spoofing | Stolen device credential used to read a child's data or forge usage. | Credential is per device and per child; data scope is that child; TLS; revocation ≤ 60 s; new-device alert to parents. | — | NFR-7 |
| S4 | Spoofing | Phishing of parent accounts; account takeover then device enrolment. | MFA, rate limits, session list with "sign out others" (exists), email on new sign-in (E3). | — | NFR-8 |
| T1 | Tampering | **Child tampers with the agent**: kills it, uninstalls it, edits the cache, changes the clock, uses an unsupported or portable browser, removes the extension, uses an admin account. | Signed rules with pinned key and monotonic revision; local cache integrity; monotonic clock + server time, clock change reported; heartbeat silence → alert (30 min), reported removal → alert (5 min); unsupported browsers closed; admin account → qualified summary line + alert; **no traps**: uninstall is standard. | Bypass is possible on admin accounts; the product says so (FR-30). D-5 bounty. | FR-7, FR-38, FR-56, FR-81, FR-82, RK-14 |
| T2 | Tampering | Forged or replayed rules (downgrade attack to older, looser rules). | Ed25519 verification, `device_id` binding, reject `revision ≤ cached`. | Key rotation path needed (§13). | NFR-7, ADR-0008 |
| T3 | Tampering | A device sends detail data for a teen or protected domains, or a URL. | Strict schemas; tier at ingestion; protected filter; DB triggers. | — | FR-5, FR-6, FR-77, NFR-1, NFR-2 |
| T4 | Tampering | Concurrent parents overwrite each other's rules or answers. | Per-document `version` (409); first-answer-wins conditional update. | — | FR-21, FR-36 |
| R1 | Repudiation | A parent denies enrolling a device or consenting; a teen disputes a downgrade. | `device_attestations`, `consent_records`, `guardian_attestations`, `child_acknowledgements`, `audit_logs` (1 y), all with actor and time. | — | NFR-9, FR-4, FR-78, LQ-7 |
| I1 | Information disclosure | **Teen detail leaks** through a surface the UI forgot (Today card, alert, export, email, push). | Enforced in the API: typed DTO unions by tier, a single `visibility` module, detail tables never queried for a category-tier child, ingestion drops detail, DB trigger; DOM tests on every E1 page and API contract tests per surface. | — | FR-5, FR-37, FR-44, NFR-2, ADR-0006 |
| I2 | Information disclosure | **Crisis or health visit outs a child** (blocked attempt, activity row, alert). | Protected list never blocked/counted/stored/shown; client excludes and resolves via non-filtering path; server drops; trigger; teen blocked attempts are a count only. | LQ-8 may require an aggregate count. | FR-77, FR-44, RK-16 |
| I3 | Information disclosure | Cross-family read. | RLS `FORCE`; non-superuser DB role; 404 on foreign ids; isolation test per endpoint. | — | NFR-6 |
| I4 | Information disclosure | Child data in emails, push payloads, logs, Stripe metadata, CDN caches. | Generic email copy; data-only push; pino redaction + scrubbing test; Stripe metadata `organization_id` only; no API edge caching. | — | FR-39, FR-40, NFR-4, NFR-23, LQ-5 |
| I5 | Information disclosure | DNS lookups reveal browsing to the resolver operator. | CIRA (Canadian, no account identifiers sent), in §7.2 and the PIA; protected domains bypass filtering; self-hosted fallback. | LQ-6. | NFR-4, ADR-0005 |
| I6 | Information disclosure | **Abuse against adults in separation**: an ex-partner who is a parent uses location or activity to track the other parent or a teen. | Location paid and opt-in with a persistent notice on the child device; latest point only (no trail); two-way for teens; every view logged and shown to the child; a removed parent loses access at once; second-parent invite told to children. | Two households unsupported in R1 (FR-86). | FR-11, FR-47, FR-65, FR-67 |
| I7 | Information disclosure | Operator insider browses family data. | Support access grants (time-boxed, audited, shown to the family); platform MFA every sign-in. | — | NFR-8, NFR-9 |
| D1 | Denial of service | Ingestion or long-poll floods. | Per-device rate limits; body limits; long-poll connection cap per device (1); ALB + autoscaling; requests ≤ 10/day/child. | — | FR-34, NFR-13 |
| D2 | Denial of service | Server outage stops enforcement. | Devices enforce cached rules ≥ 7 d offline; queue usage and requests. | — | NFR-14, FR-56 |
| D3 | Denial of service | A child spams requests to annoy parents. | One open request, 10/day, `allow_requests` toggle. | — | FR-28, FR-34 |
| E1 | Elevation of privilege | A child device calls parent endpoints; a parent calls workforce/admin routes. | Separate auth modes per route (every route must declare one, enforced in `app.ts`); family-org guard returns 403 on workforce routes. | — | RK-9 |
| E2 | Elevation of privilege | Child with OS admin rights disables enforcement. | Setup guide to a standard account; qualified summary; alert. | Disclosed, not prevented. | FR-82 |

### 8.3 Data protection

- **Encryption:** TLS 1.2+ at the ALB; RDS, S3 and backups encrypted with the KMS CMK; secrets in Secrets Manager.
- **Minimisation by design:** daily aggregates, not events; registrable domains, never URLs; no titles unless the region flag is on; latest location only; push tokens deleted with the device (NFR-4 v1.2).
- **Privacy by default (NFR-18e):** location off, web push off, titles off unless flagged, email on only for requests and tamper alerts, "who looked" always on.
- **Law 25 / PIPEDA / COPPA artefacts** (PIA, s.17 assessments, incident register, retention policy) are E3 documents; the architecture supplies the processor list (§1) and retention table (§4.4).

## 9. Observability

**Logs:** structured JSON (pino in the API, the existing JSON logger in the worker) to CloudWatch Logs in ca-central-1. Redaction of auth headers and cookies exists; E1 adds redaction of request bodies on all `/v1/device/*` and `/v1/family/*` writes, and a **log-scrubbing test** that runs the seed and asserts no child name, domain, title or note appears in captured logs (NFR-23).

**Metrics** (CloudWatch embedded metric format; no third-party SDK, NFR-5):

| Metric | Source | Trace |
|---|---|---|
| `rules_propagation_seconds` (save → `applied_policy_revision` ack), p50/p95 | API (`policy_receipts` vs `family_rules.updated_at`) | NFR-11, G-2 |
| `request_to_notification_seconds` | API | NFR-11 |
| `answer_to_device_seconds` | API (answer → device fetch) | FR-36 |
| `tamper_alert_latency_seconds`, `tamper_false_alerts_total` | worker | NFR-12, G-3 |
| `ingest_days_total{result}`, `ingest_dropped_total{reason=teen_detail\|protected\|flag_off\|skew}` (counts only) | API | FR-42, NFR-2 |
| `consent_gate_refusals_total` | API | FR-79 |
| `retention_rows_deleted_total{table}`, `retention_last_success_timestamp` | worker | NFR-3 |
| `sync_connections`, `sync_wakeups_total` | API | NFR-11 |
| `privacy_check_violations` (weekly query: teen detail rows, protected rows) | worker | NFR-2, G-5 |
| HTTP RED metrics per route, DB pool saturation | ALB/API/RDS | NFR-10, NFR-13 |

**Traces:** OpenTelemetry in the API and worker exported to AWS X-Ray in ca-central-1 (in-region processor), sampled 5 %, with attribute allow-listing (route, status, ids only).

**SLOs and alerts**

| SLO | Target | Alert (SNS → on-call email) |
|---|---|---|
| API availability (non-5xx on `/v1/*`) | 99.5 % monthly (NFR-13) | Burn rate 2 % in 1 h or 5 % in 6 h (extends existing `alb_5xx_rate`) |
| Parent read latency (Today, day, activity, rules) | p95 ≤ 300 ms (NFR-10) | p95 > 300 ms for 15 min (extends `api_p95_latency`) |
| Rule/answer propagation to online devices | p95 ≤ 60 s (NFR-11) | p95 > 60 s for 30 min |
| Request → parent notification | p95 ≤ 10 s | p95 > 10 s for 15 min |
| Tamper alert latency | p95 ≤ 35 min silence, ≤ 5 min reported (NFR-12) | breach for 1 h |
| Retention job | success every 24 h | no success in 26 h |
| Privacy invariants | 0 violations (G-5) | any violation → page |
| Worker liveness | running | existing `worker_not_running` |

## 10. Scalability and cost

**Load assumptions** (sizing for NFR-10's 10k families; the beta is 25–30):

| Quantity | Beta | 10k families |
|---|---|---|
| Children (2.2/family) · devices (2/child) | ~65 · ~130 | 22k · 44k |
| Heartbeats (60 s, desktop) | 2/s | ~730/s (cheap: one indexed UPDATE; can drop to 120 s if the 5-min reported target allows) |
| Long-poll connections | ~130 | ~44k open (≈ 8–10k per API task → 5–6 tasks) |
| Usage snapshots (5 min desktop, 15 min mobile) | < 1/s | ~120/s × ~20 rows |
| Usage rows retained (30 d) | ~100k | ~60–80 M (weekly partitions) |

**Limits and seams:** the Postgres job queue is fine to ~200 jobs/s (`docs/adr/0002`); notification fan-out and ingestion stay below that. Heartbeat writes and long-poll memory are the first pressure points; the seams are (1) heartbeat cadence as configuration, (2) moving long-poll to a dedicated `sync` ECS service, (3) the queue interface swap to SQS with an outbox, (4) read replica for activity reads.

**Cost drivers (monthly, rough, on-demand, ca-central-1):**

| Item | Beta | ~10k families |
|---|---|---|
| RDS PostgreSQL Multi-AZ (db.m7g.large → r7g.xlarge) | ~US$400 | ~US$1,000 |
| ECS Fargate (web 2, api 2→6, worker 1→2) | ~US$150 | ~US$600 |
| ALB, NAT gateway, CloudFront, data transfer | ~US$120 | ~US$400 |
| CloudWatch logs/metrics, X-Ray | ~US$50 | ~US$300 |
| SES, S3, Secrets Manager, KMS | < US$20 | ~US$60 |
| CIRA Canadian Shield; Web Push; FCM; APNs | free | free (self-hosted resolver fallback: +~US$150) |
| Stripe | 2.9 % + 30¢ per charge, Stripe Tax ~0.5 % | same |
| **Infrastructure total** | **~US$750/month** | **~US$2,400/month (≈ US$0.24/family)** |

Non-infrastructure costs that dominate in R1: code-signing certificates, Apple Developer and D-U-N-S, store fees, counsel.

## 11. Failure modes

| Failure | Detection | Degradation | Recovery | Trace |
|---|---|---|---|---|
| API down / region impaired | ALB 5xx alarm, health checks | Devices enforce cached rules ≥ 7 d and queue usage/requests; PWA shows stale Today read-only | ECS replaces tasks; RDS Multi-AZ failover (~1–2 min); RTO ≤ 4 h from PITR in a worst case | NFR-13, NFR-14 |
| Database failover | RDS event | 1–2 min of 5xx; long-polls reconnect; `LISTEN` re-subscribed on reconnect | Automatic | NFR-13 |
| `NOTIFY` lost (listener reconnecting) | `sync_wakeups_total` gap | Device learns the revision from its next heartbeat (≤ 60 s) | Listener re-reads `policy_revision` on reconnect | FR-29 |
| Worker stalled | `worker_not_running`, job lag | Emails, expiry, retention delayed; in-app notices still written by the API | Restart; jobs are idempotent | NFR-3 |
| Retention job fails | No success in 26 h | Data held longer than policy | Re-run; partition drops are idempotent | NFR-3 |
| Stripe outage or webhook delay | Webhook lag metric | New families wait at "Confirm you're the parent"; existing families unaffected | Webhook retries; signed-form fallback | FR-79 |
| SES throttled or bounced | SES metrics | Email delayed; in-app and push unaffected | Queue retries with backoff | FR-39 |
| CIRA resolver unreachable | Client DoH failures in heartbeat | Extension **fails closed for category checks only on new, uncached domains with a "check later" page**, keeps domain lists, never blocks protected; Android VPN falls back to the configured secondary resolver | Config switches `resolver_endpoint` (self-hosted fallback) | FR-26, LQ-6 |
| Signing key compromise | Out-of-band | Attacker could sign rules for devices | Rotate: new key delivered via a rotation message signed by the old key, dual-pinned (§13) | NFR-7 |
| Clock skew on a device | `clock_offset_ms` in heartbeat | Budget anchored to server time + monotonic counter | `clock_changed` alert | FR-56 |
| Two offline devices overspend | Usage upload on reconnect | Each enforced remaining budget at last sync | Reconciliation line shown to both sides | FR-22, E4 |
| Teen-switch job late | Weekly privacy query | Up to 24 h of detail retained (tolerated by NFR-2) — **ingestion is already category-only from the switch moment**, because the tier is computed at ingestion time | Job re-runs; deletes detail | FR-16, NFR-2 |
| Category map missing an app/domain | `category=other` rate | Shown as "Other" | Curators update the map; version bump | ADR-0011 |
| Bad migration | CI + staging run | — | Forward-fix migration; PITR | NFR-24 |

## 12. Decisions (ADRs)

| ADR | Title | Main trace |
|---|---|---|
| [0001](02-adrs/0001-keep-track-stack.md) | Keep the Track-derived stack: Fastify modular monolith, Postgres with RLS, Next.js | NFR-6, NFR-24, NFR-25, brief constraints |
| [0002](02-adrs/0002-parent-pwa-first.md) | Parent app as a PWA first, native later (iOS parent view in R3) | NFR-21, NFR-14, FR-40, FR-72 |
| [0003](02-adrs/0003-native-child-apps.md) | Native Kotlin and Swift child apps rather than cross-platform | FR-58–FR-73, NFR-19, NFR-20 |
| [0004](02-adrs/0004-verifiable-parental-consent.md) | Verifiable parental consent: Stripe card transaction, signed-form fallback, pluggable methods | FR-79, FR-50, NFR-17, LQ-1 |
| [0005](02-adrs/0005-dns-filtering-resolver.md) | DNS filtering through CIRA Canadian Shield Family, self-hosted fallback | FR-26, FR-60, FR-77, NFR-4, LQ-6 |
| [0006](02-adrs/0006-server-side-visibility-by-age-band.md) | Visibility by age band enforced server-side (ingestion, read, DB) | FR-5, FR-37, FR-44, FR-45, NFR-2 |
| [0007](02-adrs/0007-activity-data-model-and-retention.md) | Activity as daily aggregates per device, split by tier, partitioned for retention | FR-42, FR-43, FR-8, NFR-3, NFR-10 |
| [0008](02-adrs/0008-signed-rules-delivery.md) | Signed rules delivery reusing Ed25519 policy signing, with a long-poll nudge | FR-29, NFR-7, NFR-11 |
| [0009](02-adrs/0009-push-notifications.md) | Push as data-only nudges (Web Push, FCM, APNs); email without child data | FR-39, FR-40, FR-62, NFR-4 |
| [0010](02-adrs/0010-location-paid-entitlement.md) | Location as a paid, configuration-driven entitlement with latest-position-only storage | FR-49, FR-65, FR-74, FR-80 |
| [0011](02-adrs/0011-category-map.md) | A server-owned category map, signed and shipped to clients | FR-31, FR-37, FR-43, FR-44 |
| [0012](02-adrs/0012-protected-resources.md) | Protected resources enforced at client, API and database | FR-77, LQ-8 |

## 13. Evolution

### 13.1 Gaps between today's code and the PRD that E1 closes

| Today (file) | PRD | E1 change |
|---|---|---|
| `childToday` returns `apps` for every child, teens included (`family/service.ts`) | FR-5, FR-31, FR-32 | Replace with `visibility`-shaped `ChildDayDTO`/`ChildCardDTO` unions |
| `childToday` reads Track `app_usage` (session-based) | FR-42 | Read the family tables; family orgs refused on Track ingestion |
| `transparency()` returns translated strings | FR-2, FR-30 (facts parity, R1-22) | Return `TransparencyDTO`/`RuleFactsDTO` facts |
| `putRules` has no revision check; the revision is org-wide | FR-21 | Per-document `version` → 409; org `policy_revision` stays the delivery revision |
| `ONLINE_WINDOW_MS = 5 min` | FR-17 (10 min) | 10 min |
| `approveLinkRequest`: no consent gate, no attestation, no one-family check; `os` lacks `android`/`ios` | FR-18, FR-78, FR-79 | As §5.2 |
| `blocked_domains` accepts a protected domain | FR-77 | 422 `protected_resource` |
| `childCreate` has no language or timezone (child inherits the parent's) | FR-13 | Add both |
| No PWA manifest or service worker in `apps/web` | NFR-14, NFR-21 | Add |
| The Rust agent verifies `/v1/device/policy` but does not fetch `/v1/device/family-rules` yet | FR-29 (marked "built"), FR-21 thin E2E check | Point the existing verifier at the family envelope (same key and format) — a small agent change needed for the E1 check |
| Notification emails carry the notification title (`email/templates.ts`), which can include a child's name | FR-39 | Family kinds use generic email copy (E3; E1 must not add child names to email titles) |

### 13.2 Next, and where the seams are

- **E2 (computer app):** family-rules client, `usage.v1` producer, sync long-poll, heartbeat fields, tamper sweep in the worker, extension DoH category checks. **R1.x:** system-wide DNS filtering on desktop (macOS Network Extension, Windows WFP) replaces the extension-only check; the resolver config and protected list do not change.
- **E3:** VPC methods, Stripe founding plan, misuse queue, teen-switch and aged-out jobs, generic email templates, data-rights exports in the family shape.
- **R2:** Android client on the same contracts; FCM; `entitlements` + `location`; map tiles self-hosted or Canadian no-logging; permission states.
- **R3:** iOS on Family Controls; APNs; native parent mode for DeviceActivityReport (ADR-0002).
- **Signing-key rotation:** today the agent pins one key at enrollment. Add a `key_rotation` message in the heartbeat response signed by the current key, letting devices pin the next key ahead of a switch.
- **Scale seams:** queue interface → SQS + outbox; `sync` as its own service; read replica for activity; heartbeat cadence as configuration.
- **Later product seams:** per-OS-user binding (FR-84) changes `devices` → `device_bindings`; two households (FR-86) needs a `households` layer between org and child — the visibility module is where the second household's view would be shaped; a licensed URL-category database would replace `category_map` behind the `categories` module.
- **Trim Track:** remove `timesheets`, `scheduling`, `corrections`, `webhooks`, `screenshots` and the workforce routes once nothing imports them; the family-org guard holds until then.

## 14. Traceability summary (E1)

| E1 FR | Components | Endpoints | Tables |
|---|---|---|---|
| FR-4 | family, visibility, worker `profile.apply_pending` | `PATCH /v1/family/children/:id`, `POST /v1/device/acknowledgements` | `pending_profile_changes`, `child_acknowledgements` |
| FR-5 | visibility, web | all child-data reads | tier tables + trigger |
| FR-6 | usage, contracts | `POST /v1/device/usage`, all device writes | — (no URL/content columns) |
| FR-13 | family, web AddChild | `POST /v1/family/children` | `users`, `child_profiles` |
| FR-17 | devices, web ConnectDevices | `GET /v1/family`, `GET …/day` | `devices`, `config_flags` |
| FR-21–FR-26, FR-30 | family, facts, protected, web Rules | rules GET/PUT | `family_rules` |
| FR-31 | visibility, web Today | `GET /v1/family/today` | usage tables, `time_requests` |
| FR-32 | visibility, views, web ChildDay | `GET …/day` | usage tables, `view_log` |
| FR-34, FR-35, FR-36 | requests, sync, worker expiry | device and parent request endpoints | `time_requests`, `daily_bonuses` |
| FR-37 | alerts, categories | `GET /v1/family/alerts`, `GET /v1/device/alerts` | `family_alerts`, `category_map` |
| FR-42, FR-48 | usage, visibility, protected, categories, seed | `POST /v1/device/usage` | usage tables |
| FR-43, FR-44, FR-45, FR-47 | visibility, views, web Activity/TeenActivity | `GET …/activity`, device mirrors, `…/views` | usage tables, `view_log` |
| FR-77 | protected | rules PUT, usage, family-rules | `protected_resources` |
| FR-78 | devices | link approve | `device_attestations` |
| FR-79 | consent | link approve, all `/v1/device/*` | `consent_records` |

## 15. PRD v1.2 findings raised by the architecture (for the product owner)

| # | Finding | Architecture position |
|---|---|---|
| A-1 | **Site categories have no source.** FR-43 shows a category per site and FR-44 needs teen category totals, but A-3 excludes a URL-category database and the DNS resolver returns only block/allow. | Curated `category_map`, signed and shipped to clients (ADR-0011); unknown → Other. |
| A-2 | **Teen browsers send no domains (FR-55), yet teens need browsing split by category.** | Categorisation happens on the device from the signed map; the server never receives teen domains. |
| A-3 | **FR-57 heartbeat "≤ 5 min" cannot meet "reported removal → alert ≤ 5 min" (G-3, NFR-12)** once processing is added. | Desktop heartbeat every 60 s (as the code does today); FR-17's 10-min online window kept. |
| A-4 | **FR-29 is marked "built", but the Rust agent does not fetch `/v1/device/family-rules` yet**; only the server side exists. The FR-21 thin end-to-end check needs a small agent change. | Point the existing verifier at the family envelope (ADR-0008). |
| A-5 | **NFR-1 says "the database has no column able to hold content or a URL"**, but the retained Track schema has `screenshots`, `webhook_endpoints.url`, `activity_buckets.keyboard_count` and others. | Read NFR-1 as "no family table"; family orgs are refused on Track ingestion and workforce routes (guard test). Full removal follows the Track trim. |
| A-6 | **FR-65 two-way teen location needs the parent's position, but the parent app is a PWA** (no background location). | Parent position is a foreground snapshot when the parent opens Places with sharing on; disclosed (ADR-0002). |
| A-7 | **FR-78 "enrolling an already-enrolled device"** needs a stable device identity that today's link flow lacks. | Salted install fingerprint sent at link time; compared only among active devices. |
| A-8 | **FR-77 "clients resolve protected resources through a non-filtering resolver"** still sends those lookups to CIRA (or the OS resolver). | Accepted: the processor sees a lookup with no Openkin identifiers; Openkin stores nothing. Recorded for the PIA (LQ-6, LQ-8). |
| A-9 | **CIRA's terms for programmatic DoH lookups from a browser extension are unverified.** | Endpoint is configuration; self-hosted fallback sized (ADR-0005). |
