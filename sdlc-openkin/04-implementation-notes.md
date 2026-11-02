# 04 — Implementation notes (Phase 4)

**Batch 1a** (implementer 1): OK-101a, OK-101b, OK-102, OK-103, OK-104, OK-105a, OK-106, OK-105b, OK-107, OK-159.
Branch `sdlc/parent-web`. Strict TDD: for each story the tests below were written first and run red,
then the minimal code made them green, then refactor.

**How tests run here.** Docker/Testcontainers is not used: the repo's integration tests use a real local
PostgreSQL 16 (`TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_test`), no DB mocks; each test
file drops and re-migrates the schema. CI should run the same suite against a Postgres service container.

**Baseline before Batch 1a:** API 155 tests (26 files), contracts 50, web 33; typecheck and lint green.

---

## OK-101a — Fail-closed tenant scope, DB roles, isolation harness, fixture factory

**Tests added (written first)**
- `apps/api/test/tenancy.test.ts`
  - AC1 "outside any scope, and in NO_SCOPE, every family table returns 0 rows" (every table with `organization_id`, plus `organizations`; also checked raw as `rd_app` with no setting).
  - AC1 "a request with no user or device auth runs in NO_SCOPE and sees no family rows".
  - AC2 "'*' matches 0 rows for rd_app and rd_platform, and every row for rd_system" (raw connections per role).
  - AC2 "code can't enter '*' with withScope; withSystemScope sees all rows and is counted by reason" (`system_scope_entries_total{reason}`).
  - AC2 "an API pool without the rd_system connection refuses the system scope".
  - AC4 "a pooled connection that served one family's scope carries nothing to the next unit of work" (pool of 1).
  - AC4 "after Ana's request, an unauthenticated request on the same connection sees 0 family rows".
  - AC5 "a scope violation answers with the error envelope only: no stack, no row content".
  - AC6 "makeFamily gives parents who can sign in…", "enrollDevice makes an active device credential and a key pair…", "both refuse to run when NODE_ENV=production".
- `apps/api/test/isolation.test.ts` (AC3) — generated from Fastify's route table (`routeTable(app)`, captured by an `onRoute` hook): every user-authenticated family route that takes an id is called by Ana with family B's ids and must answer 404 `not_found`; a route whose parameter has no other-family id fails the file.
- `apps/api/test/fixtures/index.ts` — `makeFamily(deps, {name, parents, children, consent})`, `enrollDevice(deps, child, testKeySet)`.

**Red → green.** Red: 13 tests (2 files) failing — `src/lib/metrics`, `withSystemScope`, `routeTable`, the role URLs did not exist. After the core change the existing suite went from 155 passing to **49 failing** (every public, platform and worker path relied on `'*'`); each was converted (below). Green: **168 passed (28 files)**.

**Decisions**
- `db/tenant-scope.ts`: `NO_SCOPE = 'none'` is the default for requests (`app.ts` onRequest) and for `currentScope()` with no store. `withScope('*')` throws; only `withSystemScope(reason, fn)` enters `'*'`, counting `system_scope_entries_total{reason}` (new in-process counter registry `lib/metrics.ts`).
- Migration **031** redefines `rd_org_visible`: `'*'` is true only when `current_user = 'rd_system'`. It creates the three roles where missing and owns the grants (CRUD to the three roles; later migrations narrow them). `db-role.mjs` now creates `rd_app`, `rd_platform`, `rd_system`, makes the owner a member of `rd_system`, no longer grants table privileges, and still refuses SUPERUSER/BYPASSRLS/ownership.
- `db/pool.ts`: one `Pool` over two pg pools — `app` (`rd_app` in the API) and an optional `system` (`rd_system`) used only when the scope is `'*'`. **Every unit of work runs in a transaction whose first statement is `set_config('rd.org_id', …, true)`**, so the scope ends with the transaction (AC4; RDS Proxy can multiplex). `enterScope(tx, org)` narrows an open transaction for a public path that has just proven its organization (a verified secret, or a new org's own id); it cannot move from one org to another.
- Pre-auth lookups (migration **032**) are `SECURITY DEFINER` functions owned by `rd_system`, `SET search_path = pg_catalog, public` and `SET rd.org_id = '*'` for their own body only: `rd_auth_session`, `rd_auth_device`, `rd_login_lookup`, `rd_email_exists` (replaces `existsAnywhere`), `rd_link_request`, `rd_stripe_org`, `rd_uninstall_nonce` (on new column `devices.uninstall_nonce_hash`), plus two **OK-155-category public-write verifiers needed now**: `rd_enrollment_code` (enroll) and `rd_auth_token` (invite, password reset, email change links). Login, enroll, signup, Stripe webhook, emailed links and the link-token poll now: definer lookup → `enterScope(tx, org)` → writes in that org.
- `createOrganization` generates the org id and enters its scope first; slug uniqueness is answered by the unique index (SAVEPOINT) since no scope can read other orgs.
- Platform: `withGrantScope(deps, operator, orgId, fn)` (in `platform/support.ts`) narrows to the org and refuses (403 `support_grant_required`) without an approved, unexpired grant; the support-section read uses it.
- Worker: job queue operations (`claim`, `complete`, `fail`, `requeueStale`, scheduling) run in `withSystemScope('jobs.queue' | 'jobs.schedule')`; tenant jobs run in `withScope(org)`; org-less jobs run in `withSystemScope(job.kind)` (OK-101b refuses unregistered kinds). `runRetention` enters its own system scope.
- `config.systemDatabaseUrl` (`SYSTEM_DATABASE_URL`, defaults to `DATABASE_URL` outside production). The worker's pool is `rd_system` for both halves.
- Link requests: viewing, approving or denying a request **another organization already approved** now answers 404 (was 200 / 410: a cross-family read of the device name). The nonce rule for pending requests stays OK-109a.

**Deviations (with reason)**
- **The API process holds an `rd_system` connection**, reachable only through `withSystemScope` with a registered reason (OK-101b makes the registry and the lint). ADR-0014 says the API connects as `rd_app`/`rd_platform`; Track's operator console (`legacy.platform_console`: tenant list, tenant detail, grant list, grant request/end, subscription patch) and the MDM deployment-key lookup (`legacy.deployment_key`) still read across tenants and have no story in Batch 1. Each legacy reason names its retiring story (E3/E4, OK-404 Track trim). The DB rule is intact: `'*'` matches rows only for `rd_system`; `rd_app`/`rd_platform` asking for `'*'` get 0 rows (tested).
- `rd_enrollment_code` and `rd_auth_token` are OK-155 public-write verifiers added early (Batch 2 story), because enroll and the emailed links must keep working under fail-closed tenancy. OK-155 still owns its isolation tests and the public-route enumeration.
- Migration numbers differ from the stories' indicative ones (031 tenancy, 032 lookups; later stories take the next free numbers).
- Fixture children are created with `tracking_enabled = true` until OK-102 (which flips children to `false` and lets them connect without it).
- `makeFamily({consent})` inserts into `consent_records`, which OK-108 creates; until then the option throws.
- Production wiring left for ops (not testable here): the worker task's `DATABASE_URL` must be the `rd_system` role and the API needs `SYSTEM_DATABASE_URL`; Terraform secrets are not changed in this batch.

**Existing tests changed (deliberately; no safety assertion weakened)**
- `test/helpers.ts`: creates the three roles; grants now come from migration 031 (no blanket grant after migrate); `env.sys` runs setup/assert queries in `withSystemScope('test.fixture')`; the API pool is `{app: rd_app, system: rd_system}`; `makeOrg` creates the org in a system-scoped transaction.
- `commerce`, `engine`, `family`, `ingestion`, `insights-webhooks`, `platform`, `policy-billing-workflows`, `screenshot-blur`, `screenshots-authz`: test-side setup/assertion queries `env.deps.pool.query(...)` → `env.sys.query(...)` (they ran in `'*'` before and would now see nothing). In `screenshots-authz` this keeps the audit append-only assertions meaningful (in NO_SCOPE the UPDATE/DELETE would touch 0 rows and not reach the trigger).
- `engine`, `lifecycle`, `person-data`, `work`: `withScope(SYSTEM_SCOPE, …)` → `withSystemScope('test.fixture', …)`.
- `policy-billing-workflows` "blocks admin routes until TOTP…": `createOrganization` runs in a system-scoped transaction.

---

## OK-101b — Definer allow-list and the system-jobs registry

**Tests added (written first)** — `apps/api/test/definers-system-jobs.test.ts`
- AC1 "the SECURITY DEFINER functions in pg_proc are exactly the allow-list".
- AC2 "every definer function is owned by rd_system and pins search_path".
- "rd_audit_purge deletes only audit rows older than a year; every other path stays append-only" (an `rd_app` connection that sets `rd.allow_audit_purge` itself is still refused).
- AC3 "an org-less job that is not a registered system job fails, logged, and touches no rows" (`unregistered_system_job_total{kind}`); "the registry names its jobs, each with an owner".
- AC4 "a registry job selects org ids in the system scope and processes each family in its own scope" (inside each family's turn: sees only its users, a write to the other family is refused by RLS); "billing.lifecycle across two families writes each family only its own events".
- "withSystemScope refuses a reason that is not registered, and the test reason in production".
- AC5 lint: "passes on the source tree"; "fails a call with an unregistered reason, a call from a file the reason does not allow, and a computed reason".

**Red → green.** Red: 10 tests failing (file could not import `db/definer-allowlist`, `jobs/system-jobs`). Then 1 regression (organization purge: FK cascades run as the table owner, so the audit trigger now accepts `session_user = rd_system` too). Green: **178 passed (29 files)**.

**Decisions**
- `src/db/definer-allowlist.ts`: the 7 lookups + `rd_audit_purge` + the two OK-155 verifiers (`rd_enrollment_code`, `rd_auth_token`). Committed, reviewed when it changes.
- `src/db/system-scope-registry.ts`: every system-scope reason with its owner and the source files allowed to name it; `withSystemScope` refuses any other reason and refuses `test.fixture` in production. `SYSTEM_JOBS` (in `src/jobs/system-jobs.ts`) is the subset marked `job`: `retention.run`, `billing.lifecycle`, `seats.snapshot`, `time_off.accrue`, `rules.run`, `organizations.purge`, `audit.purge`. The architecture's future E1 jobs (`requests.expire`, `profile.apply_pending`, `tamper.sweep`, `family.teen_switch`, `family.aged_out`, `erasure.replay`) are added by their stories.
- `forEachOrganization(pool, reason, sql, args, fn)`: ids in the system scope, then `withScope(org)` per family. `runBillingLifecycle` uses it.
- `handleJob`: an org-less job whose kind is not in `SYSTEM_JOBS` throws (`… is not a registered system job`), is logged and counted, and touches nothing; the queue retries then parks it as failed.
- Migration **033**: `rd_audit_purge()` (definer, owned by `rd_system`, deletes audit rows older than 1 year and records its own row); new system job `audit.purge`, daily. The append-only trigger honours the purge flag only for `rd_system`.
- **AC5 "lint rule"** is a static-analysis test in the API's vitest suite (`lintSystemScopeUse`), because the API package has no ESLint setup; it scans `src/` and fails CI the same way. Computed reasons are allowed only in `db/tenant-scope.ts`, `jobs/runner.ts` (checked against `SYSTEM_JOBS` at run time) and `jobs/system-jobs.ts`.

**Deviations:** `rd_link_request` reads `device_link_requests`, which still has no RLS (its RLS and nonce rule are OK-109a). `organizations.purge` and `retention.run` still work across families inside the system scope rather than per family; their per-family rewrite belongs to E3 account closure and OK-148 (retention for family tables).

**Existing tests changed:** none.
