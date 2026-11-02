# ADR-0001: Keep the Track-derived stack (Fastify modular monolith, Postgres with RLS, Next.js) for the backend and parent PWA

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, product owner

## Context
Openkin was seeded from RoundDigital Track (`docs/origin.md`). The codebase already has a Fastify 5 API with a worker (`docs/adr/0001`), a Postgres job queue (`docs/adr/0002`), row-level security on every tenant table (`rd_org_visible`, migration 003), signed policy delivery, device linking, retention, erasure, audit, notifications, EN/FR, a Next.js 16 web app, and AWS Terraform for ca-central-1. Phase 1 of the family product (children, rules, resolver, today, signed family rules, computer connect) is built on it. The brief makes reuse a constraint. E1 must ship the seven parent screens and the API behind them with the repo's quality bar (NFR-24).

## Decision drivers
- Tenant isolation by construction (NFR-6) and a single source of truth for retention and erasure (NFR-3, FR-14).
- Shared zod contracts across API, web and clients (NFR-25).
- Canadian residency on AWS ca-central-1 (NFR-4).
- Time to the founding-family beta (G-6) with a small team.
- Residual workforce code must not leak into families (RK-9, RK-12).

## Options considered
1. **Keep the stack** (Fastify + `pg` + plain SQL migrations + RLS; Next.js 16; Postgres queue). Pros: phase 1 exists and is tested; RLS and audit already enforced in every request; one deployable; Terraform ready. Cons: carries Track modules that must be guarded and trimmed; conventions are home-grown.
2. **New backend (e.g. NestJS or a BaaS such as Supabase/Firebase).** Pros: framework conventions, hosted auth. Cons: rewrites working code; BaaS options either lack ca-central-1 residency guarantees or move RLS semantics; loses the existing device, signing and retention modules.
3. **Split services (ingestion, rules, notifications as microservices).** Pros: independent scaling. Cons: distributed transactions for ingestion + jobs (the problem `docs/adr/0002` avoids); operational cost far above beta load.

## Decision
Option 1. New family capabilities are new modules in `apps/api/src/modules` (visibility, facts, protected, categories, usage, requests, alerts, views, consent, sync, entitlements, location, misuse), with migrations 031+ that enable `FORCE ROW LEVEL SECURITY` on every family table. ~~A family-org guard returns 403 `not_business` on every workforce route~~ (superseded in v1.1: routes declare an audience and family orgs reach an allow-list only, ADR-0014).

## Consequences
- Positive: E1 is a rework plus new modules, not a rewrite; RLS, audit, retention, signing and EN/FR come for free.
- Negative: two data models coexist (Track `app_usage` vs family aggregates) until Track modules are removed; the guard must be tested per route.
- Follow-ups: guard test (RK-9); trim plan in architecture §13.2; long-poll may later become its own ECS service (architecture §10).

## Links
NFR-6, NFR-24, NFR-25, NFR-4, RK-9, RK-12; `docs/adr/0001`, `0002`, `0003`; architecture §3, §7.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Guard → allow-list (REC-1, R2-11, R1-8):** the deny-list guard is replaced by route audiences (ADR-0014). Every Track device and workforce route is `audience: 'business'`, so a family credential gets 403 `not_available`, including `/v1/sessions*`, `/v1/screenshots/*` and `/v1/device/policy`. The policy resolver also forces screenshots, domains and window titles off for `kind = 'family'` whatever the plan.
- **Inherited scope fails closed (R2-1):** the inherited `'*'` default is replaced by `NO_SCOPE` (ADR-0014).
- **Track capture surface (R1-15):** children are created with `tracking_enabled = false` (CHECK, ADR-0013); Track capture columns and tables (`keyboard_count`, `mouse_count`, `screenshots`, `app_usage`, `work_sessions`, `ingest_events`, `webhook_endpoints.url`) are dropped by the beta gate in an expand/contract migration. Option 1 now explicitly includes "remove the Track capture surface", which signup being family-only allows.
- **Identity (REC-2):** reuse of `users` for children is accepted for R1 with the target model in ADR-0013.
- **Deployables (counsel §2):** the monolith stays; splitting the device traffic class into its own ECS service (same codebase) is the recorded seam with triggers (architecture §13.4), not microservices.
