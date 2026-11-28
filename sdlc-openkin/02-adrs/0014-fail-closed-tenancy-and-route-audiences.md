# ADR-0014: Fail-closed tenant scope and route audiences

- **Status:** accepted (v1.1)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, privacy officer
- **Source:** Review 2 R2-1 (Critical), R2-5, R2-11; counsel REC-1; Review 1 R1-8, R1-15

## Context
The inherited engine fails open in two ways:
- **Scope.** Every request starts in `SYSTEM_SCOPE = '*'` (`app.ts:58–60`), `currentScope()` returns `'*'` with no store (`db/tenant-scope.ts`), the job runner uses `job.organization_id ?? SYSTEM_SCOPE` (`jobs/runner.ts:21`), and `rd_org_visible('*')` is true (migration 003). Only `user` and `device` auth narrow it, so public routes, `/platform` routes and every cross-family job see all families' child data at the database layer. One missing `WHERE organization_id` leaks across families.
- **Routes.** Family orgs are kept off workforce routes by a deny-list ("403 `not_business`"). A forgotten or new route is reachable. Several Track device routes (sessions, screenshots, policy) are reachable today with a family device credential.

## Decision drivers
- NFR-6: a cross-family read is impossible by default, not by care.
- The few legitimate cross-tenant reads must be named, minimal and testable.
- Operator access to family data only under an audited grant (FR-51, I7).

## Options considered
1. **Keep `'*'` as default; add tests.** Cons: tests cannot cover a path no one wrote a test for.
2. **Fail closed in code only (`NO_SCOPE` default).** Pros: small. Cons: any code that calls `withScope('*')` still sees everything.
3. **Fail closed in code and in the database: `'*'` honoured only for one DB role; named definer functions for pre-auth lookups; route audiences as an allow-list.**

## Decision
Option 3.
- `tenant-scope.ts`: `NO_SCOPE = 'none'` is the default for requests (`app.ts` onRequest) and for `currentScope()` with no store; `rd_org_visible('none')` is false. `withSystemScope(reason, fn)` replaces raw `withScope('*')`; it logs the reason, job and row counts and increments `system_scope_entries_total{reason}`; lint restricts it to the worker's `SYSTEM_JOBS` registry.
- Migration 031 redefines `rd_org_visible` so `'*'` is true only when `current_user = 'rd_system'` (the worker's role). The API connects as `rd_app` and, for `/platform`, as `rd_platform`; for them `'*'` matches nothing.
- Public routes never get a tenant scope. Pre-auth lookups use six `SECURITY DEFINER` functions returning minimal columns: `rd_auth_device`, `rd_auth_session`, `rd_login_lookup`, `rd_email_exists` (replaces `existsAnywhere`), `rd_link_request`, `rd_stripe_org` (plus the uninstall-nonce lookup). CI asserts the set of definer functions equals the allow-list.
- Cross-family jobs select org ids in `withSystemScope`, then process each family in `withScope(org)`. `handleJob` refuses an org-less job that is not in the registry.
- Platform routes run in `NO_SCOPE`; family data only via `withGrantScope(grant, fn)` (active support grant → scope to that org → `data_access_log` row).
- The scope is set transaction-locally (`set_config(..., true)`), so pooled connections never carry it and RDS Proxy can multiplex.
- Every route declares `config.audience` ∈ `family | business | shared | platform | public`; the server refuses to start if one is missing, and a family org reaching a non-`family`/`shared` route gets 403 `not_available`. CI enumerates every route × auth mode × org kind.
- `rd_app` has SELECT only on global tables (`category_map`, `protected_resources`, `config_flags`, `jurisdiction_rules`, `plan_entitlements`) and no grant on `misuse_reports`, `incident_register`, `erasure_ledger`, `account_bans`; `rd_platform` writes them with two-person approval in the application.

## Public writes (amendment, OK-155, recheck RC-1)
- A `public` route writes tenant rows **only** after an allow-listed `SECURITY DEFINER` function has verified a secret (enrolment code hash, poll secret of an approved link request, uninstall-nonce hash, Stripe signature then `rd_stripe_org`, emailed-token hash, signup token hash) and returned exactly one `organization_id`. The route then calls `enterScope(tx, thatOrg)` and writes in that scope, in the same transaction. `enterScope` refuses to move from one organization to another.
- The one public write that has no organization yet, signup, uses the named definer **write** function `rd_signup_create_org`: it consumes the request and returns a new organization id, and everything after it runs in that new scope.
- A route that writes only a pre-authentication table that belongs to no organization yet (`signup_requests`, `device_link_requests` through its definer functions) is `pre_auth`.
- Every public route is listed in `apps/api/src/db/public-routes.ts` as `none`, `pre_auth`, `tenant` (with its verifiers) or `legacy` (a registered system-scope reason with an owner story). CI fails when a registered public route is missing, when a tenant writer's verifier is not on the allow-list, or when a writer has no two-family test titled `public-write: <route>` (`test/public-writes.test.ts`, which asserts the other family's rows are byte-for-byte unchanged).
- A public write that skips the verified scope is refused by FORCE RLS `WITH CHECK` and answers 500 with no row content (tested).

## Consequences
- Positive: a forgotten filter returns zero rows, not another family's; operator and worker access is explicit and audited; new workforce routes are unreachable for families.
- Negative: every pre-auth lookup must be a definer function (small, reviewed set); three DB roles to manage in `db-role.mjs`; jobs written as "select ids, then per-family".
- Follow-ups: a test runs each E1 job against two seeded families and asserts no cross-family writes; the CI test calling every public/platform route asserts it reads 0 family rows outside the definer functions.

## Links
NFR-6, NFR-1, FR-6, FR-51, RK-9; ADR-0001, ADR-0013, ADR-0015; architecture §5.1, §8.1.
