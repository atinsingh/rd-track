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

---

## OK-102 — Route audiences allow-list, Track residue guard and auth controls

**Tests added (written first)** — `apps/api/test/audiences.test.ts`, snapshot `apps/api/test/snapshots/route-audiences.json`
- AC1 "a route registered without an audience stops the API from starting, naming the route"; "every registered route declares one of the five audiences".
- AC2 "route × auth mode × org kind — the committed status table": every `user`/`device` route is called with a family and a business credential (writes without the CSRF header, so an allowed route stops at CSRF and no handler runs); asserts family → `not_available` unless `family`/`shared`, business → `not_family` on `family` routes; the table is a committed file snapshot (`toMatchFileSnapshot`), reviewed when it changes.
- AC3 "a family device on any Track device route gets 403 not_available and nothing is stored" (event-batches, sessions + pause/resume/stop, screenshots upload-intents/complete, device policy/projects/work-limits/schedule-today/update; 0 rows in `ingest_events`, `work_sessions`, `screenshots`).
- AC4 "for a family org the resolver never turns on screenshots, domains or window titles, whatever the plan or input" (Pro plan + an org policy turning all three on).
- AC5 "a new child is created with tracking off"; "a child with tracking off can still have a computer connected for them".
- AC6 "the 403 carries not_available and a catalogue key, in the caller's language" (EN/FR by `Accept-Language`, and by the parent's own locale).
- AC7 "the 11th sign-in attempt from one IP within a minute is refused with 429 rate_limited"; "a parent's session cookie is HttpOnly, Secure, SameSite=Lax, and rotated at sign-in"; "a write without x-rd-csrf: 1 is refused with 403".

**Red → green.** Red: 8 failing, 3 passing (the rate limit, the CSRF refusal and connecting a child already held — kept as characterization tests). AC4 was re-checked red for the right reason by removing the guard. After the change 11 existing assertions failed (below). Green: **189 passed (30 files)**.

**Decisions**
- `http.ts`: `Audience = family | business | shared | platform | public`, `config.audience`. Route modules declare their audience with `defaultAudience(app, …)` for the plugin plus per-route `config.audience` overrides; the root `onRoute` keeps each route's options by reference and an `onReady` hook refuses to start if any route has none (message names method and URL).
- The gate runs in the auth hook right after authentication and **before** CSRF and MFA: family org on a non-`family`/`shared` route → 403 `not_available` (message from the server catalogue `error.not_available`, EN/FR, `details.message_key`); business org on a `family` route → 403 `not_family`. The auth lookups return `org_kind` and the caller's locale (migration **034** replaces `rd_auth_session`/`rd_auth_device`, same allow-listed names).
- Shared (family-reachable) routes: `/v1/auth/*` (signed-in parts), `/v1/me` (+ password, email, security, sign-out-others, notifications, notification preferences, data exports, erasure request), `/v1/admin/organization` (+ close/cancel), `/v1/admin/data-exports`, `/v1/admin/support-grants*`, `/v1/billing/subscription`, `/v1/agent/downloads`, `/v1/devices/link-requests/:id*`, `/v1/device/heartbeat` — i.e. what the family web pages and the Rust agent call today. Everything else in Track modules is `business`.
- `policy.resolveFor` applies `familyGuard` for `organizations.kind = 'family'`.
- `createChild` inserts `tracking_enabled = false`; connecting a device and enrolling no longer require tracking for `org_role = 'child'` (no Track seat).
- Session cookie `SameSite=Lax` (was `Strict`), as the story specifies, so emailed links land signed in; CSRF stays enforced by the `x-rd-csrf` header. Sign-in revokes the session cookie the browser presented (rotation).
- `POST /v1/me/notifications/:id/read` answers 404 for a notification that is not the reader's (it was a silent 200); found by the generated isolation test once shared routes joined it.
- `test/isolation.test.ts` now selects routes by declared audience (`family` or `shared`) instead of URL prefixes, and covers support grants and notifications too.

**Deviations:** AC3's `/v1/screenshots/:id/view-url` is a `user` route, so a device credential gets 401 there (refused before the gate); it is left out of the device list. MFA and password reset stay E3 (OK-322).

**Existing tests changed (deliberately; each assertion is stronger, none weaker)**
- `family.test.ts` "keeps families on the Family plan": `/v1/billing/plan` → `not_available` (was `not_business`).
- `family.test.ts` "adds, lists and edits children…": the parent can no longer list `/v1/admin/users` (asserts 403 `not_available`); audit assertions read `audit_logs` through `env.sys` (helper `auditOf`) because `/v1/audit-events` is a business route — same metadata assertions. Same for "starts from the defaults…", "connects a computer…", "removes a child for good…".
- `family.test.ts` "gives the child's computer its rules…": the child's device on `/v1/device/policy` → 403 `not_available` (was: policy fetched and checked for screenshots off; the resolver guard is now tested directly); a business device on `/v1/device/family-rules` → 403 `not_family` at the gate (was 404 from the handler).
- `tenancy.test.ts` (OK-101a): its probe routes declare `audience: 'public'`.

---

## OK-103 — Family-table migration lint

**Tests added (written first)** — `apps/api/test/migration-lint.test.ts`
- "passes on the migrated schema".
- AC1/AC4 "fails a table with a child_id and no tenant isolation, naming the table and each missing item".
- AC1 "passes the same table once it has every item, and checks the device FK where there is a device_id".
- AC1 "a policy that is not rd_org_visible(organization_id) does not count".
- AC1 "a keep-list table needs FORCE RLS and organization_id, and must have no FK to child_profiles or devices and no cascade" (`KEEP_LIST` ships empty; the rule is tested with an injected keep-list).
- AC2 "global tables pass the lint, and rd_app reads only the six it may read" (a stray `GRANT SELECT ON data_access_log TO rd_app` fails the lint).
- AC2 "data_access_log is readable only by rd_platform and rd_system, and erasing a child never cascades into it".
- "the pre-E1 Track exemptions are frozen: the list may only shrink".
- AC3 "a row pairing family A's organization with family B's child is refused by the foreign key" (on `family_rules`).

**Red → green.** Red: 8 tests failing (module `db/family-table-lint` missing); the first lint run over the real schema listed 12 tables. Green: **198 passed (31 files)** after two deliberate test updates (below).

**Decisions**
- `src/db/family-table-lint.ts` reads `information_schema`, `pg_class`, `pg_policies`, `pg_constraint` and grants. A table is checked when it has `child_id`, `child_user_id` (the existing `family_rules` column; stricter than the story), `device_id` or `organization_id`. Messages are `table: missing item`.
- `GLOBAL_TABLES` (the 13 of the story/RC-11) are checked for grants only: the first six `rd_app` SELECT only, the rest no `rd_app` privilege at all — checked for every one that exists (today only `data_access_log`; OK-104 and OK-106 add `jurisdiction_rules` and `protected_resources`).
- Migration **035**: `UNIQUE (organization_id, user_id)` on `child_profiles` and `UNIQUE (organization_id, id)` on `devices` (targets of composite FKs); composite FKs on `family_rules` (→ `child_profiles`, cascade) and `policy_receipts` (→ `devices`); new global table `data_access_log` (no RLS; `rd_app` no grant; `rd_platform` SELECT/INSERT, `rd_system` SELECT/INSERT/DELETE; `child_id` without FK).
- `LEGACY_TABLES`: ten pre-E1 Track tables exempt from named checks only, each with the story that removes the exemption (`device_link_requests` → OK-109a, `signup_requests` → OK-155, capture tables → OK-404 Track trim; `audit_logs`/`jobs` keep org-less system rows). A test freezes the list so it can only shrink.

**Deviations:** the lint runs as a vitest test against the migrated schema (the API has no separate lint runner); it is required in CI by being in the suite. `data_access_log`'s writer comes with OK-139.

**Existing tests changed (deliberately)**
- `engine.test.ts` "every table with an organization_id forces row-level security": `data_access_log` added to the named exceptions — it is a global table `rd_app` cannot access at all (stronger than RLS; the lint asserts its grants).
- `tenancy.test.ts` (OK-101a AC1): global tables are excluded from "every family table" (they hold no family rows; `rd_app` gets "permission denied" on `data_access_log`).

---

## OK-104 — Family schema baseline: ISO jurisdictions, tier boundary, child CHECKs

**Tests added (written first)**
- `packages/contracts/test/jurisdiction.test.ts`: "accepts ISO 3166-1 and 3166-2 codes, upper case only"; "maps the legacy region field to and from jurisdictions"; `localDateOf` "turns the month at local midnight, not UTC midnight", "turns December into January at local midnight", "holds across a daylight-saving month" (March and November in Toronto).
- `apps/api/test/family-schema.test.ts`:
  - AC1 "jurisdiction_rules is seeded with teen ages and fallback chains"; "child_profiles.jurisdiction has the ISO format CHECK and a foreign key to jurisdiction_rules".
  - AC6 "a jurisdiction like ca-qc is rejected by the format CHECK, and QC (not a listed code) by the foreign key".
  - AC2 "an unlisted country falls back to the ZZ defaults; FR goes FR → EU → ZZ; CA-QC overrides CA" (pure resolver; also an unlisted subdivision → its country).
  - AC3 "born 2014-05, Québec → 2028-05-01; elsewhere in Canada → 2027-05-01"; "month boundaries — December → January, and a daylight-saving month"; "it follows an edit of the birth month or the jurisdiction"; "ChildDTO.teen turns at local midnight of the boundary, from the stored date" (23:59 / 00:00 Toronto).
  - AC4 "a child can never hold a password or be Track-tracked (database CHECK)"; "the migration turns tracking off (and drops any password) for children that existed before it" (builds a scratch database at the pre-036 schema with `migrate(…, {before: '036'})`, inserts an old tracked child with a password, then migrates).
  - AC5 "children have their own locale and timezone, and a family's data region is ca by default".

**Red → green.** Red: contracts 5 failing (helpers missing); API file failed to import (11 tests). Green: contracts **55**, API **209 passed (32 files)** after one deliberate test update.

**Decisions**
- Migration **036**: global `jurisdiction_rules` (`code`, `parent_code`, `teen_age`, `vpc_methods`, `youtube_titles`, `teen_ack_blocking`; NULL inherits; `ZZ` must define everything), seeded `ZZ, EU, CA, CA-QC, US, GB, FR, DE`; `rd_app` SELECT only (the OK-103 lint now checks it). `child_profiles.region` → `jurisdiction` (format CHECK + FK), `OTHER` → `ZZ`.
- **`category_tier_from` is maintained by a database trigger** on insert and on any edit of `birth_year`, `birth_month` or `jurisdiction` (`make_date(birth_year + jurisdiction_teen_age(jurisdiction), birth_month, 1)`), so every write path (API, seed, fixtures, later `profile.apply_pending`) keeps the one boundary in step. OK-142a's pending downgrade must hold the old value through that path.
- `ChildDTO.teen` now reads `category_tier_from` compared with `localDateOf(now, child's timezone)` (contracts helper); `ChildDTO` gains `jurisdiction` and `category_tier_from` (additive). The API's `region` field stays for v1 clients and maps to/from `jurisdiction` until OK-140 adds `jurisdiction` to `childCreate`.
- Users CHECK `users_child_no_login_no_tracking`; the migration clears tracking and any password for existing children (as `rd_system`, see migrations README). `organizations.data_region` default `ca`.
- `migrate()` gained `opts.before` for migration tests.
- `src/modules/family/jurisdiction.ts`: `resolveJurisdiction(rows, code)` (pure) and `jurisdictionRules(q, code)`.

**Deviations:** AC6 says `QC` is rejected "by the CHECK": the story's own regex (`^[A-Z]{2}(-…)?$`) accepts `QC`, so it is rejected by the FK to `jurisdiction_rules` instead (tested); `ca-qc` is rejected by the CHECK. Children's locale/timezone already existed on `users`; `createChild` still copies the parent's until OK-140 takes `language` and `timezone`. The expand/contract CI job (previous image against the new schema) is not built here: `child_profiles.region` is dropped in the same migration, which is safe only because there are no real families yet (as the story notes).

**Existing tests changed (deliberately)**
- `family.test.ts` "never lets a child sign in…": setting a child's password is now refused by the database (asserted), instead of being set and then refused at sign-in; the sign-in refusal is still asserted.
- `test/fixtures/index.ts`: children are inserted with `jurisdiction`; fixture locales use the app's locale codes.

---

## OK-105a — Visibility module: `tierAt`, typed DTO unions, shared builders

**Tests added (written first)**
- `apps/api/test/visibility.test.ts`
  - AC1 "is category from the first local day of the teen month, detail before it — Sam, Maya and Leo at T−1, T, T+1"; "compares in the child's timezone: the switch is at local midnight"; "a pending downgrade keeps a teen in the category tier until it applies (stubbed pending row)".
  - AC3 "for Sam, today, the day and activity read only screen_time_days, usage_category_days and blocked_attempts" (a recording `Queryable` logs every SQL statement; the tables after FROM/JOIN must be exactly those three; the DTOs carry no forbidden key at any depth and no seeded app, site or title); "for Maya, the detail builders return apps, sites, titles and blocked targets".
  - AC4 "one builder per surface, with no reader parameter: a parent and the child's device get the same output" (endpoint parity itself is OK-139).
  - Lint "usage tables are read only by visibility and usage": "passes on the source tree", "fails SQL on a usage table from any other module".
- `apps/api/test/visibility-types.test.ts` (AC2): a `DeepKeys` type check per category variant (Today, Day, Activity, Alert, Notification, Summary, Export) plus a `@ts-expect-error` object literal; adding a forbidden field at any depth fails `tsc` (verified by adding a nested `domain` to `ChildDayCategoryDTO`: `TS2322` at the test line).

**Red → green.** Red: 9 tests (both files failed to import `src/modules/visibility`). Green: **218 passed (34 files)**; contracts and web typecheck green.

**Decisions**
- `packages/contracts/src/visibility.ts`: `Tier`, the 8 `PRODUCT_CATEGORIES` (ADR-0011), and the unions `TodayCardDTO`, `ChildDayDTO`, `ActivityDTO`, `AlertDTO`, `NotificationShapedDTO`, `SummaryDTO`, `FamilyExportDTO` (renamed from `ExportDTO`, which Track's contracts already export). Category variants: totals, categories, `blocked_count`; no `apps/app/sites/domain/videos/title/browser/target`.
- `apps/api/src/modules/visibility/index.ts`: `tierAt(child, instant)` (local date in the child's timezone vs `category_tier_from`; a pending downgrade keeps `category` until `effective_at`), `childForTier(q, id)` (404 outside the scope; `pending_downgrade` is always null until OK-142a adds `pending_profile_changes`), builders `shapeToday`, `shapeDay`, `shapeActivity` (query the DB), `shapeAlert`, `shapeNotification` (pure, over stored rows: references and keys only), `shapeExport` (built from `shapeActivity`) and `shapeSummary` (typed stub that throws until E7).
- Migration **037** creates the six usage tables of architecture §4.3 (`screen_time_days`, `usage_category_days`, `usage_app_days`, `activity_sites`, `video_views`, `blocked_attempts`) with `organization_id`, FORCE RLS, composite FKs (the OK-103 lint passes them), indexes leading `(organization_id, child_id, local_date)`, minute bounds, the 8-category CHECK and the registrable-domain CHECK.
- The "lint rule forbidding usage tables outside `visibility` and `usage`" is a static test (`lintUsageTableUse`), like OK-101b's.

**Deviations:** the usage tables are created here (not in OK-116a) because the builders' query-log test and OK-105b's triggers need them; OK-116a adds the ingestion path and may add columns additively. `shapeDay`/`shapeActivity` sum across devices without the re-enrolment fold (`devices.replaced_by`, OK-110a).

**Existing tests changed:** none.

---

## OK-106 — Protected resources list and refusals

**Tests added (written first)** — `apps/api/test/protected.test.ts`
- AC1 "holds, for CA and CA-QC, the crisis and health lines plus a sexual-health and an LGBTQ+ youth site, in EN and FR, reviewed" (resolved through each jurisdiction's chain; Québec also gets its own lines).
- AC4 "the API role can read the list but never write it" (INSERT, UPDATE, DELETE → permission denied).
- AC2 "lists the entries for the family's children's jurisdictions, in the parent's language" (deduplicated; FR names for an `fr-CA` parent).
- AC3 "refuses a family document that blocks kidshelpphone.ca, with the help-line message, and saves nothing" (422 `protected_resource`, `details.message_key`, revision and document unchanged); "refuses a subdomain of a protected domain on a child's document, in French for a French reader"; "still saves an ordinary block list"; "assertNotBlocked is the one check: domains, their subdomains, and protected apps" (and `notkidshelpphone.ca` is not a subdomain).

**Red → green.** Red: the file failed to import `src/modules/protected` (7 tests). Green: **225 passed (35 files)** after updating the committed route-audience snapshot (one new `family` route, reviewed).

**Decisions**
- Migration **038**: global `protected_resources` (`jurisdiction` FK, `domain` | `app_id` | `phone` — at least one —, `name_en`, `name_fr`, `kind`, `reviewed_at`), `rd_app` SELECT only (the OK-103 lint checks it). Seed for `CA` (Kids Help Phone / Jeunesse, J'écoute on both domains, 988, The Trevor Project, Interligne, LGBT YouthLine, Sex & U, 811) and `CA-QC` (811 Info-Santé, Tel-jeunes); source and reviewer recorded in the migration header.
- `src/modules/protected/index.ts`: `protectedFor(q, jurisdictions)` (through fallback chains; with no jurisdiction — a family with no child yet — **every** entry applies, the strictest), `isProtectedDomain` (exact or subdomain), `isProtectedApp`, `assertNotBlocked(doc, list, lang)` (the one check; the 422 never names the entry), `protectedRefusal`.
- `putRules` calls it before saving, for the jurisdictions the document reaches (the child's, or every child's for the family document). `GET /v1/family/protected-resources` (audience `family`) returns `ProtectedResourceDTO` (contracts) in the reader's language.
- Catalogue keys `error.protected_resource` EN/FR.

**Deviations:** the trust-and-safety advisor's named sign-off is recorded as pending in the seed header (no named reviewer exists yet); the `/platform` editor is E4 (OK-408). Blocking a *parent* domain of a protected entry (e.g. `ontario.ca`) is not refused — matching is by the protected domain and its subdomains, as ADR-0012 states.

**Existing tests changed:** the committed snapshot `test/snapshots/route-audiences.json` gains `GET /v1/family/protected-resources` (family: allowed; business: `not_family`).

---

## OK-105b — Database guard: tier and protected triggers, export refusal

**Tests added (written first)** — `apps/api/test/db-guard.test.ts` (writes go through the API's own path: `rd_app`, in the family's scope)
- AC1 "refuses Sam's apps, sites, video titles and blocked targets: teen_detail_forbidden, 0 rows"; "accepts Sam's blocked count (target *) and Maya's detail"; "refuses an update too (a row written while the trigger was off)".
- AC2 "refuses a help-line site, its subdomains, and a blocked attempt on it, for Maya".
- AC3 "MESSAGE is exactly the code; no domain, app, child id or other value in MESSAGE, DETAIL or HINT" (`{code: 'P0001', message: <code>, detail: undefined, hint: undefined}`); "a caught raise counts db_trigger_violations_total{reason}; other errors are not trigger violations".
- AC4 "a detail-tier builder omits a protected domain or target that is somehow stored" (rows seeded with the trigger disabled).
- AC5 "tableCsv refuses a family table: family_table_export_refused"; "refuses any table with a child_id, including one added later; still exports Track tables".

**Red → green.** Red: 8 of 9 failing (Sam's `*` count already stored). One intermediate failure (PL/pgSQL evaluates `NEW.target` on tables without it; fixed with `to_jsonb(NEW)`), then one lint finding (below). Green: **234 passed (36 files)**.

**Decisions**
- Migration **039**: `family_assert_detail_allowed()` trigger (`family_detail_guard`, BEFORE INSERT OR UPDATE) on `usage_app_days`, `activity_sites`, `video_views`, `blocked_attempts` (skips `target = '*'`). Tier: `(now() AT TIME ZONE child's timezone)::date >= category_tier_from` — the column `tierAt` reads. Protected: the domain (or a subdomain), app id or blocked target against `protected_resources` of the child's jurisdiction chain (`jurisdiction_chain(code)`). `RAISE EXCEPTION '<code>'` only (SQLSTATE P0001). The trigger runs as the invoker (`rd_app` in the family's scope sees its own child), so no new definer function.
- `visibility.recordTriggerViolation(err)` counts `db_trigger_violations_total{reason}` for the usage writer (OK-116a/b) to call per row.
- Detail builders (`shapeToday`, `shapeDay`, `shapeActivity`) filter apps, sites and blocked targets through the child's protected list (`childForTier` now returns `jurisdiction`); category builders are unchanged (still three tables only).
- `lifecycle/tables.ts`: `tableCsv` refuses `FAMILY_TABLES` and any table with `child_id`/`child_user_id` (`family_table_export_refused`); the org and person exports dump no family table today.
- The OK-105a usage-table lint allows `modules/lifecycle/tables.ts`, which names the tables only to refuse them.

**Deviations:** the trigger compares with the database clock (`now()`), the API with its own (`deps.now()`); they agree except in tests that move the API clock, which is why the guard tests use children far from their boundary. Pending downgrades (OK-142a) are not visible to the trigger yet; OK-142a must keep `category_tier_from` unchanged while a downgrade is pending (the trigger then still refuses).

**Existing tests changed:** none.

---

## OK-107 — Family notification emails without child data

**Tests added (written first)**
- `apps/api/test/family-notifications.test.ts`
  - AC1 "throws for a family org without an email template and a reference"; "with them, stores the template, the reference and generic keys — not the caller's words"; "the database refuses text in a family notification row"; "a business organization is unchanged: its notifications keep their text"; "the bell shows the generic text in the parent's language".
  - AC2/AC4/AC6 "renders only the template, in the parent's language, from Openkin, linking to a generic page" (EN "Openkin needs your attention" / FR, `fromName: 'Openkin'`, link `/family/alerts`, no uuid, no family or child name; HTML `lang="en"` / `lang="fr-CA"`, plain-text part, link text "Open Openkin" / "Ouvrir Openkin"); "a new request links to the requests page" ("There's a new request in Openkin", `/family/requests`); "the email job never reads the stored title or body of a family row" (source check of the family path).
  - AC3 "marks it email_refused, counts email_refused_total, and sends nothing" (a legacy family row without a template, inserted with the guard trigger disabled).
- `apps/api/test/integration/family-email-privacy.test.ts` (AC5): `notify()` for every notification template with the Moreno family (parents Ana and Marc Moreno, children Maya, Leo, Sam), passing notes, a domain, an app, a video title, categories and the device name on purpose; EN and FR renders; 0 matches of any seeded string or id in subject, text or HTML.

**Red → green.** Red: 10 failing. Green: **244 passed (38 files)** after two deliberate test updates (below); contracts 55, web 33.

**Decisions**
- Contracts `engine.ts`: `FAMILY_EMAIL_TEMPLATES` — the registry of every family email (sendable: `new_request`, `needs_attention`, `account_security`, `consent_status`, `deletion_certificate`; reserved: `verify_email`, `password_reset`, `invite`, `export_ready`, `weekly_summary_ready`, `payment`, `platform_available`); `FAMILY_NOTIFICATION_TEMPLATES` (the four a notification may carry). No family category was added to `MANDATORY_CATEGORIES`.
- Migration **040**: `notifications.email_template` (CHECK on the four), `ref_type`, `ref_id`, `email_refused`. The "CHECK rejects text" is a **trigger** (`notifications_family_guard`, raises `family_notification_text`), because a CHECK cannot read `organizations.kind`: a family row needs a template, a reference and `notify.family.<t>.title|body` keys.
- `notify()` looks up the organization's kind; for a family it throws `family_notification_needs_template` without `emailTemplate` and `ref`, and stores keys and the reference only (the caller's title and body are dropped). `sendNotificationEmail` branches: the family path selects only `email_template` and the recipient, refuses a row without a template (`email_refused`, `email_refused_total{template="none"}`, no throw so the job does not retry), and sends `familyEmail()`.
- `familyEmail({to, template, l, webUrl, token?, certificateId?})` in `email/templates.ts`: subject/body from `email.family.<t>.{subject,body}` (EN/FR), eyebrow, sender (`fromName`) and footer "Openkin", link to a generic page (`/family/requests` for a new request, `/family/alerts` for needs-attention, `/me/settings` for account security, `/family/connect` for consent), SES tag `template` only. `EmailMessage` gains `fromName`, `tags`, `familyTemplate`; the SES sender uses them.
- The bell (`listNotifications`) renders a family row's keys in the reader's language until OK-134 rebuilds items through `visibility.shapeNotification` from the reference.
- Callers that can reach a family organization now pass a template and a reference: account-security notices (`identity.securityNotice`), domain-event notices (`events.ts`: `security` → `account_security`, others → `needs_attention`, ref = the event), data-export ready, organization closing/cancelled, erasure asked/declined. Scheduling, timesheets and policy notices are business-only (OK-102) and still pass text; for a family they would throw.

**Deviations:** AC4 names `/family/requests` and `/family/alerts`; account-security and consent emails link to `/me/settings` and `/family/connect` (also generic, behind sign-in, no child id). The pages `/family/requests` and `/family/alerts` are built in later batches (OK-124, OK-135).

**Existing tests changed (deliberately)**
- `family.test.ts` "never lets a child sign in…": the device notice now passes `emailTemplate` and `ref`; it asserts the parents' row stores the generic key, not "Nina's laptop…", and that a family notice without a template is refused (stronger).
- `isolation.test.ts`: the other family's notification fixture is now a valid family row (keys, template, reference).

---

## OK-159 — No child data in any family email (every template, the deletion certificate)

**Tests added (written first)**
- `apps/api/test/family-email-guard.test.ts`
  - AC1 "is every email a family member can receive; the E3/E7 keys are reserved and unsendable".
  - AC2 "delivers familyEmail() to a family member, refuses anything else (even a copy of one), and counts it" (a hand-made message, a spread copy of a family email, and an upper-cased padded address are all refused; `email_refused_total{template}`); "leaves business recipients and people with no account alone".
  - AC4 "a password reset for a family parent sends nothing until its family template ships (E3); the response does not tell" (202 either way).
  - AC3 "for a family: 'Your Openkin deletion certificate is ready', no organisation or child name, no certificate text, a link behind sign-in" (a family closes its account through `/v1/admin/organization/close`, 31 days pass, `purgeDue` runs).
  - AC6 "every exported email builder other than familyEmail is refused for a family recipient" (enumerates the exports of `email/templates.ts`; a new export without a sample fails the test); "every registry key has its subject and body in EN and FR, and the FR differs"; "production wiring: the API and the worker send through the family guard".
- `apps/api/test/family-email-types.test.ts` (AC2 type level): `FamilyEmailParams` has exactly `template`, `l`, `webUrl`, `token?`, `certificateId?`, and the only plain `string` is `webUrl` (token and certificate id are tagged template-literal types); adding `name`, `orgName`, `title`, `body` or any field fails `tsc`.
- `apps/api/test/integration/family-email-privacy.test.ts` (AC5, extends OK-107's): every **sendable** registry key rendered in EN and FR for the Moreno family; 0 matches of any seeded name ("Moreno", the children's and parents' names), note, domain, app, title, category, device name or id in subject, text, HTML, the `From` display name, `Reply-To` or the SES tags.

**Red → green.** Red: 6 failing at run time plus the type test failing `tsc` (`FamilyEmailParams` still had `to`). Then 2 corrections to my own tests (a forged copy is counted under the template it claims; `isBuiltByFamilyEmail` is not an email builder) and 1 existing-test update (below). Green: **254 passed (40 files)**; contracts 55; web 33; typecheck, lint and `next build` green.

**Decisions**
- `familyEmail(to, {template, l, webUrl, token?, certificateId?})` (the `to` moved out of the parameter object so the parameters hold no address and no free text). The message is frozen and recorded in a `WeakSet`; reserved keys throw "not sendable".
- `src/email/family-guard.ts` `guardFamilyEmail(sender, pool)`: for an address that belongs to a member of a family organization (looked up through `rd_login_lookup`, which now also returns `org_kind`, migration **041** — no new definer function), only a message built by `familyEmail()` is delivered; anything else is dropped, counted `email_refused_total{template}` (`unregistered` or the claimed key) and logged without address or content. Wired in `main.ts`, `worker.ts` and the test environment (`env.email` records only what was delivered).
- Deletion certificate: `purgeOrganization` returns the organization's kind; for a family the runner sends `familyEmail(…, 'deletion_certificate', certificateId)` — subject "Your Openkin deletion certificate is ready", link `/family/certificates?id=cert_…`, no organisation name, no certificate text. Business organizations keep `certificateEmail`. The person-erasure confirmation for a family member uses the same template. These two paths decide from the kind captured before deletion, because afterwards the guard can no longer find the address.
- EN/FR copy for all 12 registry keys (the 7 reserved ones too, so a key cannot be added without copy).
- `actionEmail` (invite, password reset, email-change links), `invoiceEmail`, `notificationEmail` and `certificateEmail` are refused for family recipients by the guard (AC4).

**Deviations**
- A refusal does **not** throw: it is counted and logged and the caller continues, because most sends happen after commit in routes (password reset, signup) whose answers must not reveal whether an address has a family account. Queued notification emails are marked `email_refused` (OK-107); direct sends have no job row to mark.
- Until E3 adds family keys for them, a family parent receives **no** password-reset, invite, email-change confirmation to the old address, or "you already have an account" email (all Track `actionEmail`/plain messages). This is the story's rule ("reserved but unsendable until their story ships"); E3 (OK-315, OK-319, OK-322) must add the keys.

**Existing tests changed (deliberately)**
- `commerce.test.ts` "doesn't reveal whether an email already has an account": the existing account is a family's parent, so the Track "already have an account" email is now withheld; the test asserts the 202 answer is identical to a new address's, and that nothing was sent to the existing address (non-disclosure still holds).
- `test/helpers.ts`: the API's email sender is wrapped in `guardFamilyEmail` as in production.

---

## Batch 1a summary and hand-off to later batches

**Done:** OK-101a, OK-101b, OK-102, OK-103, OK-104, OK-105a, OK-106, OK-105b, OK-107, OK-159 (10 stories, migrations 031–041).
**Counts:** API 155 → **254** tests (26 → 40 files); contracts 50 → **55**; web 33 → 33. Typecheck, lint and `next build` green. Rust (`agent/`) not touched by Batch 1a.

**What later batches must know**
1. **Scope is fail-closed.** Outside a request or job there is no scope: use `withScope(org)` for tenant work, `withSystemScope('<registered reason>')` only for a reason in `src/db/system-scope-registry.ts` (allowed files listed; the lint test fails otherwise). New org-less jobs must be added to that registry with `job: true`. A public route writes only after an allow-listed definer verifies a secret, then `enterScope(tx, org)` (see enroll, login, emailed links).
2. **New definer functions** must be added to `src/db/definer-allowlist.ts`, owned by `rd_system`, with `SET search_path = pg_catalog, public` (and `SET rd.org_id = '*'` if they read across families). OK-155 owns the public-writer isolation tests (its verifiers `rd_enrollment_code` and `rd_auth_token` already exist).
3. **Every route needs `config.audience`**; new family routes go in `familyRoutes` (default `family`). Adding a route changes `test/snapshots/route-audiences.json` — review the diff and run vitest with `-u`. The generated isolation test needs an other-family id for any new `:param` (add it in `test/isolation.test.ts`).
4. **New family tables** must pass the migration lint: `organization_id NOT NULL`, ENABLE+FORCE RLS, `tenant_isolation`, composite FKs to `child_profiles(organization_id, user_id)` (cascade) and `devices(organization_id, id)`. Keep-list tables (OK-161) go in `KEEP_LIST`. Global tables need `REVOKE`/`GRANT SELECT` (031's default privileges give CRUD to all three roles).
5. **Tier:** read `category_tier_from` only through `visibility.tierAt` / `childForTier`; the column is maintained by a trigger on `child_profiles`. OK-142a must keep it unchanged while a downgrade is pending and implement `pending_downgrade` in `childForTier`.
6. **Usage tables exist** (037) with the detail guard (039). OK-116a/b: write rows per row in a savepoint and call `visibility.recordTriggerViolation(err)` on a raise; drop protected entries with `protected.isProtectedDomain/isProtectedApp` before SQL.
7. **Notifications for families** need `emailTemplate` and `ref` (OK-122/123/133 must pass them); the bell renders generic keys until OK-134. Any new family email needs a registry key in `FAMILY_EMAIL_TEMPLATES` with EN/FR copy, built only with `familyEmail()`; E3 must add keys for password reset, invite, email change and "account exists" (currently withheld for family parents).
8. **Fixtures:** `test/fixtures` `makeFamily` / `enrollDevice`. `makeFamily({consent})` inserts into `consent_records`, which OK-108 creates (until then the option fails).
9. **Ops before any deploy:** the worker's `DATABASE_URL` must be the `rd_system` role and the API needs `SYSTEM_DATABASE_URL` (rd_system, used only by the registered legacy reasons); `db-role.mjs` now creates the three roles and makes the owner a member of `rd_system`. Terraform secrets were not changed in this batch.
10. **Legacy exceptions to retire:** `legacy.platform_console` and `legacy.deployment_key` system-scope reasons (E3/E4, OK-404); `LEGACY_TABLES` in the migration lint (OK-109a, OK-155, OK-404).

---

# Batch 1b (implementer 2): OK-108, OK-112, OK-113, OK-115a, OK-116a, OK-116b, OK-119, OK-120 and the Batch 1 exit test

Same rules as Batch 1a: tests first, run red, minimal code to green, then refactor; real local
PostgreSQL 16, no DB mocks. **Baseline before Batch 1b:** API 254 tests (40 files), contracts 55,
web 33, Rust `rd-agent-core` 170.

---

## OK-108 — Consent gate and seeded consent record

**Tests added (written first)** — `apps/api/test/consent.test.ts`
- "the [VPC] routes are every device route a family reaches, and link approval" (route table: every `/v1/device/*` route with audience `family`/`shared` must carry `config.vpc`; link approval and heartbeat are marked). This is the DoD's "CI test enumerates every [VPC] route".
- AC1/AC3 "refuses every [VPC] route with 403 consent_required and stores nothing" — one run each for no record, `pending`, `rejected`, `revoked`; calls every marked route (device credential from `enrollDevice`, the parent for link approval), asserts `consent_gate_refusals_total` grew by the route count and 0 rows in the usage tables, `policy_receipts`, device heartbeat columns and link approvals.
- AC2 "lets the same calls through" (heartbeat 200, family-rules 200, link approval 200); "leaves business organizations alone".
- AC4 "`GET /v1/family` returns the consent status and the methods of the family's jurisdictions"; "says none when the family has no consent record".
- AC5 "`assertConsentMethodAllowed`: seeded refused in production unless counsel's flag; allowed in dev/test"; "recordConsent refuses a seeded record in production and stores nothing".
- AC6 "records consent.recorded and consent.status_changed with actor, method and status only".
- AC7 "carries consent_required and a catalogue key, in EN and FR" (`details.message_key = error.consent_required`, message in the caller's language).

**Red → green.** Red: the file failed to import `src/modules/consent` (13 tests). After the gate: 4 HEAD twins of GET routes answered with no body (the test now skips Fastify's automatic `HEAD` routes) and 6 existing tests failed because their families had no consent (below). Green: **267 passed (41 files)**.

**Decisions**
- Migration **042**: `consent_records` (architecture §4.3 columns; `stripe_payment_intent_id` only as a `pi_…` reference, never card data; `CHECK verified ⇒ verified_at`). It is the first **keep-list** table (`KEEP_LIST = ['consent_records']`): FORCE RLS, `organization_id NOT NULL`, **no foreign key at all** (no cascade can delete it); the trigger `family_assert_same_org` checks at insert that `parent_id` is an admin of the same organization. `rd_app`/`rd_platform` have no DELETE.
- `src/modules/consent`: `recordConsent`, `setConsentStatus` (audit `consent.recorded` / `consent.status_changed`, metadata `{method, status}` only), `consentStatus` (`verified` if any record is, else the latest, else `none`), `consentMethods` (union of `jurisdiction_rules.vpc_methods` over the children's jurisdictions; `ZZ` with no child), `assertConsentMethodAllowed` and `assertConsent`.
- The gate is a route flag `config.vpc` checked in `app.ts`'s auth hook **after** authentication and the audience gate and before the handler, only for `family` organizations (business devices and the Track link flow are unchanged). Marked now: `POST /v1/devices/link-requests/:id/approve`, `POST /v1/device/heartbeat`, `GET /v1/device/family-rules`; OK-113 and OK-116a mark `sync` and `usage`. `routeTable()` exposes `vpc`.
- `config.seededConsentAllowed` (`SEEDED_CONSENT_ALLOWED=true`, counsel's flag).
- `GET /v1/family` (audience `family`): `FamilyHeaderDTO {name, parents:[{name}], children:[{id, display_name}], consent:{status, methods}}`; `platforms` from `config_flags` waits for that table (E3).
- Catalogue: server `error.consent_required` EN/FR; web `fam.consent.required` EN/FR with the board's wording and a `{child}` placeholder (rendered by OK-146).

**Deviations:** the 403 message from the server is generic ("…you're the parent…"): a device call has no child name to put in it; the web renders the named board string from its own key. The metric is unlabelled (`consent_gate_refusals_total`).

**Existing tests changed (deliberately; the gate is new behaviour)**
- `audiences.test.ts`, `tenancy.test.ts`, `isolation.test.ts`: their fixture families are created with `consent: 'verified'` (their device and link-approval calls are about audiences and isolation, not consent).
- `family.test.ts`: `beforeAll` inserts a verified `seeded` consent record for the signed-up family.
- `migration-lint.test.ts`: `KEEP_LIST` is now `['consent_records']` (was asserted empty "until OK-161").
- Snapshot `route-audiences.json`: `GET /v1/family` (family: allowed; business: `not_family`).

---

## OK-112 — Rules API: revision check, always-allowed apps, sub-field resolution, grants

**Tests added (written first)**
- `packages/contracts/test/rules-resolver.test.ts` (unit): AC6 "takes Saturday from Maya and every other weekday from the family document"; "falls back to the default for a weekday neither document sets"; "resolves web.* one field at a time"; "has always-allowed apps, empty by default" (≤ 200); AC7 "unions active grants into allowed_domains and always_allowed_apps without touching the documents"; "the PUT body needs the version the editor started from".
- `apps/api/test/rules-api.test.ts` (integration): AC1 "holds the document, the resolved rules, sources per sub-field, grants and the version"; AC2 "saves at the current version, returns the next, bumps the revision, notifies and audits field names only" (a real `LISTEN rules_changed` client hears `<org>:<revision>`); AC3 "refuses a stale version with 409 stale_revision and changes nothing" (Ana and Marc edit the same document); "versions each document separately"; AC4 budget > 1440, < 0, non-integer → 400 with the path, never the value; AC5 "refuses an app both blocked and always allowed" (also when the conflict appears only once the child's document meets the family's) and "a protected domain → 422 protected_resource"; AC6 over the API; AC7 "an active grant joins the resolved allowed_domains, is listed separately, Maya's document is unchanged" (a revoked grant and Leo don't get it).

**Red → green.** Red: contracts 6 failing, API 11 of 12 failing. Green after the code plus 9 existing tests updated (below): contracts **61**, API **279 passed (42 files)**; web 33, typecheck and lint green.

**Decisions**
- Contracts: `always_allowed_apps` (≤ 200, default `[]`); the stored document schema makes `daily_budget` and `web` **partial** (a child may set only Saturday); `resolveFamilyRules(family, child, grants)` resolves `daily_budget.<weekday>` and `web.<setting>` one sub-field at a time and returns `sources` keyed by `RuleSourceKey` (`daily_budget.sat`, `web.blocked_domains`, or a top-level field); active grants are unioned into `web.allowed_domains` / `always_allowed_apps` on a copy. `ruleConflict()` helper. `familyRulesPut` requires `version` (int ≥ 0). `FamilyRulesDTO` gains `version` and `grants: RuleGrantDTO[]` (it keeps `revision`).
- Migration **043**: `family_rules.version` (per document, starts at 1; a document not yet saved is version 0) and `rule_grants` (family table: composite FK to `child_profiles`, FORCE RLS, one active grant per child/kind/target, registrable-domain CHECK for domains). The writer of grants is OK-123.
- `putRules(…, version)`: version 0 inserts with `ON CONFLICT DO NOTHING`, otherwise `UPDATE … WHERE version = $v`; 0 rows → 409 `stale_revision`. The conflict check runs on every resolution the document takes part in (a child's with the family's; the family's alone and with each child's). The revision bump is `UPDATE … RETURNING`, then `pg_notify('rules_changed', '<org>:<revision>')` in the same transaction (delivered at commit). Audit metadata is unchanged (top-level field names, never values).

**Deviations**
- The schema-failure code stays the API's existing `validation_failed` (architecture §5.1 names it `validation`); renaming it is cross-cutting (the web maps `validation_failed`).
- No grant-revoke route yet (`DELETE …/grants/:grant_id`, architecture §5.2) — it is not an OK-112 criterion; OK-123 writes grants.

**Existing tests changed (deliberately)**
- `packages/contracts/test/family.test.ts`: `sources.web` → `sources['web.block_adult']`; a document with only `web.block_adult` is now **valid** (sub-field resolution), and an unknown web key is still refused.
- `apps/api/test/family.test.ts`: a `putRules(url, rules)` helper sends the current version; `sources.web` → sub-field keys.
- `protected.test.ts`, `isolation.test.ts`: PUT bodies carry `version`.
- Web (to keep the build and the rules screen working): `rd.family.setRules/setChildRules(rules, version)`, and `RulesForm` keeps the document's version and sends it.

---

## OK-113 — Signed `family-rules.v1` payload and the sync long-poll

**Tests added (written first)** — `apps/api/test/family-rules-sync.test.ts` (the env signs with the CI key set, `test/fixtures/ci-keys.ts`; hold shortened to 600 ms by config)
- AC1 "is an envelope signed by the current key, holding everything the device enforces and shows" (verified with the pinned CI key; parsed by the strict zod `familyRulesPayloadV1`; `type`, `schema`, `not_after = issued_at + 8 d`, `server_time`, `lifecycle`, grants unioned, Maya's Saturday override, `protected_domains` of CA-QC → CA, `child {tier, language, timezone, adults}`, `facts` = budget facts, `bonus`).
- AC2 "names the adults only — no email — and carries no other child's data"; "says category for a teen".
- AC3 "holds 25 s by default"; "answers at once when the device is behind"; "returns the new revision within 2 s of a rules save"; "with no change, answers 304 with no body when the hold ends".
- AC4 "wakes on child_inbox for this child without moving the revision"; "ignores another family's changes and another child's inbox".
- AC5 "a revoked credential gets 401 device_revoked; no consent gets 403 consent_required".
- AC6 "allows one sync at a time per credential: a second concurrent one gets 429".
- AC7 "is a payload this server signs with the CI key set, committed for rd-agent-core": writes `agent/crates/rd-agent-core/tests/fixtures/family-rules.v1.json` (`UPDATE_FIXTURES=1`, or when missing) and otherwise checks the committed one still verifies, parses and has the keys the server signs today.

**Red → green.** Red: the file failed to import `src/modules/family/sync` (12 tests). One fix on the way (the adults' order was not stable inside one transaction: now `created_at, display_name`). Green: **291 passed (43 files)** after the reviewed snapshot update.

**Decisions**
- Contracts `family-device.ts` (architecture §5.1 names it): `familyRulesPayloadV1` (strict zod; the server's output is checked against it), `DeviceSyncResponse`, `deviceSyncQuery`, `SIGNED_PAYLOAD_TYPES`. The old `SignedFamilyRulesPayload` interface is removed; the payload keeps `organization_id` and `child_id` (the device's own child) alongside the AC1 fields.
- `signedRulesForDevice`: tier from `visibility.childForTier` + `tierAt`; `protected_domains`/`protected_apps` from `protectedFor(child's jurisdiction)`; adults = active parents' display names; `category_map_version` = `max(category_map.version)`; `signed_lists: {}` and `bonus.minutes = 0` until E2 and OK-123; `resolver.endpoint_id = 'family-default'`; `language` = the child's locale, else the server default.
- Migration **044**: global `category_map` (ADR-0011; `rd_app` SELECT, `rd_platform` writes) with a small curated v1 set — created here because the payload carries its version; OK-116a reads it.
- `src/modules/family/sync.ts`: one `LISTEN rules_changed; LISTEN child_inbox` connection per API process (`ChangeBus`, re-made after an error, closed on `app.close`); a held request subscribes **before** it reads the current revision (no lost wake-up), answers 200 `{policy_revision, inbox}` or 304 at `config.syncHoldMs` (`SYNC_HOLD_MS`, capped at 25 s). `notifyChildInbox(q, childId)` for OK-122/123/133. Route `GET /v1/device/sync` (audience `family`, `vpc`).

**Deviations**
- The one-concurrent-sync limit is **per API process** (an in-memory set), not the shared Postgres token bucket of architecture §5.3; with more than one API task a device could hold one sync per task. The shared limiter belongs with the other device limits (heartbeat 2/min, usage 1/min…), not built in Batch 1.
- `rules_propagation_seconds` (DoD) is not emitted yet: it needs the time each revision was issued and the heartbeat's `applied_policy_revision` (OK-156, `heartbeat.v1`).
- Signing still uses the single `POLICY_SIGNING_KEY_PEM`; the key **set** (current + next) is pinned by the fixture and verified by the Rust side (OK-115a); the enrollment response that returns it is OK-111.

**Existing tests changed:** snapshot `route-audiences.json` gains `GET /v1/device/sync` (family: allowed; business: `not_family`).

---

## OK-115a — Rust agent: verify and store the family rules document

**Tests added (written first)** — unit tests in `agent/crates/rd-agent-core/src/family_rules.rs` (the module's types and a `todo!()` store were written so the tests compiled; 14 of 15 failed at run time)
- AC1 "parses family-rules.v1 without user_id, project_id or settings" (and Track's `PolicyDocument` cannot); "ignores fields a later minor version adds" (`family-rules.v1.3`, an unknown field).
- AC2, one test per case, each keeping the last good document: "rejects an unknown key id…" (and a pinned id with another key's signature → `InvalidSignature`); "rejects an altered byte"; "rejects another type"; "rejects an unknown major schema" (`v2`, `v10`); "rejects another device"; "rejects a document past not_after".
- AC3 "accepts a document signed by the pinned next key"; "after a rotation the old key signs nothing new but its documents hold until not_after" (rotation signed by the current key: next → current, current → retired with `retired_at`, a new next pinned); "refuses a rotation not signed by the current key" (or of another type).
- AC4 "rejects a revision below the floor"; "accepts an equal revision only with identical bytes"; "the floor survives a restart and a lost cache" (`FileFloor`).
- AC5 "stores a newer document, raises the floor and reports the applied revision"; "restores the cached document after a restart even when stale".
- AC6 `tests/family_rules_fixture.rs` "verifies the CI-signed fixture from the API" (the fixture OK-113's test writes; no server) and a one-byte change at three positions → `InvalidSignature`. Written after the unit tests were green; shown red by editing the fixture's `device_id` (→ `WrongDevice`). The same file's "verifies the exit-test envelope" reads `OPENKIN_EXIT_ENVELOPE` (the Batch 1 exit step) and does nothing without it.

**Red → green.** Red: 14 failed, 1 passed (the AC1 parse needs no store). Green: `rd-agent-core` **186** unit tests (was 170) + **2** integration tests; `cargo fmt`, `clippy --workspace --all-targets -D warnings` and `cargo test --workspace` green.

**Decisions**
- New module `family_rules`: `SignedEnvelope`, `KeySet` / `PinnedSigningKey {key_id, public_key, status: current|next|retired, retired_at}`, `FamilyRulesDocument` (serde, unknown fields ignored — additive minors), `verify_family_rules` (signature over the exact bytes first, then `type`, schema major, `device_id`, `not_after`, retired-key rule), `FamilyRulesStore` (`apply`, `rotate`, `restore`, `is_stale`, `applied_policy_revision`, `revision_floor`, `current_envelope`), `RevisionFloorStore` with `MemoryFloor` and `FileFloor` (atomic replace in the service's data directory).
- A retired key's documents are accepted only if issued **before** `retired_at`, and like any document only until their own `not_after` — this is how "accepted until its `not_after`, rejected after" is read.
- The rotation message (`type: key-rotation`, `current`, `next {key_id, public_key}`) must be signed by the key currently `current`; the server side of rotation (heartbeat `key_rotation?`) is OK-111/OK-156.

**Deviations / for Batch 2:** the revision rule (equal ⇒ identical bytes) means a device that re-fetches the **same** revision gets new bytes (new `issued_at`) and refuses them; it keeps the old document, which is right for a replay but means it cannot refresh `not_after` without a revision change. OK-115b/OK-156 must decide: the server returns the stored bytes for a `(device, revision)` while they are valid, or a periodic revision bump before `not_after`. Wiring the store into the agent's runtime (sync loop, heartbeat) is OK-115b.

**Existing tests changed:** none.

---

## OK-116a — Ingestion contract `usage.v1`: shape, idempotency, date windows

**Tests added (written first)** — `apps/api/test/usage-ingest.test.ts`
- AC1 "upserts the day per child, device and date, and answers {accepted_days, stored, server_time}" (Maya, detail tier, a device from `enrollDevice`; titles turned on for `CA` so `video_views` is written; row-by-row DB assertions on all six tables).
- AC2 "a replay leaves the row counts unchanged and replaces the values"; "keeps each device's rows apart".
- AC3 eight cases → 400 `forbidden_field`, paths only, 0 rows: `url` at the top, `content` in a day, `message` in an app, `keystrokes` in a site, an unknown key (`window_title`), a domain with a path, a query, a fragment. **NFR-1:** "every device endpoint that takes a body refuses the forbidden set" — generated from the route table (device POST routes of the family/shared audiences: `usage`, `heartbeat`): 400, nothing stored.
- AC4 "rejects a day more than 8 days old, a day after the child's local today and a start too far ahead; keeps the others"; "answers 400 when every day is out of the window"; "tolerates 10 minutes across the child's midnight".
- AC5 missing category from `category_map` (`com.roblox.client` → games), else `other`.
- AC6 FR-70 "accepts total_minutes, categories and threshold events with no apps or sites, stored as totals".
- AC7 no verified consent → 403 `consent_required`, 0 rows.

**Red → green.** Red: 18 of 18 failing (no route). After the code: 6 failures, all in my tests (row order, the titles flag reset between tests, and a regex that matched the word "fragment" in the error message). Green: **309 passed (44 files)** after the reviewed snapshot update.

**Decisions**
- Contracts (`family-device.ts`): `usageV1` / `usageDayV1` (strict per level; `categories`, optional `apps`, `sites`, `videos`, `blocked` (target optional), `limit_events`, and both `threshold_events` (the story's name) and `ios_thresholds` (the architecture's)); `REGISTRABLE_DOMAIN`; `NEVER_COLLECTED_KEYS`; `UsageResponse`. A body may list each `local_date` once.
- `src/modules/usage`: `parseUsage` turns any unknown key and any domain containing `/ ? #` into `forbidden_field` (other schema failures stay `validation_failed`); `ingestUsage` runs in one transaction: date window per day in the child's timezone (≤ 8 days back; ≤ local today, judged at now + 10 min; a video `started_at` > now + 10 min rejects its day), category fill from `category_map` (device platform, then `any`), then per day **delete this device's rows for the date and insert** (replace semantics), each row under a savepoint (`recordTriggerViolation` on a guard raise). Videos are kept only when `jurisdiction_rules.youtube_titles` resolves true for the child (off everywhere by default).
- Response: `{accepted_days, rejected_days: [{local_date, code: 'date_window'}], stored: {categories, apps, sites, videos, blocked}, server_time}`; if every day is out of the window, 400 `date_window`.
- Route `POST /v1/device/usage` (audience `family`, `vpc`).

**Deviations:** "400 for the day, others accepted" is answered as 200 with `rejected_days` when at least one day is accepted (an HTTP status cannot be per day). `limit_events` are validated but not stored (alerts are OK-133). The per-credential limit (usage 1/min) is not built (shared limiter, see OK-113). The JSON Schema export for OK-118 is not done here.

**Existing tests changed:** snapshot `route-audiences.json` gains `POST /v1/device/usage`.

---

## OK-116b — Ingestion filtering: teen category-only and protected drop

**Tests added (written first)** — `apps/api/test/usage-filter.test.ts` (clock 3 Nov 2026; Sam born Nov 2013 in `CA` became a teen on 1 Nov; titles turned on for `CA`)
- AC1 "stores only totals, categories and blocked counts with target *, also for days before the switch" (a day dated 30 Oct — before the switch — and 2 Nov: 0 rows in `usage_app_days`, `activity_sites`, `video_views`; blocked rows summed per kind with `target = '*'`; `db_trigger_violations_total` unchanged, so the filter ran before any SQL; the response echoes no app, site or title).
- AC2 a teen's `limit_events` with `app_id` or `domain` → 400 `forbidden_field`, nothing stored; "accepts the same event from an under-13 child".
- AC3 "drops a help line, a sexual-health site and an LGBTQ+ youth site (and their subdomains); 0 rows mention them" (`kidshelpphone.ca`, `chat.kidshelpphone.ca`, `sexandu.ca`, `youthline.ca`, `telejeunes.com`, and a blocked attempt on the help line; `ingest_dropped_total{reason="protected"}` +6; not echoed); "drops them for a teen's blocked counts too".
- AC4 "drops videos when titles are off for the child's jurisdiction, stores them when on" (and a 201-character title is refused).
- AC5 "drops that row only (savepoint), stores the rest, and counts db_trigger_violations_total{reason}" — a test-only trigger raises the guard's code `protected_resource` for one domain, standing in for a filter bug.

**Red → green.** Red: 5 of 8 failing (AC1–AC3). AC4 and AC5 passed at once: OK-116a had already built the titles flag and the per-row savepoint (kept as characterization tests). Green: **317 passed (45 files)**. One flaky assertion fixed on the way: OK-116a's "no value in the error" check also scanned the random `request_id` (it could contain `412`); it now checks code, message and details.

**Decisions**
- `filterDay(day, tier, shield, titlesOn)` in `src/modules/usage` (the lint allows usage tables only in `visibility` and `usage`): the tier comes from `visibility.tierAt(childForTier(…), deps.now())` at ingestion; category tier → no apps, sites, videos, and blocked attempts lose their target (stored as `*`, summed per kind); any tier → protected domains (and subdomains), apps and blocked targets dropped via `protected.isProtectedDomain/isProtectedApp` over the child's jurisdiction chain. Counted as `ingest_dropped_total{reason="tier"|"protected"}`.
- A teen's limit event naming an app or a domain fails the whole request (400) before anything is written.

**Deviations:** none beyond OK-116a's.

**Existing tests changed:** `usage-ingest.test.ts` (OK-116a, this batch) — the leak check excludes `request_id`.

---

## OK-119 — Seed data v1: the Moreno family through ingestion

**Tests added (written first)** — `apps/api/test/seed.test.ts`
- AC1 "has Ana and Marc, Maya (12, CA-QC, French), Leo (9, CA) and Sam (15, CA, teen), a seeded consent and two computers"; "posted 7 days of usage for each computer through the ingestion route" (7 distinct dates each; the ingestion drop counters moved, which raw SQL would not do).
- AC2 "posts Sam's apps, a kidshelpphone.ca visit and a sexual-health site visit for Maya…" (the exported `MORENO_USAGE`) "…and stores 0 detail rows for Sam and 0 protected rows"; "the seed's own end-of-seed assertions fail on a planted detail row for Sam" (row planted with the guard trigger disabled).
- AC3 "a second, smaller family exists with its own child, computer and usage, and is invisible to the Morenos" (Ana → Ada's id → 404).
- AC4 "a second run leaves the same row counts" (usage tables, organizations, users, profiles, devices, consent, rules).

**Red → green.** Red: the file failed to import `src/seed/families` (shown by moving the module away after the first draft; the red run was not captured before the module existed). One failure after the code: the children list is ordered by birth date within one creation transaction (the test now compares sorted). Green: **324 passed (46 files)**. Also run for real: `DATABASE_URL=…/openkin_seed npx tsx src/seed.ts` twice on an empty database — same counts (21 screen-time rows, 35 app rows, 28 site rows).

**Decisions**
- `src/seed/families.ts`: `seedFamilies(deps, app)` (used by `src/seed.ts`, the tests and the Batch 1 exit test) creates or finds "The Morenos" (slug `the-morenos`; the board's "The Morenos") and "The Lees", parents with `DEMO_PASSWORD`, children (direct SQL, as the fixture does; the tier trigger sets `category_tier_from`), a `seeded` verified consent through `recordConsent`, rules (family document, a Saturday/Sunday override for Sam, a weekday override for Maya, a block for Leo), and device rows; each run renews the device credentials (hash only stored) and posts the last 7 local days through `app.inject('POST /v1/device/usage')`. Then `assertSeedPrivacy`.
- Leo has no computer (so Today shows `no_devices`, OK-120 AC4).
- `src/seed.ts` now only migrates, builds the app and calls `seedFamilies` (the old Track-era seeding helpers and the `app_usage` rows are gone).
- The `seed.dev` system-scope reason may be named in `seed/families.ts`; the usage-table lint lets `seed/families.ts` name usage tables only for its privacy assertions.
- `apps/api/README.md` documents the seed (DoD); the root README line is updated.

**Deviations:** dates are relative to the clock (the last 7 days in Toronto), not fixed to the board's "Saturday, Oct 31".

**Existing tests changed:** none.

---

## OK-120 — Today API: tier-shaped child cards

**Tests added (written first)**
- `apps/api/test/today.test.ts` (the OK-119 seed; Monday 26 Oct, 18:00 Toronto):
  - AC1 "returns the date, the family name and one card per child, shaped by tier" (Maya: `tier: detail`, ≤ 3 `top_apps` led by Minecraft, budget = her Monday override 120; Sam: `tier: category`, the top 3 categories, budget = the family's 90); "replaces the per-child today route (deleted, no alias)" (404).
  - AC2 "time_left = budget + bonus − the sum of both devices" (two devices posting 50 and 30 against 120 → 40).
  - AC3 "a teen's card has no top_apps key and no seeded app string".
  - AC4 "a child with no devices says no_devices" (Leo).
  - AC5 "marks a device seen within 10 minutes online, and otherwise gives the last-seen time" (+9 min online, +11 min offline).
  - States: "limit_reached past the budget, paused while paused, in a routine during one, else normal".
  - AC6 "issues at most 6 queries, and no more for five children than for two" (a recording `Queryable` around `familyToday`; same tier mix; also the Morenos).
- `apps/api/test/today-types.test.ts`: the category variant of `ChildCardDTO` has no forbidden key at any depth (`top_apps` included), and the check is not vacuous (the detail variant fails it).

**Red → green.** Red: 8 failing (no route; the old per-child route still answered 200). On the way the first AC6 test ("the same count for one child as for three") contradicted OK-105a's rule that a category-tier read touches only the three count tables; the builder skips the app and protected reads when no child is detail tier, so the count is fixed per tier mix, ≤ 6, and does not grow with children — the test now checks exactly that. Green: **333 passed (48 files)**; contracts 61; web 33.

**Decisions**
- Contracts `visibility.ts`: `ChildCardCommon` (`display_name`, `color`, `budget {weekday, minutes, bonus_minutes}`, `time_left`, `state` ∈ `no_devices|paused|routine|limit_reached|normal`, `routine`, `paused_until`, `devices_line[]`, `open_requests[]`), `ChildCardDTO = (TodayCardDetailDTO | TodayCardCategoryDTO) & ChildCardCommon`, `TodayDTO {date, family_name, children}`.
- `visibility.shapeTodayCards(q, children, now)`: one query for screen time of all children, one for categories (category-tier children only), one for apps and one for the protected apps of the detail children's jurisdiction chains (`jurisdiction_chain()` in SQL); rows matched to each child's own local date; ≤ 3 apps / categories. `shapeToday` (OK-105a) is now this builder for one child.
- `family.familyToday`: 1 query for the organization (kind check, name), the parent's timezone, the children and every rule document (`json_agg`), 1 for devices, then the builder — **≤ 6 queries**. Budget from the child's resolved rules for the local weekday; state precedence `no_devices` → `paused` → `routine` → `limit_reached` → `normal`; online = seen within **10 minutes** (`ONLINE_WINDOW_MS` was 5).
- `GET /v1/family/today` (audience `family`); `GET /v1/family/children/:id/today` and `childToday` (which read Track's `app_usage`) are deleted.
- Web (keep the build and the current pages working until OK-121): `rd.family.today(id)` now calls `/v1/family/today` and maps the child's card to the old `ChildTodayDTO` shape (a teen's card maps to no apps); `rd.family.todayAll()` added.

**Deviations:** `bonus_minutes` is 0 and `open_requests` is `[]` until OK-123 / OK-122 create `daily_bonuses` and requests. Usage is summed across devices; the re-enrolment `max()` fold needs `devices.replaced_by` (OK-110a). `last_seen_at` comes from the fixture/seed (heartbeat is OK-156). p95 at 10k families is OK-153.

**Existing tests changed (deliberately)**
- `family.test.ts` "shows today's screen time against the budget, the routine now and the devices": usage is posted as `usage.v1` by the child's computer (was raw `app_usage` rows) and read from `GET /v1/family/today`; the child is 13 in Canada by then, so it asserts categories and **no** `top_apps` (stronger), the budget, the routine and the device line.
- Snapshot `route-audiences.json`: `GET /v1/family/children/:id/today` removed, `GET /v1/family/today` added.

---

## Batch 1 exit test (stories §10.4)

**Test** — `apps/api/test/integration/batch1-exit.test.ts` (one file, 7 steps, on the OK-119 seed, signed with the CI key set) plus the Rust step `rd-agent-core --test family_rules_fixture` (`verifies_the_exit_test_envelope`).
1. A held `GET /v1/device/sync` for Maya's MacBook returns the new revision **< 2 s** after Ana's `PUT` of Maya's rules; the device then fetches `GET /v1/device/family-rules`; the envelope (with the CI key set, the device id and the API clock) is written to `OPENKIN_EXIT_ENVELOPE`. Node checks the signature and that a one-byte change fails; **the Rust step verifies it with `FamilyRulesStore` and rejects a one-byte change at three positions** (shown failing on a tampered file → `WrongDevice`).
2. `usage.v1` for Sam with apps, sites and a blocked target → 0 rows in `usage_app_days`, `activity_sites`, `video_views`, 0 blocked targets.
3. Visits to `kidshelpphone.ca` and `sexandu.ca` (the seeded sexual-health site) for Maya → 0 rows; blocking `kidshelpphone.ca` → 422 `protected_resource`.
4. `GET /v1/family/today` → category card for Sam (no `top_apps`, no app string), app card for Maya.
5. Every device route marked [VPC] from a family without consent → 403 `consent_required`.
6. Every user route of the family/shared audiences that takes an id, called by Ana with the Lees' ids → 404 `not_found` (generated from the route table); Maya's device on Track routes (`/v1/device/policy`, `/v1/ingestion/event-batches`, `/v1/device/projects`, `/v1/sessions`) → 403 `not_available`.
7. Every sendable family email key (incl. `deletion_certificate`) rendered EN and FR to the seeded parents and sent through the family guard: no family, child or parent name, device name, app, domain, category or id in subject, text, HTML, From name, Reply-To or tags. The CI job also runs `test/integration/family-email-privacy.test.ts` and `test/family-email-guard.test.ts` (which covers the purge path of the deletion certificate).

**Result: passes** (7/7; Rust 2/2). Red → green: written after the stories it checks, so it was green on the first run except step 4 — step 3's day snapshot had replaced Maya's seeded day without apps (snapshot semantics, correct); step 3 now posts a whole day.

**CI:** new job `batch1-exit` ("Batch 1 exit (§10.4)") in `.github/workflows/ci.yml`: Postgres 16 service, Node 22 + Rust stable; runs the three API files, then `test -s $OPENKIN_EXIT_ENVELOPE` and `cargo test -p rd-agent-core --test family_rules_fixture`. **Required:** a workflow cannot make itself required — the repository admin must add "Batch 1 exit (§10.4)" as a required status check on `main` (branch protection). The exit file is also part of the regular API suite (`node` job). `apps/api/test/.out/` is git-ignored.

---

## Batch 1b summary and hand-off

**Done:** OK-108, OK-112, OK-113, OK-115a, OK-116a, OK-116b, OK-119, OK-120 and the Batch 1 exit test (migrations 042–044). With Batch 1a, all 18 Batch 1 stories are implemented.
**Counts:** API 254 → **340** tests (40 → 49 files); contracts 55 → **61**; web 33 → 33; Rust workspace 226 → **244** (`rd-agent-core` 170 → 186 unit + 2 integration). Typecheck, lint, `next build`, API build, `cargo fmt`, `clippy -D warnings` green.

**What Batch 2 must know**
1. **[VPC] is a route flag** (`config.vpc: true`), gated in `app.ts` for family organizations after auth and the audience gate. Every new `/v1/device/*` route of the family/shared audiences must set it (`consent.test.ts` fails otherwise). `makeFamily({consent: 'verified'})` for tests that are not about consent.
2. **Rules PUT needs `version`** (per document; 0 = not yet saved); 409 `stale_revision`. Sources are per sub-field (`daily_budget.sat`, `web.blocked_domains`). Grants (`rule_grants`) are unioned by the resolver; OK-123 writes them (and should add the revoke route) and calls `notifyChildInbox` / `notifyRulesChanged` (`family/service.ts`, `family/sync.ts`).
3. **Sync** is one LISTEN connection per API process; the one-concurrent limit is in-process. The shared Postgres limiter (heartbeat 2/min, usage 1/min, sync 1, requests 10/day) is still to build.
4. **Equal revision ⇒ identical bytes** (OK-115a, ADR-0008): a re-fetch of the same revision is refused by the agent because the server re-signs with a new `issued_at`. OK-115b/OK-156 must pick a fix (serve stored bytes per device and revision, or bump before `not_after`).
5. **The signer has one key**; the payload, fixture and Rust verifier handle a key set with rotation. OK-111 returns `signing_keys` at enrollment; the heartbeat's `key_rotation` (signed `type: key-rotation`) is OK-156.
6. **Usage**: `usage.v1` and `family-rules.v1` live in `packages/contracts/src/family-device.ts` (OK-118 exports JSON Schema from them). The CI-signed fixture `agent/crates/rd-agent-core/tests/fixtures/family-rules.v1.json` is regenerated with `UPDATE_FIXTURES=1` when the payload shape changes (the API test fails until then).
7. **Today**: `bonus_minutes` 0 and `open_requests` `[]` until OK-122/123; online = seen within 10 min; the web keeps working through an adapter in `apps/web/src/lib/api.ts` (`rd.family.today(id)` maps the new card) until OK-121 rebuilds the screen on `todayAll()`.
8. **Seed**: `seedFamilies(deps, app)` (`src/seed/families.ts`) is the data source for later screen tests; v2 (OK-147) adds requests, alerts and device states. Leo has no device on purpose.
9. **The schema-failure code is `validation_failed`** (architecture §5.1 says `validation`); decide once, API-wide.
10. **Ops:** branch protection must list "Batch 1 exit (§10.4)" as required; `SEEDED_CONSENT_ALLOWED` must stay unset in production; `SYNC_HOLD_MS` ≤ 25 s needs an ALB idle timeout ≥ 30 s.

---

# Batch 1 review fixes (implementer, after 04-code-review1, 04-code-review2, 04-code-counsel)

Strict TDD per fix group: the tests below were written first and run red, then the code made
them green. Where a test passed on its first run it is a **characterization** test of a gap the
reviewers found in coverage (not in behaviour), and is marked so.

**Red evidence (first run of each new test, before the fix):**
- 4a3ad2b: contracts `targets.test.ts` (module missing); API `usage-filter` 4 (URL targets answered `validation_failed`, not `forbidden_field`), `db-guard` 3 (near-miss forms stored; no CHECK), `visibility` 2 (CR2-12). The rules-save test in `protected.test.ts` went green with the contract change (its red is the contract test).
- 44e4da4: Rust 9 new tests did not compile (`OlderIssue`, `ValidityTooLong`, `Floor` pair); API `rules-revision.test.ts` (module `family/revision` missing). The snapshot test was re-run red by switching REPEATABLE READ off: `[1, false]` (new rules) vs the expected `[0, true]`.
- d20164f: `teen-boundary.test.ts` 4 red (boundary moved to 2028-11-01 / 2029-11-01; the next upload stored Sam's app).
- 87fc0c2: `usage-ingest.test.ts` 15 red (no `seq`, no `rejected_items`, no 413/`unsupported_minor`); `rules-revision` F6 test red (no `minor`/`accepts`).
- ca0bde6: `consent.test.ts` 4 red (gate open after a newer revoked record; transitions unrestricted; family-rules 403 after revocation); `family-email-guard` 2 red (family name in the email-change and signup emails).
- c40ba66: `platform-realm.test.ts` red (no platform pool); `migrate-no-transaction` 2 red; `lifecycle` export red (`uninstall_nonce_hash` exported).
- e4590cc: `family-rules-sync` CR1-6 2 red (hold not aborted; lost LISTEN not woken); `seed` CR1-11 red; `rules-api` CR2-15 2 red. Characterization (green at once): CR1-9 isolation body-id tests, CR1-10 `rd_app` UPDATE refusal, the CR1-6 real-socket hold test.

**Existing tests changed deliberately:** `usage-ingest` AC4 (a future video now drops alone, CR1-16) and `usage-filter` AC4 (a 201-character title is now cut to 200, not refused, counsel F5); every `usage.v1` body now carries `seq`; `consent` enumeration test accepts the three `rule_delivery` routes (CR2-4); the AC7 fixture is no longer written when missing (CR1-12) and was regenerated for `minor`/`accepts`; `createPlatformAdmin` in tests uses the platform pool (CR2-7); the fixture's consent record uses the test clock. No safety assertion was weakened.

**Suites after the fixes:** API **394 passed, 53 files** (was 340, 49); contracts **69** (was 61); web **33**; Rust rd-agent-core **195 unit + 2 integration** (was 186 + 2), workspace green with `cargo fmt`, `clippy -D warnings`; `pnpm -r typecheck` and `lint` green; web build green. **Batch 1 exit test green** (API typecheck, `batch1-exit` + every-family-email privacy + guard, 19 tests; Rust verifier on the fetched envelope).

**New deviations and ops actions:**
- Production now **requires** `SYSTEM_DATABASE_URL` and `PLATFORM_DATABASE_URL` (CR2-6, CR2-7). Terraform does not create these secrets yet (`infra/terraform/modules/secrets`, `ecs`): owner ops, before the next production deploy of this branch.
- `x-ok-sig` device request signatures are not implemented (CR2-14): owner OK-111 / OK-115b AC3; beta gate.
- The audit append-only trigger still accepts `session_user = rd_system` (CR2-6 last clause): see the table.

## Review resolution

| ID | Severity | Resolution |
|---|---|---|
| CR1-1 | Critical | **Fixed** 4a3ad2b: one normaliser (`targets.ts`) in the contract, rules saves, the protected check and the guard trigger (`rd_host_of`) plus canonical-form CHECKs (045). Tests cover `kidshelpphone.ca/chat`, `KidsHelpPhone.ca.`, `kidshelpphone.ca:443`, `https://…`, an IDN entry and an IDN look-alike. |
| CR1-2 | Major | **Fixed** 44e4da4: the signed payload is built in one REPEATABLE READ transaction. |
| CR1-3 | Major | **Fixed** 44e4da4: `not_after − issued_at > 8 d` refused; a retired key only for documents issued before `retired_at` and until `retired_at + 8 d`. |
| CR1-4 | Major | **Fixed** 44e4da4: documents ordered by `(revision, issued_at)`; same-revision refresh accepted, older refused; lost cache recovers by fetching; ADR-0008 v1.2. Rust + API tests. |
| CR1-5 | Minor | **Fixed** 4a3ad2b: `isProtectedApp` compares normalised (lower case). |
| CR1-6 | Minor | **Fixed** e4590cc: a dropped client ends the hold and frees the slot; `end`/`error` on the LISTEN connection wakes every waiter. |
| CR1-7 | Minor | **Fixed** e4590cc: comment in `tierAt`; guard tests stay away from boundaries. |
| CR1-8 | Minor | **Fixed** e4590cc: `tierChildOf` is the one place filling `pending_downgrade` (used by `childForTier` and `familyToday`, no extra query). |
| CR1-9 | Minor | **Fixed** e4590cc: body-id case (approval with another family's `child_id`) and a wider family-B snapshot. Characterization: no defect found. |
| CR1-10 | Minor | **Fixed** e4590cc: `rd_app` UPDATE of an audit row is refused (test). |
| CR1-11 | Minor | **Fixed** e4590cc: end-of-seed check covers both families, protected app ids, app-kind blocked attempts. |
| CR1-12 | Minor | **Fixed** 44e4da4: the fixture is written only with `UPDATE_FIXTURES=1`; missing fails. |
| CR1-13 | Minor | **Process, applied here:** red runs recorded above per commit. From Batch 2, commit `test:` before `feat:` where practical. |
| CR1-14 | Minor | **Fixed** c37c512: `validation_failed` kept; architecture §5.1 corrected. |
| CR1-15 | Minor | **Fixed** 44e4da4: `batch1-exit` typechecks the API (incl. type-level tests). |
| CR1-16 | Minor | **Fixed** 87fc0c2: a future video drops alone (`future_start`). |
| CR1-17 | Minor | **Fixed** c37c512: shared limiter carried into OK-156 AC6; the `max()` fold referenced from OK-110a AC2. |
| CR2-1 | High | **Fixed** 4a3ad2b (as CR1-1). |
| CR2-2 | High | **Fixed** 44e4da4 (as CR1-4), ADR-0008 v1.2; 9-day quiet-family Rust test, API refresh test. |
| CR2-3 | Medium | **Fixed** ca0bde6: latest decisive record wins; transition trigger keeps the legal record (049); ADR-0004 v1.2. |
| CR2-4 | Medium | **Fixed** ca0bde6: decided by ADR-0004 (rules keep flowing after revocation); `family-rules`, `sync`, `heartbeat` gated `rule_delivery`; architecture §5.3 corrected. |
| CR2-5 | Medium | **Fixed** ca0bde6: family organizations are always "Openkin" in action emails (email change, invites); signup verification no longer names the family. Partial vs the reviewer's "decide by sender org in the guard": the name is removed at the builder, test-enforced; a sender-org guard needs `verify_email`/`email_change` registry templates (E3, OK-3xx). |
| CR2-6 | Medium | **Fixed in part** c40ba66: the legacy console never lists, opens or patches a family (404); production requires `SYSTEM_DATABASE_URL`. **Deferred:** dates on legacy reasons and the `system_scope_entries_total{legacy}` page (OK-151, monitoring); `audit_logs_append_only` testing `current_user` only — the FK cascade of `organizations.purge` runs as the table owner, so the change needs the purge rebuilt on a definer first (E3 account closure). |
| CR2-7 | Medium | **Fixed** c40ba66: platform routes and auth on an `rd_platform` pool; operator tables revoked from `rd_app` except `id, display_name` (050). Terraform secret: ops (above). |
| CR2-8 | Medium | **Fixed** 87fc0c2: route body limit 1 MiB, lower per-day caps, 5,000 items per request, 413 `payload_too_large`. **Deferred:** multi-row `unnest` inserts (counsel L1, OK-153 performance) and the shared token bucket (OK-156 AC6). |
| CR2-9 | Medium | **Fixed** d20164f: monotonic boundary trigger (047); no 422 needed — the edit is accepted and the teen stays a teen. OK-142a owns the only override. |
| CR2-10 | Medium | **Fixed (documented + tooling)** c40ba66: `-- migrate: no-transaction` support and README "Locks"; 035/036/040 recorded as needing the two-step form or a measured window before a populated production run. Rewriting 035/040 is deferred: they have already run in every environment, and forward-only migrations can't be edited in place. |
| CR2-11 | Low | **Fixed** 4a3ad2b: both guard triggers fail closed. |
| CR2-12 | Low | **Fixed** 4a3ad2b: `shapeAlert`/`shapeNotification` take the shield and drop protected entries. |
| CR2-13 | Low | **Fixed** (1) and (3) in 44e4da4 (fsync, fail-closed floor, duplicate next key refused). **Deferred** (2) trusted time to OK-115b AC6 (the agent runtime that holds the clock). |
| CR2-14 | Low | **Deferred** (recorded deviation): `x-ok-sig` to OK-111 / OK-115b AC3, beta gate. |
| CR2-15 | Low | **Fixed** e4590cc: catalogue keys EN/FR for `stale_revision`, `rule_conflict`, `not_family`. |
| CR2-16 | Low | **Deferred** to OK-153 (performance at 10k families): builder `organization_id` predicates, device FK index, keyed waiter map, list paging. No correctness impact at family scale. |
| CR2-17 | Low | **Fixed** c40ba66: export drops `uninstall_nonce_hash`. |
| CR2-18 | Low | **Deferred** to the next OK-103 lint pass: a lint over `information_schema` grants needs an allow-list of every Track global table (OK-404 Track trim shrinks it first). |
| Counsel F1 | Fix now | **Fixed** 44e4da4 (+ c37c512 OK-115b ACs): pair ordering, floor format, lost-cache recovery, revision bumps on child edits, protected-list edits (trigger) and the teen switch (job `family.teen_switch`). Scheduled re-fetch and `protected_list_version` in the heartbeat: OK-115b AC5 / OK-156. `child.category_tier_from` in the payload: deferred to OK-115b (offline switch at midnight). |
| Counsel F2 | Fix now | **Fixed** d20164f. |
| Counsel F3 | Fix now | **Fixed** 4a3ad2b. |
| Counsel F4 | Fix now | **Fixed** 87fc0c2: required `seq`, `stale_snapshot`, advisory lock (no 500 under concurrency). Skew correction from `server_time − sent_at`: deferred to OK-117 (needs the agent's trusted time). |
| Counsel F5 | Fix now | **Fixed** 87fc0c2 + c37c512: retry classes in the contract and architecture, per-item validation, title cleaning, minute clamps, size bounds. |
| Counsel F6 | Fix now | **Fixed** 87fc0c2 + c37c512: `minor` + `accepts`, `unsupported_minor`, rules written in the contract header and architecture §5.4. CI additive-only check on exported JSON Schema: OK-118. |
| Counsel F7 | Fix now | **Fixed (contract + server)** 87fc0c2 + c37c512: the child's day is the profile timezone on server time. Agent trusted time: OK-115b AC6. |
| Counsel L1–L12 | Later | **Deferred** to the stories counsel names (OK-153, OK-140, OK-121, OK-117/125, before titles on, the shared limiter, OK-110a, OK-156); L12 resolved by CR1-14. |

---

# OK-162 (Batch 2, v1.2): HIG tokens

Re-bases `apps/web` (and the email templates) on the Apple HIG tokens of `docs/design/design-system.md` §1 (ADR-0017, NFR-22). Strict TDD: every test below was written first and run red; not committed (the lead commits, `test:` before `feat:` per CR1-13).

**Tests added (written first)**
- `apps/web/src/styles/tokens.test.ts` (AC1, AC4): parses `tokens.css` (top-level `:root` = light, `:root` under `@media (prefers-color-scheme: dark)` = dark) and compares 15 light and 10 dark values with a copy of the §1 tables; the copy is itself checked against `design-system.md` (each `` `token` `` row must hold the value), so a spec revision that changes a value fails the test. Also the system font stack, `--bg-bar-blur: blur(20px)`, layout tokens (16px margin, 44px target, 10px cell, 12px button, 260px sidebar, 49px tab bar), and WCAG contrast computed in the test (`src/lib/contrast.ts`): `label.secondary`, `label`, `tint`, `destructive` on `bg.grouped` and `bg.cell`, light and dark, ≥ 4.5:1; success text; white on a filled tint; tint on `tint.soft`; the tint is 5.49:1 on white (rev 1 note).
- `apps/web/src/styles/no-legacy-brand.test.ts` (AC2, AC5, NFR-5): a grep over `apps/web/src`, `apps/web/public` and `next.config.ts`: no Figtree, no `#FFF7EC`, no `next/font/google`, no `fonts.googleapis.com` / `fonts.gstatic.com`; no "9:41" status bar and no status-bar / home-indicator markup.
- `apps/web/src/components/hig/hig.test.tsx` (AC3): render tests (`react-dom/server`) of `InsetGroupedSection` / `InsetGroupedRow` (a region named by its h2 header, rows as a list, link rows with a decorative chevron, plain rows, footer after the cells), `LargeTitleHeader` (one h1, eyebrow above, description, actions) and `TabBar` (a named nav landmark, one link per tab, only the current tab `aria-current="page"` with the filled glyph, decorative glyphs, `as="div"` inside another landmark, `hidden`, no home indicator).
- `apps/web/src/lib/misc.test.ts`: `familyTabs()` (AC3, AC7): Today, Rules, Connect, Account, each also a sidebar page; one current tab by the longest path (a child's page is under Today).
- `apps/api/test/email-hig.test.ts` (AC6): every sendable `familyEmail` template in EN and FR, `notificationEmail`, `actionEmail` and `certificateEmail`: `#F2F2F7` background, a `#FFFFFF` cell with radius 10, the system font stack, `#000000` labels, `#6C6C70` secondary text, the `#B4460C` filled button with white text and radius 12; none of cream, Figtree, Inter Tight, JetBrains Mono, the old greys, or a Google Fonts URL.
- `tests/e2e/specs/hig.spec.ts` (AC5, AC7): desktop: the Main navigation is 260px and the tab list hidden; phones: the tab bar is fixed to the bottom, ≥ 49px with 44px tabs, reads Today | Rules | Connect | Account, marks the current tab, navigates, and hides under the open menu sheet; body background `rgb(242, 242, 247)`, `--tint` `#b4460c`, the system font; no request to Google Fonts, no "9:41" or status-bar / home-indicator element; Settings has the "Account" inset grouped section. `tests/e2e/specs/a11y.spec.ts`: axe on Settings (grouped list, large title, tab bar on phones), in the three projects.

**Red → green.** Red: web **52 failed / 43 passed (95)** plus `hig.test.tsx` failing to import (components missing); API `email-hig` **44 of 44 failed**. Green: web **111 passed (10 files)** (was 36 in 7); API `email-hig` 44 passed; the email suites (`email-hig`, `family-email-guard`, `family-email-types`, `family-notifications`, `integration/family-email-privacy`, `integration/batch1-exit`, `commerce`, `lifecycle`) **84 passed (8 files)**; full API **439 passed (54 files)**; web typecheck, lint and `next build` green; API typecheck green. E2E (`pnpm e2e`): first run 5 failed (my e2e test measured the tab list instead of the bar; axe found "Jump to…" secondary text on `fill`, 4.2:1), fixed; final run **60 passed, 39 skipped** (`test.fixme` Batch 2 journeys), 0 failed.

**Decisions**
- `tokens.css`: the HIG tokens as custom properties (`bg.grouped` → `--bg-grouped`, …), dark under `prefers-color-scheme: dark`, `color-scheme: light dark`. The app's older names (`--text`, `--surface`, `--glass*`, `--action-red`, `--link`, `--brand-red`, `--canvas`, `--backdrop`, `--ink-*`, …) are kept as aliases of the HIG tokens, so every page re-bases without a page-by-page rewrite. `--brand-red` (dots, markers) is the tint, per rev 1; the lamp is for the brand mark only (login aside dashes).
- Dark values the spec's dark table does not give, chosen for ≥ 4.5:1 on dark cells: `--success: #30D158`, `--tint-pressed: #FFA574`; `--on-tint` is ink in dark (white on `#FF8A4C` is below 3:1, design-system.md §3). The count badge stays `#D70015` with white text in both modes (`--badge-count`).
- Fonts: `next/font/google` (Inter, Inter Tight, JetBrains Mono) is removed from the root layout; `--font-ui` is the spec's system stack, naming `Inter` only as an installed font. Production and the build fetch no font (NFR-5).
- Shared components in `apps/web/src/components/hig/`: `InsetGrouped.tsx`, `LargeTitle.tsx`, `TabBar.tsx`, `hig.module.css`. `PageHeader` now renders `LargeTitleHeader` (every page gets the large title; text and h1 unchanged). Settings opens with an "Account" inset grouped section (Email, Role; new EN/FR keys).
- Shell: at ≥ 1024px the existing nav is the 260px sidebar (source list: Footnote section headers, 44px rows, the current row filled with the tint, plain tint "Sign out"). Below 1024px: a navigation bar (bar material, plain tint "Menu") with the menu sheet, and the `TabBar` (`familyTabs()`) rendered **inside the same `<nav aria-label="Main">`**, hidden while the menu sheet is open, so the e2e's single-navigation and single-link selectors still hold. The bar material sits on a `::before` layer because a `backdrop-filter` on the nav would make it the containing block of the fixed tab bar. `--chrome-bottom` lifts the Rules save bar and the main padding above the tab bar. `viewport-fit=cover` and safe-area insets; theme colour from `bg.bar`. No status bar or home indicator is drawn.
- Restyled on tokens (no layout or copy change): buttons (filled tint, tinted, gray, destructive; radius 12, 17px), cards as cells (radius 10, no glass), segmented control (fill track, white selected segment), badges, banners, tables (Footnote headers, hairlines), meter (8px fill track, tint fill), dialogs and palette (sheet/alert radii, 40% dim), notification bell (plain tint glyph, HIG count badge).
- The brand SVGs in `public/brand/` had a cream house glyph; it is now white (the AC's "no cream in apps/web"). The sidebar shows the colour logo, and the reversed logo in dark mode.
- Emails (`apps/api/src/email/templates.ts`): one `page()` frame and one `layout()` on the HIG light tokens (email clients ignore most dark-mode CSS) for `familyEmail`, `notificationEmail`, `actionEmail`, `certificateEmail` and the (business) `invoiceEmail`. Content, links, the family guard and the privacy rules are unchanged.

**Deviations and notes**
- AC3 asks for "a story in the component gallery and an axe pass": `apps/web` has no component gallery and no component-level axe harness (axe runs only in Playwright, `@axe-core/playwright`). The components have render tests, and axe runs on the pages that use them (Today, Rules, Settings, in desktop, iPhone 14 and Pixel 7).
- Sign-out race (not caused by this story, seen once): in the second e2e run, `auth.spec.ts` "signing out ends the session" failed once on desktop: a request answered 401 after logout and `api.ts` redirected to `/login?next=%2Ffamily` before `signOut` navigated to `/login`. It passed in the other two full runs and 8 of 8 repeats (`--repeat-each 8`). It should be fixed separately (e.g. suppress auth redirects once sign-out has started).
- design-system.md §1 still says the tint is "5.6:1 on white"; the measured value is 5.49:1 (rev 1 corrects it; the test asserts 5.49).

**Files changed**
- Web: `src/styles/tokens.css`, `src/styles/globals.css`, `src/app/layout.tsx`, `src/components/shell/{AppShell.tsx, shell.module.css, bell.module.css, palette.module.css}`, `src/components/ui/{Layout.tsx, ui.module.css, dialog.module.css}`, `src/components/family/family.module.css`, `src/app/login/login.module.css`, `src/app/(app)/me/settings/page.tsx`, `src/lib/nav.ts`, `src/lib/messages/{en,fr}.ts`, `public/brand/{openkin-mark, openkin-logo-color, openkin-logo-reversed}.svg`, `vitest.config.ts` (`.test.tsx` and the `@/` alias); new `src/components/hig/{InsetGrouped.tsx, LargeTitle.tsx, TabBar.tsx, hig.module.css, hig.test.tsx}`, `src/lib/contrast.ts`, `src/styles/{tokens.test.ts, no-legacy-brand.test.ts}`; `src/lib/misc.test.ts` extended.
- API: `src/email/templates.ts`; new `test/email-hig.test.ts`.
- E2E: new `tests/e2e/specs/hig.spec.ts`; `tests/e2e/specs/a11y.spec.ts` (Settings).

---

# OK-163a (Batch 2, v1.2.2): removal protection server core

Server side of PRD FR-7, FR-7b and FR-87 (ADR-0016, architecture §6.6 and §16.1), with the binding recheck decisions RC14-1 (signed `removal_protection: 'off'` is a release row; consent revoked or rejected keeps `active` + `'off'`), RC14-2 (step-up on the toggle too), RC14-5 (trusted time), RC14-7 (`removal-started` by approval or code) and RC14-9 (default from `REMOVAL_PROTECTION_DEFAULT`, `'off'`). Strict TDD; not committed (the lead commits, `test:` before `feat:`). The parent alert for `removal_attempt` and the removal request exemption are OK-163b.

**Tests added (written first)**
- `packages/contracts/test/removal-protection.test.ts`: `familyRulesPayloadV1` accepts the four optional fields and `released` (and refuses malformed values); `protectionUntil` at month and year boundaries; `removalProtectionPut`, `removalStartedRequest` (`{via:'approval'}` | `{via:'code', counter}`), `deviceEventsRequest` (the seven `removal_attempt` kinds, strict), `removalCodeResponse`; `protectionState` over the **shared vectors**.
- Shared vectors (read by TS **and** Rust): `agent/crates/rd-agent-core/tests/fixtures/removal-protection.v1.json` (17 release-table cases: ended, released, paused/ending never, signed off, no field, open/closed/over-long approval window, lapse at exactly and past `not_after` + 7 d, `protection_until` incl. a year boundary) and `removal-code.v1.json` (10 own 600-s vectors computed independently with Python `hmac`, plus RFC 6238 appendix B SHA-256).
- Rust `rd-agent-core`: `src/removal.rs` unit tests (release table; `TrustedClock` = highest verified `issued_at` + monotonic elapsed, never decreasing, standing still across a reboot, a wall clock 16 days ahead releasing nothing; `FileTrustedTime` only moves forward and fails closed on a bad file; the code: 8 digits of the 600-s step, current step only, once only, 5 wrong → 15-min lock on trusted time that survives a restart, malformed = wrong); `family_rules.rs` "accepts the removal fields and the released state"; new `tests/removal_vectors.rs`; `tests/family_rules_fixture.rs` now requires the new signed fields.
- API `test/removal-code.test.ts` (shared vectors), `test/removal-protection.test.ts` (27: schema, secret, signed fields, step-up, approval, code, switch, release states, `removal-started`, events; two-family 404 on each route), new `test/log-scrubbing.test.ts` (there was no log-scrubbing test yet; the app's production logger to memory: no code, secret, credential or cookie on success, 403 and 429). Extended: `lifecycle.test.ts` (no `removal_secret_enc` in exports), `isolation.test.ts` and `integration/batch1-exit.test.ts` step 6 (the generated sweeps now include `devices/:id`).

**Red → green.**
- Contracts: red 24 failed / 3 passed → green **96** (was 69).
- Rust: red 13 failed (`todo!()` bodies; the `family_rules` test did not compile without the fields) → green; one test bug fixed on the way (its 5th malformed code correctly triggered the lockout). The vector test was shown red by tampering one code and one expectation, then restored. `family_rules_fixture` red (no `removal_protection` in the old fixture) → green after `UPDATE_FIXTURES=1`. **`rd-agent-core` 209 unit (was 196) + 2 fixture + 2 vector tests**; `cargo fmt`, `clippy --workspace --all-targets -D warnings` green.
- API: red — `removal-code` 11 failed (no `removalCode`), `removal-protection` failed to import `family/removal`, `log-scrubbing` 1 (the logger ignored a stream), `lifecycle` export red once the column existed (until `removal_secret_enc` was dropped from exports), `batch1-exit` step 6 red ("no other-family id for devices/:id"). Test bugs fixed on the way: the "next code" test moved the clock past the step-up window before calling; `bigint` arrives as a number and `timestamptz` as a string from this pool; the incident test counted the misuse test's `released` device. First full run: 3 expected failures — the route-audience snapshot (five new routes, reviewed and updated), the AC7 fixture shape (regenerated with `UPDATE_FIXTURES=1`), `isolation.test.ts` (the new PUT needs a valid body so the 404 comes from ownership).

**Decisions**
- **Migration 051** (+ **052**, `-- migrate: no-transaction`, VALIDATE only): `devices.removal_secret_enc bytea`, `removal_secret_version int`, `removal_protection text NOT NULL DEFAULT 'off'` (CHECK on/off), `last_removal_counter bigint`; CHECKs added `NOT VALID` on the populated Track table (README "Locks") and validated in 052. New `device_removal_approvals` (`organization_id, device_id, approved_by, approved_at, expires_at, via app|code, counter, request_id, started_at`) and `device_removal_events` (`organization_id, device_id, kind, at, received_at`), both FORCE RLS + `tenant_isolation` + composite FK to `devices` (the OK-103 lint passes). Rollback note in the header.
- **Lifecycle columns (beyond the brief, needed):** nothing stored a device lifecycle (the signed state was hard-coded `active`), so 051 adds `devices.lifecycle_state` (`active|ending|ended|paused|released`), `lifecycle_reason`, `lifecycle_at`, and `credential_status` gains `suspended` (arch §6.6). `rd_auth_device` returns the lifecycle; a device whose credential is no longer active still gets **`GET /v1/device/family-rules` only** (route flag `lifecycleDelivery`) for 7 days when its state is `ended`, `released` or `paused`; every other route stays 401 `device_revoked`.
- **Secret:** 32 random bytes, sealed with the repo's at-rest scheme (`encryptSecret`, AES-256-GCM with `APP_ENCRYPTION_KEY`, the `v1.iv.tag.ct` form) and stored as bytes. OK-111 is not built (`/v1/devices/enroll` is Track's), so `issueRemovalSecret` is called by the test fixture `enrollDevice` (returns `removalSecret` once) with `TODO(OK-111)` there and in `devices/service.ts` `enroll`. The first issue sets `removal_protection` from `REMOVAL_PROTECTION_DEFAULT` (config `removalProtectionDefault`, `on|off`, default `off`; anything else refuses to start). Exports drop `removal_secret_enc`.
- **Signed rules:** `removal_protection` (forced `'off'` while consent is `revoked`/`rejected`, RC14-1; the lifecycle stays `active`), `removal_allowed_until` (latest open `via:'app'` approval of **this** device only), `removal_secret_version` (0 if none), `protection_until` = `adultOn(birth)`, and the stored lifecycle with its reason. Approvals, toggles and lifecycle changes bump the revision (`bumpRevision` reasons `removal`, `lifecycle`), which wakes held syncs.
- **Step-up:** `user_sessions.authenticated_at` (nullable; NULL = never fresh), set by `createSession` (sign-in) and by MFA verify, MFA enrolment confirm and recovery-code use; `rd_auth_session` returns it (`UserActor.authenticatedAt`). `assertStepUp`: ≤ 5 min, never for API tokens, else 403 `step_up_required` (EN/FR key `error.step_up_required`). Each route checks ownership (404) first, then step-up, then writes.
- **Code:** `removalCode`/`removalCounter` in `lib/crypto.ts` (RFC 6238, HMAC-SHA-256, 8 digits, 600 s). Idempotent within a step; `next` with < 120 s left. Rate limit per session (`REMOVAL_CODE_RATE_LIMIT_PER_MINUTE`, default 10, `@fastify/rate-limit`). Audit `family.removal_code_viewed` with the actor and the counters, never the code. Co-parents get `notify(category 'security', template 'account_security', ref device)`: generic text, no child data in the email (test). Each shown step is recorded as a `via:'code'` approval row.
- **RC14-7 `removal-started`:** `{via:'approval'}` needs an open `app` row; `{via:'code', counter}` needs an unused `code` row for that counter (i.e. a parent was actually shown that step's code — a bare counter is computable by anyone) and `counter > last_removal_counter`. Either sets `started_at`, `lifecycle_state 'ended'`, reason `removed_with_approval`, `credential_status 'revoked'` (the FR-20 revoke), audits, bumps; else 409 `no_removal_approval`. `via:'code'` rows never reach the signed rules.
- **Release states:** `suspendForMisuse` (service + fixture until OK-308): `released` (reason `misuse`) on each device, audited, **then** `credential_status 'suspended'` (audit order tested). `containIncident(deps, orgId | '*')`: `paused` (reason `incident`) + suspended, never `released`; `'*'` runs through `forEachOrganization` with the new registered scope reason `family.incident_containment`. PUT `{state:'on'}` while consent is revoked/rejected → 409 `consent_not_verified`. Turning protection off also notifies co-parents (RC14-2's suggestion).
- **Device events:** new `POST /v1/device/events` (no device events route existed) stores `removal_attempt {kind, at}` in `device_removal_events`; strict schema, `at` within −31 d / +10 min. Both new device routes are `vpc: true` (not `rule_delivery`).
- **Rust:** `FamilyRulesDocument` gains the four optional fields (`released` already parsed: `state` is a string); new module `removal` (`protection_state`/`ProtectionView`, `TrustedClock`/`TrustedTime`/`FileTrustedTime`, `code_counter`, `removal_code` on a hand-rolled HMAC over `sha2`, `RemovalCodeVerifier`/`CodeEntryState`/`CodeError`); `write_atomic` shared with `FileFloor`. Not wired into the agent runtime (OK-115b / E2).

**Deviations / for OK-163b and later**
- A document **without** `removal_protection` is treated as **off** (`not_configured`): nothing to hold, and there is no secret for a code. The server now always sends it.
- `protection_until` is compared at **00:00 UTC** of that date (not the child's timezone).
- No iOS 409 on the code route: `devices.os` admits no iOS device yet (E8); the route answers 409 `no_removal_code` for a device without a secret.
- The FR-20 path here is the credential revoke; silence monitoring and its informational wording (AC9 second half) are not built yet. Child/device removal and aged-out still don't issue a signed `ended` (their stories).
- No step-up **re-authentication** route yet: a parent re-signs in. OK-164 needs a "confirm it's you" endpoint (password / MFA) that refreshes `authenticated_at`.
- `TrustedClock` anchors on `issued_at` (as specified), not `server_time`.

**Suites:** API **479 passed (57 files)** (was 439, 54); contracts **96** (was 69); Rust `rd-agent-core` 209 + 2 + 2; API and web typecheck, web lint, `cargo fmt`, clippy green; Batch 1 exit 7/7 with the Rust envelope step; migration lint green. **E2E (`pnpm e2e`): 60 passed, 39 skipped (the `test.fixme` Batch 2 journeys), 0 failed** — unchanged from OK-162.

**Files changed**
- Contracts: `src/family-device.ts`, new `src/removal-protection.ts`, `src/index.ts`; new `test/removal-protection.test.ts`.
- API: new `src/db/migrations/051_removal_protection.sql`, `052_removal_protection_validate.sql`, `src/modules/family/removal.ts`; `src/modules/family/{service.ts, revision.ts}`, `src/modules/family-routes.ts`, `src/modules/auth/{service.ts, identity.ts}`, `src/modules/devices/service.ts` (TODO), `src/modules/lifecycle/service.ts`, `src/app.ts`, `src/http.ts`, `src/context.ts`, `src/config.ts`, `src/lib/crypto.ts`, `src/db/system-scope-registry.ts`, `src/i18n/messages/{en,fr}.ts`, `.env.example`; tests: new `removal-protection`, `removal-code`, `log-scrubbing`; `fixtures/index.ts`, `lifecycle`, `isolation`, `integration/batch1-exit`, snapshot `route-audiences.json`.
- Rust: new `src/removal.rs`, `tests/removal_vectors.rs`, `tests/fixtures/removal-{protection,code}.v1.json`; `src/family_rules.rs`, `src/lib.rs`, `tests/family_rules_fixture.rs`, regenerated `tests/fixtures/family-rules.v1.json`.

---

# OK-164 (Batch 2b, v1.2.2): removal protection screens

The parent's side of PRD FR-7 and FR-87 (boards Protection, AllowRemoval and Rules; NFR-21, NFR-22): the Removal protection page, the Allow removal sheet, the Rules › Removal protection row, and "Confirm it's you" (step-up) with the API route it needed. Test first; not committed (the lead commits). OK-163b (attempt alert, `removal` request) and OK-124 (Requests) are not built, so the sheet opens from the device page (`TODO(OK-163b/OK-124)` in `AllowRemovalSheet.tsx`).

**Tests added (written first)**
- API `test/step-up.test.ts` (5): a stale session gets 403 `step_up_required`, `POST /v1/auth/step-up {password}` sets `authenticated_at` and the retried code route answers 200, audited `auth.step_up` success; a wrong password → 401 `step_up_failed` (not `unauthenticated`), an audit row `denied`, the session stays stale, the password is never written; no session → 401, a bad body → 400; an MFA account needs its code (none → 401 `mfa_code_required`, a wrong one → 401 `step_up_failed`, the right one → 200); rate-limited like sign-in, per session (429 after the limit; another parent's session unaffected).
- API `test/family-devices.test.ts` (7): `GET /v1/family/devices` lists only this family's children's active devices, by child, with `protection` (`protected`, `not_protected`, `turned_off` with its time), `parent_code` and an open approval's end; ended devices left out; no removal secret → no code; consent revoked → `protection_locked: 'consent'` and everything off; **no attempt kind in the response** after a stored `removal_attempt` (AC6).
- API `test/seed.test.ts` (+1, +1 assertion): each seeded computer has a removal secret (version 1) and the configured default; a second seed run does not rotate it.
- Contracts `test/removal-protection.test.ts` (+2): `stepUpRequest` (password, optional 6-digit code, strict); `removalProtectionSummary`.
- Web `src/lib/removal.test.ts` (16): `runWithStepUp` (no prompt when not needed; prompt then **one** retry; cancel → nothing done, no retry; a second `step_up_required` is thrown; other errors pass through), the step-up error wording, the device line per platform and state (Mac/Windows/other computer admin escape, iOS Screen Time, Android "alert, not a lock", not protected, turned off, "Removal allowed until"), EN and FR; the code as `1234 5678`; `canShowCode` (never iOS); which code is visible (current, then next, then none); "On for 2 of 3 devices" (EN, FR); grouping by child.
- Web `src/components/family/protection.test.tsx` (18): the HIG `Sheet` (modal named by its title, decorative grabber, Cancel leading, confirming action at the bottom, **nothing rendered while closed**); `StepUpSheet` (password with `current-password`, MFA field only with MFA, filled submit, failure as an alert); `ProtectionList` (a section per child; "On" with Allow removal and Turn off, "Turn on" — each naming its device; the parent-code rows; consent lock disables every Turn on with the reason; no attempt kind anywhere; empty state); `AllowRemovalView` (two radio options with allow first and checked, the filled button follows the choice, "Don’t allow"; iOS: allow only with the Family Sharing line and no code; the expiry; the 8-digit code with "Expires in 09:00" and the next code; an expired code is gone).
- E2E `tests/e2e/specs/removal-protection.spec.ts` (2 tests × desktop Chromium, iPhone 14, Pixel 7): the parent's session is aged 10 minutes in the database (by the cookie's hash), they turn protection on for a seeded computer through the confirmation and "Confirm it’s you" (a wrong password first: refused in the sheet, still signed in), allow removal for 10 minutes and see "Removal allowed until hh:mm", show a code (8 digits, not in the URL or web storage), close the sheet, and the code is gone from the page; axe (0 serious or critical) on the page, the step-up sheet, the Allow removal sheet and the code. Rules › Removal protection shows the summary and opens the page. Each project uses its own family's computer (Ana: Maya’s MacBook; Marc: Sam’s Windows laptop; Jin: Ada’s laptop) so the parallel projects don't race.

**Red → green.**
- API: red 12 failed / 0 passed (404 "Route not found" for both routes) → green 12; seed red 2 (no secret; the idempotence assertion) → green; full run: the route-audience snapshot (two new routes, reviewed and updated). One test fix on the way: `turned_off_at` comes from the audit row, stamped by the database clock, not the test clock; the step-up rate-limit test's limit was raised because sign-ins share it.
- Contracts: red 2 failed → green **98** (was 96).
- Web: red (both files failed to import: `./removal`, `@/components/hig/Sheet` absent) → green **145** (was 111); typecheck and lint green (two `react-hooks` errors fixed on the way: state reset on reopening moved out of an effect, no `Date.now()` in render).
- E2E: the spec was written after the components (the deviation below) and passed on its first run; it was then shown red by a mutation that removed the code's clearing on close (Sheet content kept, phase not reset) → 1 failed, restored → green. The first full run caught an axe `label-content-name-mismatch` (serious) on the parent-code row on iPhone 14 (`aria-label` "…code for <device>" vs visible "…code <device>"): fixed by naming the row by its visible text; unit test and spec updated. Repeated ×3 serially: 18/18.

**Decisions**
- **`POST /v1/auth/step-up`** (audience `shared`, auth `user`): `{password, code?}`; checks the password, then the TOTP when the account has MFA; sets `user_sessions.authenticated_at = now`; audits `auth.step_up` (`metadata.factor`), failures outside the transaction (as MFA verify does); API tokens → 403. Failures are 401 **`step_up_failed`** / **`mfa_code_required`**, never `unauthenticated`, so the web client (which redirects on `unauthenticated`) keeps the parent signed in; the client also calls it with `redirectOnAuth: false`. Rate limit `AUTH_RATE_LIMIT_PER_MINUTE`, keyed per session like the code route.
- **`GET /v1/family/devices`** (new, not in arch §16.1): nothing returned a device's protection to a parent. `protection` is from the signed switch (`removal_protection`), with `turned_off` = the device's last `family.removal_protection_changed` audit row says `off`; while consent is revoked or rejected everything reads off and `protection_locked: 'consent'`. It holds no attempt (AC6). The heartbeat's effective state (`protection_state`, RC14-3) has no column yet (OK-129), so the line can't say "the agent reports unsupported".
- **Seed:** `issueRemovalSecret` (OK-163a) for each seeded computer, once, so the e2e can show a code.
- **Web:** `src/lib/stepUp.ts` (`runWithStepUp`), `useStepUp()` + `StepUpSheet` (reusable: any action that may answer `step_up_required` goes through `run`), the HIG `Sheet` (`components/hig/Sheet.tsx`: native `<dialog>`, grabber, Cancel, centred title, full-width filled bottom buttons; from the bottom edge on phones, a centred card from 600 px), `ProtectionList`, `AllowRemovalSheet` (`AllowRemovalView` + its calls), `RemovalProtectionRow`, page `/family/protection`. The code is held in the sheet's state only and dropped three ways on close (the close handler, the reopen reset, and the Sheet rendering nothing while closed). The countdown ticks each second while a code shows; the next step's code shows when the API sends it, and takes over when the current step ends.
- **Copy** (EN, FR; `rp.*`): "Only a parent can remove Openkin…", "Allow for 10 minutes", "Show a one-time parent code", "Confirm it’s you", "Don’t allow", per-platform lines from FR-7b.

**Deviations**
- **E2E not written first:** the API and unit tests were red first; the Playwright spec came after the components, and its teeth were shown by a mutation (above).
- **Step-up is on demand:** the app calls the action and prompts on 403 `step_up_required` (then retries once), rather than checking the session's age first; the server is the only clock. Password and TOTP only: there are no passkeys yet.
- **Controls:** the board's "On ✓" / "Turn on", plus plain "Allow removal" and "Turn off" buttons for a protected device, instead of a switch; each change goes through a confirmation that names the device (the existing modal `Dialog`, not a new HIG alert).
- **Rules row:** the Rules page is a form, not a settings list, so the row is a new inset grouped section ("Protection") under it; the same row is on Connect (AC1, Connect → Protection).
- **Consent lock:** the server answers 409 `consent_not_verified` (OK-163a) where arch §16.1 says 403 `consent_required`; the page disables Turn on with the reason, so the parent never sees either.
- **No child's note** in the sheet (no request yet); no iOS device exists (`devices.os`), but the iOS rules (no code, the Family Sharing line) are in and unit-tested.
- E2E runs here used a separate database and ports (`E2E_DATABASE_URL=…/openkin_e2e_ok164`, `E2E_API_PORT=4164`, `E2E_WEB_PORT=3164`), and the API tests `TEST_DATABASE_URL=…/openkin_test_ok164`, because other agents were using the shared ones at the same time.

**Suites:** API **492 passed (59 files)** (was 479, 57); contracts **98** (was 96); web **145** (was 111); typecheck (api, web, contracts), web lint, API and web builds green. **E2E (`pnpm e2e`): 66 passed, 39 skipped (the `test.fixme` Batch 2 journeys), 0 failed** (was 60).

**Files changed**
- Contracts: `src/removal-protection.ts` (`stepUpRequest`, `StepUpResponse`, `FamilyDeviceDTO`, `FamilyDevicesResponse`, `removalProtectionSummary`); `test/removal-protection.test.ts`.
- API: `src/modules/auth/{service.ts, routes.ts}` (step-up), `src/modules/family/removal.ts` (`listFamilyDevices`), `src/modules/family-routes.ts`, `src/seed/families.ts`; new `test/step-up.test.ts`, `test/family-devices.test.ts`; `test/seed.test.ts`, snapshot `test/snapshots/route-audiences.json`.
- Web: new `src/app/(app)/family/protection/page.tsx`, `src/components/hig/{Sheet.tsx, sheet.module.css}`, `src/components/family/{StepUpSheet.tsx, ProtectionList.tsx, AllowRemovalSheet.tsx, RemovalProtectionRow.tsx, protection.module.css, protection.test.tsx}`, `src/lib/{stepUp.ts, removal.ts, removal.test.ts}`; `src/lib/api.ts`, `src/lib/messages/{en,fr}.ts`, `src/app/(app)/family/{rules,connect}/page.tsx`.
- E2E: new `tests/e2e/specs/removal-protection.spec.ts`.

---

# Review fixes (v1.2): OK-162, OK-163a and OK-164

Fixes for `04-code-review1-v1.2.md` (CR1v-n) and `04-code-review2-v1.2.md` (CR2v-n), with the lead's decisions. Test first throughout: each new test was run red on the code as it stood, then the code was fixed. Not committed (the lead commits). Per-finding dispositions and the proving tests are in the "Resolution" section of both review files. The API tests used a private database (`TEST_DATABASE_URL=…/openkin_test_fix`), and the e2e used `E2E_DATABASE_URL=…/openkin_e2e_fix`, `E2E_API_PORT=4170` and `E2E_WEB_PORT=3170`.

**Red → green.**
- **Rust:** new API stubs first (the old step, a no-op latch), then 6 behavioural failures: the 8-hours-asleep code, the approval's `issued_at`, the inclusive lapse and the three latch tests. Then green. The lifecycle-only tests were compile-red. The shared vector failed on the "exactly" boundary until the vectors were updated. Mutant M5 re-applied: the new trusted-time test fails.
- **Contracts:** 7 failed → green, **106** (was 98).
- **API:** 18 new or changed tests failed (AC1 columns; 403; the 422 window; protection_until; four lifecycle-only cases; the code proof; `removal_allowed_issued_at`; two notice tests; enrolment; the events limit; invite, signup and password freshness). `email-hig` would not load until the new templates had copy. Then green.
  - Expected follow-on failures, updated with the change: the registry lists (`family-email-guard`, `family-email-privacy`: 5 → 7 sendable); `family.test.ts` "removes a child" (the device now gets a signed `ended` for 7 days instead of 401); `family-email-guard` "every exported builder" (the frame moved to `email/frame.ts`, which isn't a builder).
  - Mutants M2, M3 and M4, and dropping the code check, each re-applied in turn: each makes its test fail. All restored.
  - The `family-rules-ended.v1.json` fixture failed as "missing" until `UPDATE_FIXTURES=1`.
- **Web:** 5 token/CSS tests failed and the consent-lock test failed → green, **160** (was 145). Mutant M6 re-applied: 2 tests fail.

**Decisions**
- **Migration 053** (+ **054**, no-transaction, VALIDATE only):
  - `devices.protection_state` / `protection_reason` with no default, CHECKs `NOT VALID` (CR1v-1);
  - `child_profiles.protection_until` with the trigger `child_profiles_protection_until` (on insert, the computed date; on update, `least(coalesce(OLD, computed(OLD)), computed(NEW))`; no backfill, because a NULL reads as the computed date everywhere) (CR2v-1);
  - `devices.protection_until`, the device's copy stamped when it is ended;
  - the `notifications.email_template` CHECK replaced `NOT VALID` with the two new templates, and the family guard accepting `notify.family.<t>(.on|.off)?.{title,body}`.
- **Lifecycle-only document** (`familyRulesLifecycleV1`; `familyRulesDocumentV1` = full | lifecycle-only):
  - `signedRules` reads the device first. For `ended`, `released` or `paused` it signs only the header, lifecycle, `removal_protection` (`off` unless `paused`), `removal_secret_version` and `protection_until`, and needs no active child or profile.
  - `authenticateDevice` serves the delivery route without an active user.
  - `endFamilyDevices(deps, q, orgId, {userId}|{deviceId}, reason)` ends and revokes in one statement, for family devices only. `endAccess` and `revokeDevice` call it first. Aging out (OK-312) will use it.
- **Rust:**
  - `FamilyRulesDocument.rules`, `child`, `resolver` and `bonus` are optional. A document without rules verifies only for `ended`, `released` or `paused`. `FamilyRulesStore::rules_in_force()` keeps the last rules. After a restart on a lifecycle-only document the runtime must restore its last full envelope (OK-115b).
  - `ProtectionLatch` / `FileProtectionLatch` (CR2v-1).
  - `verify(code, trusted_now, wall_now)` (CR1v-3).
  - `removal_allowed_issued_at` (CR1v-5); the lapse is inclusive (CR1v-14).
- **`removal-started {via:'code', counter, code}`** (CR2v-4): the constant-time `timingSafeEqual` against the code recomputed from the sealed secret, for a shown, unexpired, unused step. A refusal writes a `denied` audit row through the pool (outside the rolled-back transaction).
- **Co-parent notices** (CR1v-4): `notify` takes `variant: 'on'|'off'` for a family template. The bell renders the variant keys ("Removal protection was turned off for a device", "A removal code was viewed"). The emails `removal_protection_changed` / `removal_code_viewed` are generic, link to `/family/protection` and name nobody. FR wording follows the web ("Protection contre le retrait").
- **Step-up freshness** (CR2v-7): `startUserSession` and the signup `startSession` now call `createSession`. `assertPassword` (password and email change) refreshes `authenticated_at`.
- **Enrolment** (CR1v-11): `enroll` issues the removal secret for a family child's device and returns `removal_secret {secret_b64, version: 1}` once. Contract `EnrollResponse.removal_secret?`.
- **Events** (CR1v-15, CR2v-9): the window is 7 days back and 5 minutes ahead, else 422 `event_time_out_of_range`. Per-device rate limit `DEVICE_EVENTS_RATE_LIMIT_PER_MINUTE` (default 30).
- **Email frame** (CR2v-12): `src/email/frame.ts` holds `HIG`, `escape`, `SafeHtml`, the `html` tag and `page()`, which escapes `footer` and accepts only `SafeHtml` as `inner`.
- **Web:**
  - `isConsentLocked` and the protection page's `rp.locked` notice on 403 `consent_required`;
  - `.primaryLink` on `--on-tint`;
  - the sidebar's selected row on `--tint-soft` / `--tint`;
  - dark hatches;
  - the token test checks the whole dark table and AC8;
  - a stylesheet scan forbids white text on a tint background.
- **Docs:**
  - arch §16.1 "v1.2.3": the two OK-164 routes, the lifecycle-only document, monotonic `protection_until` and the latch, the step rule, `removal-started` with the code, 403, `removal_allowed_issued_at`, the 422 window;
  - ADR-0016 "Implementation decisions (v1.2 code review)", including CR2v-5 accepted and CR2v-13 recorded;
  - `03-stories.md`: OK-163a AC8's silence clause → OK-207, AC9 done (aging out → OK-312);
  - `design-system.md`: the Inter note.

**Not done / open**
- **OK-149 AC6** still says "with a self-hosted Inter". The lead said it already allows the system stack only; it doesn't, and it needs a one-line amendment.
- Deferred with owners (see the resolutions):
  - CR1v-12 AC8 silence → OK-207 (`test.todo`);
  - CR1v-15 / CR2v-9 de-duplication → OK-163b;
  - CR1v-21 component axe → OK-150b;
  - CR2v-8 HKDF/AAD → OK-111.
- Accepted: CR1v-19, CR2v-5, CR2v-11, CR2v-13.

**Suites**
- **API:** **526 passed + 1 todo (59 files)** (was 492).
- **Contracts:** **106** (was 98).
- **Web:** **160 (12 files)** (was 145).
- **Rust `rd-agent-core`:** **222 unit** (was 209) **+ 3 fixture** (was 2) **+ 2 vector**; the shared release vectors have 21 cases (was 17).
- `cargo clippy --workspace --all-targets -D warnings` and `cargo fmt --check` green.
- `pnpm typecheck` (api, web, contracts), `pnpm lint` (web), and the API and web builds green.
- **Batch 1 exit:** 7/7, plus the Rust `family_rules_fixture` step (3/3 with the new ended fixture).
- **E2E (`pnpm e2e`, private DB and ports): 66 passed, 39 skipped (`test.fixme` Batch 2 journeys), 0 failed.**

**Files changed**
- Rust: `src/family_rules.rs`, `src/removal.rs`, `tests/family_rules_fixture.rs`, `tests/fixtures/removal-protection.v1.json`, regenerated `tests/fixtures/family-rules.v1.json`, new `tests/fixtures/family-rules-ended.v1.json`.
- Contracts: `src/family-device.ts`, `src/removal-protection.ts`, `src/engine.ts`, `src/agent-api.ts`; `test/removal-protection.test.ts`.
- API:
  - new `src/db/migrations/053_removal_review_fixes.sql`, `054_removal_review_fixes_validate.sql` and `src/email/frame.ts`;
  - changed `src/modules/family/{removal,service}.ts`, `src/modules/{family-routes,auth/service,auth/identity,signup/service,devices/service,org/service,engine/notify}.ts`, `src/email/templates.ts`, `src/config.ts`, `.env.example`, `src/i18n/messages/{en,fr}.ts`;
  - tests `removal-protection`, `step-up`, `email-hig`, `family-rules-sync`, `family`, `family-email-guard`, `integration/family-email-privacy`.
- Web: `src/styles/{tokens.css,tokens.test.ts}`, `src/app/login/login.module.css`, `src/components/shell/shell.module.css`, `src/lib/{removal.ts,removal.test.ts}`, `src/app/(app)/family/protection/page.tsx`.
- E2E: `tests/e2e/specs/hig.spec.ts`.
- Docs: `02-architecture.md` §16.1, ADR-0016, `03-stories.md`, `docs/design/design-system.md`, both review files.

---

# Counsel and UAT fixes (v1.2)

Fixes for the five "fix now" items of `04-code-counsel-v1.2.md` (CC-1 – CC-5), the slice 2g UAT findings DEF-UAT-2G-01, -02 and -03 (`06-uat-scripts.md` §4.2) and FLAKE-1 (`05-functional-tests.md` §4.1). Test first throughout: each new test was run red on the code as it stood, then the code was fixed. Not committed (the lead commits). Private resources: `TEST_DATABASE_URL=…/openkin_test_cc`; e2e `E2E_DATABASE_URL=…/openkin_e2e_cc`, `E2E_API_PORT=4201`, `E2E_WEB_PORT=3201`.

**Red → green.**
- **API** (`test/removal-counsel-v12.test.ts`, new): 12 of 13 red, each for its own reason — CC-1: the lagging instance signed `issued_at` 1 s before the approval (the device's table said `on`), `issued_at` not raised to a later `approved_at`, no 503 at 61 s of skew, none with the real database clock; CC-2: the heartbeat refused `protection` (400 unknown key), no `effective`; CC-3: a pre-051 device flipped to `on` when given a secret, no `removal_protection.default_applied` row; CC-4: no `next` at exactly 120 s left, a previous-step code refused 9 min after its edge; DEF-01: the held sync answered 304 (no bump); DEF-02: `message_key` was `error.consent_required`. (The 13th, "but not after that window", is a guard that passes before and after.) Then 13/13.
  - Spec changes in existing tests, updated with the fix: `removal-protection.test.ts` (the next code from ≤ 120 s; a shown step's window + 120 s; the toggle's new message key), `family-devices.test.ts` (`effective`).
  - `removal-code.test.ts`: the shared `acceptance` and `verify` vectors (TS reference of the device's code entry), 23 tests.
- **Contracts** (`test/removal-counsel-v12.test.ts`, new): 13 red against the original source (no `acceptedCodeCounters`, `effectiveProtection`, `childProtectionLine`, heartbeat `protection`), then green: **120** (was 106).
- **Web:** 8 red (DEF-03 Today selected; the waiting, unsupported and Android lines; the 403 mapping; the sign-out function). FLAKE-1 then went **behaviourally** red with the old sign-out logic moved as is into `signOutAndLeave()`: navigations `['/login', '/login?next=%2Ffamily']`, and a redirect while the logout call was pending. Then green. One existing test changed with the spec (Android "alert, not a lock" → the parity line). **169** (was 160).
- **Rust:** CC-4 — the vector runners with a stub `accepted_counters` (current step only): `the_accepted_steps_match_the_shared_vectors` and `code_entry_matches_the_shared_vectors` red (`[2989368]` vs `[2989367, 2989368]`; the previous step refused), then green. CC-5 — the scenario runner passed on the first full build of `RemovalGuard`, so its teeth were shown with four mutants, each re-applied and restored: M1 the code outcome not persisted before returning (fails "killed after each wrong code": `Wrong`, expected `locked`); M2 `tick()` not persisting (fails "a restart": `On`, expected `protection_until`); M3 `not_after` not checked on trusted time (fails "a document past its not_after…": accepted); M4 no trusted time in the state file (both tests fail).

**Decisions**
- **CC-1, one signing clock** (`apps/api/src/modules/family/clock.ts`): `dbNow(deps, q)` is `SELECT clock_timestamp()` in the caller's transaction (`Deps.dbNow` substitutes it in tests: `testEnv` follows the test clock; a test sets it `undefined` for the real one). `signingNow(deps, q, route)` adds the guard: more than **60 s** between the API's clock and the database's (either way) → `console.error` JSON line `{"level":"error","msg":"signer clock skew: refusing to sign",route,skew_ms}`, `signer_clock_skew_total{route}` and 503 `signer_clock_skew`. Used by `signedRules` (the first statement of the REPEATABLE READ transaction, so its snapshot can't hold a later approval) and `lifecycleOnly`, `approveRemoval`, `showRemovalCode` and `removalStarted`; `listFamilyDevices` reads `dbNow`. `issued_at = server_time = max(db_now, approval.approved_at)`. The step-up freshness stays on the API clock (it compares with `authenticated_at`, written by the same kind of clock).
- **CC-2, the effective state:** `heartbeatRequest.protection` = `deviceProtectionReport` (`state` `on`/`off`/`unsupported`, `reason` a short code `^[a-z0-9_]{1,40}$`), stored only when sent (an older agent leaves the last report). `effectiveProtection(signed, reported)`: `unsupported` wins; `off` when the signed switch is off; `on` only with a report of `on`; else `waiting`. `FamilyDeviceDTO.effective`. Web: `rp.detail.waiting`, `rp.detail.unsupported`, the Android parity line `rp.detail.android` ("Protected. Only a parent can remove Openkin." / « Protégé. Seul un parent peut retirer Openkin. »), EN and FR. `childProtectionLine(effective, os, accountType)` and `CHILD_PROTECTION_LINES_EN` in contracts for OK-129 and the native apps. **Kept on the switch, deliberately:** the "On" mark and the Turn off / Allow removal buttons (the parent's choice), the Rules summary and "Show a one-time parent code" (CC-7 gates the code on the device's secret version).
- **CC-3, the default at enrolment only:** `enrolFamilyDevice(deps, q, {id, organizationId, userId})` writes the default and the audit row `removal_protection.default_applied {from: null, to, reason: 'default'}` (system actor), then issues the first secret; called by the enrolment route, the seed (first run only) and the test fixture. `issueRemovalSecret` no longer has the `CASE … removal_secret_version IS NULL` that flipped existing devices. Pinned `REMOVAL_PROTECTION_DEFAULT=on`: Terraform `modules/app-stack` (task definitions of both environments), `.github/workflows/ci.yml` (`api`, `batch1-exit`, `web-e2e`), `tests/e2e/global-setup.ts`; `.env.example` already had it; `docker-compose.yml` has no API service. `main.ts` logs the value and whether it came from the environment.
- **CC-4, the ±1-step window:** Rust `CODE_EDGE_SECONDS = 120`, `accepted_counters(t)` (current first), `RemovalCodeVerifier::verify` compares every candidate in constant time, single use above `last_counter`, lockout unchanged. TS `REMOVAL_CODE_EDGE_S`, `removalCodeCounter`, `acceptedCodeCounters`, `showsNextCode` (`REMOVAL_CODE_NEXT_WITHIN_S` now aliases the edge). Server: the next code is shown with **≤** 120 s left (was `<`), and a shown step's row expires at its step's end + 120 s + 10 min. `removal-code.v1.json` gains `edge_seconds`, `acceptance` (8 rows) and `verify` (10 cases); the file was re-serialised by `json.dumps` (one row per key), values unchanged.
- **CC-5, `RemovalGuard`** (`agent/crates/rd-agent-core/src/removal_guard.rs`): `open(rules, store, secret, mono)`, `on_envelope(env, mono)`, `state(mono)` (persists if it latches), `verify_code(code, mono, wall)` (persists before returning), `tick(mono)`, `trusted_now`, `rules`, `code_entry`. `GuardState {v: 1, trusted, latch, code, view}` in one file (`FileGuardState`: temporary sibling, `fsync`, rename, `fsync` the directory; `MemoryGuardState` counts writes); another version or an unreadable file is an error (fail closed: never a silent reset of the lockout). `FamilyRulesStore::apply(env, TrustedNow)`: `TrustedNow` is only read from `TrustedClock::trusted_now(mono)`; the ~60 test calls and `tests/family_rules_fixture.rs` go through a helper clock anchored at the old instant. Before the first verified document there is no trusted time: the first document's `not_after` can't be checked against anything trusted, so it is accepted on its signature (the floor still refuses a rollback) and anchors trusted time. The old `FileTrustedTime` and `FileProtectionLatch` stay for compatibility; new code uses the guard. Scenario vectors `tests/fixtures/removal-scenarios.v1.json` (9 scenarios: the wall clock a year forward while online with daily documents, and with no server; killed after each wrong code; a restart; a daily reboot with `tick`; 8 h asleep then the current code; 8 h asleep then the code read just before the step changed; a stale document refused on trusted time; a signed `off` then `on`), run by `tests/removal_scenarios.rs`, plus a test that the state is one versioned file with no temporary file left.
- **DEF-UAT-2G-01:** `recordConsent` and `setConsentStatus` call `consentChanged`, which bumps a **family** organization's revision (`RevisionReason` `consent`); `bumpRevision` notifies `rules_changed`, which wakes held syncs at commit. A UAT step that revokes with raw SQL (UAT-13, UAT-35) still bypasses it (noted in 06).
- **DEF-UAT-2G-02:** `setRemovalProtection` takes the request's `Accept-Language`; the refusal uses `readerLang` (the parent's own locale first) and `error.removal_protection_consent_required` (EN, FR). The web's `describeError` maps that key to `rp.locked`.
- **DEF-UAT-2G-03:** `sectionPath()` in `lib/nav.ts` (a table: `/family/protection` → `/family/rules`) runs inside `activeHref`, so the sidebar and `familyTabs` both select Rules.
- **FLAKE-1:** `signOutAndLeave()` in `lib/api.ts` (flag, logout, `finally` navigate); `redirectForAuth()` returns while the flag is set; `AppShell.signOut` calls it. The platform console's own sign-out is untouched.

**Not done / open**
- CC-4's simpler sheet (one code, and "If it says the code is wrong, use this one" in the last 2 minutes) → OK-164 follow-up.
- CC-5's heartbeat `clock_skew_s` and `applied_revision` alert → OK-207 / OK-151 (CC-11). No runtime wires `RemovalGuard` yet (OK-220, OK-221); `FamilyRulesStore::rotate` and `is_stale` still take a wall-clock instant (not in CC-5's list), and the low-level `verify_family_rules` keeps its `DateTime` parameter.
- CC-2: the child's line is a contracts function and a catalogue; no child-facing surface uses it until OK-129 and the native apps.
- FLAKE-1: a control e2e repeat with only the flag check disabled passed 30/30 in this container this time, so the e2e repeat is supporting evidence; the deterministic proof is the unit test.

**Suites**
- **API:** **550 passed + 1 todo (60 files)** (was 526 + 1 in 59).
- **Contracts:** **120** (was 106). **Web:** **169 (13 files)** (was 160).
- **Rust `rd-agent-core`:** **222 unit + 3 fixture + 2 scenario + 4 vector** (was 222 + 3 + 2 vector); `cargo clippy --workspace --all-targets -- -D warnings` and `cargo fmt --check` green.
- `pnpm -r typecheck` (contracts, api, web), `pnpm --filter @openkin/web lint`, the API and web builds green.
- **Batch 1 exit:** the exit, every-family-email privacy and guard files 19/19, and the Rust `family_rules_fixture` on the freshly fetched envelope 3/3.
- **E2E (`pnpm e2e`, full build, private DB and ports), twice: 71 passed, 0 failed, 0 flaky, 43 skipped each.** FLAKE-1: `--repeat-each 30` on `desktop-chromium`, 30/30.

**Files changed**
- API: new `src/modules/family/clock.ts`, `test/removal-counsel-v12.test.ts`; changed `src/context.ts`, `src/main.ts`, `src/modules/family/{removal,service,revision}.ts`, `src/modules/{consent/index,devices/service,family-routes}.ts`, `src/seed/families.ts`, `src/i18n/messages/{en,fr}.ts`; tests `helpers.ts`, `fixtures/index.ts`, `removal-protection`, `removal-code`, `family-devices`.
- Contracts: `src/{removal-protection,agent-api}.ts`; new `test/removal-counsel-v12.test.ts`.
- Web: `src/lib/{api,nav,removal}.ts`, `src/lib/messages/{en,fr}.ts`, `src/components/shell/AppShell.tsx`; tests `removal.test.ts`, `misc.test.ts`, `protection.test.tsx`, new `signout.test.ts`.
- Rust: new `src/removal_guard.rs`, `tests/removal_scenarios.rs`, `tests/fixtures/removal-scenarios.v1.json`; changed `src/{removal,family_rules,lib}.rs`, `tests/{removal_vectors,family_rules_fixture}.rs`, `tests/fixtures/removal-code.v1.json`.
- Config: `infra/terraform/modules/app-stack/main.tf`, `.github/workflows/ci.yml`, `tests/e2e/global-setup.ts`; e2e `tests/e2e/specs/removal-protection.spec.ts`.
- Docs: `02-architecture.md` §16.1 v1.2.5 and the code scheme, ADR-0016 (implementation decisions, the code bullet), `03-stories.md` (v1.2.5), `04-code-counsel-v1.2.md` (Resolution), `05-functional-tests.md` §1.0 and §4.1, `06-uat-scripts.md` (UAT-31, UAT-35, §4.2).

---

# OK-149 (Batch 2, sprint 4)

PWA shell, navigation and offline Today (NFR-14, NFR-21, NFR-15, NFR-16, NFR-5, ADR-0002, architecture §3.2 C1). Strict TDD: the tests below were written first, committed red (`04aced8`), then made green (`12a860e` wip, `990677a`). The HIG sidebar, tab bar and tokens came with OK-162; this story adds only what each AC still lacked. Built in a worktree branch and merged with `sdlc/parent-web` at `7e34339` (FLAKE-1, DEF-UAT-2G-03) before the green run.

**Tests added (written first)**
- `apps/web/src/sw/sw.test.ts` (AC4, AC5, NFR-5): runs `public/sw.js` in a `vm` sandbox with an in-memory Cache API. Covered:
  - it claims clients and drops old `openkin-*` caches;
  - Today is network first and stored with `x-openkin-saved-at`;
  - offline, it answers from the cache with `x-openkin-offline: 1`, and fails like the network when nothing is cached;
  - a 401 forgets the cached Today, and a 500 is never stored;
  - Today with a query string is not cached;
  - it never touches another API path, a write or another origin;
  - `clear` empties every Openkin cache (other caches are kept);
  - a POST to logout or login clears the caches;
  - a Today still in flight at a clear is dropped;
  - `cache-shell` stores only `/family` and the static files (including the ones its HTML names);
  - static files are served cache first, and the network copy isn't stored;
  - offline, `/family` comes from the cache and other family pages get a 302 to it; `/login` and `/platform` are left alone; offline with no shell, the navigation fails.
- `apps/web/src/lib/offline.test.ts`: cache names shared with `sw.js`; `readCachedToday` (and null for missing, unstamped or malformed entries); `offlineAsOf` "16:05" in Toronto and Paris; `asChildToday` (a teen has no apps, FR-5); `isOfflineError`; the remembered language and zone (validated); `clearOfflineData` (asks the worker, deletes `openkin-*` caches, forgets the context, works with no worker or a silent one); `shellUrls` (never the API or another origin).
- `apps/web/src/components/shell/offline.test.tsx`:
  - `OfflineNotice` (AC4): the EN copy, no double full stop with en-CA "p.m.", the plain variant, FR from the catalogue with the fr-CA time "16 h 05";
  - `OfflineToday`: the h1 family name under the notice, one region per child, the teen badge and no app names, the four tabs with Today current, no enabled button or form;
  - Places "Coming soon" (AC2, EN and FR);
  - the Family tab's links (AC1).
- `apps/web/src/app/manifest.test.ts` (AC3): name, `start_url`/`id` `/family`, `scope` `/`, `standalone`, HIG colours, 192/512 PNG plus maskable 512 (the real pixel sizes are read from IHDR), apple-touch-icon 180 and `appleWebApp`.
- `apps/web/src/lib/misc.test.ts`: the sidebar's first group and `familyTabs()` are Today · Rules · Places · Family; Connect and Add a child select Family; the merged DEF-UAT-2G-03 test (Protection selects Rules) is kept.
- `tests/e2e/specs/pwa.spec.ts`, 12 tests in desktop Chromium, iPhone 14 and Pixel 7:
  - **manifest:** linked on `/login` and `/family`, served as `application/manifest+json`, icons served as PNG; `Page.getAppManifest` (CDP) returns no errors; apple-touch-icon and title present;
  - **worker:** `/sw.js` controls the app;
  - **navigation:** the four tabs (phones) and sidebar rows (desktop); Places "Coming soon"; Family lists the children and Connect, which selects Family; the header shows the family name and the notification slot;
  - **no horizontal scroll** at 360, 390, 768, 1023, 1024, 1280 and 1440 px on Today, Places and Family;
  - **offline Today:** `context.setOffline(true)` then reload shows the cached Today, the banner ("You're offline. Showing Today as of …" and "Connect to the internet to change rules."), the three child regions, Sam's teen badge and none of his seeded detail, no enabled control, and **axe with 0 serious/critical**; back online, the live Today returns;
  - **another family page** opened offline lands on the cached Today;
  - **Rules:** with an edit pending, going offline disables Save with the reason; back online, Save is enabled again;
  - **cache:** only `/v1/family/today` is cached from the API; **after sign-out, `caches.keys()` is `{}`** and the remembered context is gone, and offline shows no family data;
  - **NFR-5:** every request (the page, the worker, the manifest, offline) goes to the app's own origin;
  - **axe** on Places and Family.
- `tests/e2e/specs/hig.spec.ts`: the tab names are now Today | Rules | Places | Family.

**Red → green.**
- **Red** (`04aced8`): web unit **4 suites failed to import** (`./offline`, `./manifest`, the pages) and **4 nav tests failed**; 157 passed.
- **E2E red:** `pwa` + `hig` gave **36 failed, 15 passed, 6 skipped**: all 12 `pwa` tests on desktop and 11 on each phone (no manifest, no worker, old tabs), plus `hig`'s tab test on both phones. The four new unit files were moved aside for that build, because `next build` typechecks them.
- **Green:**
  - web unit **213 passed (17 files)**; it was 169 after the merge;
  - `pnpm typecheck` (api, web, contracts), `pnpm lint` and `next build` green;
  - first `pwa` + `hig` run: 42 passed and 9 failed. The cause was a real copy bug: in en-CA the banner read "as of 1:58 p.m..". A unit test was added red, then fixed, and the e2e pattern now accepts "p.m.";
  - **full `pnpm e2e`: 105 passed, 45 skipped (`test.fixme` Batch 2 journeys), 0 failed**;
  - `pwa` + `auth` `--repeat-each 5`: **245 passed, 0 failed**. This includes the FLAKE-1 sign-out test with the cache clear in front of it.

**Decisions**
- **Service worker** (`public/sw.js`, a plain script, served `no-cache`):
  - it handles only same-origin GETs; Today is network first;
  - the shell is written only when the page asks (`cache-shell`), after Today has shown online for a family parent, so a signed-out visitor caches nothing;
  - no runtime caching of static files;
  - cache writes and clears are serialised, with a generation counter;
  - it is registered on every page in production builds only.
- **Offline view:** when `/v1/me` fails with a network error, the `(app)` layout renders `OfflineApp`, which reads the cached Today in the page through the Cache API, in the remembered language and zone (`openkin.offline.context`, removed at sign-out). It retries on `online`. If nothing is cached, it shows "Today isn't saved on this device."
- **Writes offline (AC4):** the shell wraps the page in an always-rendered `<fieldset disabled={!online}>`, so every write (save rules, protection, answers when OK-124 lands) is disabled without remounting the page or losing edits, and the banner gives the reason. The "as of" time comes from the cached copy, and it is shown on Today only.
- **Navigation (AC1):**
  - the sidebar's first group and the tab bar are Today · Rules · Places (`/family/places`) · Family (`/family/members`), as on the boards;
  - "Connect a computer", "Removal protection", "Add a child" and "Your account" move to the Family tab;
  - `SECTION_OF` (from the merged `sectionPath`) maps Connect and Add a child to Family, and keeps Protection → Rules.
- **Icons:** rendered from `brand/openkin-mark.svg` with Chromium (192, 512, maskable 512 at 80 %, apple-touch 180 full-bleed).

**Merge with `sdlc/parent-web` (7e34339)**
- Conflicts only in `apps/web/src/lib/nav.ts` and `misc.test.ts`. The resolution keeps both changes: the lead's `sectionPath`/`SECTION_OF` with my two entries added, and my `UNDER_FAMILY` dropped. Protection now selects **Rules** (the lead's DEF-UAT-2G-03), not Family as my first version had it.
- `api.ts`: **not edited by this story.** `AppShell.signOut` now runs `clearOfflineData()` and then the lead's `signOutAndLeave()`, so the FLAKE-1 flag is untouched.

**Deviations and notes**
- **Add to Home Screen prompt:** not built. It isn't in OK-149's ACs (ADR-0002 ties it to web push, FR-40). The apple-touch-icon and the `apple-mobile-web-app` meta are in.
- **"Lighthouse installable" (AC3):** checked with the manifest unit test plus Chromium's own manifest parse (`Page.getAppManifest`, no errors). `Page.getInstallabilityErrors` was not used: it returned `[]` even for a page without a manifest, so it proves nothing here. A Lighthouse CI run belongs with OK-153.
- **FR render tests:** server markup always renders in the server's language (`useT` hydrates safely). The FR checks therefore use the catalogue and the fr-CA formatter; the parity check is the compiler.
- **API down (a 5xx rather than no network)** still shows the error state, not the stale Today (architecture §11's "PWA shows stale Today"). That is left for OK-121.
- **OK-162 test fixtures changed:** `hig.test.tsx` (TabBar items) and `hig.spec.ts` (tab names). The `connect` and `account` glyphs were replaced with `places` and `family`. `statusBarStyle` was dropped from `appleWebApp`, because the OK-162 "no status bar" grep matches it.
- **BUG-1 and BUG-3** stay fixed: the catch-all route is unchanged, and the offline shell uses the same brand link name.

**Files changed**
- Web, new:
  - `public/sw.js`, `public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon}.png`;
  - `src/app/manifest.ts`, `src/app/(app)/family/{places,members}/page.tsx`;
  - `src/components/ServiceWorker.tsx`, `src/components/shell/{OfflineApp,OfflineNotice,OfflineToday}.tsx`;
  - `src/lib/offline.ts`.
- Web, changed:
  - `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/components/shell/{AppShell.tsx,shell.module.css}`, `src/components/hig/TabBar.tsx`, `src/lib/nav.ts`, `src/lib/messages/{en,fr}.ts`, `next.config.ts`;
  - tests: `sw.test.ts`, `offline.test.ts`, `offline.test.tsx`, `manifest.test.ts`, `misc.test.ts`, `hig.test.tsx`.
- E2E: new `tests/e2e/specs/pwa.spec.ts`; `hig.spec.ts`.

# OK-155 (Batch 2, sprint 4)

Write path for public (unauthenticated) routes (NFR-6, FR-18, FR-38, FR-79; ADR-0014 amendment; recheck RC-1). Branch `worktree-agent-a8d947e8257142ae1` (from `sdlc/parent-web`; `7e34339`, the removal-protection fix pass, merged in first as a fast-forward). Private test database `openkin_test_s4srv`.

**Tests added (written first)** — `apps/api/test/public-writes.test.ts`
- AC2: one test per public writer, titled `public-write: <METHOD path>`, that runs the write with family A's valid secret and asserts family B's rows are **byte-for-byte unchanged** (an md5 digest of every row of every table with `organization_id`, plus its `organizations` row): enroll, `/v1/x/u/:nonce`, link token, Stripe webhook, signup verify, login, password reset (request and confirm), email-change confirm, invite accept, and the legacy MDM enrolment request.
- AC3: enroll with an unknown, a used and an expired code → 410 `link_expired`; `/v1/x/u` with an unknown nonce or a revoked device's → 404; both write nothing in either family.
- AC4: a test route that inserts a `devices` row without entering a verified scope → 500 `internal_error`, no name, id or "row-level security" in the body, 0 rows.
- AC5: the registry `PUBLIC_ROUTES` equals the registered public routes; a `tenant` writer names only allow-listed verifiers and has a `public-write:` test; a `legacy` writer names a registered system-scope reason.

**Red → green.** Red: 5 of 17 failed: `/v1/x/u` (no route), enroll 401 instead of 410, the two registry tests (empty registry, no `rd_signup_create_org`), and the invite test, which was a test bug (`status 'invited'` doesn't exist) and was fixed. AC4 passed from the start: FORCE RLS was already fail-closed; the test now proves it. Green 17/17. One existing assertion changed with the AC: `removal-protection.test.ts` expected 401 for a reused code; now 410.

**Decisions**
- **Migration 055:** `rd_signup_create_org(token_hash, now)` is the named definer **write** function: it consumes the signup request and returns a new organization id; `completeSignup` creates the organization with that id (`createOrganization` takes `opts.id`). It is on the allow-list, owned by `rd_system`, with `search_path` pinned. `signup_requests` stays a pre-auth table (lint legacy entry unchanged).
- **`family_alerts`** is created minimal (architecture §4.3 columns; FORCE RLS; composite FKs; `UNIQUE (organization_id, dedupe_key)`) for its first kind, `extension_off`, written by the new `POST /v1/x/u/:nonce` (`devices/uninstall.ts`): `rd_uninstall_nonce` names the device and organization; then `enterScope`; `tier_at_write` from `tierAt`; `data` `{}` (never the browser); one row per device per local day; `NOTIFY child_inbox`. Response `{ok, message_key: 'extension.uninstalled'}` (EN/FR). The alerts module, reads and parent notification are OK-133.
- **`src/db/public-routes.ts`:** every public route is `none`, `pre_auth` (`/v1/signup`, `/v1/devices/link-requests`), `tenant` (with its verifiers) or `legacy` (`/v1/devices/enrollment-requests` on `legacy.deployment_key`, OK-404). Login and password-reset request use `rd_login_lookup` as their verifier; the reset request has no secret (the address names one account and only that account's token row is written). This is recorded in the registry and was reviewed.
- Enrolment refusals are 410 `link_expired` (was 401).
- ADR-0014 gains the "Public writes" section; architecture §5.1 already stated the rule.

---

# OK-109a (Batch 2, sprint 4)

Device link API with the attestation and a 5-minute code (FR-18, FR-78, FR-79, NFR-9; architecture §5.2, §5.3, §6.2; ADR-0014, ADR-0004).

**Tests added (written first)** — `apps/api/test/device-link-attestation.test.ts` (16)
- AC1 stored secret hash, fingerprint **HMAC** (not the raw value), network prefix `127.0.0.0/24`, 5-minute TTL, `approve_url` with `request` and the signed nonce `n`; a malformed fingerprint → 400.
- AC2 the view with the nonce returns `user_code, device_name, os, children[{id, display_name}], network_matches, statement_version`; another network → `network_matches: false`; a missing or wrong nonce (view, approve, deny), or another family once approved → 404.
- AC3 `device_attestations` (org, child, parent, request, version, time); audit `device.link_approved`; the other parent's `notifications` row has `account_security`, `ref_type 'device_link_request'` and no child name, family name or device name (asserted on the row).
- AC4 no attestation, `confirmed: false` or an old `statement_version` → 422 `attestation_required`, nothing stored, the request still pending.
- AC5 no verified consent → 403 `consent_required` with `details.message_key`.
- AC6 frozen clock: 4 min 59 s accepted; 5 min 01 s → 410 for approve and token, with no binding and no attestation; approved in time but collected late → 410, no code.
- AC7 the code is handed out once; the second call is 410. AC8 deny → token 403 `link_denied`.
- The table has FORCE RLS: a family scope sees no pending rows.

**Red → green.** Red: 15 of 16 failed (the strict schema refused `install_fingerprint`; no view fields, nonce, attestation or TTL); the network-mismatch case "passed" only because its request failed. Test bugs fixed on the way: the route's rate limit (10 per minute per address), so each `open()` uses its own address in the same /24; `audit_logs.actor_id`, not `actor_user_id`; `enrollment_codes.created_at` is the database's `now()`, so the late-collection check uses `link_request_id`. Green 16/16.

Then 11 failures in older tests that encoded the old contract, each updated deliberately: `approve` now needs the nonce (and, for a family, the attestation): `approveBody(deps, requestId, childId?)` in the fixtures, used by `consent`, `family`, `isolation`, `audiences`, `integration/batch1-exit`, `removal-protection` and `removal-counsel-v12`. The isolation sweeps send family B's real nonce, so the 404 comes from ownership, not validation. In the Track `device-links.test.ts`: 5 minutes, nonce everywhere, deny → 403. The snapshots `engine.test.ts` (`device_link_requests` left the no-RLS list) and `migration-lint.test.ts` (KEEP_LIST) were updated deliberately.

**Decisions**
- **Migration 056:** `device_link_requests` gains `install_fingerprint_hmac`, `network_prefix` and `denied_at`, and **ENABLE + FORCE RLS** with `tenant_isolation`. A pending request has no organization, so the only access is three allow-listed definer functions: `rd_link_request` (read, recreated with the new columns), `rd_link_request_create` (the pre-auth insert, plus the one-day purge) and `rd_link_request_set` (the status change: from an expected status only; approval binds the approver's organization and requires the approver and the target to be active members of it; never touches a request bound to another organization). The lint legacy entry shrinks to `org_not_null`. `enrollment_codes.link_request_id` (nullable) lets enrolment carry the fingerprint and attestation.
- **`device_attestations`** is a keep-list table (OK-161, RC-7): no FK, a same-org trigger `device_attestation_same_org` (parent is an admin, child is a child, device belongs to the child), `REVOKE DELETE` from `rd_app`/`rd_platform`. `KEEP_LIST` gains it.
- **Pepper:** `DEVICE_PEPPER` (32+ bytes, base64; required in production; Terraform operator secret and `.env.example`). The fingerprint HMAC is `HMAC(pepper, "openkin-fingerprint-v1:" + fp)`. The nonce is `HMAC(pepper, "openkin-link-nonce-v1:" + id)`, base64url, compared in constant time, so no nonce is stored.
- **Network prefix:** IPv4 /24, IPv6 /48; compared, never shown.
- **Times:** expiry, approval, attestation and use come from `dbNow` (CC-1's database clock), as the lead asked for new timestamped values.
- **Statement version:** `DEVICE_ATTESTATION_STATEMENT_VERSION = 'device-attestation-v1'` in contracts; anything else is 422.
- **Web:** `/connect` passes `n` through `rd.my.linkRequest/approveLink/denyLink`. **Deviation:** it has no attestation UI yet (OK-109b), so a family approval from today's page answers 422 `attestation_required` until OK-109b ships. No E2E spec drives `/connect`.
- **Deviation:** the consent refusal keeps the established key `error.consent_required` (the story text says `consent.required`).

---

# OK-110a (Batch 2, sprint 4)

One device, one child: same family, fold, and the fingerprint is never returned (FR-18, FR-78, RK-15; ADR-0013).

**Tests added (written first)** — `apps/api/test/one-device-one-child.test.ts` (5)
- AC1 a computer active for Maya, approved for Leo → 409 `device_bound`, message in EN and, with `accept-language: fr-CA`, in FR, `details.message_key` `error.device_bound`; no attestation stored. Another computer for Leo is fine.
- AC2 a reinstall for Maya (same fingerprint): the old row gets `replaced_by` = the new device and is revoked; with 30 min on the old row and 20 on the new, Today counts **30**, not 50; the day builder (`shapeDay`; its route comes later) folds the same way.
- AC3 a sweep of every GET route of the family and shared audiences (user and device auth, more than 10 answering 200; signed payloads decoded): no response holds the raw fingerprint, its HMAC or the word "fingerprint". A contract scan finds `fingerprint` only in the `install_fingerprint` input of `linkRequestCreate`.

**Red → green.** Red 3 of 5 (the 409, the fold and the sweep: no HMAC was stored on the device); the two "nothing to forbid yet" cases passed. Test bugs fixed: the activity and day routes don't exist yet, so the test calls the builder; the test's own device name contained "Fingerprint". Green 5/5. `visibility.test.ts` (OK-105a AC3) now lists `devices` among the tables the category builders read, deliberately: the fold reads only its id and fingerprint HMAC; still no app, site, video or title table.

**Decisions**
- **Migrations 057/058:** `devices.install_fingerprint_hmac` and `devices.replaced_by` (composite self-FK, `ON DELETE SET NULL (replaced_by)`). The CHECK and FK are added `NOT VALID`; 058 (`-- migrate: no-transaction`) validates them and builds `devices_fingerprint` `CONCURRENTLY` (the Locks rule for the Track `devices` table).
- **Fold:** `FOLDED_SCREEN_TIME` groups `screen_time_days` per child, date and `coalesce(fingerprint HMAC, device id)` with `max()`, then sums. It is used by `totalMinutes` (day, activity, export) and `shapeTodayCards` (Today).
- **Reinstall:** the old row is revoked (no signed `ended`: the old install is gone). **Deviation** to review with OK-110b, which owns cross-family re-enrolment, tombstones and the `ended` path.
- Not handled here (OK-110b): a fingerprint active in **another** family.

---

# OK-111 (Batch 2, sprint 4)

Enrolment with a device key and a pinned signing-key set (FR-18, FR-29, NFR-7; ADR-0008; architecture §5.1, §5.3). Closes the recorded deviation CR2-14 (`x-ok-sig`), server side.

**Tests added (written first)** — `apps/api/test/device-enrolment.test.ts` (21); `packages/contracts/test/device-signature.test.ts` (10)
- AC1 the family shape `{code, os, os_version, device_public_key}` → 201 with `device_credential` and `signing_keys [{current}, {next}]` (distinct key ids). The device row holds the child and the key. The attestation row gets the `device_id`. The CC-3 audit row `removal_protection.default_applied` is written once, and the removal secret is returned once. A child's code without a key → 422 `device_key_required`, nothing written, and the code is **not** used (retry with a key → 201). A malformed key → 400.
- AC2 signed calls are served (GET family-rules, POST heartbeat). These are 401 `unauthenticated`: no header, another key, ±5 min 01 s, another path, another method, a malformed header, a body other than the one signed. ±4 min 59 s is accepted. A Track device (no key) still works unsigned and gets no `signing_keys`.
- AC3 a used code → 410; 21 calls in a minute from one address → 20 × 410, then 429 `rate_limited`.
- AC4 `android` and `ios` link and enrol end to end.
- AC5 a credential revoked in the database is refused on the very next call (frozen clock) with 401 `device_revoked` (there is no credential cache, so this is within 60 s).
- Shared vector: RFC 8032 test-1 key signs the canonical string; contracts pin the exact string and the header parse.

**Red → green.** Red: 7 failed, 11 skipped (the AC2 block's `beforeAll` enrolment failed; no `signing_keys`, no key column, 401 instead of 410, no android/ios). Green 21/21. Four older tests enrolled a **child's** device with the Track shape and now enrol with a key: `family.test` (its `connectForChild` returns a `Device` with `deviceKey`, and `deviceReq` signs when one is present), `audiences`, `removal-counsel-v12` (CC-3), `removal-protection` (AC3; its family-rules call is signed). The contract helpers in `family-device.ts` were written just before their contract test (a small TDD slip); the server code was test-first. The contracts test first imported `node:crypto`, which the package has no types for; the signature vector moved to the API test.

**Decisions**
- **Contract (additive):** `enrollRequest` is a union of the Track shape and `familyEnrollRequest`; `DEVICE_OS` adds `android`/`ios` (link and enrol); `EnrollResponse.signing_keys?`; `DEVICE_SIGNATURE_HEADER`, `deviceSignatureBase` (`openkin-device-sig-v1\n<METHOD>\n<path?query>\n<sha256 hex of the raw body>\n<unix t>`), `deviceSignatureHeader` (`t=…,s=<base64>`), `parseDeviceSignatureHeader`, `DEVICE_SIGNATURE_MAX_SKEW_S = 300`. The agent's signer is OK-157/OK-115b. No Rust changes; `cargo test -p rd-agent-core` is green.
- **Migrations 059/060:** `devices.device_public_key` (CHECK `NOT VALID`), the `os` CHECKs widened on `devices` (`NOT VALID`, validated in 060) and on `device_link_requests`; `rd_auth_device` is recreated to also return the key (allow-list unchanged).
- **Verification:** a `preParsing` hook hashes the raw body of `device` routes only; a `preValidation` hook verifies Ed25519 over the canonical string when the device has a key. **Deviation:** devices **without** a key are not asked to sign. Those are Track agents and the Batch 1 fixture `enrollDevice`, so the Batch 1 tests run unchanged. Every family enrolment through `/v1/devices/enroll` must present a key (422 otherwise). To move a Batch 1 test to real enrolment, use `connectChildDevice()` (same `EnrolledDevice` shape, with the key set) and `signedHeaders()`/`deviceReq` for its calls.
- **Order:** the consent gate runs in `onRequest` before the signature check (`preValidation`), so an unsigned call from a no-consent family gets 403 before 401. Neither reveals anything without a valid credential.
- **Keys:** `POLICY_SIGNING_KEY_NEXT_PEM` / `_ID` (dev: ephemeral, `dev-2`; **required in production**). Terraform adds the operator secret and `policy_signing_key_next_id` (`production-2`, `staging-2`) to app-stack and both envs. `terraform validate` was not run (no binary here).
- **Enrolment and CC-3:** `enroll()` calls `enrolFamilyDevice` (from `7e34339`) for a child's device; nothing in `removal.ts` changed. The device name defaults to the link request's.
- `x-ok-sig` is redacted from logs.

---

# Sprint 4 server stories: summary

- **Commits:** `aa2f1e6` OK-155 · `1d72477` OK-109a · `981bd63` OK-110a · `992b6ba` OK-111 (and this notes commit).
- **Migrations:** 055–060 (055 public writes; 056 link attestation; 057/058 one device one child; 059/060 device key). The lint passes.
- **Definer allow-list:** gains `rd_signup_create_org`, `rd_link_request_create`, `rd_link_request_set` (all `rd_system`, `search_path` pinned; AC1/AC2 of OK-101b green).
- **Route-audience snapshot:** no diff. The only new route, `POST /v1/x/u/:nonce`, is `public`, and the snapshot covers `user`/`device` routes; the link routes keep their audiences.
- **Counts:** API **609 passed + 1 todo (64 files)**, up from 550 at `7e34339`; contracts **130** (was 120); web **169**; Rust `rd-agent-core` 222 + 3 + 2 + 4; API, contracts and web typecheck and web lint green; Batch 1 exit test green (in the suite).
- **Overlap with the removal work:** no edit to `family/removal.ts`; `enroll()` uses `enrolFamilyDevice` (CC-3 default and audit row, only at enrolment). `removal-protection.test.ts` and `removal-counsel-v12.test.ts` change only their link approval (nonce and attestation), their enrolment shape (device key), a reused code (410) and one signed device call.

---

# OK-157 (Batch 2, sprint 5)

Rust agent: link and enrol with the install fingerprint and a device key (FR-18, FR-29, NFR-7, NFR-16; ADR-0003, ADR-0008; architecture §5.1, §5.3, §6.2). The agent side of OK-109a/OK-111; closes CR2-14 (`x-ok-sig`) on the agent side.

**Tests added (written first, except where noted)**
- `rd-agent-core/src/device_key.rs` (6): AC1 the fingerprint = hex SHA-256(machine id ‖ `openkin-device-v1`), pinned to a node:crypto vector; AC4 the canonical string equals the contracts vector (`packages/contracts/test/device-signature.test.ts`); the RFC 8032 test-1 key gives the public key of `apps/api/test/device-enrolment.test.ts` and the exact signature node:crypto computes; the path+query is taken from the URL as the server sees it; keys round-trip through their seed and never print it; the signer applies the server-clock offset and verifies.
- `rd-agent-core/src/api.rs` (3): AC1 the link body carries `install_fingerprint`; AC2 the family enrol body (`code`, `os`, `os_version`, `device_public_key`, …) and the key set read back (`current`, `next`), a business approval's response without a key set too; AC4 every authenticated call (device routes, ingestion, a query string) carries `x-ok-sig` that verifies over method, path, body hash and time; public calls are never signed.
- `rd-agent/src/machine_id.rs` (4, written with the parsers): AC1 per OS with a stubbed source — `IOPlatformUUID` from `ioreg`, `MachineGuid` from `reg query … /reg:64`, `/etc/machine-id` then `/var/lib/dbus/machine-id`; the real source on this machine.
- `rd-agent/src/setup.rs` (4): AC1 link creation sends the fingerprint; AC2 enrolment generates a key, sends its public half, keeps the seed in the credential store (`0600` file store asserted), the credential and the removal secret too, pins both keys in `device.json` (which holds no secret), `load_signer` returns the same key, `--force` makes a new one; AC3 410 `link_expired` → "This code expired. Start again on this computer.", 403 `link_denied` → refused, nothing stored; a business approval enrols a Track device that still signs.
- `rd-agent-core/src/i18n.rs` (1): AC5 `link_expired`, `link_denied` render in `fr` and differ from `en`.

**Red → green.** API and setup/i18n tests red first (compile: no `FamilyEnrollRequest`, `install_fingerprint`, `enroll_family`, `with_signer`, `link_expired`, `link_denied`), then green. **TDD slip:** the `device_key` vectors and the `machine_id` parsers were written in the same step as their code; the vectors passed on first run (they come from node:crypto, so they still prove cross-language agreement).

**Decisions**
- **Key storage (AC2):** the 32-byte seed under `secret_names::DEVICE_KEY` in the existing `CredentialStore`: the OS keychain with feature `keychain` (Keychain, Credential Manager), `0600` files under `secrets/` otherwise (the headless CLI and Linux CI; the tray already uses files on Linux). Never in `device.json`.
- **Pinned set:** `DeviceIdentity.signing_keys: Option<KeySet>` (additive, serde default); `is_family()` = a key set is pinned.
- **One link flow:** `rd-agent login` and the tray's "sign in from the browser" always enrol with a device key (`enroll_linked`). A business org's approval returns no key set: the device is a Track device whose calls are signed too (`RuntimeDeps.signer`). `rd-agent enroll --code` (Track codes, the Track e2e) is unchanged.
- **Signature time:** wall clock + the offset to the server's clock from the last heartbeat's `server_time`, so a child moving the clock can't push every call out of the server's ±300 s window. This unverified time is used for signatures only, never for trusted time.
- **Messages:** `SignInEnd::Denied`/`Expired` now show the OK-157 texts (they were Track's "cancelled in the browser"/"took too long").

---

# OK-115b (Batch 2, sprint 5)

Rust agent: sync loop, signed requests and Track stop (FR-29, NFR-7, NFR-11, NFR-14; ADR-0008, ADR-0016; architecture §6.3, §6.6, §16.1).

**Tests added (written first)**
- `rd-agent-core/src/family_agent/tests.rs` (16), scripted server on a fake clock: AC1 start fetches, a long-poll answer above the applied revision is fetched and applied in the same call, 304 fetches nothing; offline the cached document is enforced 7 days, restored after a restart, then stale past `not_after` with its rules kept. AC2 `heartbeat.v1` (`applied_policy_revision`, `revision_floor`, `extension_state`, `account_type`, `client_version`, `protection`) every 60 s, the legacy shape after a 400 `validation_failed`. AC3 every call carries `x-ok-sig`; 401 `device_revoked` stops the loop, sends nothing more, keeps the rules and protection `on`, and reports "Openkin is no longer connected on this computer." in the child's language (FR differs). AC4 the loop calls only `family-rules`, `sync`, `heartbeat`. AC5 a heartbeat above the applied revision fetches; 9 quiet days online are never stale (fetches ≤ 24 h 40 min apart, 9–20 of them); the daily refresh is 24 h ± 30 min and varies with the seed; the child's local midnight (Toronto) fetches; a lost cache recovers by fetching and a later issue of the same revision applies. AC6 a wall clock a year forward or a day back changes neither staleness, the child's day nor protection, and `clock_skew_s` is reported beyond 5 min only. `RemovalGuard`: fed every document, ticked every 5 min, a signed `removal_protection: 'off'` lifts protection while the rules stay; a rolled-back document keeps the last good one; 429 backs off.
- `rd-agent/tests/family_sync.rs` (2), **integration against a stub HTTP server** (real `ureq`, loopback) that checks every `x-ok-sig` with the device key and holds the long-poll: a rules change applies in < 5 s, the cache and guard files are written, offline keeps revision 42 not stale, a restart offline restores it, no unsigned call; 401 `device_revoked` ends the run with the message, rules and protection kept.
- AC4 Track: `sync.rs` 403 `not_available` discards the batch (deleted, rejection recorded, no backoff); `runtime/tests.rs` a family identity never starts capture, and `on_track_unavailable` stops the session and refuses new ones.
- `rd-agent/src/family.rs` (1): account type from `id -Gn` / `whoami /groups`.

**Red → green.** Track-stop tests red (5 compile errors: `TrackUnavailable`, `on_track_unavailable`), the family-agent tests red (no `FamilyAgent`), the integration test red (no `rd_agent::family`); then green, the family-agent tests 15/15 on their first green run. The first e2e run then found that a newly applied revision waited for the next 60 s heartbeat (the 30 s run ended first): a 16th test (`ac2_a_newly_applied_revision_is_heartbeaten_at_once`, red) and the fix — a changed applied revision makes the heartbeat due at once, as arch §5.3 says ("at once on any state change").

**Decisions**
- **Where:** `rd-agent-core::family_agent::FamilyAgent` (the state machine: `run_due`, `sync_call`/`on_sync`, `refresh_now`, `status`) and `rd-agent::family` (files, the credential store, the loop: timed work on the main thread, the long-poll on a short-lived worker thread so Ctrl-C and heartbeats never wait ≤ 25 s). `rd-agent run` and the tray run it for a family identity; Track's `Runtime` never starts there.
- **Removal guard (§16.1, `7e34339`):** every envelope goes through `RemovalGuard::on_envelope` (verify on trusted time → trusted time → latch → state) before it is cached; `tick` every 5 min and on a stop. New: `RemovalGuard::restore` (the cached envelope at start-up, re-verified against the keys and the floor) and `anchored()`.
- **Files** in the data directory: `rules-floor.json`, `family-rules.json` (the envelope), `removal-guard.json`, `family-status.json` (`rd-agent status`); cleared by a new enrolment.
- **Trusted time (AC6):** only verified documents move it. The unverified `server_time` of a heartbeat corrects the signature time only. The child's day is computed in `child.timezone` on trusted time (`child_local_date()`); budget resets themselves are E2 enforcement and will read it.
- **Revoked (AC3):** the loop stops, nothing is wiped, the identity is not marked revoked (it keeps enforcing; arch §6.6). `rd-agent run` exits 3.
- **Track stop (AC4):** a family identity sets `track_unavailable` in `Agent::new` (start/resume refused, a recovered session closed). 403 `not_available` from ingestion discards that batch (`SyncError::TrackUnavailable`); from a screenshot or other route it raises the same `NetEvent::TrackUnavailable`, which stops capture for good.
- **Heartbeat fallback:** OK-156 is built in parallel; the base server's heartbeat is strict and refuses `heartbeat.v1`, so the agent switches to the legacy shape (with `applied_policy_revision` and `protection`) on 400 `validation_failed`, once per run.

**End to end** (`scripts/e2e-agent.sh`, new family phase; `E2E_FAMILY=0` skips it): `test/e2e/setup-family.ts` makes a family with consent and Maya (`makeFamily`). `rd-agent login` opens the link request; the script signs the parent in and approves through the API (nonce, attestation); the agent enrols with its key. `rd-agent run` fetches the signed rules, the script PUTs Maya's Saturday and measures until the agent applies the new revision. Checks: device key and fingerprint HMAC on the row, `0600` key file, ≤ 5 s apply, guard state `v:1` with trusted time and view, not stale, the heartbeat's revision and protection in `devices`, no 401 during the phase, no Track events. The script also honours `CARGO_TARGET_DIR`, and starts the API and worker with `setsid` so its exit trap stops the `tsx` child processes too (they outlived the script before and held the database). Result: `revision 0 -> 1 in 367 ms; protection=on stale=false guard=ok db_revision=1 db_protection=on key+fingerprint=1 401s=0 track_events=0`, `E2E Track OK`, `E2E Family OK`.

**Counts:** `rd-agent-core` lib 251 (was 222) + integration 3 + 2 + 4; `rd-agent` lib 36 (was 27) + `tests/family_sync.rs` 2; `rd-agent-desktop` 29. `cargo clippy --workspace --all-targets -D warnings` and `cargo fmt --check` clean.

**Contract gaps (for the lead / OK-156)**
1. `heartbeat.v1` is not on the base: the agent sends OK-156 AC1's fields **plus `clock_skew_s` (OK-115b AC6, only when > 5 min) and `protection` (RC14-3)**. OK-156's strict schema must accept both as optional, or the agent silently drops to the legacy shape (losing `revision_floor` and `account_type`). Assumed: `account_type: 'standard' | 'admin'`; `extension_state` sent as `{}` until the extension reports (E2).
2. The heartbeat response's `key_rotation` is not handled (credential and key rotation are E4).
3. `lifecycle-ack` after a verified `ended` is not sent (no story here; the guard already releases protection on it).

**Deviations**
- The removal secret is stored in the same credential store as the device key (the user's keychain in the tray, a `0600` file in the CLI). §16.1 wants it in a service-only store (DPAPI LocalMachine, the System keychain); that arrives with the desktop service and daemon (OK-220, OK-221).
- The tray runs the family loop in the background with no family UI (child home is E2); a disconnect shows as the tray's error line.

# OK-109b

The `/connect` approval page with the attestation (FR-18, FR-78, NFR-15, NFR-16, NFR-21). There is no board; the tokens and voice come from `ConnectDevices.dc.html` and the copy from PRD P1 step 4. Web only: no server change.

**Tests added (written first)**
- Unit: `apps/web/src/lib/connect.test.ts` (12) covers:
  - the spoken code ("A B C D E F G H");
  - when Approve is on: a child of the request is picked, the statement is ticked, and "I'm in front of it" is ticked when `network_matches` is false;
  - picking a different child un-ticks the statement;
  - the approve body carries `{child_id, attestation:{confirmed:true, statement_version}}`;
  - the 410 and 403 mapping.
- Unit: `apps/web/src/components/family/connect.test.tsx` (11) covers:
  - the question "Is this code ABCD-EFGH?" and "Only approve if it is on the screen in front of you.";
  - the code as `role="img"` with the spaced label;
  - the radio group "Whose computer is this?";
  - the statement, shown only once a child is picked;
  - AC2's question, the four outcomes, and French.
- E2E: `tests/e2e/specs/connect.spec.ts` (6 per project):
  - keyboard-only approval for Maya. Sign-in is by keyboard, the radio group by arrow keys, the statement by Space and Approve by Enter. The focus ring and target size are checked, and axe runs before and after. The app's token call then returns the enrolment code once;
  - the other-network question;
  - refusal (the token call returns 403 `link_denied`);
  - a code that expires while the page is open. SQL sets `expires_at`, and the 410 reads "This code expired. Start again on Maya's computer.";
  - 403 `consent_required`, played back with `page.route` because the seed has consent;
  - French.

**Red → green.** Red: the unit files failed on missing modules, and on desktop all 6 e2e tests failed (no question, no statement, no Approve). Green: unit 23/23; e2e 18/18 across the three projects.

**Decisions**
- The family branch is new: `FamilyApproval` in the page, `ApprovalForm` and `ApprovalOutcome` in `components/family/ConnectApproval.tsx`, and the rules in `lib/connect.ts`. The employee (Track) flow is unchanged; only its family code paths were removed.
- The picker uses the request's own `children[]` (OK-109a AC2), not a second API call.
- The keys are `fam.approve.*`, because `/family/connect` already uses `fam.connect.*`. The consent copy is OK-146's `fam.consent.required` with the child's name.
- "Is this code {code}?" is one catalogue string, and the tiles go where `{code}` is, so no sentence is put together from pieces.
- **E2E rate limit:** the API allows 20 new link codes a minute per address. The specs give each simulated computer its own `X-Forwarded-For` on 127.0.0.0/24; the API trusts one proxy hop. They act as separate computers on one home network: the limit applies per computer, and the network check still matches.

---

# OK-114

The Rules screen (thin): tabs, the daily budget and a child override (FR-21, FR-22, NFR-15, NFR-16, NFR-21, NFR-22; board `Rules.dc.html`). The existing Rules form was extended, not rewritten. The budget section is new. Routines, apps, websites, pause and requests stay below it unchanged; OK-127 to OK-129 restyle them.

**Tests added (written first)**
- Unit: `apps/web/src/lib/rules.test.ts` (19) covers:
  - catalogue durations ("2 h", "1 h 30", "1 h 05", "25 min", and the same in FR), and "No limit" and "None";
  - the value for each weekday. A child's `null` is kept as no limit, not read as "not set";
  - which days differ, and setting or resetting one weekday. The field is removed once no weekday is left;
  - the bar scale;
  - save problems: a 409 is stale, a network error or 5xx is failed, and a 422 is shown as the server words it;
  - the tab keys.
- Unit: `apps/web/src/components/family/rules.test.tsx` (14) covers:
  - the tablist: named "Whose rules", a roving `tabindex` and `aria-controls`;
  - the bars, with text values;
  - the "differs" badge, announced in full;
  - one Reset to family per differing day, described by the day;
  - the editor's seven selects, labelled with the full weekday;
  - the teen tab, French, and `SaveProblem`.
- E2E: `tests/e2e/specs/rules.spec.ts` (6 per project) replaces the two Rules fixmes:
  - the journey (AC1–AC3), with persistence after a reload, axe, and an API check of the saved document;
  - keyboard only: arrows, Home and End between the tabs; then Edit, a select set with End, Save, Reset to family and Save. The focus ring is checked, and the targets are at least 44 px on phones;
  - a stale save: Marc saves first from his own session, Ana gets 409, then Reload; nothing is overwritten;
  - a network failure and a 503, with the edits kept;
  - Sam's tab (AC8);
  - French (AC6). The weekday is compared with the fr-CA formatter's own output.
- Each project edits its own child (Ana edits Maya, Marc edits Leo, Jin edits Ada) and restores the weekend first.

**Red → green.** Red: the unit files failed on missing modules. On desktop, 5 e2e tests failed and 1 was skipped (no tablist, no budget editor). Green: unit 33/33; e2e 18/18. With the new page, `hig`, `pwa`, `a11y`, `rules-protected` and `removal-protection` stay green.

**Decisions and deviations**
- **Fix:** the old editor read a child's partial `daily_budget` as the whole budget. Maya sets Mon–Fri only, so Saturday was `undefined` on her tab. `dayBudget` now merges one weekday at a time.
- The tab is in the URL (`?child=<id>`). Once a tab's form is opened it stays mounted, so switching tabs keeps unsaved edits. Saving Everyone updates the base of the children's tabs at once.
- The page title is now "Rules", as on the board; `hig.spec` and `rules-protected.spec` follow.
- **Deviation (AC1 tab order):** the tabs follow the API's child order (`created_at`, then birth year). The seed creates the three children in one transaction, so they read Sam, Maya, Leo instead of Maya, Leo, Sam. The test asserts the API's order. To fix it, either stagger `created_at` in seed v2 (OK-147), or have the server order children by creation sequence.
- **Server gap (AC4 wording):** the 409 does not say who saved, and `FamilyRulesDTO` has no `updated_by`. The page therefore reads "These rules changed since you opened them. Reload to see the latest." (the shared DoD 8 wording), not "…Reload to see Marc's changes." An additive `updated_by_name`, on the DTO or in the 409's details, would allow the AC's wording.
- The "quick choice" presets are gone from the budget section; they are not on the board.
- The Fortnite app example became Steam. "Fortnite" is one of the strings seeded for Sam, so OK-150a's sweep would flag the Rules page.
- Offline (OK-149): the shell's disabled fieldset still disables Save and Reload, and `pwa.spec` is green.

---

# OK-150a (Batch 2, sprint 5)

The quality-gate harness on every route: axe, EN/FR, the teen DOM sweep and third-party egress (NFR-15, NFR-16, NFR-24, NFR-5, FR-5, NFR-22; S2-15, S1-7).

**Tests added (written first)**
- `apps/web/src/quality/routes.test.ts` (6):
  - the router table `apps/web/src/lib/routes.ts` equals the pages under `src/app`, with route groups dropped;
  - each route appears once and has a concrete path;
  - the teen sweep covers the family pages that can show Sam.
- `apps/web/src/quality/catalogues.test.ts` (8):
  - the web EN and FR catalogues have the same keys, no empty text and the same placeholders;
  - the same checks on the **server** catalogues (emails, notifications, rule facts), read from `apps/api/src/i18n/messages/*.ts`;
  - a missing key logs `[i18n] missing <lang> key <key>` once and falls back to English.
- `apps/web/src/quality/dependencies.test.ts` (5):
  - the deny patterns catch analytics, ads, crash reporting, session replay and widget packages;
  - `apps/web/package.json` has none of them;
  - every dependency is on the reviewed `apps/web/dependency-allowlist.json`, each with a reason and with no stale entries.
- `tests/e2e/specs/quality-gate.spec.ts`, 60 tests per project:
  - every route in the table, in EN and FR, on the three projects. Each must pass axe with 0 serious or critical violations, log no `[i18n]` warning, show no raw key, have `lang="fr…"` in French, and send every request to the app or API origin;
  - the teen sweep visits 8 paths and checks the DOM text and markup for `SEED.samDetail`. The paths are Today, Rules on Sam's tab, Family, Protection, Sam's page, and that page's three tabs.

**Red → green**
- Red: the route and dependency tests failed on missing modules. The warning test failed because nothing was logged.
- With the table in place, the harness passed 180/180 on its first run: the existing pages already met every check.
- To show the harness can fail, four faults were planted on `/family/rules`, then reverted: a third-party image, an unknown key, an unnamed button, and Fortnite in the app examples. The EN and FR runs reported `button-name`, the `[i18n]` warning and `https://example.com`; the sweep reported "Fortnite".
- Green: unit 19/19; e2e 180/180.

**Decisions**
- A table rather than a file-system walk in Playwright: each route needs an audience, and each dynamic route a concrete path. The placeholders are `{maya}`, `{sam}`, `{uuid}`, and `{link}` (a fresh OK-109a code). The unit test keeps the table complete, so a new page fails CI until it is classified, and the harness itself never needs editing.
- Parent routes sign in through `POST /v1/auth/login` in each test; `auth.spec` covers the sign-in form. A worker-scoped sign-in was tried first, but it timed out on a cold server and whenever a neighbouring test failed.
- The checks use `expect.soft`, so one run lists every problem on a page.
- No operator is seeded, so the platform console routes are visited signed out. Each shows the console's sign-in page, which the harness checks.
- "All four checks required on `main`": they run in the existing `web` unit job and in the blocking `web-e2e` job. Branch protection itself is a repository setting outside this change.
- French text that bypasses the catalogue (hard-coded English) is not detected in general. The warning covers missing keys, and each screen spec checks its own French.

---

# Sprint 5 web stories: summary

- **Branch:** `worktree-agent-aad621255b0d04b6b`, from `sdlc/parent-web` at `b691e27`.
- **Commits:**
  - OK-109b: `c8f454e` (red), `632ea26` (green);
  - OK-114: `29add61` (red), `fae7323` (green);
  - OK-150a: `008a990` (red), `53b8761` (green);
  - and this notes commit.
- **Counts:**
  - Web unit: **284** tests in 24 files (was 213).
  - Full `pnpm e2e` (E2E_API_PORT 4251, E2E_WEB_PORT 3251, database `openkin_e2e_s5web`): **321 passed, 0 failed, 36 skipped**.

| Project | Passed | Skipped |
|---|---|---|
| desktop-chromium | 109 | 10 |
| iPhone 14 | 106 | 13 |
| Pixel 7 | 106 | 13 |

  - The skips are other stories' `test.fixme`s and desktop-only width checks.
  - Workspace typecheck, web lint and web build are green.
- **No server change.** Gaps for the server agent:
  - OK-114 AC4: `updated_by` on the rules DTO or in the 409, so the stale message can name who saved;
  - OK-114 AC1: the order of the seeded children (seed v2).

# OK-156 (Batch 2, sprint 5)

Heartbeat API `heartbeat.v1` (FR-29, FR-57, FR-82, RC14-3; architecture §5.3, §6.7). Branch `worktree-agent-ad4886c8267b6c763` (from `sdlc/parent-web` at `b691e27`). Private test database `openkin_test_s5srv`. Commits: `d00e116` (tests, red), `68254b7` (feat), `ab330f7` (the OK-115b shapes).

**Tests added (written first)**
- Shared fixture `agent/crates/rd-agent-core/tests/fixtures/heartbeat.v1.json`: 6 valid bodies (including the two shapes the OK-115b agent sends), 13 invalid bodies with their path, and a 200 response.
- `packages/contracts/test/heartbeat.test.ts` (6): every valid body parses; every invalid one fails at the fixture's path; the defaults; the CC-2 `protection` is unchanged; the response parses; `isMinClientVersionMet`.
- `apps/api/test/heartbeat.test.ts` (16):
  - AC1: the server time comes from `dbNow`; the receipt is `(device, revision, applied_at)`; the response is exactly `{policy_revision, server_time, min_client_version, category_map_version}`; every fixture body answers 200; `going_offline_at` is set, then cleared; `clock_skew_s` is stored.
  - AC2: `rules_propagation_seconds` is observed once per save: not on an older revision, and not again for another device or a repeat.
  - AC3: every invalid fixture body answers 400 `validation_failed`, with paths only and nothing stored. `minor` 1 answers 400 `unsupported_minor`. No consent answers 403. The 3rd interval heartbeat in a minute answers 429 and stores nothing. A state change passes, and state changes are capped at 10 a minute.
  - AC4: `account_type`.
  - AC5: the alerts hook is called with the old and new state, only on a change (spy).
  - AC6, two API tasks: a second app is built from a fresh copy of every module (`vi.resetModules()`), with its own pool on the same database. Heartbeat 2 a minute, usage 1 a minute and sync 1 concurrent hold across both.
  - Two-family isolation: family B's devices, receipts and buckets are unchanged.

**Red → green.**
- Red: contracts 6/6 failed (no exports); the API file failed to import (`modules/alerts`).
- One fix on the way: jsonb doesn't keep key order, so the extension-state comparison rebuilds both sides in one order.
- Then 7 older tests failed, all because a family device sent Track's heartbeat shape (now a 400). Each was updated deliberately:
  - `consent.test.ts`, `device-enrolment.test.ts` and `removal-counsel-v12.test.ts` now send `heartbeat.v1`. The business devices keep a `trackHeartbeat` body. The CC-2 beats are `trigger: 'state_change'`, because that is what they are.
  - `rules-revision.test.ts` expects `accepts` to name `heartbeat.v1`.
- The OK-115b follow-up (`clock_skew_s`) failed in both suites before the field existed (3 API tests, 2 contract tests), then passed.

**Decisions**
- **Contract**: `packages/contracts/src/heartbeat.ts`, a new file exported from `index.ts`.
  - Exports: `heartbeatV1`, `heartbeatV1Response`, `HEARTBEAT_V1_MINOR`, `extensionStateV1`, `extensionStatesV1`, `EXTENSION_BROWSERS`, `EXTENSION_INSTALL_STATES`, `OS_ACCOUNT_TYPES`, `HEARTBEAT_TRIGGERS`, `isMinClientVersionMet`; types `HeartbeatV1`, `HeartbeatV1Response`, `ExtensionStateV1`, `ExtensionStatesV1`, `ExtensionBrowser`, `ExtensionInstallState`, `OsAccountType`.
  - Final field list:
    - `schema: 'heartbeat.v1'`;
    - `minor` (default 0);
    - `client_version` (semver);
    - `trigger: 'interval'|'state_change'` (default `interval`);
    - `applied_policy_revision` (an int ≥ 0, or null);
    - `revision_floor` (an int ≥ 0, or null);
    - `extension_state: {chrome?, edge?: {state: installed_enabled|installed_disabled|missing, alive}}` (`{}` allowed);
    - `account_type: 'standard'|'admin'|null`;
    - `going_offline` (default false);
    - optional `resolver_errors`;
    - optional `protection {state: on|off|unsupported, reason?}` (CC-2, unchanged);
    - optional `clock_skew_s` (a number, in seconds).
  - The signed `accepts` gains `heartbeat.v1: 0`. The top-level keys are unchanged, so the CI-signed fixtures need no regeneration.
- **One route, two shapes:** `POST /v1/device/heartbeat` reads the organization's kind. A family device must send `heartbeat.v1`. A business device keeps `heartbeatRequest`; Track is untouched and still has no limit.
- **Migrations 061 and 062:**
  - `devices` gains `account_type`, `extension_state` (CHECK: only `chrome` and `edge` keys), `going_offline_at` and `revision_floor`. The CHECKs are added `NOT VALID` and validated in 062 (the Locks rule).
  - `device_rate_buckets` and `device_leases` are family tables: FORCE RLS and a composite FK to `devices`.
  - `policy_revision_saves` holds one row per family: the last rules save and when it happened.
- **Limits (AC6; this closes the OK-113 deviation):**
  - `devices/limits.ts` keeps a real token bucket per device and limit in Postgres (a row lock, refilled per minute). The token is taken in the request's transaction, so a failed call gives it back.
  - The limits are: heartbeat 2 a minute; state-change heartbeats 10 a minute (FR-57's out-of-cycle beat is exempt from the 2 a minute, but bounded); usage 1 a minute.
  - Sync takes a lease row (`held_until` = the hold + 10 s), taken over once expired and released at the end of the hold. The in-process `Set` is gone.
  - Config `deviceRateLimits`: `DEVICE_HEARTBEAT_PER_MINUTE`, `DEVICE_STATE_CHANGE_HEARTBEATS_PER_MINUTE` and `DEVICE_USAGE_PER_MINUTE`. `testEnv` keeps usage unlimited (the suites post many uploads per frozen minute); `heartbeat.test.ts` runs the production values.
- **`rules_propagation_seconds`:**
  - `bumpRevision(q, org, 'rules', at)` records the save; the rules PUT passes `dbNow`.
  - The first heartbeat whose applied revision is at or above the saved one observes it. One conditional UPDATE makes this happen once, across devices and tasks.
  - `lib/metrics` gains `observe` and `histogram`.
- **Alerts hook (AC5):** `modules/alerts/index.ts` holds `alertsWriter.extensionStateChanged`, a no-op until OK-133 writes `extension_off` there. The heartbeat calls it inline, in its own transaction, whenever the canonical state differs. The first report counts as a change.
- **`min_client_version`** is per platform, from `FAMILY_MIN_CLIENT_VERSIONS` (`windows=0.4.0,…`; default `0.0.0`).
- **`clock_skew_s`** is stored in `devices.clock_offset_ms` and `clock_skew_detected`; absent means 0.

**Deviations, and work for later stories**
- Not built yet (architecture §5.3, E2 and E4):
  - the `rules_stale` and `rules_replay` alerts (the floor and the applied revision are now stored for them);
  - `rotate_credential` and `key_rotation` in the response;
  - `unsupported_browsers_seen`.
- `resolver_errors` only increments `resolver_errors_total{endpoint="family-default"}`.
- `applied_policy_revision` is stored as reported, null included; Track's handler coalesces it instead.
- The Rust serde round-trip of the fixture belongs to OK-115b; no Rust code changed here.
- The agent should mark the immediate heartbeat after a newly applied revision `trigger: 'state_change'`. Otherwise it shares the 2-a-minute bucket, where one extra heartbeat a minute still fits.
- OK-118 (the JSON Schema export) is still to build. The schemas use refinements only, no transforms.

---

# OK-122 (Batch 2, sprint 5)

Device requests: more time and unblock a site (FR-34, FR-35, FR-28, FR-39, FR-77, FR-79; architecture §5.3, §6.4). Commits: `8895d8a` (tests, red), `ed3654f` (feat).

**Tests added (written first)**
- Shared fixture `agent/crates/rd-agent-core/tests/fixtures/device-request.v1.json`: 5 valid bodies, 14 invalid ones (each with its `code` and `path`), 2 protected targets and a 201 response.
- `packages/contracts/test/device-requests.test.ts` (6): the fixture, the constants, and `requestExpiresAt` (09:00 in Toronto → local midnight; 23:50 → +30 min; the end of daylight saving on 1 Nov; Paris).
- `apps/api/test/device-requests.test.ts` (19):
  - AC1: a 201 with `expires_at`, and the row. Both parents get a notification (template `new_request`, `ref_type 'time_request'`, category `approvals`; no note, name or minutes) and 2 email jobs are queued. At 23:50 the request expires 30 min later. Every fixture body is accepted.
  - AC2: a second request answers 409 `request_open`, whatever its kind. A request past its expiry no longer counts as open. The 11th of the local day answers 429, and the next local day starts again.
  - AC3/AC5: every invalid body answers with its code and path, and no values. The target is stored in canonical form. A protected target answers 422 with 0 rows and 0 notifications, and the database trigger also refuses one.
  - AC4: 403 `requests_disabled` (set in the child's document).
  - AC6: 403 `consent_required`.
  - AC7: `request_to_notification_seconds` is emitted. When the notification insert fails (a test trigger), no request is left behind: one transaction.
  - AC8: a teen's note and target are stored as asked.
  - Today's `open_requests`.
  - Two-family isolation: family B's requests, notifications and jobs are unchanged, and a `child_id` in the body answers 400.
  - Logs: the production logger never holds the note or the target, on a 201, 409, 400 or 422.

**Red → green.**
- Red: contracts 6/6 failed (no exports); API 19/19 failed (no route, no table).
- Test bugs fixed on the way: a UUID matched `/15/`; two rows created in the same instant needed an order; Ana's 12-hour session expired when the clock moved 20 hours, so the test now sets the expiry in the database instead.
- Then 2 failures elsewhere, each updated deliberately:
  - the route-audience snapshot, reviewed (`POST /v1/device/requests`: family allowed, business `not_family`) and updated;
  - OK-120 AC6 (Today's query count): the open requests moved into Today's head query.

**Decisions**
- **Contract**: `packages/contracts/src/device-requests.ts`, a new file.
  - Exports: `deviceRequestV1` (discriminated on `kind`: `moreTimeRequestV1`, `unblockSiteRequestV1`), `deviceRequestCreated`, `requestNote`, `requestExpiresAt`, `nextLocalMidnight`, `DEVICE_REQUEST_V1_MINOR`, `REQUEST_KINDS` (all five FR-34 kinds), `REQUEST_STATUSES` (`open, talking, approved, not_now, expired`), `MORE_TIME_MINUTES`, `REQUEST_NOTE_MAX`, `REQUESTS_PER_CHILD_DAY`, `REQUEST_MIN_LIFETIME_MS`.
  - `schema: 'device-request.v1'` is required, following contract policy rule 1 and OK-118's list, although AC1's example body has none.
- **Migration 063 `time_requests`** (architecture §4.3):
  - `kind` takes all five kinds, with shape CHECKs per kind (a canonical domain for `unblock_site`); `note` is at most 140 characters; `local_date` is the child's date at creation.
  - A partial unique index allows one open request (`open` or `talking`) per child, **except `removal`**, so OK-163b's one per device stays possible.
  - An expiry index for OK-123's job.
  - The `device_id` FK is `ON DELETE SET NULL (device_id)`.
  - The trigger `time_request_target_guard` refuses a protected domain or app of the child's jurisdiction chain as `protected_resource`, and fails closed.
  - The answer columns are left for OK-123 to add.
- **Service**: `modules/requests/index.ts` locks the child row, which serialises a child's requests across tasks, then checks in this order:
  1. `allow_requests` in the resolved rules → 403.
  2. A protected target → 422, with the help-line message in the child's language.
  3. Open requests past `expires_at` are marked `expired` inline.
  4. One open request → 409 `request_open`.
  5. 10 or more in the local day, every kind counted → 429.
  6. Insert, then `notify` both active parents (`approvals`, `new_request`, ref `time_request`) in the same transaction; `notify` queues the email.
  - New EN and FR keys: `error.requests_disabled`, `error.request_open`.
- **Body checks:** a URL-shaped target, or a key that is never collected (`url`, `content`, `message`, `keystrokes`), answers 400 `forbidden_field`, as for `usage.v1`. Anything else answers `validation_failed`, and a `minor` above 0 answers `unsupported_minor`.
- **Teens (AC8):** the note and the target are stored as asked, for every tier (PRD §5.9). The visibility module's detail guard covers the usage tables only, so requests never pass through it, and Today shows `{id, kind, created_at}` only. The stories that read requests (the parent list, OK-139 and OK-124; the device read, OK-160) must decide what a category-tier view shows.
- **Today:** `open_requests` is now filled; it was `[]` until OK-122.

**Deviations, and work for later stories**
- The limit of 10 a day is a count per child and local day (AC2), not the per-credential token bucket of architecture §5.3.
- No `NOTIFY child_inbox` on create, because the device has nothing to wake for. OK-123 adds it on the answer.
- The 90-day retention (§4.4) and the `requests.expire` job belong to OK-123 and the retention job.

**Sprint 5 server counts:** API **644 passed + 1 todo (66 files)**, up from 609 (64 files); contracts **142**, up from 130. API, contracts and web typecheck are green; the migration lint and the Batch 1 exit test are green (both run in the suite). No Rust code changed.

# OK-121 (Batch 2, sprint 6)

**Story:** Today screen (FR-31, FR-5, NFR-14, NFR-15, NFR-16, NFR-21, NFR-22; board `ParentToday.dc.html`). Web only; no server, contract or Rust change.

**What changed**
- `apps/web/src/lib/today.ts` (pure, unit-tested): the time left and what follows it (`"25 min" "left of 3 h"`; a teen's line ends with his categories, `"left of 2 h · Social, Video, Games"`), the meter (`max`, `now`, `usedPct`, `valueText` "25 minutes left of 3 hours"), app lines ("Minecraft 1 h 10"), category names, the status line ("12 · MacBook online", or when the last device was seen), the state line (routine, pause, "Out of time for today", "Almost out" under 15 min, never by colour alone), the request banner rows, the header date (`weekday long, month short, day`: "Saturday, Oct 31" / "samedi 31 oct."), and `onBecameVisible` (one call per hidden → visible).
- `components/family/TodayView.tsx` + `today.module.css`: one view for the live Today and the cached one (OK-149). Header (large title = family name, the date above it); the banner, a `<section>` named by a visually hidden `<h2>` "Waiting for you", one row per open request with the lamp dot, title, note in quotes and a filled **Answer** link to `/family/requests?request=<id>`; one card per child (avatar initial on the child's colour, name as the card-wide link to the child's day, status line, Teen badge for the category tier, chevron, time left, state, `role="meter"` with `aria-valuemin/max/now/valuetext` and a name, up to three app chips for the detail tier only); the no-devices card ("No devices yet. Add Leo's computer to see today here." + **Connect devices** → `/family/connect`, no meter); the empty-family card; `TodayError` ("That didn't work. Try again in a moment." + **Retry**, `role="alert"`).
- `app/(app)/family/page.tsx`: `GET /v1/family/today` once on load (replacing the per-child `rd.family.today(id)` calls, each of which fetched the whole Today), `GET /v1/family/children` for the ages, and `onBecameVisible(document, reload)`; offline in-page (`useOnline`), Answer becomes a disabled button.
- `components/shell/OfflineToday.tsx`: renders `TodayView` with `offline` (Answer disabled; the same cards as online, Maya's apps included).
- `app/(app)/family/requests/page.tsx` + `RequestsWaiting.tsx`: Requests and alerts, read-only until OK-124: the open requests from Today's DTO, the one Answer named marked `aria-current`, footer "You'll be able to answer here soon." Added to `lib/routes.ts`, so the OK-150a harness covers it.
- Catalogue: 45 new EN/FR keys (`fam.today.*`, `fam.category.*`, `fam.requests.*`, `dur.long.*`).

**Red → green**
- Red (commit `43c20f8`): unit `lib/today.test.ts` and `components/family/today.test.tsx` failed to load (no `./today`, `./TodayView`, `./RequestsWaiting`); Playwright `today.spec.ts` against the old page: **30 failed, 3 passed** (a child's name opening their day), 3 skipped.
- Green (commit `524c6c1`): web unit **328 passed (26 files)**, from 284 (24); `today.spec.ts` **33 passed, 3 skipped** (the 360×780 check is phone-only; the server-request test writes one row in desktop only).
- Test fixes on the way: the date regex (unit tests run in en-GB); the visibility test now sets Maya's state to `normal` with 7 min left (the seed had her out of time, so the card rightly said "Out of time for today"); the banner route handler tolerates the page navigating away mid-answer.
- Updated deliberately: `offline.test.tsx` (the offline card now says "50 min left of 2 h" and keeps Maya's apps; Sam's card still has no list item), `pwa.spec.ts` offline test (asserts the meters, Maya's apps, Sam without items, Leo's empty state), `batch2.fixme.spec.ts` (OK-131's fixmes open the child's day from the name link, no more "Open Maya").

**E2E coverage (`tests/e2e/specs/today.spec.ts`, desktop Chromium, iPhone 14, Pixel 7)**: header date per locale; Maya's card (status line, time left, meter attributes, the three apps); Sam's category line and the DOM sweep; Leo's empty state and its link; the name link; French (fr-CA date, durations, categories, "Ado", meter text, 0 i18n warnings, axe); the banner with minutes and note, Answer → Requests and alerts with the request current, axe with the banner shown; **NFR-21** Answer ≥ 44 px and in the bottom 40 % at 360×780; keyboard only (Tab to Answer, focus outline, Enter); a screenshot attached (shared DoD 6); visibility → exactly one GET and the new time left without a reload; 500 → error + Retry → cards; a real `time_requests` row (desktop only, removed after) shown by the server's `open_requests`.

**Decisions**
- **Answer on phones (AC8 vs the board).** The board puts Answer inline in the top banner; AC8 and NFR-21 put it in the bottom 40 % at 360×780. Below 1024 px the first request's Answer is a full-width filled button docked above the tab bar (`position: fixed`), with a spacer under the last card; at ≥ 1024 px it sits inline in the banner row. The request text stays at the top, as on the board.
- **Teens on Today.** A teen's unblock target and note are never rendered on Today ("Sam asks to unblock a site"); FR-5 and the OK-150a sweep (a note could name an app). Under-13s show both when the server sends them.
- **Refresh** on `visibilitychange` only (not also `focus`), so a return is exactly one GET (AC6). Data stays on screen while it reloads.
- **The meter** fills with the time used (as the board's 86 %) in the child's colour, and its value is the time left (`aria-valuenow` = minutes left, `aria-valuemax` = budget + bonus).
- **Teen badge** kept on the category card (not on the board, which has no teen); it explains why the card has categories.

**Server gaps (reported, not changed)**
1. `ChildCardCommon.open_requests` carries `{id, kind, created_at}` only. AC4's copy needs the **minutes** and the **note** ("Maya asks for 15 more minutes" "Finishing my Minecraft build…"), and an unblock request its **target**. The web reads them when present (`TodayRequest` adds optional `minutes`, `note`, `target`) and otherwise says "Maya asks for more time"; adding them to the card (detail tier only for `note`/`target`, or shaped by tier) completes AC4 with no web change.
2. The card has no **age** (AC1's "12 ·"). The page takes it from `GET /v1/family/children`; offline (only Today is cached) the status line has no age. An `age` on `ChildCardCommon` would remove the second call.
3. `GET /v1/family/requests` (architecture §5.2) doesn't exist yet; `/family/requests` reads Today's DTO until OK-124.

**Deviations**
- `/family/requests` is a read-only placeholder (not in OK-121's scope) so the banner's link lands on a real page; OK-124 replaces it.
- The old Today description line and the "Add a child" header button are gone (not on the board); Add a child stays on the empty-family card and the Family tab.
- `lib/offline.ts asChildToday` and `ChildBits` `BudgetMeter`/`NowLines` are no longer used by Today (the child page still uses the latter); left for OK-131.
- Also updated: `a11y.spec.ts` (Today waits for Sam's meter, not the old `img`), `i18n.spec.ts` (Today's French copy is the new cards'; the OK-121 AC8 `test.fixme` on fr-CA durations is now a real test: "… restantes sur … h").

**Verification:** web unit 328/328; web typecheck, lint and `next build` green; full `pnpm e2e` (private DB `openkin_e2e_s6web`, API 4291, web 3291): **357 passed, 0 failed, 33 skipped** — desktop Chromium 121 passed / 9 skipped, iPhone 14 118 / 12, Pixel 7 118 / 12 (the skips are the other stories' `test.fixme`s and project-specific skips). The OK-150a harness passes on `/family` and `/family/requests` in EN and FR on all three profiles, with the teen DOM sweep on `/family`.

# OK-117

Rust agent: the minimal `usage.v1` producer (Batch 2, sprint 6). Module `rd-agent-core/src/family_usage.rs`, wired into the family loop (`family_agent.rs`) and `rd-agent run` (`family.rs`, `main.rs`).

**What it does**
- **Collects** only the foreground app while one is in front (a locked screen is not screen time), sampled once a second by `family::run_with_foreground`. For the **detail tier only**, it also takes the registrable domain the browser extension reports; a teen's domain is never asked for (`wants_domains()` is false) and is dropped before it reaches memory. Input counts and screen capture never start on a family device.
- **Counts** milliseconds per child-local day (`child.timezone` of the signed document, on trusted time), per app and per domain, in `usage.sqlite` in the data directory. A gap over 5 s between samples (sleep, a stalled loop) counts nothing. Protected apps and domains (FR-77, from the signed document; a subdomain is protected too) are not counted at all, not even in the total. Nothing is counted before a document, or while the lifecycle is not `active`.
- **Sends** every 5 minutes, at once on reconnect (the first call that reaches the server after a transport failure), and on the way out: each day changed since its last acknowledgement, ≤ 8 days back, ≤ 9 days and ≤ 5,000 items a request. Each day carries `total_minutes` and `categories` for every tier. The detail tier adds `apps` (≤ 300) and `sites` (≤ 500, with minutes and visits). The category tier has **no `apps`, `sites` or `videos` key at all** (FR-5; the tier comes from the signed `child.tier`, and any value other than `detail` is treated as the category tier). Minutes are rounded to the nearest minute and clamped to 1,440. The body is validated against the contract (`contract.rs`) before sending, and a body that fails is never sent.
- **seq** (counsel F4): raised and persisted in `usage.sqlite` **before** each upload, so it never goes back, across restarts and failed uploads. Revocation keeps it.
- **Answers** (`USAGE_ERROR_CLASSES`):
  - 200: every day of the batch is acknowledged at the version sent. More use later makes the day pending again, and the whole day is resent as a snapshot. A day in `rejected_days` with `date_window` is dropped for good; one with `stale_snapshot` is acknowledged. `rejected_items` are logged by path and counted.
  - 5xx, 429, 408, a timeout or no network: backoff 30 s × 2ⁿ, capped at 15 min, with ±20 % jitter. A 200 resets it.
  - 403 `consent_required`: hold. The days are kept (≤ 8 days, pruned) and nothing is retried on a timer; the next 200 heartbeat releases the hold and sends at once.
  - 413: one day per request from then on, one a minute (the route's limit is 1 a minute per credential). A single-day 413 is dropped.
  - 400: the snapshot sent is marked sent, so the same snapshot is not resent. A day is tried at most 3 times, then dropped (AC3).
  - 401 `device_revoked`: uploads stop and the store's days are cleared (AC5), and the loop disconnects as before.
- **Status:** `family-status.json` gains `usage {seq, pending_days, accepted_days, rejected_days, rejected_items, dropped_days, held, last_error}`.

**Red → green.**
- `family_usage` unit tests: 15 of 16 failed with `post_usage` stubbed (the one that passed is the jitter test, where every answer fails anyway); then 16 of 16 passed.
- Family-loop tests: 6 of 7 failed with no-op `record_foreground`, `wants_domains` and `stop`; then 7 of 7 passed. The one that passed red was the revoke test, where nothing had been counted.

**Tests added (Rust):**
- `contract.rs`: 3 tests (canonical domain and app id, versions, dates, titles).
- `family_usage/tests.rs`: 16 tests covering AC1 to AC5, the jitter, and the seq after a failure.
- `family_agent/tests.rs`: 7 tests:
  - the 5-minute cadence and the child's local date;
  - the signed category tier;
  - detail-tier domains;
  - reconnect;
  - revocation;
  - the consent hold released by a heartbeat;
  - the upload on stop.

**E2E** (`scripts/e2e-agent.sh`, family phase): `rd-agent run --simulate --foreground-app com.mojang.minecraft --duration 45` on the enrolled family device. It asserts all of these:
- the agent's status shows `accepted_days ≥ 1`, with `rejected_days`, `rejected_items`, `dropped_days` and `pending_days` all 0;
- the database holds a `screen_time_days` row with `seq ≥ 1` and ≥ 1 minute, a `usage_app_days` row for the app, and a `usage_category_days` row;
- no usage request answered 4xx. The API log is joined by `reqId`, because the response line carries no URL; a grep for the URL would always find 0.

Run: `usage: seq=1 accepted_days=1 rejected_days=0 rejected_items=0 dropped=0 pending=0 db_days=1 db_minutes=1 db_app_rows=1 db_category_rows=1 4xx=0`.

**Deviations and follow-ups**
- **No signed category map on the device yet.** No device route serves one; the map is E2, ADR-0011. Until then every minute is `other` in `categories`, and `apps[].category` is left out, so the server fills it from its own `category_map` (§5.4 rule 7). The `CategoryMap` hook takes the signed map when it exists. Effect: a teen's Today shows "Other" only until then.
- **"SQLite outbox" (AC4)** is a dedicated SQLite store, `usage.sqlite`, not the Track event outbox. Usage is a set of whole-day snapshots, not a stream of events, so the store keeps per-day counters with an acknowledged version.
- **Idle time is not subtracted.** A foreground app counts as screen time while it is in front. Idle detection needs the OS idle reading without input counts (E2).
- The "count it in the heartbeat" part of the `drop` class is not done: `heartbeat.v1` has no field for it. Drops are logged by path and shown in `rd-agent status`.
- The Linux build has no native foreground collector, so family mode on Linux counts nothing unless `--simulate` is passed. Windows and macOS use the native foreground source (`BrowserAware`).
- No titles, blocked attempts or limit events are produced (E2), although the Rust types carry the whole contract.

# OK-118 (Batch 2, sprint 6)

Cross-language contract tests (zod ↔ Rust) and the FR-1 no-stealth schema test.

**The mechanism**
- **Registry** `agent/crates/rd-agent-core/tests/fixtures/contracts.json`. Every `*.v1.json` fixture in that directory has exactly one entry, giving its `kind`, its zod export and its Rust type. Two tests read the registry: `packages/contracts/test/contract-fixtures.test.ts` (zod) and `agent/crates/rd-agent-core/tests/contract_fixtures.rs` (Rust). Each fails on an unregistered fixture, a missing fixture, a zod name that is not an exported schema, or a Rust name with no type in `check_case` / `check_response`.
  - `cases`: valid bodies (and `protected` ones) are accepted by zod and by serde plus `Validate`; invalid bodies are refused by both, and zod refuses each at the fixture's path. The response is parsed by `zod_response` and deserialised by the Rust response type. Rust also checks that every valid body round-trips.
  - `signed-envelope`: the API-signed `family-rules` payload parses with `familyRulesDocumentV1` and the signature verifies, in node with Ed25519 and in the Rust `FamilyRulesStore` with the fixture's key set. One changed byte is refused on both sides.
  - `vectors`: the named test on each side reads the fixture. `removal-scenarios` is device-only and says why.
- **Covered today:** `heartbeat.v1`, `device-request.v1`, `usage.v1` (new fixture: 5 valid bodies, 21 invalid, 1 response), `family-rules.v1`, `family-rules-ended.v1`, `removal-protection.v1`, `removal-code.v1` and `removal-scenarios.v1`.
- **Rust types made strict**, matching the contract (`deny_unknown_fields` plus `Validate`):
  - `FamilyHeartbeat` is now the whole `heartbeat.v1`: `minor`; `trigger`; nullable `applied_policy_revision` and `revision_floor` (present but nullable); typed `extension_state` (Chrome and Edge, install state, `alive`); nullable `account_type`; `going_offline`; `resolver_errors`; and a fractional `clock_skew_s`, still sent as an integer when whole.
  - Before, the fixture's own bodies did not deserialise: `null` revisions, a `-421.5` skew, and unknown keys were accepted.
  - `DeviceRequestV1` and `DeviceRequestCreated` are new, ready for OK-125.
  - `ProtectionReport` is strict.
- **JSON Schema (AC1, AC4)** — `packages/contracts/src/json-schema.ts`:
  - `FAMILY_WIRE_CONTRACTS` lists 15 contracts: heartbeat, device-request and usage with their responses; family-rules and its lifecycle-only variant; the sync query; link create, approve and token; family enrol; the rules PUT; and the resolver's input and output.
  - They are exported with `z.toJSONSchema` (draft 2020-12, input side). CI writes them to `JSON_SCHEMA_OUT` and uploads them as the `json-schema` artifact.
  - `test/json-schema.test.ts` compares each with its snapshot in `packages/contracts/json-schema/`. `breakingChanges` fails, naming the path, on any of:
    - a removed property;
    - a newly required property;
    - a changed type, `const` or `pattern`;
    - a removed enum value;
    - a tightened bound;
    - a removed union arm.
  - Additive changes pass. `UPDATE_JSON_SCHEMA=1` accepts them into the snapshot.
- **FR-1 no stealth (AC6)** — `test/no-stealth.test.ts`:
  - Scans the property names, at every depth, in the JSON Schema of every zod export of `family`, `family-device`, `heartbeat`, `device-requests` and `removal-protection`, plus the link and enrol bodies and `FAMILY_WIRE_CONTRACTS` (51 schemas, including the resolver's input and output).
  - The pattern is `/hid(e|den)|stealth|invisible|rename|app_name|icon|silent/i`.
  - The signed document (both variants) is also scanned for notice-suppressing names: `/notice|notif|tray|banner|remind|quiet|mute|suppress|dismiss|snooze|visib|show|display/i`.
  - Allow-list: `test/no-stealth-allow-list.json`, currently empty. Each entry needs a reason, and a stale entry fails the test.
  - A probe schema proves the check catches `hide_tray_icon` and a nested `silent`.
- **CI:** a new job "Contracts (zod ↔ Rust)" runs the three zod test files and `cargo test -p rd-agent-core --test contract_fixtures --test family_rules_fixture --test removal_vectors`, and uploads the JSON Schemas. **Making it a required check on `main` is the owner's step** (the comment in `ci.yml` names it).
- `@openkin/contracts` gains `@types/node` as a dev dependency, for the tests' `node:fs` and `node:crypto`; the lockfile change is 3 lines.

**Red → green.**
- The JSON Schema test had 16 of 19 red (no snapshots; one assertion bug on a discriminated union, fixed), then 19 of 19 green after `UPDATE_JSON_SCHEMA=1`.
- The registry guard was proven by dropping an unregistered `answer.v1.json` in. Rust failed with `fixtures without an entry … ["answer.v1.json"]`, and zod failed with the same message. Both were green again after removing it.
- One zod assertion was fixed on the way: an unknown key is reported at `''` and by its own name, as `device-requests.test.ts` does.

**For the concurrent server work** (answers, device-requests read): a new fixture, such as `answer.v1.json`, fails both checks until three things exist:
1. its entry in `contracts.json`;
2. its zod export, added to `FAMILY_WIRE_CONTRACTS` with a snapshot via `UPDATE_JSON_SCHEMA=1`;
3. a Rust type in `contract_fixtures.rs` (`check_case`, and `check_response` for its answer).

That is the intended gate; adding the entries is the whole of the merge work.

**Deviations**
- **AC2:** fixtures are validated by the zod schemas directly; there is no JSON Schema validator such as ajv. The exported JSON Schema is derived from those same schemas and is checked for breaking changes.
- **AC3** (CI signs, the Rust verifier accepts, one byte changed is refused) is covered by the registry's `signed-envelope` kind on the API-written fixtures, and as before by the Batch 1 exit job.
- **AC5** (a release job fails when production doesn't accept the client's contract version) is not built: there is no client release job yet. Stub it when the release pipeline exists (E2).
- **AC1's "sync and the link/enroll bodies"** are exported and snapshotted, but have no shared fixture and no Rust check, because the agent's types for them predate the registry. Next: fixtures for `link-request` and `enroll`.

# Sprint 5 fix: heartbeat `trigger`

- The out-of-cycle heartbeat after a newly applied revision now sends `trigger: 'state_change'`, and every regular heartbeat sends `'interval'`. The server counts state changes in their own rate bucket (OK-156 AC3).
- The first document applied at start (no revision, then N) is a state change too. A restart with the same revision cached is not.
- **Red → green:** 2 of 2 new assertions failed, then passed. The first draft of the test assumed the start-up heartbeat was `interval`; it is a state change, and the test was corrected.

**Sprint 6 Rust counts:**
- `cargo test --workspace`: **361 passed**. rd-agent-core lib 279, up from 251; `contract_fixtures` 6, new; rd-agent 36; other integration suites 40.
- `cargo clippy --workspace --all-targets -D warnings` and `cargo fmt --check` are clean.
- Contracts: **181 passed (20 files)**, including 15 + 19 + 5 new. The contracts, API and web typechecks are green.
- `./scripts/e2e-agent.sh` is green on its Track and Family phases, including usage.

---

# OK-123 (Batch 2, sprint 6)

Answer a request: the first answer wins, the bonus, grants and expiry (FR-36, FR-33, NFR-9, NFR-11, ADR-0008; architecture §5.2, §6.4). Branch `worktree-agent-a0ce18016cca0e8ab` (from `sdlc/parent-web` at `9104282`, later merged with `f6c3ef4`). Private test database `openkin_test_s6srv`. Commits: `d9ed9d7` (tests, red), `c4ec44c` (feat).

**Tests added (written first)**
- Shared fixture `agent/crates/rd-agent-core/tests/fixtures/request-answer.v1.json`: 6 valid bodies (each with its request kind), 7 invalid ones with their path, 2 kind mismatches, a 200 response (a `RequestDTO`), and the 409 `already_answered` and 410 envelopes.
- `packages/contracts/test/requests.test.ts` (8, shared with OK-160): the fixtures, `answerMismatch`, the decisions, the response, the list filter.
- `apps/api/test/request-answers.test.ts` (27):
  - AC1: approving +15 updates the row (`approved`, the minutes, the note, the parent, the time). It sets `daily_bonuses` to 15 and writes an audit row with no note or target. It bumps the revision by 1, and a listening connection hears `child_inbox` and `rules_changed`.
    - The bonus is in the signed `family-rules.v1` (`bonus {local_date, minutes}`). Two answers add up (90), and Today counts the total.
    - An answer at 00:05 to a request from 23:50 counts on the new local day.
    - No email or notification is written.
  - AC2: when Marc answers after Ana, he gets 409 `already_answered {answered_by_name:'Ana', answer:'+15 min', decision, minutes, answered_at}`, and nothing changes. The answer text is in the reader's language ("Pas maintenant").
    - **Two parents at once:** 5 rounds of two answers in parallel. Each round gives one 200 and one 409, one bonus (the winner's) and one audit row.
    - An approval racing a not-now: one wins, and there is no bonus if the not-now won.
  - AC3: approving an unblock writes one `rule_grants` row (`domain`, the request, the parent).
    - The child's and the family's documents and versions are unchanged.
    - The grant is listed apart from the document, and is unioned into `resolved` and into that child's signed rules only. The revision is bumped.
    - Approving the same domain twice leaves one active grant.
  - AC4: not now changes only the status and the note. No bonus, no grant and no revision bump; `child_inbox` is heard.
  - AC5: `requests.expire` is in `SYSTEM_JOBS`, scheduled every 60 s, with no organization.
    - A request created at 23:50 is still open at 23:55 and at 00:19:59, and expired at 00:20; `child_inbox` is heard.
    - Run through `handleJob` without an organization, the job expires both families' due requests and leaves a later one open.
    - It never touches an answered request.
  - AC6: 410 `request_expired` ("This request expired before you answered."), both after the job and before it (past `expires_at`).
  - AC7: a held `GET /v1/device/sync` returns `{inbox: true}` as soon as the answer commits.
  - Validation: every invalid fixture body gets 400 at its path, and a kind mismatch 400 at `minutes`. Every valid body gets 200. An unknown id or a non-uuid gets 404.
  - The parents' list:
    - newest first;
    - the filters `open`, `answered`, `expired` and `child`; `talking` is refused (400);
    - an open request past its expiry reads `expired`;
    - another family's child id lists nothing;
    - a teen's request is listed as asked.
  - Two-family isolation: Bea gets 404 answering Alpha's request and sees only Beta's; Ana gets 404 on Beta's. Beta's revision, bonuses and grants are unchanged.
  - Logs: the production logger never holds the child's note, the target or the parent's note (on a 400, 200, 409 and the list).

**Red → green**
- Red: contracts 8/8 failed (no exports), and the API 27/27 (no table, no route).
- The file went green 27/27 on its first run. The full suite then showed 6 failures in other files, each updated deliberately:
  - `isolation.test.ts` (3) and the Batch 1 exit test (1) enumerate every user route that takes an id. They now seed another family's request for `requests/:id` with a valid answer body, and `snapshotB` includes requests and bonuses.
  - `device-requests.test.ts` (2) wrote `status = 'not_now'` directly; 064's CHECK needs `answered_at` with it, so the fixture now sets both.
- Route-audience snapshot, reviewed: `GET /v1/family/requests` and `POST /v1/family/requests/:id/answer` are family allowed, business `not_family`.

**Decisions**
- **Contract** `packages/contracts/src/requests.ts` (new, exported from `index.ts`):
  - `REQUEST_DECISIONS` (`approve`, `not_now`);
  - `requestAnswer` (strict: `decision`, `minutes` 15|30|60, `note` as `requestNote`; minutes with not now are refused) and `answerMismatch(kind, body)`;
  - `requestAnswerDTO`, `requestDTO`, `requestList`;
  - `REQUEST_LIST_FILTERS`, `familyRequestsQuery`;
  - `alreadyAnsweredDetails`, plus the matching types.
  - Response schemas are `z.object` (clients ignore unknown fields); an absent optional field is left out, never null.
- **Routes:**
  - `POST /v1/family/requests/:id/answer` returns 200 with a `RequestDTO`.
  - `GET /v1/family/requests?status=&child=` returns `{items: RequestDTO[]}`: newest first, the last 90 days, at most 200. This is the shape OK-124 and OK-139 use.
- **First answer wins:** one `UPDATE … WHERE status IN ('open','talking') AND expires_at > now RETURNING`. Under READ COMMITTED, a concurrent update waits for the first commit, re-checks its condition and changes nothing. The loser then reads the committed answer for its 409, or gets the 410.
- **Bonus:** `daily_bonuses` per child and local date, taken at the answer (not at the request), summed and capped at 1440. The parent's minutes win over the minutes asked (FR-36: +15, +30 or +60).
- **Signed delivery:**
  - An approval (a bonus or a grant) bumps the revision with a new reason, `request`. The signed document then changes revision, and `rules_changed` wakes the held sync.
  - Every answer also notifies `child_inbox`.
  - Not now changes no signed content, so it bumps nothing (architecture §5.5).
- **Migrations 064 and 065:**
  - `time_requests` gains `answer_minutes`, `answer_note`, `answered_by` (SET NULL) and `answered_at`.
  - Its CHECKs say that `answered_at` is set exactly when the request is answered, and that minutes go only with an approved more-time request. They are added NOT VALID and validated in 065, with no transaction.
  - `daily_bonuses` is a family table: FORCE RLS and a composite FK with cascade.
- **Expiry job:** `runRequestExpiry` in `modules/requests`, registered as `requests.expire` (the system-scope registry, `JobKind`, `runJob`, every 60 s). It selects the families in the system scope, then expires each family's requests in its own scope and transaction, by the database clock.
- **i18n (EN and FR):** `error.already_answered`, `error.request_expired`, `request.answer.minutes|not_now|allowed`.
- **Teen tier:** the parents' list and the device read show a request as asked, for every tier (PRD §5.9 "The child's own requests"), so `shapeRequest` takes no tier. Today is a summary surface and drops a teen's note and target (see the OK-121 follow-up below).
- **FR-39:** an answer writes no notification and no email. The audit row holds only the decision, the kind and the minutes.

**Deviations, and work for later stories**
- "Talk about it" (`talk`) is not a decision yet (FR-35b, E2), but the `talking` status is honoured everywhere.
- Approving a `rule_change` or a `removal` answers 422 `answer_not_supported`; neither can be created yet. OK-163b makes Allow the removal approval, with step-up.
- An approved unblock-app request already writes an `app` grant, though no `unblock_app` request can be created yet.
- The other parent gets no notice when one parent answers; the 409 tells them if they try.
- The 30-day bonus retention and the 90-day request retention belong to the family retention job (OK-148).

# OK-160 (Batch 2, sprint 6)

The device's read of its own requests (FR-34, FR-36, FR-45, NFR-11; architecture §5.3). Commits: `18f22d5` (tests, red), `bb9b220` (feat).

**Tests added (written first)**
- Shared fixture `agent/crates/rd-agent-core/tests/fixtures/device-request-list.v1.json`: 4 valid 200 bodies (empty; open; approved, not now and expired; an unknown field) and 5 invalid ones with their path.
- `apps/api/test/device-request-reads.test.ts` (14):
  - AC1:
    - the list holds open requests and those answered or expired during the child's local today, newest first; not yesterday's, and not Sam's;
    - an answer at 00:05 to a request from 23:50 is today's, and gone the next day;
    - an open request past its expiry reads `expired`;
    - each item deep-equals the parents' list item (FR-45);
    - a teen's device reads its note and target as asked;
    - the fixture and the answered example have the same keys.
  - AC2: `GET /v1/device/requests/:id` reads the device's own child's request, and answers 404 for Sam's, for Bo's, for an unknown id and for a non-uuid.
  - AC3: no consent gets 403 `consent_required`; a revoked credential gets 401 `device_revoked`.
  - AC4: the response has a strong ETag. `If-None-Match` with it gets 304 and an empty body; another tag gets 200; after an answer, 200 with a new tag. An empty list has one too.
  - OK-123 AC7: `answer_to_device_seconds` is observed once, at the first read after the answer (7 s), and not for an open request.
  - Two-family isolation, and no note or target in the logs.

**Red → green**
- Red: 13 of 14 failed (no route). The one that passed was "not observed for an open request", which held trivially while the read was a 404.
- Green once the routes existed, with no change to the tests.
- Route-audience snapshot, reviewed: both device routes are family allowed, business `not_family`.

**Decisions**
- `deviceRequests` and `deviceRequest` (in `modules/requests`) read through `REQUEST_SELECT` and `visibility.shapeRequest`, the parents' builder. The child comes from the credential.
- "Today" is in the child's profile timezone. "Expired during today" is decided by `expires_at`, so a request expiring at exactly local midnight counts on the new day.
- The ETag is the first 27 characters of the base64url SHA-256 of the JSON body, in quotes, with `cache-control: private, no-cache`.
- Migration 066 adds `time_requests.answer_delivered_at`. One conditional UPDATE sets it, so the metric is observed once across reads and API tasks.
- **Rust (after the OK-118 merge):** `rd-agent-core/src/api.rs` gains `RequestItem`, `DeviceRequestList` (with `Validate`), `RequestKind`, `RequestStatus`, `RequestDecision` and `RequestAnswerInfo`, for OK-125.

**Deviations**
- The limit of 30 reads a minute per credential and the `data_access_log` pattern are OK-139 AC3; not built here.
- The list fixture no longer has a "null for an absent field" invalid case. The Rust reader is lenient and treats null as absent, and the server never sends null.

# OK-161 (Batch 2, sprint 6)

Keep-list records are never cascade-deleted (RC-7; FR-14, FR-78, FR-79, NFR-3, NFR-17, ADR-0013; architecture §3.3, §4.3). Commits: `e069a8b` (tests, red), `43a3edf` (feat).

**What Batch 1 had already built (checked first)**
- `KEEP_LIST` held `consent_records` and `device_attestations`.
- The lint refused an FK to `child_profiles` or `devices`, and any cascade, on a keep-list table.
- Both tables had no FK, FORCE RLS and no DELETE grant for the API.
- `device_attestations` had its own trigger raising `cross_org_reference`; `consent_records`' `family_assert_same_org` raised `same_org_required` instead.

**Tests added (written first)** `apps/api/test/keep-list.test.ts` (11, plus 1 todo):
- AC1:
  - the four names; each table exists; the migrated schema passes;
  - a probe with a RESTRICT FK to `child_profiles`, a SET NULL FK to `devices` and a cascading FK to `users` gets exactly the three keep-list messages;
  - a missing NOT NULL, FORCE RLS or policy each fails, and so does a missing keep-list table;
  - `rd_app` and `rd_platform` have no DELETE grant on any of the four.
- AC2: another family's child, another family's device, a device of another child in the same family, another family's parent, or a child id that is a parent's: each gets `cross_org_reference` and 0 rows, both as `rd_app` in family A's scope and as `rd_system`. The family's own ids are accepted.
- AC3: deleting Maya's devices and profile as `rd_system` leaves her device attestations and acknowledgements, and the family's consent records and guardian attestations (counts unchanged).
- AC4: the lint refuses a keep-list column named like a name, a birth date, a device name or free text, and a text column without a CHECK. The four tables pass.
- AC5: `it.todo` (OK-148).

**Red → green**
- Red: 8 of 11 failed. The 3 that passed test what Batch 1 built: the FK and cascade rule, no DELETE grant, and the column check on the two tables that existed.
- Green after the migration and the lint changes. One older assertion was updated deliberately: `migration-lint.test.ts` expected the two-table `KEEP_LIST`.

**Decisions**
- `KEEP_LIST` is `consent_records`, `guardian_attestations`, `device_attestations` and `child_acknowledgements`. The lint now also checks, on keep-list tables:
  - the tenant policy;
  - that each keep-list table exists;
  - column names (`name|birth|note|comment|message|content|title|email|url|domain|target|description|body|label`);
  - that every text or JSON column has a CHECK.
- **Migration 067:**
  - `family_assert_same_org()` is now one generic trigger that reads the row as jsonb. The parent (`parent_id`, or `user_id` on a guardian attestation), the child and the device (which must be that child's) must belong to the row's organization, or it raises `cross_org_reference`. It runs as the invoker, so in a family's scope another family's id fails closed.
  - `guardian_attestations` (contexts `signup|add_child|invite|consent`) and `child_acknowledgements` (kinds `downgrade|teen_switch|notice`) are created now, with their triggers and no DELETE grant for the API. Their writers are E3 and OK-142b.
  - `consent_records.notice_version` and `form_object_key` get CHECKs, added NOT VALID and validated in 068.
- `device_attestations` keeps its own trigger: it also checks the parent, and raises the same error.

**Deviations**
- AC5, retention at account closure + 3 years, is OK-148's job (a `todo`). A note for OK-148: the keep-list has no FK to `organizations` either, so a purged organization's keep-list rows remain, and the closure date must be stored somewhere for the + 3 years.
- The table registry test of architecture §3.3 ("a table with `child_id` is in the erasure list or the keep-list") is OK-144a.

# OK-121 follow-up (server, sprint 6, at the lead's request)

The Today screen found two gaps on the server. Commits: `a07f467` (tests, red), `d35ebcd` (feat), `5b329c6` (type fix after the merge).
- **Open requests:** for an under-13, each `open_requests` item now carries `minutes` (more time), `note` and `target` (unblock site). A **teen's** item keeps only `id`, `kind`, `created_at` and `minutes`: Today is a summary surface, and a note or a target could name an app or a site.
  - They are built by `visibility.shapeOpenRequest(row, tier)`.
  - The contract types are `OpenRequestDetailDTO` and `OpenRequestCategoryDTO`. A type-level test checks that a teen card's items have no `note` or `target`.
  - The optional fields accept `null` in the type, to match the web's own model; the server leaves an absent field out.
- **Age:** each card has `age`, in whole years from the birth month and year (`ageOn`). It is optional in the type, so the change is additive for clients and their fixtures.
- **Query count:** still within OK-120's limit. The fields come from the head query, and the count test now has open requests in both families.
- **Red → green:** 4 runtime tests and `tsc` failed (no `shapeOpenRequest`), then passed. OK-122's Today test was updated deliberately for the new item shape.

# Merge with OK-118 (the contract gate)

- `git merge sdlc/parent-web` (`f6c3ef4`) is merge commit `1d289d2`, with no conflicts.
- Commit `b15f172`:
  - registers both new fixtures in `contracts.json`;
  - adds `request-answer.v1`, `request-answer.v1.response` and `device-request-list.v1` to `FAMILY_WIRE_CONTRACTS`, with their JSON Schema snapshots;
  - checks both fixtures in `contract_fixtures.rs`. The parent's answer, which the agent never sends, uses a test-only `RequestAnswerBody`.

**Sprint 6 server counts**
- API: **700 passed + 2 todo (69 files)**, up from 644 + 1 (66 files). The migration lint and the Batch 1 exit test run in this suite and are green.
- Contracts: **197 (21 files)** after the merge, 8 of them new here.
- Web unit tests: **328**.
- Rust `rd-agent-core`: **279** unit tests plus 6 in `contract_fixtures`; clippy `-D warnings` and `cargo fmt --check` are clean.
- `pnpm -r typecheck` is green. The contracts package needed a fresh `pnpm install` after the merge, for its new `@types/node`.

# OK-125 (Batch 2, sprint 7)

The Rust agent asks for more time and shows the answer (FR-34, FR-36, FR-56, FR-22, NFR-11, ADR-0003, ADR-0008; architecture §5.3, §6.4). Rust only: no server or web change. Commits: `a27d545` (tests, red), `ba07d58` (feat), `d2471b1` (fix found by the e2e, and the e2e itself).

**What was built**
- `rd-agent-core/src/family_requests.rs` (new):
  - `ask()` posts `device-request.v1` (`more_time(15|30|60, note)` or `unblock_site(domain, note)`), after the contract's own `Validate`. The server's refusals are answers with their own words and are never queued: 409 `request_open`, 429, 403 `requests_disabled`, 403 `consent_required`, 422 `protected_resource`, 400. The signed `allow_requests: false` answers "Talk to your parent about more time." without calling the server.
  - The offline queue: a request the server didn't get (no connection, 5xx, 408) is kept in `requests.sqlite`, sent oldest first when the agent is back online, and dropped after 7 days (FR-56). The queue backs off from 30 s up to 10 min. A second time request while one waits is "You already asked". When a queued request is refused on reconnect (for example 409), it is dropped and its refusal is shown.
  - `RequestDesk` runs in the loop. It reads `GET /v1/device/requests` with `If-None-Match` (a 304 keeps what is shown) after a sync wake with `inbox: true`, after a newly applied revision (the answer bumps it with the bonus), after a request is sent, and once a minute. The list and its ETag survive a restart.
  - `budget_for()` computes the day's time from the signed document only: `effective_budget` = the weekday's `daily_budget` + the signed `bonus` when `bonus.local_date` is the child's local today. A yes in the request list adds nothing.
- `FamilyAgent`:
  - `ask(req)`;
  - the desk is driven from `run_due`, `on_sync` (inbox), `refresh_now` (revision change) and `set_online` (reconnect);
  - `FamilyStatus` gains `lang`, `requests_allowed`, `budget {local_date, daily_minutes, bonus_minutes, effective_budget, used_minutes, time_left_minutes}` and `requests {pending, message, last_ask, latest {status, message, detail…}, last_error}`.
- `api.rs`: `create_device_request`, and `device_requests(etag)` (`None` on 304). `HttpResponse` now carries headers; the ureq transport keeps `etag` only.
- `rd-agent ask (--minutes 15|30|60 | --site DOMAIN) [--note TEXT] [--json]` runs beside the loop and shares `requests.sqlite` with it. The loop notices the other process's writes through SQLite's `PRAGMA data_version`. Exit codes: 0 sent or queued, 2 refused, 3 revoked, 1 other.
- `rd-agent status` prints `Today: 120 min + 15 min bonus = 135 min · … left` and `Requests: Your parent said yes: +15 min · +15 min from Ana`.
- Tray (minimal hook for AC1): a family device's menu has "Ask for 15 / 30 / 60 more minutes" and Open. The answer ("Asked. Your parent will see it now.", or why not) becomes the tray tooltip. The AskMore popover with a note is E2.
- Strings, EN and FR: `ask_sent`, `ask_offline`, `ask_disabled`, `ask_open`, `ask_rate_limited`, `ask_protected`, `ask_invalid`, `ask_consent`, `ask_failed`, `answer_yes_time`, `answer_yes_site`, `answer_from`, `answer_not_now`, `answer_expired`, `menu_ask_more`.

**Tests added (written first)**
- `family_requests/tests.rs` (17 unit tests against `FakeTransport`):
  - AC1: the body is exactly `device-request.v1` and passes `Validate`; an unblock names the site only; a contract-invalid request is never sent.
  - AC3: offline → queued on disk → restart → sent on reconnect; backoff (2 to 40 calls in 10 offline minutes); kept 7 days then dropped; refused on reconnect → dropped with its words.
  - AC4, AC6: each refusal has its words and is never queued; the signed `allow_requests: false` never calls the server.
  - AC2: the answer is read with the ETag, a 304 keeps it, no re-read before the minute; the list survives a restart; "Not now" with the parent's note; expired; an approved site.
  - Another process's ask is noticed, including one between two change checks (a regression found by the HTTP test).
  - The newest of a refusal and the answer is shown (a regression found by the e2e).
  - The budget comes from the signed rules and today's signed bonus only (yesterday's bonus adds nothing; no limit stays no limit).
  - AC5: every new string renders in `fr` and differs from `en`.
- `family_agent/tests.rs` (4):
  - an inbox wake shows the answer (fr-CA child), but the effective budget waits for the signed bonus, then grows 60 → 75;
  - asking offline queues, and the request is sent once on reconnect;
  - asking online says "C’est demandé…";
  - the signed `allow_requests: false` never posts.
- `rd-agent/tests/family_sync.rs` (1, over real HTTP with the stub server, which now holds the long-poll for `inbox`, serves the list with an ETag, and records `If-None-Match`). `family::ask` beside the running loop → the stub wakes `{inbox: true}` with revision 42 and bonus 15 → the status shows "+15 min from Ana" and the budget + 15 within 5 s; the reads sent the ETag back; offline → queued → sent on reconnect; every call signed.
- `scripts/e2e-agent.sh`, family phase, step 5 (against the real API):
  - `rd-agent ask --minutes 15 --note …` is `sent`, and a second ask is `request_open`;
  - the parent's `GET /v1/family/requests` shows it `open/15/<note>`, and the parent answers +15 through the API (same session cookie, no step-up needed);
  - the agent shows `approved` and "Your parent said yes: +15 min" in under 10 s;
  - `rd-agent status` prints "+15 min from Ana";
  - the signed bonus is 15 and `effective_budget` grows 120 → 135; `daily_bonuses` = 15; the row is `approved`;
  - the heartbeat check now follows the revision the answer bumped.
  - The family run is 60 s (was 45 s).

**Red → green**
- Red (`a27d545`): the 19 new core tests failed (`todo!()` bodies); the HTTP test failed (`family::ask` was `todo!()`).
- Green after `ba07d58`.
- Two bugs were found on the way, each with a test first:
  - The desk reset its `data_version` mark after every 100 ms pass but checked it once a second, so another process's ask was missed. Found by the HTTP test.
  - A 409 to a second ask made before the parent's yes hid the yes in the status. Found by the e2e; the unit test failed with "You already asked…" ≠ "Your parent said yes: +15 min".

**Counts**
- Rust workspace: **383** (was 361):
  - `rd-agent-core` lib **300** (was 279);
  - `rd-agent` lib 36, `family_sync` **3** (was 2);
  - `contract_fixtures` 6, `family_rules_fixture` 3, `removal_scenarios` 2, `removal_vectors` 4;
  - `rd-agent-desktop` 29.
- `cargo clippy --workspace --all-targets -- -D warnings` and `cargo fmt --check` are clean.
- Contracts `contract-fixtures.test.ts`: 20 passed (no contract change).
- `./scripts/e2e-agent.sh`: E2E Track OK, E2E Family OK.

**Decisions**
- The list is display only. The time comes from the signed document, as ADR-0008 requires; `budget_for` takes no request list.
- `time_left_minutes` subtracts this computer's own counted minutes, floored. The shared cross-device usage "as of last sync" (FR-22) is not in the signed `facts` yet.
- A one-off `rd-agent ask` reads the child's language and `allow_requests` from the loop's last `family-status.json`. It does not re-verify the cached envelope, which would mean opening the floor and guard files a second time. Without that file, the CLI uses English and the server's answer.
- A 2xx whose body does not decode counts as "failed", not "queued": the server has the request, so it is never sent twice.

**Deviations**
- Tray: AC1's "picks 15 and sends with a note" is met by the CLI (`--note`) and the core API. The minimal tray menu sends without a note, and shows the outcome as the tooltip. The AskMore popover and the "+15 min" banner are E2 (OK-202, OK-203). The tray hook compiles and passes clippy; it was not run under a display here.
- Unblock requests are in the core API and the CLI (`--site`); the block page that sends them is E2.

**Server gaps and questions (for the lead)**
- **No idempotency key on `POST /v1/device/requests`.** If the server stores a request but its 201 is lost, the queue sends it again. For `more_time` this is harmless (409 `request_open`). For `unblock_site` it creates a duplicate request. A `client_request_id` in `device-request.v1` (additive, minor 1) would make the queue exactly-once.
- **A queued request has no "asked at".** FR-56 keeps requests for at least 7 days, so a `more_time` asked offline yesterday arrives today and is answered for today. Product question: drop a queued `more_time` from a past local day, or add `asked_at` / `local_date` to the contract.
- **One wake can lose the other.** An answer fires `child_inbox` and `rules_changed`; the held long-poll returns on the first, and the next poll subscribes after both fired. The agent covers this by reading the requests on every applied revision and once a minute, so nothing is lost. The `&inbox=` acknowledgement in architecture §5.3 is not implemented on either side.
- **The signed `facts.budget` carries only `daily_minutes`.** The cross-device used minutes needed for FR-22's "remaining budget as of last sync" are not there, so the agent's time left counts only this computer.

# OK-124 (Batch 2, sprint 7)

Requests and alerts: answer a time request (FR-36, NFR-15, NFR-16, NFR-21, NFR-22; board `Requests.dc.html`). It replaces OK-121's read-only stand-in (`RequestsWaiting.tsx`, removed). Web only; no server or Rust change.

**What was built**
- `apps/web/src/lib/requests.ts` (pure): the card's title as asked (`askTitle`, "Maya asks for more time", "Sam asks to unblock reddit.com"), history's past title, the "2 min ago · 25 min left today" line, the answers per kind (`answerChoices`), the answer body (`answerBody`; the note only when there is one, ≤ 140), the outcomes ("You said yes: +15 min", "You said not now.", "You allowed it. It is on the always-allowed list now.", "Marc already answered: +30 min", "Not answered"), `outcomeOfError` (409 `already_answered` with its details, 410 `request_expired`; anything else changes nothing) and `splitRequests` (open requests wait, oldest first; a card answered on the page stays in place with its outcome; the rest is history, newest first).
- `components/family/RequestsScreen.tsx`: `RequestCard`, `AnswerSheet`, `RequestHistory` and the screen.
  - Answers per kind: more time gets **+15 / +30 / +60 min** and **Not now**, with the minutes asked for as the filled button. An unblock gets **Allow** and **Not now**. A rule change gets Not now only (Accept and Talk about it come with FR-35b, E2). A removal gets **Review** (a link to Protection, where OK-164's step-up approval lives; the server answers 422 to an `approve` of a removal) and Not now.
  - The answers are a group, "Answer Maya’s request". The note field has a visible label ("Add a note for Maya (optional)"), a `maxLength` of 140 and a visible `n/140` counter tied by `aria-describedby`. The outcome is announced in a polite `role="status"` region. A network or 5xx failure shows "That didn’t work. Nothing changed. Try again in a moment." (`role="alert"`), and the buttons and the note stay.
  - **Layout (NFR-21):** at ≥ 1024 px the answers are in the card, as on the board. Below 1024 px (phones and tablets, with the tab bar) the card has one **Answer** button that opens an HIG sheet (the AllowRemoval pattern): the request, the child's note and the note field, with the answers as full-width buttons in the sheet's footer, inside the bottom 40 % of a 360×780 viewport. Opened from Today's Answer (`?request=<id>`), the sheet opens by itself, so answering stays two taps. `useSyncExternalStore` on `matchMedia` picks one layout, so the DOM never holds both copies of the controls.
  - "Earlier" lists answered and expired requests, each with "Marc answered: +30 min · 15:30" or "Not answered".
  - Offline (OK-149), every answer control is disabled; the shell's fieldset does it too.
  - After an answer the page reloads Today's data, so "left today" follows. Going back to Today refetches it: the banner is gone and the time left includes the bonus.
- `lib/api.ts`: `rd.family.requests(query)` and `rd.family.answerRequest(id, body)`, typed from `packages/contracts/src/requests.ts`.
- 44 `fam.requests.*` keys in EN and FR (the title and "nothing waiting" kept, the rest new); `fam.requests.soon` is removed.

**Teen rule and the OK-150a sweep**
- The card and history show a teen's site and note as asked (PRD §5.9). Today's banner still hides them (`lib/today.ts` is unchanged).
- `RouteEntry.teenOwnRequests` (`lib/routes.ts`) is the per-route allowance. Only `/family/requests` sets it, and a unit test pins that (`quality/routes.test.ts`).
  - On that route, the sweep first gives Sam an answered "Not now" unblock of `reddit.com`, whose note names Discord (both are in `SEED.samDetail`). The row has a fixed id, so it is history only, and Today and the one-open rule are untouched.
  - The sweep takes Sam's own request elements (`data-request-id` of his requests, from `GET /v1/family/requests?child=`) out of a copy of the page. It checks that each one holds nothing of his detail beyond that request's own target and note, then sweeps the rest of the page in full (text and markup).
  - Every other route is swept as before, with nothing taken out.

**Tests (written first)**
- Unit tests:
  - `lib/requests.test.ts`: 26 tests;
  - `components/family/requests.test.tsx`: 15 render tests on the server markup;
  - `quality/routes.test.ts`: +1.
  - Web total: **368** (was 328 at the end of sprint 6, including OK-121's stand-in tests, now removed).
- E2E: `tests/e2e/specs/requests.spec.ts`, 12 tests on each of the three profiles (the NFR-21 phone check is skipped on desktop).
  - Against the server, these tests write Maya's one open request, so they run under a Postgres advisory lock (`tests/e2e/requests.ts`, `holdRequests('write')`). Today's Maya-numbers test takes the shared lock (`'read'`).
    - Answer +15 with a note, from Today's Answer: AC1 copy, `aria-current`, the group and the counter. Then "You said yes: +15 min" in the card and in the live region, no buttons, and the row in the database. Back on Today, the banner is gone and the bonus is +15 (the API and the card agree).
    - Two parents: Ana's and Marc's browser contexts, on the same profile. Marc answers +30; Ana's +15 gets "Marc already answered: +30 min", no buttons, and the row keeps Marc's 30.
    - A request that expires while open: the SQL moves its expiry, then +15 gets 410 → "Not answered" and "This request expired before you answered."; after a reload it is under Earlier with no buttons.
  - Mocked (the list and the answer):
    - the network failure, then a retry that keeps the note;
    - Not now with no note (the body is `{decision:'not_now'}`);
    - keyboard only (focus visible, ≥ 44 px on phones and ≥ 24 px on desktop);
    - the NFR-21 bottom-40 % check, then Cancel and reopening the sheet;
    - offline, then back online;
    - Sam's unblock as asked, with Allow;
    - axe, the board screenshot, and fr-CA (copy, durations, no `[i18n]` warning, axe).
- `batch2.fixme.spec.ts`: the two Requests fixmes are removed. The +15 one is now a real test. The Leo unblock one is covered by the mocked Sam unblock (Allow → "You allowed it. It is on the always-allowed list now."); OK-135 owns the unblock alert itself.
- `today.spec.ts`:
  - `withRequest` now mocks the Requests list too, and clears other children's open requests, since another project may have a real one open.
  - Its OK-122 → OK-121 server test is superseded by the first `requests.spec.ts` test, so it is removed.

**Red → green**
- Unit: both new test files failed to import (`./requests`, `./RequestsScreen` missing; commit `0f55598`), then were green with `6214bb1`.
- The routes allowance test failed (1 of 7) before `teenOwnRequests`.
- The first-name test failed (2 of 26) before `parentName`.
- E2E first run: 22 of `requests.spec.ts` failed:
  - on phones, the helper raced the auto-opened sheet;
  - the database holds "Ana Moreno", not "Ana";
  - the copy read "Marc Moreno already answered".
  - The second run left 2 failing: going offline closed the auto-opened sheet. Now it stays open, disabled.
  - The first full run left 3 failing: the sweep's Sam row was joined to Marc by display name. It now joins by email.
- Final full `pnpm e2e`: **394 passed, 26 skipped, 0 failed**:
  - desktop-chromium 132 passed, 8 skipped;
  - iPhone 14 131 passed, 9 skipped;
  - Pixel 7 131 passed, 9 skipped.
  - The skips are the Batch 2 fixmes and the profile-specific checks.
- Web typecheck, lint and build pass. `pnpm -r typecheck` is green.

**Decisions and deviations**
- **Board deviation:**
  - the board shows three buttons (+15, +30, Not now); +60 is added per FR-36 and the story's note, with Not now on its own row;
  - the back button is "‹ Today" above the large title;
  - on phones the answers move into a bottom sheet (NFR-21 wins over the board's in-card buttons there).
  - The board itself is not edited here: annotating it is OK-150b's checklist.
- **Parent names:** the 409 details and `answered_by_name` carry the account's display name ("Marc Moreno"). The screen says the first word ("Marc already answered: +30 min", as AC3 and FR-36 word it), through `parentName`. The server's own `error.already_answered` message (full name) is not shown.
- **History:** it is "Earlier" and holds everything the list returns (the last 90 days). OK-135 brings "Earlier today" with the alerts. `RequestHistory` and `RequestCard` are its building blocks, and nothing here assumes requests are the only items.
- **Teen notes:** the screen shows a teen's note and site exactly as asked, on the card and in the sheet. History rows show the site in the title, but not the note.
- A request that passes its expiry while the page is open, with no answer attempted, still shows its buttons until the next refresh (page focus or reload). The 410 path covers an answer attempted after expiry.

**Server gaps (reported, not changed)**
- No first or given name in `RequestDTO.answered_by_name` or in the 409 `details`. The web takes the display name's first word; a `given_name`, or a short name in the family profile, would be better.
- `RequestDTO` has no child name or colour, so the screen joins on `GET /v1/family/today`. That suits OK-124, which needs the time left anyway; OK-135's alerts may want the child's name on the item.
- The 409's server-localised `message` uses the full display name ("Marc Moreno already answered: +30 min").

# OK-126 (Batch 2, sprint 7): slice 1 exit

The slice-1 end-to-end check in CI (FR-21, FR-29, FR-36, NFR-11, NFR-24; stories §3.2 slice 1 exit row, §8 sprint 7). One journey through the real parts: the parent web app in Chromium, the API **and the worker** on a fresh seeded database (OK-119), and the real Rust agent (`rd-agent`, headless, a throwaway data directory, the Linux file credential store of OK-157). Test and CI only: no product code changed.

**Design**
- A Playwright spec that shells out to the agent binary (not a script that drives Playwright): the browser steps keep the role and label selectors of the screen specs, the agent steps are plain processes, and one `test.step` per step names the failing one (AC4).
- Its own config, `tests/e2e/slice1.config.ts` (`pnpm e2e:slice1`): one project (desktop Chromium), one worker, **no retry** (a flaky step must show), logs in `tests/e2e/.out/slice1`. It is not part of `pnpm e2e`: the parent web suite runs three projects in parallel on Maya's one open request and her rules, and this journey writes both.
- `tests/e2e/slice1/global-setup.ts`: builds the agent (`cargo build -p rd-agent`, a no-op on a warm cache; skipped when `E2E_AGENT_BIN` names a binary), then runs the parent web suite's global setup unchanged (fresh database, seed, API, production web build), then starts the worker and waits for "worker started". `tests/e2e/global-setup.ts` now exports its helpers (`serverEnv`, `run`, `start`, `stop`, `waitFor`, `LOG_DIR`) for that, and its throwaway-database guard also accepts a name containing `slice1`.
- No fixed sleeps except one: the agent counts **whole minutes** of the foreground app, so step 7 lets the loop run 65 s in all before it stops it. Every other wait is a poll (50–100 ms) with a bound.

**The journey** (`tests/e2e/slice1/slice1-exit.spec.ts`)
1. `rd-agent login --server <api>` opens a link request; the spec reads the approve page and the code from its output.
2. Ana signs in and approves on `/connect`, **keyboard only**: the page shows the code the agent printed, Maya in the radio group, the attestation checkbox, Approve → "Maya’s computer is connected."
3. The agent collects its enrolment code and enrols with its own key: `Connected device`, `rd-agent status --json` says enrolled, `secrets/device_key` is `0600`, the device row has a public key and belongs to Maya. `rd-agent run --simulate --foreground-app com.mojang.minecraft` starts; the spec waits for the signed rules, a heartbeat and a budget.
4. Ana sets Maya's budget for **today's weekday** (the child's local date on the agent's trusted time; 8 h, or 6 h if it already is 8 h) on the Rules screen and saves ("Saved. Maya’s devices will use the new rules within a minute."). The PUT's `revision` is the saved revision. Within 60 s: the agent's `applied_policy_revision` equals it and its budget for today is the new value; the verified envelope it keeps (`family-rules.json`) is `family-rules.v1`, that revision, this device, with the new day value; and **the heartbeat reports the revision** (`devices.applied_policy_revision`, AC1). Today's weekday rather than Saturday, so the effective budget the agent shows moves and step 6 can check it.
5. `rd-agent ask --minutes 15 --note "Finishing my build" --json` → `sent`, with its request id.
6. Ana opens Requests: the card "Maya asks for more time" with “Finishing my build”; +15 min → "You said yes: +15 min". Within 60 s the agent shows `approved`, its signed bonus is +15 and its effective budget grew by exactly 15 (AC2). Maya's language is the seed's fr-CA, so the message is "Ton parent a dit oui : +15 min"; the spec checks `+15 min`. `rd-agent status` prints the "+ 15 min bonus" and "+15 min" lines.
7. The agent is stopped (SIGINT; it uploads the day on the way out): usage accepted, nothing rejected, dropped or pending. Today's time left for Maya (API) went down, and after a hidden → visible focus refresh the card reads "<new time left> left of <budget + bonus>" (AC3).
- The timings (each step, and save → applied, save → heartbeat, answer → agent, stop → uploaded, stop → Today) are printed, attached to the report and written to `tests/e2e/.out/slice1/timings.json`, pass or fail. On a failure the agent's `login` and `run` output is attached too.

**CI**
- New job **"Slice 1 exit (OK-126)"** (`slice1-exit`): Postgres 16 service, pnpm, Node 22, the Rust toolchain with `Swatinem/rust-cache` (key `slice1-exit`), `cargo build -p rd-agent`, Playwright's Chromium (`pnpm exec playwright install --with-deps chromium`, as `web-e2e`), `REMOVAL_PROTECTION_DEFAULT=on`, then `pnpm e2e:slice1`; the `.out/slice1` folder is an artifact. Blocking (no `continue-on-error`).
- **"Contracts (zod ↔ Rust)"** (`contracts`, OK-118) exists and is blocking (no `continue-on-error`); unchanged.
- `actionlint` v1.7.7 on `ci.yml`: no findings.

**Runs (local, private database `openkin_slice1`, API 4341, web 3341)**

| Run | Test | Wall (incl. web build) | Enrol after approve | Rule: save → agent | Rule: save → heartbeat | Answer → agent (+15) | Stop → Today |
|---|---|---|---|---|---|---|---|
| 1 | 1.1 m | 84 s | 147 ms | 182 ms | 204 ms | 372 ms | 251 ms |
| 2 | 1.2 m | 87 s | 1944 ms | 88 ms | 116 ms | 384 ms | 232 ms |
| 3 | 1.1 m | 83 s | 109 ms | 189 ms | 211 ms | 170 ms | 146 ms |

All three green; about 63 s of each run is the agent's whole minute in step 7.
- **AC4 checked by fault injection:** with step 6 temporarily expecting +30, the run failed after 60 s with `› 6. Ana answers +15 on Requests; …`, `Error: the agent shows the yes and the +15 bonus: not within 60000 ms`, and the timings of steps 1–6. Reverted.
- Regression: full `pnpm e2e` **394 passed, 26 skipped, 0 failed** (4.9 m); `./scripts/e2e-agent.sh` **E2E Track OK, E2E Family OK** (rules 284 ms, answer 373 ms).

**Red → green**
- The spec was written against the slice as built (OK-109b, OK-114, OK-124, OK-125, OK-156, OK-157); it is the exit check, not a driver for new code. The first run failed in global setup (the database guard refused `openkin_slice1`), then passed. The fault injection above is the red evidence that each bound and step can fail.

**Gaps**
- **AC1 and AC5, nightly Windows and macOS runners with the OS keyring path (OK-157):** not built. The job runs on Linux with the file credential store. A nightly `schedule:` matrix on `windows-latest` and `macos-latest` needs Postgres on those runners (no service containers there) and a headless agent mode that uses the keyring without a desktop session; proposed as a follow-up.
- **Required on `main`:** the owner adds "Slice 1 exit (OK-126)" and "Contracts (zod ↔ Rust)" to branch protection (README §4.4).
- The journey runs on desktop Chromium only; the screens' phone profiles are covered by their own specs.

---

# Batch 2 review fixes (server/web)

The server, web and contract findings of `04-code-review1-batch2.md` (CR1b) and `04-code-review2-batch2.md` (CR2b). The agent halves are fixed in a parallel Rust batch from the same contract decisions. Each review file now ends with a "Resolution" table (fixed with the proving test, deferred with the story, or accepted with the reason). Each High and Medium fix had its red test committed first.

**Contract decisions shared with the agent (implemented on the server exactly)**
- **D1 (CR2b-1), the signing clock.** A refused device signature answers 401 `{error: '<code>', code, message, request_id, server_time}` (`DeviceSignatureError`). `error` is the code as a string, as decided; `code` repeats it at the top level, where the agent's current error reader (`api.rs`, `error.code` or a top-level `code`) finds it. `device_key_required` (CR2b-3) answers the same way. Every response's `Date` header is set from `deps.now()`, the clock that checks signatures (Node sends `Date` anyway; this makes the two agree, in tests too).
- **D2 (CR1b-6), idempotency.** `device-request.v1` **minor 1** (the server reads up to 1): optional `client_request_id` (UUID). A repeat from the same device within 7 days (`CLIENT_REQUEST_ID_DAYS`) answers the original 201 (`status: 'open'`, the same id and times), whatever became of the request, and stores or notifies nothing. Checked first, under the child's row lock, so it needs no unique index (070 adds a partial lookup index); a repeat after 7 days is a new ask.
- **D3 (CR1b-6), stale asks.** Optional `local_date` (`YYYY-MM-DD`). A `more_time` whose `local_date` is before the child's local today is 422 `request_stale` (EN and FR). Without it, as before; an `unblock_site` is not time-bound.
- **D4 (CR2b-5, CR1b-3), the heartbeat bucket.** The server compares the applied revision, protection (when sent), extension state and account type with the stored heartbeat: any difference is a state change (its 10-a-minute bucket), anything else an interval heartbeat (2 a minute), whatever `trigger` says. `clock_skew_s` is any finite number on the wire (the schema's ±1e9 bound is gone, an additive change) and is stored clamped to ±365 days in the new `devices.clock_skew_s` (`clock_offset_ms`, an integer of milliseconds, still saturates at ±24.8 days).

**Fixes**
- **CR1b-1 (High), one computer, one child.** `lockComputer()` takes `pg_advisory_xact_lock(hashtext('computer:' || hmac))` in approval and enrolment. Approval refuses (409 `device_bound`) when this computer is active for another child, or approved for one and not enrolled (an approved request inside its TTL, or a collected code still unused and unexpired). Enrolment re-checks and refuses with 409 `device_bound` in the child's language; the transaction rolls back, so the code stays unused. A reinstall revokes the old row before the new one is inserted, then points it at the new row. **069** (no-transaction): `CREATE UNIQUE INDEX CONCURRENTLY devices_one_active_per_fingerprint ON devices (organization_id, install_fingerprint_hmac) WHERE credential_status = 'active' AND install_fingerprint_hmac IS NOT NULL`. Per organisation: one computer in two families is OK-110b.
- **CR2b-2.** The signature hook no longer buffers: the body streams through a hashing `Transform` that errors with 413 past the route's `bodyLimit`; the hash is set when the parser has read it all, before `preValidation`. The transform's errors are always handled (Fastify may refuse on `content-length` and never read it).
- **CR2b-3.** A family device without a key is refused in the auth hook. Fixtures: `enrollDevice` stores the device's public key; `deviceInject(env, dev, {method, url, payload, headers})` signs a call; the seed's devices get a key each run and sign their usage uploads; every family-device call in the API suites is signed (the Batch 1 exit test's served calls included; its 403 calls stay unsigned, refused before any signature check). The OK-111 refusal tests read the D1 body.
- **CR2b-5.** New buckets `requests` (10 a minute) and `request_reads` (30 a minute, the list and one request); `spendDeviceToken()` commits the take in its own transaction before the work, for asks, reads and usage. `DEVICE_REQUESTS_PER_MINUTE`, `DEVICE_REQUEST_READS_PER_MINUTE`.
- **CR1b-7.** `FOLDED_CATEGORIES` and `FOLDED_APPS` (max per child, local date, category or app, and computer), read by Today, the day and the activity builders.
- **CR1b-8.** Ajv (`ajv` 8.17.1, `ajv-formats` 3.0.1; contracts dev dependencies only, outside the web app's allow-list) validates every `cases` fixture against the exported JSON Schema, and the signed family-rules payloads against the two document arms. An invalid case that JSON Schema can't express (a refinement or transform) carries `refinement` and must pass the export. Found: `usage.v1` minutes were a `preprocess` clamp exported as `maximum: 1440`, stricter than zod reads; now a `transform` (snapshot updated, additive). New fixtures `link-request.v1.json` and `enroll.v1.json`.
- **CR1b-9.** `CHILD_ORDER = 'c.created_at, c.user_id'` (children list, family header, Today, family devices); the seed and `makeFamily` stamp children with `clock_timestamp()`. `FamilyRulesDTO.updated_by_name` and the stale 409's `details.updated_by_name` (the first word of the saver's display name). Web: `staleSaver()`, `SaveProblem by=`, `fam.rules.staleBy` (EN, FR).
- **CR1b-4.** A test at 20:30 in Toronto in winter (01:30Z): kills mutant M2.
- **Lows fixed.** CR2b-8: 071 revokes `UPDATE` on three keep-list tables and grants `UPDATE (device_id)` on `device_attestations`. CR2b-9: `link-request.approve` gains `nearby`; 422 `presence_required` from another network without it. CR2b-10: any 401 `unauthenticated` clears the offline caches (`api.ts`); the worker never serves a Today older than 24 h. CR2b-7: recorded (architecture §5.3, §8.2 S3), narrowing with OK-407.

**Contract changes (all additive within v1; JSON Schema snapshots updated with `UPDATE_JSON_SCHEMA=1`)**
- `device-request.v1`: `client_request_id`, `local_date`; `DEVICE_REQUEST_V1_MINOR` 0 → 1; `CLIENT_REQUEST_ID_DAYS`.
- `heartbeat.v1`: `clock_skew_s` unbounded (finite); `CLOCK_SKEW_STORED_MAX_S`.
- `usage.v1`: minutes as a transform (the export now matches what zod reads).
- `link-request.approve`: `nearby`.
- `FamilyRulesDTO.updated_by_name`.
- Fixtures: `device-request.v1.json` (2 valid, 3 invalid cases added), `link-request.v1.json`, `enroll.v1.json` (new), `refinement` markers on 15 invalid cases of four fixtures; `contracts.json` registers the new two.
- **Rust (`contract_fixtures.rs` only):** a strict `DeviceRequestBody` (the agent's `DeviceRequestV1` plus the two new fields, its `Validate` delegating), strict `LinkRequestBody` and `FamilyEnrollBody`; the responses read with the agent's `LinkRequestCreated` and `FamilyEnrollResponse`; a test that the agent's own request types round-trip into the strict ones. Once the agent's `DeviceRequestV1` has the two fields, `DeviceRequestBody` can go.

**Migrations:** 069 (no-transaction, the partial unique index), 070 (`time_requests.client_request_id` and its index, `devices.clock_skew_s`; nullable, no default), 071 (keep-list grants). Each has a rollback note.

**Docs:** both review files end with a Resolution table. `03-stories.md` v1.2.6: new backlog story **OK-126b** (E2/E4 hardening), OK-126 AC1 and AC5 point to it; OK-111 notes the D1 refusal and the desktop key deviation. Architecture v1.2.6: §5.3 (D1–D4, the limits, the link fixes), §8.2 S3 (the desktop deviation and the ±300 s window), §16.1 (the device-key deviation, owners OK-220 and OK-221).

**Deferred or accepted** (story in the review files' tables): CR1b-2 → OK-126b; CR1b-11 → OK-153; CR1b-12 → OK-206; CR1b-13 → OK-139; CR1b-14 → OK-110b; CR1b-15 → OK-147; CR1b-16 accepted (process); CR1b-17 → owner (OK-109a AC5); CR2b-6 recorded deviation (OK-220, OK-221); CR2b-7 accepted (OK-407); CR2b-11 → OK-110b; CR2b-12 → OK-134; CR2b-13 → OK-135; CR2b-14 → OK-153; CR2b-15 → OK-148; CR2b-16 → OK-151; CR2b-17 → OK-110b, OK-407. Agent halves (CR1b-3, CR1b-5, CR1b-6, CR1b-10, CR2b-1, CR2b-4): the Rust batch.

**Runs (private databases `openkin_fix_b2srv`; e2e `openkin_e2e_fixb2`, API 4351, web 3351)**
- API: **71 files, 740 passed, 2 todo** (was 69 files, 700 + 2 todo), the Batch 1 exit test and the migration lint included. Contracts **214 passed** (21 files; was 197). Web **375 passed** (28 files; was 368). `cargo test -p rd-agent-core --test contract_fixtures` 7/7.
- `pnpm typecheck`, `pnpm lint`, the API and web builds: clean.
- `pnpm e2e`: **394 passed, 26 skipped, 0 failed** (5.2 m).
- `pnpm e2e:slice1` with the agent built from this tree, before the Rust batch's D1–D4 changes: **1 passed** (1.4 m; rule save → agent 243 ms, answer → agent 276 ms). The new fields are optional and additive, so an agent that sends none of them still passes.
- The agent was built in a private target directory: two worktrees sharing `agent/target` share its incremental cache, and a build there compiled the other tree's `setup.rs`. Use `CARGO_INCREMENTAL=0` or a separate target when two trees build at once.

# Batch 2 review fixes (Rust)

The Rust agent's side of `04-code-review1-batch2.md` (CR1b) and `04-code-review2-batch2.md` (CR2b), coded against the contract decisions D1–D4 shared with the server agent. Rust only: no server, web or contract TS change. The stub servers of the unit and HTTP tests play the new server behaviour. Every item has a red commit before its fix.

**D1 (CR2b-1 High): the signature clock**
- `device_key::ServerClock` holds server minus wall (seconds), for signatures only; it never moves trusted time. It is learned from:
  - the HTTP `Date` of **every** response (link, enrol, any status, the 401s included);
  - the `server_time` of a heartbeat, and of a signature refusal (`{error, server_time}`; `error.details.server_time` is also read).
- It is persisted in `server-clock.json` in the data directory (`{"v":1,"offset_s":N}`, atomic write, rewritten only when it moves by ≥ 2 s). `setup::load_signer(paths, creds)` opens it for the family loop, the Track runtime, the tray and `rd-agent ask`. Enrolment writes the offset from the enrol answer's `Date`, so the first signed call is already right.
- `ApiClient` dates signatures on the injected clock (`with_clock`; `Utc::now()` before). A 401 other than `device_revoked` that moved the offset by ≥ 2 s from the one the request was signed with is **signed and sent once more**. A refusal that doesn't move the clock is not retried, and nothing is retried twice.
- The `ureq` transport now keeps the `date` header.
- **Red → green:**
  - `939ef7b` (red): 4 of 5 new tests failed. The `ServerClock` persistence test was written with its struct and passed at once.
  - `e31794c` (green).
  - A bug was found by the e2e and fixed with a test first (`c002e9b`): the comparison read the offset *after* the 401's `Date` had already moved it, so a refusal carrying only a `Date` (today's server) was not retried. The new test was red with the old ordering and green after.
- **Tests:**
  - `api.rs`: the offset is learned from the `Date` of a public 201 and a 404; a refusal with `server_time` is signed again once at the server's time, with the same body; a refusal with the right time is not retried; two refusals give one retry only; `device_revoked` is never retried; a `Date`-only refusal is retried; the offset survives a restart.
  - `family_agent`: the D1 test asked for. A cold start with the wall clock 2 h behind gives exactly **one** refusal, then rules 41, a heartbeat, an hour of running (a rule change to 42, usage, an ask) with no further refusal. A restart is not refused. The clock moved back 3 days while running gives one more refusal, then recovers. It never locks out.
  - `setup.rs`: enrolment keeps the `Date` offset (7,200 s).
  - `tests/family_sync.rs`, over real HTTP: the stub verifies every signature on the real clock and answers 401 with `server_time` and a `Date`. The agent's clock is 2 h behind. It is refused exactly once, then signs right; `server-clock.json` exists; a restart is never refused.

**D4 (CR1b-3, CR2b-4): the heartbeat**
- The legacy-shape fallback and `legacy_body` are removed. A 400 on `heartbeat.v1` is logged as a warning, `last_heartbeat_ok` is false, and the next heartbeat is `heartbeat.v1` again.
- `clock_skew_s` is clamped to ±365 days (`CLOCK_SKEW_CLAMP_S`). `trigger` is unchanged (honest); the server picks the bucket.
- **Red → green:** `91e2647` (2 of 2 red: 5 heartbeats expected all `heartbeat.v1`; skew `1261440000` ≠ `31536000`), then `1f7a496`. The old OK-115b test of the fallback is now `ac2_heartbeats_carry_heartbeat_v1_every_60_s`.

**D2, D3 (CR1b-6): the offline request queue**
- `DeviceRequestV1` gains `client_request_id: Option<Uuid>` and `local_date: Option<String>` (`YYYY-MM-DD`, checked by `Validate`; `asked_on()`).
- **D2:** `ask()` gives a request its id before the first try, and the queued body keeps it. Every resend (a lost 201, a restart, a 5xx) reuses it.
- **D3:**
  - `FamilyAgent::ask` dates a `more_time` with `child_local_date()` (trusted time, `child.timezone`).
  - The one-off `rd-agent ask` takes the date and trusted time from the loop's `family-status.json` when it is at most 60 s old; otherwise it sends no date and uses the wall clock.
  - `RequestDesk::run_due(…, today)` drops a queued `more_time` whose `local_date` is before the child's today. It is never sent, and the status shows "That request was from yesterday, so it wasn't sent." (FR: « Cette demande datait d’hier, alors elle n’a pas été envoyée. »).
  - A 422 `request_stale` from the server is treated the same (`AskOutcome::Stale`, code `request_stale`). The other 422s are unchanged (`protected_resource`).
- **CR1b-10:** the queue ages, and records its asks, on trusted time (`FamilyAgent::queue_now`); the wall clock is used only before the first verified document.
- **CR1b-5:** `cr1b5_the_loop_drops_a_request_queued_more_than_7_days_ago_without_sending_it` runs the loop (`run_due`) 7 days and 1 s on, with the server away. The queue is empty and nothing was posted. The call was already wired (`RequestDesk::flush`). **Mutant R6b** (flush never prunes) was re-applied: the test failed (`1 ≠ 0`); it was restored.
- **Red → green:** `687bba0` (5 red; the CR1b-5 test passes by design, proven by the mutant; the `local_date` shape test was written with its `Validate` check), then `339c32c`. Two OK-125 tests now compare the body without its `client_request_id` (asserted to be a UUID); the HTTP test expects `local_date`.

**D2/D3 against today's server (deviation, found by the e2e).** `device-request.v1` is a `strictObject` on the current server, so the new optional keys are **400** `validation_failed` (zod: `Unrecognized keys: "client_request_id", "local_date"`). They are not ignored, as the brief assumed.
- `create_device_request` now sends one request once more without the two keys, but only when the server's refusal names exactly those keys and nothing else. It is per request and never remembered; any other 400 is the answer. `exchange` is split into `exchange_raw` and `check` for this.
- **Red → green:** `e712438` (red), `2785c59` (green; the red test's 201 fixture also lacked `created_at`/`expires_at`).
- Once the server agent's D2/D3 lands, the server takes the keys and the resend never fires. The resend loses nothing that the old server could keep.

**CR2b-6 (no storage change)**
- `setup::credential_store` documents the limitation, with OK-220/OK-221 as owners: on a standard account the key, the credential and the removal secret are the child's to copy. The `config.rs` header points to it.
- The family loop logs `family::KEY_STORE_LIMITATION` as a warning when it opens. The e2e's `family-run.log` shows it.

**Other agent-side Lows**
- Fixed: **CR1b-10** (above).
- Not fixed: **CR1b-12** (`stale_snapshot` after a lost `usage.sqlite`). It needs the server to return its stored `seq` in `rejected_days`, an additive server change; then the agent raises its `seq` above it. That is under 15 lines on the agent once the field exists.
- The other CR1b/CR2b Lows are server, web or process items.

**Counts and checks**
- `cargo test --workspace`: **400 passed** (was 383):
  - `rd-agent-core` lib 315 (was 300);
  - `rd-agent` lib 37 (was 36);
  - `family_sync` 4 (was 3);
  - `contract_fixtures` 6, `family_rules_fixture` 3, `removal_scenarios` 2, `removal_vectors` 4;
  - `rd-agent-desktop` 29.
- `cargo clippy --workspace --all-targets -- -D warnings` and `cargo fmt --check` are clean.
- `./scripts/e2e-agent.sh` against today's server (`openkin_e2e_fixb2rust`, port 4361): **E2E Track OK, E2E Family OK, E2E OK**.
  - `family: revision 0 -> 1 in 264 ms … 401s=0`;
  - `ask: code=sent … answer_in=388ms … effective_budget 120 -> 135`;
  - the log shows the one-off resend without the new keys on both asks.
- **`contract_fixtures` after the merge:** the Rust type accepts the new optional fields. Whether the test passes depends on the server agent's new `device-request.v1.json` cases. The agent refuses a non-UUID `client_request_id` (serde) and a malformed `local_date` (`Validate`). It accepts `local_date` on `unblock_site` and does not cap the minor. If the fixture marks either invalid, `Validate` needs one more line.

# Batch 2 counsel fixes

The three "fix now" items of `04-code-counsel-batch2.md` (CCb-1, CCb-2, CCb-3), agent, server, contract and web, test-first. The next-story items (CCb-4 to CCb-19) are notes on their stories (`03-stories.md` v1.2.7) and rows of the counsel's Resolution table. Architecture §16.1 (v1.2.7) states the minimum agent version rule and `day_now()`; §5.3 the minor rule.

**CCb-1: the desktop agent no longer claims protection it can't enforce**
- **Agent.** `removal_guard::PlatformGuard` (`holds()`), with `NoGuard`; `FamilyAgentDeps.platform_guard` (the CLI loop passes `NoGuard` until OK-220 and OK-221). `family_agent::protection_report(state, holds)`:
  - no platform guard: `{state: 'unsupported', reason: 'platform_guard_missing'}`, whatever the policy;
  - a guard-state error: `{state: 'off', reason: 'guard_error'}` (logged), never `on`;
  - otherwise the policy (`on`, or `off` with its reason).
  - `FamilyAgent::protection()` still fails closed for **enforcement**; it is no longer what the heartbeat reports.
- **Status.** `family-status.json` `protection` and `protection_reason` are now the reported values; the new `protection_policy` (`on`/`off`) is what the agent enforces. `rd-agent status` prints `protection unsupported (policy on)`.
- **Server.** `FAMILY_PROTECTION_MIN_VERSIONS="windows=<v>,macos=<v>,linux=<v>"` (`config.familyProtectionMinVersions`; a malformed entry refuses to start; **unset means none yet**, i.e. no desktop agent's `on` is believed). `storedProtection()` in `devices/heartbeat.ts` turns an `on` from a desktop agent below its platform's minimum, or with no minimum, into `{unsupported, agent_version}`. The D4 state-change comparison sees the stored value, so a repeated capped `on` stays in the interval bucket. Android and iOS are unaffected. OK-220 and OK-221 set the entries when their guards ship.
- **Web.** `effective` already lets `unsupported` win (`effectiveProtection`). The Protection row now says "Not supported on this computer yet. Openkin can't stop {name} removing it here, and you're told if it happens." for a computer (`rp.detail.unsupportedComputer`; the phone line `rp.detail.unsupported` is unchanged), and shows "Not supported yet" (`rp.badge.unsupported`, secondary colour) instead of the green checked "On"; Allow removal and Turn off stay. EN and FR. The Rules row summary still counts the parent's switch ("On"); left as is.
- **Red → green.**
  - Rust: `ccb1_protection_on_signed_and_no_platform_guard_reports_unsupported` and `ccb1_a_guard_error_never_reports_on` red (heartbeat `{"state":"on"}`; error mapped to `on`); `ccb1_a_platform_guard_that_holds_reports_the_policy` passes on both sides by design (it pins the guard-holds path). Then green.
  - API: `protection-min-version.test.ts` 4 of 6 red (`on` stored; no config); the D4 repeat and `off`/`unsupported` cases pin behaviour that must not change. Then green.
  - Web: 2 red (`removal.test.ts`, `protection.test.tsx`), then green.
- **Updated deliberately to the truthful value:** `family_agent` `ac2_heartbeats_carry_heartbeat_v1_every_60_s` (`unsupported`), `the_removal_guard_is_fed_every_document_and_ticked` (`protection_policy`), `family_sync.rs` (twice: `protection` `unsupported`, `protection_policy` `on`), `heartbeat.test.ts` OK-156 AC1 (`unsupported`/`agent_version`), and the CC-2 block of `removal-counsel-v12.test.ts`, which now runs with `familyProtectionMinVersions = {macos: '0.4.0'}` (an agent whose guard holds). The slice-1 exit spec's step 4 now **asserts** the agent's status (`unsupported`, `platform_guard_missing`, policy `on`), the device row (`unsupported`) and Maya's laptop row on Protection ("Not supported on this computer yet.", "Not supported yet", no "Protected."); `e2e-agent.sh` asserts `db_protection=unsupported` and policy `on` (it compared the two sides before, both `on`).

**CCb-2: a bounded `day_now()`**
- `family_agent::day_time(trusted, wall, verified_since_start)` and `FamilyAgent::day_now()`:
  - a document verified since the process started: trusted time;
  - otherwise `max(trusted, wall)`, at most trusted + 7 days (`DAY_FROM_WALL_MAX_DAYS`).
- **Only** `child_local_date()` reads it, and through it: an ask's `local_date` and the D3 stale check (`RequestDesk::run_due`'s `today`), usage day buckets and uploads, `budget()` (today's budget and the signed bonus for today), the midnight re-fetch, and the one-off `rd-agent ask` (it reads the date from the status file). `not_after`/staleness, the lapse, `protection_until`, the latch, codes, `queue_now()` (the 7-day ageing) and usage `sent_at` stay on trusted time.
- **Deviation from the brief's formula:** the brief gave `clamp(max(trusted, wall), ≤ trusted + 7 d)`. I kept the counsel's own first rule as well (trusted time once a document is verified in this run). Without it, a child online could set the clock a day ahead and get a fresh day's budget, which PRD §5 ("a manual clock change does not reset the budget") and the existing AC6 test forbid; with it, the offline-boot case is fixed exactly as asked. The two stated tests hold (after an offline boot). Residual for OK-206: a wall clock set forward **offline after a boot** can start the next day early, by ≤ 7 days (`clock_skew_s` reports it; the `day_from_wall` usage flag is OK-206's).
- **Red → green.** `ccb2_day_time_is_bounded`, `ccb2_an_offline_boot_the_next_morning_asks_and_counts_on_today` (21:10 on 2 Nov in Toronto, shut down, booted offline at 08:00 on 3 Nov with monotonic 0: the child's date, the budget day, the ask's `local_date` and the usage day are 3 Nov; on reconnect the ask is **sent**, not dropped) and `ccb2_a_wall_clock_set_ahead_or_back_after_an_offline_boot_is_bounded` (30 days ahead → 9 Nov, i.e. trusted + 7 days, still not stale and protection on; 3 h back → 2 Nov) were red, then green. `ccb2_online_the_wall_clock_set_a_day_ahead_starts_no_new_day` passes on both sides by design (it pins FR-56).

**CCb-3: no English-error-text resend; the minor is declared**
- **Agent.** `refuses_only_keys` and the resend in `create_device_request` are deleted (it now uses `exchange`). `DEVICE_REQUEST_V1_FIELD_MINORS` (`client_request_id: 1`, `local_date: 1`), `DeviceRequestV1::required_minor()` and `declared()` (raises `minor`, never lowers it, leaves it out at 0). `ask_inner` declares before validating; `create_device_request` declares every body it sends (queued ones from an older build included). `Validate` refuses a body below its required minor (path `minor`). 400 `unsupported_minor` is a hard error: `AskOutcome::Failed("unsupported_minor")`, logged at `error`, never queued, never resent.
- **Server `unsupported_minor`:** exists (`parseDeviceRequest`, `requests/index.ts`): a `minor` above `DEVICE_REQUEST_V1_MINOR` (1) is 400 `unsupported_minor {max_minor: 1}` before any other check; now covered by an API test.
- **Contract policy (strict per minor, arch §5.1 rule 2).** `DEVICE_REQUEST_V1_FIELD_MINORS`, `CONTRACT_FIELD_MINORS` (per schema tag: `device-request.v1`, `heartbeat.v1`, `usage.v1`, `request-answer.v1`) and `requiredMinor()` in `packages/contracts`; `deviceRequestV1` refuses a minor-1 field with minor 0 or none (`validation_failed` at `minor`; a refinement, so the JSON Schema export is unchanged and the fixture cases carry `refinement`). Fixture `device-request.v1.json`: two new invalid cases at `minor`; the three invalid cases about the new fields now declare `minor: 1`, so each fails only for its named reason.
- **Contract gate.** TS (`contract-fixtures.test.ts`, "CCb-3 …", 3 tests): every valid body's schema is in `CONTRACT_FIELD_MINORS`; every valid body, and every invalid one not about the minor, declares at least what its fields need; the cases at `minor` are refused there and accepted with `minor: 1`. Rust (`contract_fixtures.rs`, `ccb3_every_device_request_case_declares_the_minor_its_fields_need`): the agent's table matches the zod one, the fixture cases obey it, the `minor` cases are refused by the agent's type, and what `declared()` sends passes.
- **Red → green.** Rust: the api.rs resend test was replaced by `ccb3_a_refusal_naming_the_new_keys_is_the_answer_never_a_resend` (red: it resent), plus `ccb3_a_minor_1_field_needs_minor_1`, `ccb3_unsupported_minor_is_a_hard_error_never_queued_never_resent` (red: `Invalid`), `ccb3_every_ask_declares_the_minor_its_fields_need`, and the two OK-125 `ac1_*` body tests now expect `"minor": 1` (red, then green). TS: 5 red (the 3 new tests and the two "refuses every invalid body" runs over the new fixture cases), then green. The Rust fixture test was written after the agent fix and passed at once (its red is the `Validate` unit test).
- **Updated deliberately:** `device-limits.test.ts` D2/D3 bodies now send `minor: 1` with the new fields (6 tests were 400 after the refinement); `family_sync.rs` expects `"minor": 1`; `family_requests` `time_request_on` builds `minor: 1`. New API test "CCb-3 a body declares the minor its fields need" (written with the fix: minor 0 or none → 400 at `minor`, nothing stored; minor 2 → `unsupported_minor {max_minor: 1}`).
- **Compatibility.** An agent built before this change (minor-0 bodies with the two fields) is now refused with `validation_failed`; none has shipped. D2 (replay answers the original 201) and D3 (`request_stale`) are unchanged and their tests pass.

**Files.** Agent: `removal_guard.rs`, `family_agent.rs` (+ tests), `api.rs`, `family_requests.rs` (+ tests), `rd-agent/src/family.rs`, `rd-agent/src/main.rs`, `rd-agent/tests/family_sync.rs`, `rd-agent-core/tests/contract_fixtures.rs`, fixture `device-request.v1.json`. Server: `config.ts`, `modules/devices/heartbeat.ts`; tests `protection-min-version.test.ts` (new), `heartbeat.test.ts`, `removal-counsel-v12.test.ts`, `device-limits.test.ts`. Contracts: `device-requests.ts`, `test/contract-fixtures.test.ts`. Web: `lib/removal.ts`, `components/family/ProtectionList.tsx`, `protection.module.css`, `messages/en.ts`, `messages/fr.ts`, tests. E2E: `tests/e2e/slice1/slice1-exit.spec.ts`, `scripts/e2e-agent.sh`. No migration.

**Runs (private databases: API `openkin_ccb`; e2e `openkin_e2e_ccb` port 4401, `openkin_e2e_ccb_web` 4411/3411, `openkin_slice1_ccb` 4421/3421)**
- `cargo test --workspace`: **412 passed** (was 401): `rd-agent-core` lib 325 (was 315), `rd-agent` lib 37, `family_sync` 4, `contract_fixtures` 8 (was 7), `family_rules_fixture` 3, `removal_scenarios` 2, `removal_vectors` 4, `rd-agent-desktop` 29. `cargo clippy --workspace --all-targets -- -D warnings` and `cargo fmt --check`: clean.
- API: **72 files, 747 passed, 2 todo** (was 71 files, 740). Contracts: **217 passed** (was 214). Web: **377 passed** (was 375). `pnpm typecheck` and `pnpm lint`: clean.
- `./scripts/e2e-agent.sh`: **E2E Track OK, E2E Family OK, E2E OK** (`revision 0 -> 1 in 248 ms`, `protection=unsupported policy=on`, `db_protection=unsupported`, `401s=0`; ask `sent`, answer in 424 ms, budget 120 → 135; no resend in the log).
- `pnpm e2e`: **394 passed, 26 skipped, 0 failed** (5.2 m).
- `pnpm e2e:slice1`: **1 passed** (1.3 m; rule save → agent 298 ms, answer → agent 182 ms; the new CCb-1 checks in step 4 pass).

# OK-133 (Batch 2b, wave A)

Alerts module: writer, kinds, dedupe, tier-shaped reads (FR-37, FR-38 (b), FR-5, FR-81, FR-82, ADR-0006, ADR-0011; architecture §3.3 `alerts`, §4.3, §5.2, §5.4 step 9, §6.7), with code counsel Batch 2 CCb-4. Server lane 1, branch `worktree-agent-afbad3eccaebb3c4e` from `sdlc/parent-web` at `1bbad35`. Private test database `openkin_2bA1`. Commits: `656db0e` (tests, red), `940c1af` (feat).

**Tests added (written first)**
- Shared fixture `agent/crates/rd-agent-core/tests/fixtures/alert-list.v1.json`:
  - 3 valid lists: an under-13 limit, an expired request and an open extension alert; a teen's limit, a closed silence and an answer with `by_name`; an empty list.
  - 6 invalid ones: a teen's item with `app`, `minutes` or `browser`; an unknown kind; a note on an outcome; a bad `created_at`.
  - Registered in `contracts.json` (`alertList`, Rust `alert-list.v1`).
- `packages/contracts/test/alerts.test.ts` (11 tests):
  - AC1: each of the ten kinds has a detail and a category `data` schema.
  - Category `limit_reached` is `{rule_kind, category}`. It refuses an app, minutes or a domain, and an app limit without its category. Detail is `{rule_kind, app, minutes}`, plus `category`.
  - Category `unsupported_browser` and `extension_off` are `{}`.
  - `request_outcome` never takes a note or a target, and its category form takes no minutes.
  - No category key list holds app, domain, browser or minutes.
  - The fixture cases, the strict category DTO and the strict query.
- `apps/api/test/alerts.test.ts` (21 tests):
  - AC2: Sam's `limit_events [{rule:'app_limit', rule_index:0, revision:N}]` resolves to Minecraft **at revision N**, even though the rules changed after N.
    - It maps Minecraft to `games` and stores `{rule_kind:'app_limit', category:'games'}` with `tier_at_write: category`.
    - The list item is exactly the category DTO. The response holds no `minecraft`, `discord` or `"minutes"`.
    - A teen event naming `app_id` is 400 and writes nothing.
  - AC3: Maya's event stores `{rule_kind, app:'com.mojang.minecraft', minutes:90, category:'games'}` and reads in detail form.
    - The same limit twice on one local day is one alert. The daily budget is its own alert (`{rule_kind:'daily_budget', minutes:120}`).
    - An index the revision lacks writes nothing and counts `limit_events_unresolved_total{reason:'rule_index'}`.
  - AC4: Zoe turns 13 on 1 Nov. An alert stored on 26 Oct in detail form reads in category form on 2 Nov; the row itself is unchanged.
    - The database CHECK refuses a category row with `app`, `domain`, `browser` or `minutes`.
    - 23 alerts page as 20 + 3, newest first, with `next_before`.
    - `child=maya` and `limit=500` are 400.
    - Two-family isolation: another family's child or cursor lists nothing, and Bea sees only Beta's alerts.
    - A device credential gets 401.
  - AC5: the same dedupe key twice writes one row.
    - `device_silent` twice is one alert.
    - The next heartbeat closes it as `device_back` at the heartbeat's time (18:05:01Z, "Back online at 2:05 pm").
  - AC6: a heartbeat with Chrome `missing` writes `extension_off {browser:'chrome', state:'missing'}` inline, and `child_inbox` is heard.
    - Chrome back on closes it (`extension_back`). Off again within 24 h reopens the same row; after 25 h, a new one.
    - Sam's alert is `{}`, and the list names no browser.
    - The uninstall page after a heartbeat alert adds nothing (one alert per device), and family A sees none of it.
  - CCb-4:
    - The expiry job writes `request_outcome {request_id, request_kind, decision:'expired'}` (key `request:<id>:outcome`) and wakes the devices.
    - A request expired by the next ask (the silent path) writes the same outcome and wakes them. The job then finds nothing.
    - Ana's approval writes `{…, decision:'approve', minutes:15, by:<Ana>}`, and Marc reads `by_name: 'Ana'` with no note.
    - Sam's refused unblock is in category form, with no target and no minutes.
    - When one family's outcome write fails, the job still expires the other family and counts `requests_expire_failures_total` once. The failed family's next run expires it.
  - The alerts list writes an `alerts` view for each child it names (OK-132).

**Red → green**
- Red (`656db0e`):
  - contracts: 22 of 237 failed (no exports; the fixture-registry tests fail on the two new fixtures);
  - API: 20 of 21 failed across `alerts.test.ts` and `who-looked.test.ts` (no table, no route, no module).
- Green: three tests were corrected, and no code changed for them:
  - `"90"` matched a uuid, so it is dropped from the regex;
  - two uploads in the same frozen second came back ordered by id, so the clock now advances a minute between them;
  - the unresolved counter has a `reason` label.
- Results:
  - contracts: 240/240;
  - API: 74 files, **775 passed, 2 todo**.
- Baseline at `1bbad35`: 747 passed and 2 todo, with 4 failures in `policy-billing-workflows.test.ts` caused by the environment, not the code. They were "tuple concurrently updated" on `ALTER ROLE` while the other lanes' suites ran against the same cluster. They pass on this run.
- Route-audience snapshot, reviewed: `GET /v1/family/alerts` and `GET /v1/family/children/:id/views` (auth `user`) and `GET /v1/device/views` (auth `device`) are family `allowed` and business `not_family`. `isolation.test.ts` builds its cases from the route table, so it covers `children/:id/views`.

**Decisions**
- **Contract.** `packages/contracts/src/alerts.ts` is a new file:
  - constants: `ALERT_KINDS`, `LIMIT_RULE_KINDS`, `REQUEST_OUTCOMES` (`approve`, `not_now`, `expired`), `ALERT_CLOSED_REASONS`, `EXTENSION_OFF_STATES`, `ALERTS_PAGE` (20);
  - `data` schemas: `ALERT_DATA[kind].{detail,category}` (strict zod) and `ALERT_CATEGORY_KEYS`;
  - DTOs: `alertDetailDTO`, `alertCategoryDTO` (strict), and `alertDTO`, discriminated on `tier`;
  - `alertList {items, next_before?}` and `familyAlertsQuery {child?, before?}`.
- **The DTO is flat.** Both tiers may carry `rule_kind`, `category`, `request_id`, `request_kind`, `decision`, `by_name`, `skew_s`, `notice`, `age`, `device_name`, `closed_at` and `closed_reason`. The detail tier adds `app`, `domain`, `browser`, `minutes` and `state`.
- **Replaced types.** These replace the old `AlertDetailDTO` and `AlertCategoryDTO` interfaces in `visibility.ts` under the same names. The OK-105a type-level test still passes.
- **Contract gate.**
  - JSON-schema snapshots `alert-list.v1` and `family-alerts.query` are in `FAMILY_WIRE_CONTRACTS`.
  - `contract_fixtures.rs` has the Rust type `AlertListT`: tier-tagged, `deny_unknown_fields`, with `Validate` on its times. It is there because the device reads this list with OK-139.
- **Writer** (`modules/alerts`):
  - `alertsWriter.write`:
    - reads the child's tier at the time of the write;
    - for the category tier, keeps only `ALERT_CATEGORY_KEYS[kind]`;
    - validates against `ALERT_DATA`;
    - inserts with `ON CONFLICT (organization_id, dedupe_key) DO NOTHING`;
    - counts `family_alerts_written_total{kind}` and sends `NOTIFY child_inbox`.
  - `once24h` (FR-38 (a)–(c)) takes an advisory lock per device and kind. It writes nothing while an alert is open, reopens a closed one younger than 24 h, and otherwise writes a new row.
  - `extensionStateChanged` (the OK-156 hook): a browser that becomes `missing` or `installed_disabled` calls `extensionOff`. When every reported browser is on again, the open alert closes as `extension_back`.
  - `deviceSeen` runs on every heartbeat and closes `device_silent` as `device_back`.
  - `deviceSilent` is ready for the E2 sweep (OK-207). `limitReached` and `requestOutcome` are described below.
  - The uninstall page (`/v1/x/u/:nonce`) now writes through `extensionOff` (data `{}`) and shares the 24 h dedupe with the heartbeat.
- **Limits by revision (AC2).**
  - Migration 072 adds `rules_limit_history`: `{app_limits, daily_budget}` per child, for each revision a rules save made. `putRules` calls `recordLimitHistory` for the child, or for every active child when the family document changes.
  - An event resolves against the latest row at or before its revision. If there is none, it uses the rules as they are now.
  - The app goes through `category_map`: the device's platform first, then `any`, else `other`.
  - A teen's dedupe key holds the category, never the app (`limit_reached:<child>:<date>:app_limit:<category>`). An under-13's holds the app.
  - The detail form keeps `category` beside the app, so the category form can be read after a teen switch.
- **Reads:** `GET /v1/family/alerts?child=&before=`:
  - the last 90 days, newest first, 20 a page;
  - the cursor is the last item's id, compared as `(created_at, id) <`;
  - `device_name` comes from the device row and `by_name` from the answering parent's row, both at read time;
  - each item is `shapeAlert(row, tierAt(child, now), shield)`.
- **`shapeAlert`** (visibility): for the category tier it keeps only the kind's category keys, and an unknown kind keeps none. For the detail tier it keeps a whitelist of keys and drops protected apps and domains.
- **CCb-4: one path to `expired`.**
  - `expireRequests(deps, q, {orgId, childId?, now})` runs `UPDATE … RETURNING id, child_id, kind`, then writes an outcome per row and sends a NOTIFY per child.
  - `createDeviceRequest` calls it for its child.
  - The job calls it per family inside `try/catch` and counts failures in `requests_expire_failures_total` (no ids).
  - `answerRequest` writes the outcome with `by` (the parent's id) and, for an approved more-time request, the minutes. It never writes the note or the target.
- **Migration 072:**
  - CHECK `family_alerts_category_data`: `tier_at_write = 'detail' OR NOT data ?| {app, domain, browser, minutes}`;
  - index `family_alerts_open`: open alerts by device and kind;
  - table `rules_limit_history`: a family table with FORCE RLS, the tenant policy and a composite FK, so the lint passes.
  - The rollback note is in the header. These are family-only tables, so locks are no concern.

**Deviations, and work for later stories**
- **Wording.** The API returns structured DTOs. The Requests and alerts screen (OK-135) renders the sentences of AC2, AC3 and AC5 ("Sam reached a Games limit", "Maya reached her Minecraft limit (1 h 30)", "Back online at 2:05 pm") from `category`, `app` + `minutes` and `closed_at`. The detail DTO carries the app id (`com.mojang.minecraft`), not a display name. OK-135 names the app, or a later read joins the name.
- **Notifications.** No bell row or email is written for an alert yet. FR-39's in-app and email notice for tamper alerts is OK-134, and the writer is the place to add it. OK-134 also covers resolving the other parent's `new_request` items after an answer, and the push collapse key (CCb-4).
- **Producers.** The kinds `device_silent` (the sweep), `unsupported_browser`, `admin_account`, `clock_changed`, `age_notice` and `device_reenrolled` get their producers in E2 and E3 (OK-207 and others); their schemas are in place. `removal_attempt` (case (d), counted on the open alert) is OK-163b's, added as a new kind.
- `GET /v1/device/alerts` is OK-139's. It uses the same builder, and the Rust type is ready.
- **Retention** is OK-148's: alerts after 90 days, and `rules_limit_history` rows older than 8 days except each child's latest.
- **Teen switch.** The rewrite of stored detail rows at a teen switch is `family.teen_switch` (E3). Reads are already correct without it.

# OK-132 (Batch 2b, wave A)

Who looked: view logging and lists (FR-47, NFR-9, NFR-3; architecture §4.3 `view_log`, §5.2, §5.3, §6.5). Same branch, database and commits as OK-133 above.

**Tests added (written first)**
- Shared fixture `who-looked.v1.json`:
  - 2 valid lists;
  - 4 invalid ones: an unknown surface, a view without its viewer, a change carrying values, and a field name that isn't one;
  - registered in `contracts.json` (`whoLookedList`, Rust `who-looked.v1`).
- `packages/contracts/test/who-looked.test.ts` (3 tests): the surfaces (`day`, `activity`, `alerts`, `location`), the 10-minute bucket, and the fixture cases.
- `apps/api/test/who-looked.test.ts` (7 tests):
  - AC1: three views of Maya's day at +0, +4 and +9 minutes write one row; a view at +11 adds a second (`first_at` 20:07 and 20:18). Each logged view is audited once as `family.child_viewed`, with the viewer and `{surface}`.
  - AC2: viewing Maya's activity after her day writes a separate `activity` row. Marc's view is his own row.
  - AC3: Marc's `GET /v1/family/children/:id/views` lists, newest first:
    - Ana's `day` view;
    - the profile change `{kind:'change', field_names:['color','display_name'], at}`;
    - Marc's `activity` view.
    - A view 100 days old is left out, the response holds neither the new name nor the new colour, and reading the list is not itself a view.
    - Two-family isolation: another family's child, or a non-uuid, is 404; Bea sees only her own views; a write in the wrong scope fails (RLS and the composite FK).
  - AC4: `GET /v1/device/views` from Maya's device deep-equals the parents' list. Leo's device sees only Leo's views, and Bo's sees none. A parent session gets 401.
- Red → green: as for OK-133 above. One test was corrected: `audit_logs.created_at` is the database's own time, not the test clock, so the test reads the change's `at` from the row.

**Decisions**
- **Contract.** `packages/contracts/src/who-looked.ts` is a new file:
  - constants: `VIEW_SURFACES`, `VIEW_BUCKET_MS`, `VIEWS_DAYS`;
  - items: `whoLookedView {kind:'view', viewer_name, surface, at}` and `whoLookedChange {kind:'change', field_names, at}`, joined in `whoLookedItem`, discriminated on `kind`;
  - the list: `whoLookedList {child_id, items}`;
  - the JSON-schema snapshot `who-looked.v1`, and the Rust type `WhoLookedListT` (kind-tagged and strict, with `Validate` on names and times).
- **Migration 073: `view_log`.**
  - Columns: `id`, `organization_id`, `child_id`, `viewer_id` (→ `users`, ON DELETE SET NULL), `surface` (CHECK) and `first_at`.
  - A composite FK to `child_profiles` with cascade, FORCE RLS and the tenant policy, and indexes for the list and for the window check.
  - The architecture's key `(child_id, viewer_id, surface, bucket_start)` became an id plus a window check. AC1's window opens at the first view; fixed clock buckets would give two rows within ten minutes across a bucket boundary.
  - A removed parent's views stay and read "A parent".
- **`recordView(deps, q, {organizationId, viewerId, childId, surface, actor?})`** (`modules/who-looked`):
  - checks that the child is in scope;
  - takes an advisory lock per child, viewer and surface;
  - writes a row only when none opened in the last 10 minutes (database clock);
  - audits `family.child_viewed {surface}`.
  - The alerts list (OK-133) calls it for each child on the page it returns. OK-129 (day) and OK-136 (activity) will call it from their routes.
- **The list** has one builder, `childViews`, for the parents and the device (FR-45). It holds:
  - the views of the last 90 days;
  - that child's audit rows `family.child_updated` and `profile.downgrade_applied` (OK-142a), with field names only: taken from `metadata.fields`, filtered to `[a-z_]` and sorted;
  - all newest first.
- **Routes:**
  - `GET /v1/family/children/:id/views` (parents; 404 for another family's child);
  - `GET /v1/device/views` (the credential's own child; `vpc: true`; it spends the device's `request_reads` budget of 30 a minute).

**Deviations, and work for later stories**
- **No day or activity route exists yet** (OK-129, OK-136). Those routes will write their `view_log` rows through `recordView`. For AC1 and AC2, this story tests the writer directly, and it wires the alerts list. OK-136 AC5 checks the `activity` row.
- AC3 names the audit action `child.edited`. The code's action is `family.child_updated` (OK-104), which is what the list reads, along with `profile.downgrade_applied` for OK-142a.
- AC5 (deletion after 90 days) is OK-148. The child-settings display is OK-158, and the child app's display is E2.
- The device read's rate limit shares the `request_reads` bucket until OK-139 sets the device-read limits and the `data_access_log` rule.

**Runs (private database `openkin_2bA1`)**
- API: **74 files, 775 passed, 2 todo**, including the Batch 1 exit test (`test/integration/batch1-exit.test.ts`).
- Contracts: **23 files, 240 passed** (was 217 at `1bbad35`). `UPDATE_JSON_SCHEMA=1` wrote the three new snapshots and nothing else.
- Rust: `cargo test -p rd-agent-core --test contract_fixtures`: 8 passed. `cargo clippy -p rd-agent-core --all-targets -- -D warnings` and `cargo fmt --check`: clean.
- `pnpm -r typecheck` (contracts, API, web): clean.

# OK-140

Add a child API (FR-13, FR-3, FR-4, NFR-9, NFR-18 (e); code counsel CCb-7). Server lane 2, Batch 2b wave A, test-first.

- **Contract** (`packages/contracts/src/family-children.ts`, new; `family.ts` `childCreate`/`childUpdate` additive): `jurisdiction` (ISO 3166-1/-2, `JURISDICTION_CODE`), `language` (a locale), `timezone` (IANA, checked against the runtime), with `region` still accepted; one of `jurisdiction`/`region` required. A `birth_day` is an unknown key (400). `ChildDTO` gains `language`, `timezone`, `timezone_from`, `privacy`; `FamilyHeaderDTO` gains `preferences`.
- **Defaults.** Language: the parent's, else the family's locale, else the server default. Time zone: the family's, i.e. the adding parent's (there is no organisation time zone column). Audit `child.created`, child id and jurisdiction only.
- **Jurisdiction stored as the listed code its rules start from** (deviation, see below): `CA-ON` → `CA`, `JP` → `ZZ` (`resolveJurisdiction`). `child_profiles.jurisdiction` has a foreign key to `jurisdiction_rules`; an unlisted code would otherwise be a 500.
- **NFR-18 (e).** `child_profiles.location_sharing` (false) and `youtube_titles` (stored at creation from the jurisdiction's flag; a later flag change does not turn it on). Parent preferences: `FAMILY_PREFERENCE_DEFAULTS` (web push off; email on for `new_request` and `needs_attention` only, `weekly_summary` off). Nothing is stored for a parent: no row means the defaults, as for `notification_preferences`. Security and legal notices (account security, consent, removal protection, deletion certificate) are not preferences and are unchanged. "Who looked" has no setting: a contract test over the DTOs and schemas (`WHO_LOOKED_SETTING`) and a column check.
- **CCb-7.** A `timezone` PATCH stores `timezone_pending` and `timezone_effective_at` = the next local midnight of the current zone; setting the current zone back cancels it. System job `family.timezone_change` (every 5 min, registered) applies due zones and bumps the revision. Bonuses, usage and requests keep their stored `local_date` (tested at 23:30 and 00:30 Toronto). The signed `timezone_from` in `family-rules.v1` is left to OK-158/OK-206 (a device-visible contract change).
- **Migrations** 078 (columns, pairing CHECK NOT VALID), 079 (validate, no-transaction).
- **Red → green.** `test/add-child.test.ts`: 10 failed / 2 passed against the old service, then 12/12. Contracts `test/family-children.test.ts` (9) written with the contract (passed at once).

# OK-144a

Remove a child: the family erasure branch, server (FR-14, FR-8, NFR-3, NFR-9; ADR-0008, ADR-0013; RC-4, RC-7).

- `DELETE /v1/family/children/:id {confirm_name}` (`child.remove` contract) → **204**. Another name → 422 `confirmation_mismatch` (catalogue key EN/FR), nothing changed; no body → 400. Order in one transaction: audit `child.removed` (actor, child id) **first**; `endAccess` → `endFamilyDevices` (signed `ended` before the revoke, existing); `eraseChild`; revision bump.
- **`eraseChild`** (`modules/family/erasure.ts`): `rd_record_child_erasure` (ledger + teen tombstones), the parents' notifications pointing at the child, its devices or its requests, the device tables (`policy_receipts`, `device_removal_events`, `device_removal_approvals`, `device_rate_buckets`, `device_leases`), every `CHILD_ERASURE_TABLES` table explicitly, then the Track person erasure (reused), sessions, the profile. Keep-list rows have no FK, so their counts are unchanged (AC2). The device rows stay, named "Erased device", for the 7-day lifecycle delivery.
- **Registry (AC5).** `unregisteredErasureTables` fails CI for a table with `child_id`/`child_user_id` in neither the erasure list nor the keep-list (`data_access_log` exempt: RC-11), and for a `device_id` table outside the lists and the pre-E1 Track tables.
- **Migration 080.** Global `erasure_ledger` (`subject_type`, `subject_id`, `organization_id`, `certificate_id` `cert_<uuid>`, `erased_at`) and `child_tombstones` (`install_fingerprint_hmac`, `tier`, `deleted_at`): rd_system only, no rd_app privilege (lint). Their one writer is the definer `rd_record_child_erasure(child, teen, now)`, owned by rd_system, allow-listed; it runs in the **caller's** family scope (it doesn't set `rd.org_id`), so it finds only the caller's own child. `devices.lifecycle_acked_at`; `rd_auth_device` returns it.
- **AC3/AC4.** `POST /v1/device/lifecycle-ack` (`lifecycle-ack.v1`; device auth, lifecycle delivery, [VPC: rule delivery], added to `RULE_DELIVERY_ROUTES`): the state named must be the device's (409 `lifecycle_state_mismatch` otherwise, an active device included); then the credential gets no more delivery, every call 401 `device_revoked`. Without an ack, 401 after 7 days (frozen clock). Rust types `LifecycleAck`/`LifecycleAckResponse`, fixture `lifecycle-ack.v1.json`, registered in `contracts.json` and `FAMILY_WIRE_CONTRACTS` (snapshots). The agent sends it from OK-314.
- **Route audiences**: +`POST /v1/device/lifecycle-ack` (family, device; business → `not_family`), reviewed. Two-family tests: wrong family with the right name → 404, nothing changed; family B's rows untouched.
- **Web** (minimal, for the existing settings card): `removeChild(id, confirmName)` sends the typed name. The dialog is OK-144b.
- **Updated deliberately:** DELETE now 204 with `confirm_name` in `family.test.ts`, `family-rules-sync`, `removal-protection`, `rules-revision`, `isolation` (body), `batch1-exit` (body); audit action `family.child_removed` → `child.removed`; `engine.test.ts` (erasure_ledger is a no-RLS global); the usage-table lint lets the erasure branch name the tables (it only deletes).
- **Red → green.** `test/child-erasure.test.ts`: 6 failed / 3 passed / 5 skipped, then 14/14.

# OK-151 (Batch 2b, wave A)

Log scrubbing (app and Postgres) and the E1 metrics (NFR-23, NFR-4, FR-6; CCb-11, RC-9).

- **Postgres (AC1, AC2).** `db/log-settings.ts` `POSTGRES_LOG_SETTINGS`: `log_statement=none`, `log_parameter_max_length=0`, `log_parameter_max_length_on_error=0`, `log_error_verbosity=terse` (no DETAIL, which repeats a duplicate key's values). The Terraform parameter group sets the same (tested statically: no `terraform` binary here). The log test applies them to its database with `log_min_duration_statement=0`, runs the flow plus a duplicate-key error carrying a seeded domain, and greps the server log: placeholders and the ERROR line present, no seeded string, no `DETAIL: parameters`/`Key (`. It runs where the server log is readable (`PG_LOG_FILE`, default the Debian path); CI's service container skips it (deviation).
- **App (AC1, AC3).** Pino redacts `body`, `payload`, `query`, `req.body`, `req.query`, `request.body`, `res.body`, `err.body`; the request serializer drops the query string. One structured line `device call refused` per refused device call (`code`, `device_id`, request id; never the body, credential or signature). A full seeded flow (child name, family name, domain, title, note, app) logs none of them.
- **Metrics (AC4).** `lib/metrics.ts`: gauges, `declare`, `emfDocuments` (counter deltas, histogram values ≤ 100, gauges; labelled metrics also published without dimensions for totals), `flushEmf` every minute from `main.ts` and `worker.ts`. `lib/ops-metrics.ts` `E1_METRICS` (23): `rules_propagation_seconds`, `answer_to_device_seconds`, `devices_behind_24h{platform,agent_version}`, `request_to_notification_seconds`, `request_to_answer_seconds{channel}`, `device_requests_total{result}`, `requests_expired_unanswered_total`, `requests_expire_failures_total`, `requests_expire_duration_seconds`, `parent_push_enabled_share{platform}` (0 until web push), `ingest_days_total{result}`, `ingest_dropped_total{reason}`, `db_trigger_violations_total{reason}`, `email_refused_total{template}`, `consent_gate_refusals_total`, `retention_rows_deleted_total{table}`, `retention_last_success_timestamp`, `device_auth_refused_total{code}`, `clock_skew_seconds`, `app_db_clock_skew_seconds`, `signer_clock_skew_total{route}`, `alerts_written_total{kind}`, `tamper_alert_latency_seconds{case}`. System job `ops.gauges` (registered).
- **Alerts hook (lane 1).** `recordAlertWritten(kind, {latencySeconds, tamperCase})` defines and records the two alert metrics; OK-133's writer calls it. No dependency on the alerts module.
- **Terraform.** `modules/monitoring/app-metrics.tf`: one alarm per metric (`for_each` over a one-line-per-entry map: severity tag, runbook link, metric math for the stale-ask share, the rejected-day share and the 401 storm); variables `app_metrics_namespace`, `runbook_base_url`. Runbooks: `docs/runbooks/` (11 files). Not run through `terraform validate` (no binary in this environment).
- **Red → green.** `test/observability.test.ts`: 8/8 failed against stubs, then 8/8.

**Runs (private database `openkin_2bA2`).** API **75 files, 781 passed, 2 todo** (was 72 files, 747); contracts 236 passed, web 377 passed, `cargo test -p rd-agent-core --test contract_fixtures` 8 passed, clippy and fmt clean on `rd-agent-core`, typecheck clean (api, web, contracts).

**Deviations and follow-ups.**
- Jurisdiction is stored as the listed code (`CA-ON` → `CA`, `JP` → `ZZ`); keeping the requested code needs the FK and `jurisdiction_teen_age` to fall back to the country (a later migration).
- `child.created`/`child.removed` audit names per the ACs; `family.child_updated` is left for OK-158's `child.edited`.
- The Postgres log test is local-only; CI needs `PG_LOG_FILE` from a container with a mounted log.
- Found, not fixed: `device.link_approved` audit metadata holds `device_name` (e.g. "Maya laptop"), which outlives the child's erasure in the append-only audit log (1 year). For OK-148 / a privacy follow-up.
- For OK-148: `erasure_ledger` (35 days past the last backup), `child_tombstones` (90 days), and ended device rows (after 7 days) need retention.

# OK-128 (Batch 2b, wave A)

Rules: web rules and always-allowed apps (FR-25, FR-26, FR-77, NFR-15, NFR-16, NFR-21; board `Rules.dc.html` "Websites", "Apps"). Web lane, with the server and contract work the ACs need.

**Tests added (written first)**
- Contracts: `packages/contracts/test/web-rules.test.ts` (8): the four categories default to blocked; a minor-0 document reads as all blocked; a document can set one category alone; per-category sources; `FAMILY_RULES_V1_MINOR` is 1; ≤ 500 sites; "khan academy" refused.
- API: `apps/api/test/web-rules-api.test.ts` (9): categories saved and resolved; the signed `family-rules.v1` carries them at minor 1; 400 for a non-domain and for 501 sites (nothing saved); 422 `protected_resource` with the help-line words; always-allowed Khan Academy; 422 `rule_conflict`; `DELETE …/grants/:grantId` → 204 (revoked, revision bumped, audit without the target); 404 for a removed, another child's, another family's or a malformed grant id. The isolation tests (`isolation.test.ts`, `batch1-exit.test.ts`) gained the grant id; the route-audience snapshot gained the route.
- Rust: `family_rules::tests::reads_the_web_categories_of_minor_1_and_blocks_them_when_absent`.
- Web unit: `apps/web/src/lib/webRules.test.ts` (13) and `apps/web/src/components/family/web-rules.test.tsx` (11): link → domain, non-domain, paste of several, 500/501, help lines (and their pages and subdomains), app names ↔ ids, the blocked conflict, the row summaries in EN and FR, per-setting child override and Reset; the list editor's named list, per-item Remove, live region and `aria-describedby`; the rows, the categories with their source, "Maya differs", the grants list.
- E2E: `tests/e2e/specs/rules-web.spec.ts` (6 per project): categories, pasted link, non-domain, 501 sites, Remove and Reset (axe); the help line inline; keyboard only (focus ring, 44 px on phones); Khan Academy always allowed and the Roblox conflict; "Allowed after <child> asked" › Remove (204); French. `rules-protected.spec.ts` now reaches the server's 422 by answering the help-line list empty.

**Red → green.** Red: contracts 5 of 8 failed; API 4 of 9 (the rest already held by OK-112's validation); the web unit files failed on missing modules; e2e 7 of 7 failed on desktop (no "Edit websites"). Green: contracts 225/225 (all files); API 756 + 2 todo; web unit 401/401; Rust `rd-agent-core` all green; `rules-web` 18/18, with `rules`, `rules-protected` and `pwa` green on the three projects.

**Contract changes (OK-118 gate)**
- `family-rules.v1` **minor 1** (`FAMILY_RULES_V1_MINOR`): `rules.web` gains `block_malware`, `block_phishing`, `block_gambling` (optional on input, default `true`). Additive: the JSON Schema snapshots (`family-rules.v1`, `family-rules.put`, the resolver's input and output) were updated with `UPDATE_JSON_SCHEMA=1`, and the breaking-change check passes. The partial (stored) document may set each one alone.
- `WEB_CATEGORIES` (key and source: `resolver` or `openkin_list`) and `MAX_DOMAINS` are exported for the screen and, later, the facts (OK-129).
- Rust `WebRules` gains the three fields with `serde(default = true)`; the signed fixtures were regenerated with `UPDATE_FIXTURES=1` (`family-rules.v1.json`, `family-rules-ended.v1.json`).
- New route `DELETE /v1/family/children/:id/grants/:grantId` (204). No new wire shape.

**Decisions and deviations**
- **Categories vs ADR-0005:** CIRA's family tier decides adult, malware and phishing together, so turning one of those off alone can only take effect when the agent picks a resolver tier (Family / Protected / none). The setting is stored and signed per category as the AC asks; the agent's tier choice is agent-lane work (noted for OK-115b's follow-up). An older agent reads `block_adult` as all four, which only blocks more.
- `block_adult: false` on its own no longer turns gambling, malware and phishing off (they default to blocked). No family had saved it in production.
- No `requires` list was added to the payload: none exists yet, and these fields fail safe.
- The protected list is checked inline (from `GET /v1/family/protected-resources`) before anything is sent; the server still refuses with 422, and `rules-protected.spec` proves the screen shows that refusal.
- AC2's URL normalisation is the client's (`https://khanacademy.org/x` → `khanacademy.org` on add); the API keeps refusing a URL (400), as OK-112 decided.
- App names come from a short web catalogue (`KNOWN_APPS`, none of them a string seeded for Sam); an unknown app shows its id.
- AC5's second half ("Maya's day later shows Always allowed") needs the child's day screen (OK-131, slice 2b): not built here.
- Grant removal revokes the row (keeps the request's history) and bumps the revision with reason `rules`.
- The e2e specs that save rules hold one advisory lock (`tests/e2e/rules.ts`, `holdRules`); OK-114's writing tests in `rules.spec.ts` take it too, so the three projects never 409 each other. axe runs with the page scrolled to its end (`seriousViolationsAtEnd`): mid-page the sticky Save bar overlays a row's 44 px controls and axe counts them as obscured.
- Offline: every new control is inside the shell's disabled fieldset (OK-149); `pwa.spec` stays green.

# OK-127 (Batch 2b, wave A)

Rules: bedtime and school routines (FR-23, Q-16, NFR-15, NFR-16, NFR-21; board `Rules.dc.html` "Bedtime — Every day, 8:30 pm – 7:00 am", "School — Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed").

**Tests added (written first)**
- Contracts: `packages/contracts/test/routines.test.ts` (2): 20:30–07:00 accepted; an end equal to the start refused at `routines.0.end` with `ROUTINE_SAME_TIMES`.
- API: `apps/api/test/routines.test.ts` (8): `routineAt` at 20:29, 20:30, 06:59 and 07:00, a school day's edges, a night that starts on an unlisted day; `routineNow` on both DST days in `America/Toronto` (8 Mar 2026: on at 06:59 EDT, over at 07:00 EDT, ending 11:00Z; 1 Nov 2026: on through both 01:30s, over at 07:00 EST, ending 12:00Z, and that evening's night); 400 for an equal end (nothing saved); a child's own bedtime resolved.
- Web unit: `apps/web/src/lib/routines.test.ts` (9) and `apps/web/src/components/family/routines.test.tsx` (8): the rows in EN ("Every day, 8:30 pm – 7:00 am" under en-US and en-CA) and FR (the fr-CA formatter's "20 h 30"), the days ("Every day", "Mon – Fri", lists), the same-time problem, a child's routine that differs, Reset (back to the family's, or the field dropped), a child-only routine, the day toggles; the row and its editor (native `type="time"` inputs, the day group with `aria-pressed`, the calls line, the allowed-apps list, the inline error with `aria-describedby`, French).
- E2E: `tests/e2e/specs/rules-routines.spec.ts` (4 per project): the bedtime row; the same-time error, with Save sending nothing and focusing the field; a child's own bedtime (21:30, school nights) with "<child> differs", saved and reloaded, axe, Reset; keyboard only (Space on a day toggle, focus ring, 44 px on phones); the School row (the Lees add one, unsaved); French against the fr-CA formatter's output.

**Red → green.** Red: contracts 1 of 2; API 3 of 8 (`routineNow` missing, the equal end saved with 200); the web unit files failed on missing modules; e2e 4 of 4 failed on desktop. Green: contracts 227/227; web unit 418/418; `rules-routines` 12/12 with `quality-gate` and `pwa` (235 passed, 2 skipped); `rules`, `rules-web`, `rules-protected` green.

**Contract changes.** `routineSchema` gains a refinement (end ≠ start) and `ROUTINE_SAME_TIMES` is exported. A refinement isn't expressible in JSON Schema, so the snapshots are unchanged; the signed shape is unchanged (no Rust change). `family-rules.v1` already carried routines (OK-112/OK-113).

**Decisions and deviations**
- The Routines section became one row per routine (the board's rows), each with Edit; the old "Uses the family rule / Set for Maya" switch is gone for routines. On a child's tab, editing a routine makes the routines the child's; a routine differs when it isn't equal to the family's routine of the same id; Reset puts the family's back, and the field is dropped once nothing differs.
- An equal start and end used to mean a 24-hour routine (`end ≤ start` crossed midnight). It is now refused (API 400, inline on the screen, never sent).
- English times are written as the board does ("8:30 pm"): the locale's day period, lower case without dots (en-CA's "p.m." too). French uses the fr-CA formatter as is.
- Day toggles are named by their content (a visually hidden full day name, the short name shown `aria-hidden`), not by `aria-label`: axe's label-in-name check failed in French ("lun." is not part of "lundi"). The unit test was adjusted to that.
- A routine that can't be saved stays open, so its error is in view; Save focuses the field instead of sending.
- `routineNow(routines, at, tz)` is exported from the family service for the tests; Today keeps its own (identical) path.

# OK-145 (Batch 2b, wave A)

The Connect devices screen (FR-17, FR-18, FR-1, NFR-15, NFR-16, NFR-21, NFR-22; board `ConnectDevices.dc.html`).

**Tests added (written first)**
- API: `apps/api/test/connect-devices.test.ts` (5):
  - `GET /v1/family` `platforms` holds the R1 values: computer available, Android and iPhone coming soon, Chromebook coming later;
  - turning the `config_flags` Android flag on changes the answer with no deploy, and back;
  - `rd_app` can read `config_flags` but can't update or insert into it;
  - `GET /v1/family/devices` gives `last_seen_at` and `online`, where online means a heartbeat within 10 min on the API clock;
  - a device that has never sent a heartbeat is not online and has a null last seen.
  - The exact-shape assertion in `family-devices.test.ts` (OK-164) gained the two fields.
- Web unit: `apps/web/src/lib/connectDevices.test.ts` (9) and `apps/web/src/components/family/connect-devices.test.tsx` (6):
  - the devices line "MacBook online · Windows laptop last seen 2 h ago", the time-ago wording, and FR;
  - the four option names with their status, and a flag turned on;
  - an Android device counts for Android, not for the computer;
  - the 5 s poll;
  - the computer is a link and the others are buttons; each is named from its content (no `aria-label`), with its detail as the description;
  - the lines, and the setup footer.
- E2E: `tests/e2e/specs/connect-devices.spec.ts` (8 per project). It replaces the Batch 2 `test.fixme` (removed from `batch2.fixme.spec.ts`):
  - the four options and the lines, with axe and 44 px on phones;
  - keyboard only into the iPhone's coming-soon sheet with the PRD E3 Screen Time copy; Escape returns focus;
  - a flag turned on (answered by `page.route`);
  - "MacBook online · Windows laptop last seen 2 h ago" (mocked list), and Sam's real seeded laptop, with the teen sweep;
  - the computer's steps; a refetch on focus shows "Connected", then a poll follows within 5 s;
  - setup: "Step 2 of 3" → "I’ll do this later" → Rules "Step 3 of 3", and Today's no-devices state;
  - French.

**Red → green**
- Red: API 5 of 5 failed; the web unit files failed on missing modules; e2e 8 of 8 failed on desktop.
- Green:
  - API 769 passed, 2 todo (full suite);
  - web unit 433/433;
  - contracts 227/227;
  - full `pnpm e2e`: **448 passed, 0 failed, 23 skipped**. By project: desktop-chromium 150 passed and 7 skipped; iPhone 14 149 and 8; Pixel 7 149 and 8;
  - `pnpm e2e:slice1`: 1/1 passed;
  - workspace typecheck, lint, the web build (`next build`) and the API build are green.

**Server, migration and contracts**
- Migration **086_config_flags.sql**: the global `config_flags` table, as in architecture §4.3 (`(key, jurisdiction, platform)` primary key, `value jsonb`, `changed_by`, `approved_by`).
  - `rd_app` and `rd_system` can SELECT it; only `rd_platform` can write it.
  - It is already on `GLOBAL_TABLES`.
  - It is seeded with the four `platform_availability` rows for `ZZ`.
  - It uses `CREATE TABLE IF NOT EXISTS` in case another lane creates the same table.
- `FamilyHeaderDTO.platforms` is new. `CONNECT_PLATFORMS`, `PLATFORM_STATES` and `PlatformAvailability` are exported. When a row is missing or unknown, the server's defaults are R1's values.
- `FamilyDeviceDTO` gains `last_seen_at` and `online` (additive).
- Neither DTO is in `FAMILY_WIRE_CONTRACTS` and no device reads them, so the JSON Schema snapshots, the fixtures and the Rust code are unchanged.

**Decisions and deviations**
- The page is one per child: `/family/connect?child=<id>`, and without the parameter the first child. Today's no-devices link now names the child, and `today.spec` follows.
- `&setup=1` gives the step header, the "Add a child" back link, and Continue / "I’ll do this later". Both lead to `/family/rules?child=<id>&setup=1`, which reads "Step 3 of 3". OK-141 should link into this page with `setup=1`.
- **Copy:** the notice line says "and they can always open it", not "she": Openkin stores no gender. The French line needs no pronoun.
- "Connected" means the child has an active device of that kind. A device row exists only after enrolment, which follows approval within seconds. While visible, the page refetches on focus and every 5 s, and only when online.
- Phone options that become available link to a short "from Google Play" step. Unavailable options open an HIG sheet with their coming-soon copy (the iPhone's is the PRD E3 copy).
- Each option is named from its content. The comma is a zero-size inline span, because an absolutely positioned visually-hidden span made Chrome put a space before the comma. The status is shown visibly.
- Consent states on this page are OK-146 (not built). Removal protection's row stays at the bottom (OK-164).


# OK-134 (Batch 2b, wave B)

In-app notifications (the bell), shaped at read (FR-37, FR-39, FR-5, NFR-21; ADR-0006, ADR-0009; architecture §5.6), with code counsel Batch 2 CCb-4 and CCb-15. Web lane, wave B, branch from `sdlc/parent-web` at `9e3ea1b`. Private test database `openkin_test_2bbw`; e2e `openkin_e2e_2bbw` (API 4491, web 3491).

**Tests added (written first)**
- API `apps/api/test/bell.test.ts` (10):
  - AC1: Maya's request adds one to Ana's and Marc's count; the item is `shaped` `{tier:'detail', message_key:'notify.request.more_time', vars:{child_name:'Maya', minutes:15}}` and links to `/family/requests?request=<id>`; the note is nowhere.
  - AC1: Sam's unblock request (a teen) has `vars` `{child_name}` only: no site, no note in the response.
  - AC1: a limit alert adds one for each parent; Maya's names the app and minutes, Sam's the category only; it links to `/family/requests?alert=<id>`.
  - Tier now: Zoe's detail alert reads in category form after her teen switch (the stored row unchanged).
  - AC2: every row's `title`/`body` are `notify.family.*` keys; no child name, app, site or note in any column.
  - AC3/CCb-4: Ana answers; both parents' `new_request` items are read, Marc gets the outcome ("+15 min"), Ana doesn't; marking an item read takes one off the count.
  - CCb-15: a limit alert is in-app only; an extension-off alert is queued as `needs_attention` no sooner than 10 minutes later; a row read before then is not emailed.
  - Erasure: a removed child's alert notices are deleted with the child.
- Web unit: `apps/web/src/lib/bell.test.ts` (8): the words of every request and alert kind in EN and FR, the teen forms ("Sam asked to unblock a site", "Sam reached a Games limit"), a protected app left out, and the fallback to the server's text. `apps/web/src/components/shell/bell.test.tsx` (2): an item reads the shaped title, links to the request, has a `time` and "unread" in words.
- E2E `tests/e2e/specs/bell.spec.ts` (3 per project): the count ("Notifications, 2 unread"), the shaped words for Maya's request and Sam's limit, the teen DOM sweep, axe, the request opened from the item and the count going down; keyboard only (Tab to the bell, Enter, Tab to an item, Enter opens the alert); French. The rows are inserted as `notify()` writes them (keys and a reference), and each test holds the requests write lock (Ana's bell is shared by the projects).

**Red → green.** Red: API 9 of 10 failed (the read-path test passed); the web unit files failed on missing exports; e2e 3 of 3 failed on desktop (the web build needed the two unit files moved aside for that run). Green: API 81 files, 844 passed, 2 todo; web unit 36 files, 443 passed; `bell.spec` 9/9 on the three projects.

**Decisions**
- **Read path.** `listNotifications` (engine/notify) rebuilds each family row that references a `time_request` or a `family_alert` through `modules/engine/family-bell.ts` → `visibility.shapeNotification(row, tierAt(child, now), shield)` (unchanged). `now` is the API clock (`dbNow`), passed by the route. The item keeps the generic `title`/`body` (rendered from the catalogue as before) and gains `shaped` and a specific `link`. A reference that no longer resolves stays unshaped.
- **Contract.** `NotificationDTO.shaped?: NotificationShapedDTO` (additive; a TypeScript interface, not a wire contract with a JSON schema, so no snapshot changes).
- **`message_key`** names the event (`notify.request.<kind>`, `notify.alert.<kind>`, `notify.alert.limit_reached.<rule_kind>`, `notify.alert.request_outcome.<decision>`); the web words it (`bellText`, `bell.*` catalogue keys). An unknown key falls back to the server's text.
- **A request's site never reaches the bell**, for any tier (CCb-15); minutes only for the detail tier (shapeNotification). The Requests screen shows the request as asked.
- **Alerts notify.** `alertsWriter.write` (and a reopened alert in `once24h`) calls `bellForAlert`: every active parent except the answering one (`data.by`), template `needs_attention`, reference `family_alert`. Email (CCb-15): only the FR-38 tamper kinds (`device_silent`, `extension_off`), queued with `run_at = at + 10 min`; the family email send now skips a row already read. Other alerts are `inAppOnly`.
- **Resolution (CCb-4).** An answer, and an expiry, mark the request's `new_request` notices read for every parent (`resolveRequestNotices`); the outcome alert is the other parents' new notice.
- **Erasure.** `eraseChild` deletes the notices that reference the child's alerts too.

**Updated deliberately.** `request-answers.test.ts` "writes no email and no notification about the child": an answer now writes the other parent's outcome notice (keys and a reference); the test checks that and that no job is queued.

**Deviations and follow-ups**
- No Web Push exists yet, so the push collapse key (CCb-15) has nothing to apply to; when push lands, the request id is the collapse key.
- Request emails are not delayed (OK-107/OK-122 behaviour kept); only alert emails are coalesced. A read row is no longer emailed for any family template.
- The bell items in-app read "Maya asked for 15 more minutes"; the device and site names stay out of the bell for every tier.

# OK-141 (Batch 2b, wave B)

The Add a child screen (FR-13, FR-4, NFR-15, NFR-16, NFR-22; board `AddChild.dc.html`), on the OK-140 API. Web lane, wave B.

**Tests added (written first)**
- Web unit `apps/web/src/lib/addChild.test.ts` (11): the places as ISO codes and their teen ages (Québec 14, the rest 13); AC1 (Maya, May 2014, Québec: both hints), AC2 (Ontario: 13), AC3 (Sam, 2011: "Sam is 15, so Sam has teen settings: you see time by category only."), AC4 (18 or older refused; the month they turn 18 still to come is not), a birth month still to come, no name yet ("Your child"), French; the language from the parent's (`fr-FR` → `fr-CA`); the body (jurisdiction and language, no region, no birth day).
- Web unit `apps/web/src/components/family/add-child.test.tsx` (7): "Step 1 of 3" is the form's description; the board's intro line; six colour radios named by their colour in a fieldset "Colour"; the hints in a polite live region; the language offers English and Français with the parent's selected; Continue is the submit button; at five children "You can add up to 5 children." and Continue disabled.
- E2E `tests/e2e/specs/add-child.spec.ts` (7 per project; the page clock fixed on 3 Nov 2026): the hints for Maya in Québec, then Ontario without a reload, then Sam already a teen, the swatches as radios, axe; 18 or older (the error linked to Year, Continue disabled); a sixth child (mocked list of five: the message, Continue disabled, no POST); an empty name (focus, `aria-invalid`, the linked error); the language; Continue saves (a real 201 for the Lees, `jurisdiction: CA-QC`, `language: en-CA`, `color: teal`) and lands on `/family/connect?child=<id>&setup=1` "Connect Noa’s devices", "Step 2 of 3", then the child is removed again (`DELETE` with `confirm_name`), all under the rules lock (the rules specs list the Lees' children under it); French.

**Red → green.** Red: the unit files failed on missing modules; e2e 7 of 7 failed on desktop. Green: web unit 38 files, 461 passed; `add-child`, `connect-devices`, `today` 77/77 on the three projects; `quality-gate` green.

**Decisions**
- New `AddChildForm` (components/family) and `lib/addChild.ts`; the page `/family/children/new` now renders it (the old `ChildForm` stays for the child's Settings tab). Inset grouped cells as on the board: the name; Birth month, Year and "Where <Name> lives"; Language; the colour swatches; the age hint; Continue (filled, full width).
- **Places** are ISO codes (OK-140): Québec `CA-QC`, Ontario `CA-ON`, elsewhere in Canada `CA`, `US`, `GB`, `FR`, elsewhere in Europe `EU`, somewhere else `ZZ`. The teen age shown mirrors `jurisdiction_rules` (036): 14 in Québec, 13 elsewhere; the server decides (and stores `CA-ON` as `CA`, OK-140). The default place is where the family's other children live, else `CA`.
- **Copy without a pronoun.** AC1's "she gets teen settings … she can suggest" reads "Maya gets teen settings: you see less detail, and they can suggest rule changes" (Openkin stores no gender, as OK-145 decided). French: "Maya aura les réglages ado : moins de détails pour vous, et la possibilité de proposer des changements de règles" (the catalogue test needs the same placeholders in both languages; the unit test's French line was adjusted to it in the green commit).
- **Errors linked to fields** (AC8): the name's error (`aria-invalid`, `aria-describedby`, focus on Continue); the under-18 or future-month error on Year (`role="alert"`). Five children (from the list) or a 409 `family_full` show "You can add up to 5 children." and disable Continue; 422 `adult` shows the under-18 line; anything else "That didn’t work. Nothing was saved."
- `rd.family.addChild` accepts the new body (`NewChildBody`: `jurisdiction`, `language`); no API or contract change.
- axe on the phones runs with the page scrolled to the top: scrolled half way, the sticky top bar overlays a field's 44 px row (as OK-128's Save bar).

**Deviations.** The time zone is not asked for: the API defaults it to the family's (OK-140). The board's Plum swatch is the product's Violet (`CHILD_COLORS`).

# OK-135 (Batch 2b, wave B)

Requests and alerts: unblock requests and the alerts list (FR-36, FR-37, FR-35, NFR-15, NFR-16, NFR-22; board `Requests.dc.html`). Web lane, wave B; reads OK-133's `GET /v1/family/alerts`; no API change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/alerts.test.ts` (12): the title and body of each kind ("Leo’s tablet stopped checking in" / "It may be off or out of battery. Back online at 2:05 pm."; "Maya reached the Minecraft limit (1 h 30)"; "Sam reached a Games limit"; the extension with and without the browser; the outcomes "Ana gave Maya +15 min", "Ana allowed Leo’s request" / "It is on the always-allowed list now."); every kind in both languages; French; the time as the board writes it ("4:58 pm", "16 h 58"); the day groups ("Earlier today", "Yesterday", the date); an outcome whose request is listed is not repeated; AC8's "Marc already allowed it." / "Marc said not now." / French, and more time keeping "Marc already answered: +30 min".
- Web unit `apps/web/src/components/family/alerts.test.tsx` (4): a region "Alerts" with "Earlier today"; list items with title, body, a `time` and a dot that is an image named by the child; `aria-current` on the alert the bell opened; "Show earlier" only when there is a next page; nothing at all renders nothing.
- E2E `tests/e2e/specs/requests-alerts.spec.ts` (8 per project): Leo's unblock card with Allow and Not now, Allow → "You allowed it. It is on the always-allowed list now." (AC1); Allow fails (AC8); Marc answered first, approve and not now (AC8: the words, no buttons); real alerts written as the module stores them (Maya's MacBook silent and back, Maya's detail limit, Sam's category limit): "Earlier today", newest first, each item with a `time` and a named dot, `?alert=` marked current, the DOM tier sweep of the list, axe (AC3, AC7); 23 alerts over two pages with the `before=` cursor (AC4, mocked); "Nothing needs you right now." (AC5, mocked); French. The tests that write alerts hold the requests write lock.

**Red → green.** Red: the unit files failed on missing modules; e2e 6 of 8 failed on desktop (Allow and its failure already passed from OK-124). Green: web unit 40 files, 476 passed; `requests-alerts` 24/24 on the three projects; `requests`, `bell`, `today`, `quality-gate` green alongside.

**Decisions**
- `AlertsList` (components/family) under the waiting cards, above OK-124's "Earlier" request history: a region "Alerts", grouped by day ("Earlier today", "Yesterday", then the date), newest first, 20 a page with "Show earlier" (`rd.family.alerts({before})`). Each row: the child's colour dot as `role="img"` named by the child (its text equivalent), the title and body from `lib/alerts.ts`, and a `time` ("4:58 pm" in English, as the board; the locale's own clock in French).
- An outcome alert whose request is in the requests list is shown by that request's history row, not twice (the board's "Leo asked to unblock scratch.mit.edu — You allowed it…" row is that history row; OK-124's wording is kept).
- The words come from the read-time shape (OK-133): a teen's alert has no app, minutes, browser or domain to show; device names come from the device row. App ids are named from the web catalogue (`KNOWN_APPS`), else the id.
- AC5: "Nothing needs you right now." replaces "Nothing is waiting for you." when there is no request, no history and no alert.
- AC8: `outcomeOfError(e, kind)` gives an unblock refused with 409 the decision, so the card reads "Marc already allowed it." or "Marc said not now."; more time keeps "Marc already answered: +30 min".
- The bell's `?alert=<id>` (OK-134) marks that row `aria-current` and scrolls it into view; on that row the secondary text takes the primary colour (contrast on the tinted background).

**Deviations, and work for later stories**
- CCb-15's 5-second Undo, the "+60 (until midnight: 10 min)" label and the 10-minute cool-down after Not now need API support (an undo of an answer, `ask_cooldown`): not built here.
- CCb-17 (consider), "It’s a new day for Maya", is not built.
- The board's "Maya arrived at School" (Places, R2) and "Bedtime ended for both" have no alert kind in R1; not shown.
- The unit test's `time` regex in `alerts.test.tsx` was loosened in the green commit to allow the element's class attribute.

# OK-146 (Batch 2b, wave B)

Connect devices: consent states (FR-79, NFR-17; ADR-0004; board `ConnectDevices.dc.html`, the state above the options). Web lane, wave B; reads `GET /v1/family` `consent` (OK-108); no API change.

**Tests added (written first)**
- Web unit `apps/web/src/components/family/consent.test.tsx` (8): the words per status (none: "Confirm you’re Maya’s parent." with the two methods as "Available in the beta" placeholders; pending: "We’re checking your consent form." / "This usually takes 1 business day."; rejected and revoked: "We couldn’t confirm you’re Maya’s parent." / "No device can connect until we do." with the methods again; verified: none); an unknown method and the development `seeded` method are never offered; French; the block is a region named by its heading; while blocked, every option is a disabled button whose name ends with why.
- E2E `tests/e2e/specs/connect-consent.spec.ts` (6 per project; consent answered by `page.route` on `GET /v1/family`): none (the region, its methods, the four options disabled with the reason in their names, no link, axe); pending; rejected; revoked; verified (the seed: no block, the computer a link); French.

**Red → green.** Red: the unit file failed on missing exports; e2e 5 of 6 failed on desktop (verified already passed). Green: web unit 41 files, 484 passed; `connect-consent`, `connect-devices`, `connect` 60/60 on the three projects.

**Decisions**
- `consentBlock(t, consent, childName)` (lib/connectDevices) and `ConsentBlock` (components/family/ConnectDevices): a section named by its `h2`, the line under it and the methods list. Methods are offered in the order `stripe_card`, `signed_form`; their E3 flows don't exist, so each reads "Available in the beta" and is not a link.
- `DeviceOptions` takes `blocked` (the reason): every option becomes a disabled button (no link to the computer's steps; `&show=` steps are not rendered), and its name ends with ", you can connect it once you confirm you’re Maya’s parent" (zero-size text inside one inline span with the status, so Chrome reads no space before the comma). Disabled options are dimmed.
- Until `GET /v1/family` answers, no block shows and the options behave as in OK-145 (verified is the common case).

**Shared test file touched.** `connect-devices.spec.ts` (OK-145): the refetch test's route handler now ignores a poll still in flight when the test ends ("Response has been disposed" at teardown, seen once in a run).

# OK-129 (Batch 2b, wave B)

Rules summary facts and the child transparency DTO (FR-2, FR-7, FR-30, FR-82, FR-77; architecture §3.3 `facts`, §5.2, §5.5 `RuleFactsDTO`, §16.1). Server lane, branch from `sdlc/parent-web` at `9e3ea1b`. Private test database `openkin_test_2bbs`.

**Tests added (written first)**
- Shared fixture `agent/crates/rd-agent-core/tests/fixtures/transparency.v1.json` (registered in `contracts.json`, Rust `transparency.v1`): 2 valid documents (an under-13 child in French on a protected computer; a teen on an admin account) and 7 invalid ones (a coverage naming the wrong source, an unknown rule group, an unknown protection line, an activity list in the document, no facts, a browser with no extension, an activity no parent ever sees).
- `packages/contracts/test/transparency.test.ts` (6): the eight groups in order (AC1), `WEB_COVERAGE` and the two browsers, refusals, what each tier's parent sees (AC7), the fixture cases.
- `apps/api/test/transparency.test.ts` (14):
  - AC1: the child's rules carry `facts` with the eight groups, `apps_always` (Khan Academy) and the web coverage.
  - AC2: the child rules summary, the parents' preview and `GET /v1/device/transparency` have deep-equal facts; Ana's lines are English and parent-register ("Help lines and health sites are always open and private.", "com.mojang.minecraft: 1 h 30 a day"), Maya's French and child-register.
  - AC3: Chrome and Edge on every computer → "Adult sites blocked in Chrome and Edge", never the unqualified line; Chrome only → "… in Chrome"; no extension → "Adult sites aren’t blocked yet: no browser has the Openkin extension on."
  - AC4: an admin account → "Some rules can be turned off on this computer" on both sides and the admin line on the child's; standard + on + confirmed → "Only a parent …" (EN, FR); a standard computer reporting `unsupported`, `off` or nothing → "Your parent is told …", never "Only a parent"; the parent's switch off → told; iOS → Family Sharing; Android → "Only a parent can remove Openkin."; the parents' preview shows the same lines.
  - AC5: the help-lines line on both sides; AC6: "What Ana and Marc Moreno can see" / "Ce qu’Ana et Marc Moreno peuvent voir"; AC7: teen `time_by_category` only, under-13 `time_by_app` and `sites`, and `youtube_titles` only with the child's flag.
  - Isolation: another family's child 404 either way; a parent session on the device route 401.
- Red: contracts 10 failed (no exports, the fixture unregistered on the zod side); API 14 of 14 failed; Rust `every_wire_shape_fixture_has_a_rust_type` failed.

**What was built**
- `packages/contracts/src/transparency.ts` (new): `RULE_FACT_GROUPS`, `WEB_COVERAGE`, `WEB_COVERAGE_BROWSERS`, `ruleFactGroup`/`ruleFactsDTO` (strict, discriminated on `group`), `PARENT_SEES`, `CHILD_PARENT_SEES`, `NEVER_SEEN`, `deviceProtectionFact`, `childTransparencyV1`. `ChildTransparencyDTO` is now that type (it replaces the strings-only interface in `family.ts`; `teen`, `can_see`, `never_sees` and `rules` keep their meaning, so the web's preview card is unchanged). `FamilyRulesDTO` gains optional `facts` and `summary` (child documents only).
- JSON-schema snapshot `transparency.v1` in `FAMILY_WIRE_CONTRACTS`; Rust `TransparencyT` in `contract_fixtures.rs` (strict, tagged groups, single-variant source enums so a wrong coverage fails, `Validate` for `always_open`, lines, title); it reuses the agent's `FamilyRules`.
- `apps/api/src/modules/facts` (new, the architecture's `facts` module):
  - `ruleFactsOf(rules, devices)`: the eight groups; school holds every non-bedtime routine (homework, custom) with its allowed apps; `browsers` is the extension browsers that are `installed_enabled` on **every** active computer of the child (none without a computer); `admin_account` when any active computer reports `account_type = 'admin'`.
  - `renderFacts(facts, l, 'parent' | 'child')`: one line per rule; the asking and help-lines lines differ by register; never an unqualified web line.
  - `protectionFacts`: per active device, `effectiveProtection(signed, reported)` (signed is `off` while consent is revoked or rejected) then the existing `childProtectionLine`, with the lines in the reader's language.
  - `transparencyOf`: adults by name ("Ana and Marc Moreno" when they share a last name), the title (French elision "Ce qu’…"), `parent_sees` / `never_seen` by tier (YouTube titles only with the child's stored flag, requests only when asking is on), `can_see` / `never_sees` rendered from them, the facts, the child-register summary, the device lines and the rules.
- `family/service.ts`: `transparency()` (the parents' preview, the parent's language) and the new `deviceTransparency()` (the credential's child, the child's language) call one builder; `rulesDTO` adds `facts` + `summary` (parent register) for a child's document (GET and PUT).
- Route `GET /v1/device/transparency` (device, `vpc: true`, the `request_reads` budget like `/v1/device/views`). Route-audience snapshot: family `allowed`, business `not_family` (reviewed).
- Server catalogue (EN, FR): `facts.*`, `child.protection.*` (the EN text equals `CHILD_PROTECTION_LINES_EN`), `family.see.sites`, `family.see.videos`.

**Deviations and notes**
- **Android.** The story's AC4 lists an Android device under "Your parent is told"; PRD v1.4.3 (FR-7, Q-19 closed) gives Android on "Only a parent can remove Openkin." The code follows the PRD (as `childProtectionLine` already did).
- **Rendering.** The server renders the lines in the reader's language (as `can_see` already was), and also returns the facts; the web may render the facts itself later. App ids are shown as ids (no server-side app-name catalogue).
- **The signed payload's `facts`** still carry the budget only; the device reads the full facts from `GET /v1/device/transparency`. Moving them into the signed document is left for OK-206 (a signed-shape change).
- **AC8** (definition list with group headings) is the web's (Rules summary and child home screens); no web screen was changed here.
- The rule facts include the parent's app ids and domains for a teen too: they are rules the parent set (the teen sees all rules, FR-4), not activity.

# OK-130 (Batch 2b, wave B)

A child's day API (FR-32, FR-5, FR-47; architecture §5.2). Same branch and database as OK-129.

**Tests added (written first)**
- `packages/contracts/test/child-day.test.ts` (3): the detail variant (apps with `rule_note`), the category variant (refuses `apps`, an `app` or `minutes` inside a teen's rule), the query (a calendar date or nothing; strict) and `CHILD_DAY_PAST_DAYS = 30`.
- `apps/api/test/child-day.test.ts` (7), usage uploaded through `POST /v1/device/usage`:
  - AC1, AC2: Maya's day is `{tier:'detail', screen_time:155, budget:{weekday:'mon', minutes:120, bonus_minutes:0}, apps, devices}`, apps most used first: Minecraft `{kind:'limit', minutes:90}` 70 min, Chrome no note 45 min, Khan Academy `{kind:'always_allowed'}` 40 min; the devices line. An earlier date reads that day with that weekday's budget (Sunday 240).
  - AC3: Sam's day has categories and `rules: {limits:[{rule_kind:'app_limit', category:'communication'}], blocked_count:1, always_allowed_count:1}`, no `apps` key, and no `discord`, `roblox`, `khan`, `minecraft` or limit minutes anywhere in the JSON.
  - AC4: another family's child and a non-uuid are 404.
  - AC6: `2026-13-01`, `yesterday`, tomorrow (local), 31 days ago and an unknown query key are 400 `validation_failed`; 30 days ago is 200; at 22:30 in Toronto (03:30Z) no date is 2 Nov and 3 Nov is 400.
  - AC5: two reads write one `day` row for the parent; a refused read writes none.
- Red: contracts 3 failed (no exports); API 6 of 7 failed (no route).

**What was built**
- `packages/contracts/src/child-activity.ts` (new): `childDeviceLine`, `dayBudget`, `categoryMinutes`, `appRuleNote`, `childDayDetailDTO`, `teenDayRules`, `childDayCategoryDTO`, `childDayDTO`, `childDayQuery`, `CHILD_DAY_PAST_DAYS`. The old `ChildDay*DTO` interfaces in `visibility.ts` are replaced by these (same names); the OK-105a type-level test still holds (`limits`, `blocked_count`, `always_allowed_count`, `rule_kind`, `category` only). JSON-schema snapshots `child-day.v1` and `child-day.query`.
- `visibility.shapeDay(q, child, date, now, ctx)`: `ctx` is the child's resolved rules, that day's bonus, the devices line and the platform (`DayContext`; defaults when absent). The budget is the date's weekday. Detail: the day's apps (folded per computer, protected apps left out) with the rule note (blocked > always allowed > limit). Category: the app limits mapped through `category_map` (the device's platform, then `any`, else `other`), unique and sorted, and two counts; no app table is read for a teen.
- `family/service.childDay` and `GET /v1/family/children/:id/day?date=`: 404 for another family's child (`childForTier` in scope), 400 for a bad, future or > 30-day-old date (the child's timezone), then `recordView(…, 'day')` in the same transaction. Route-audience snapshot: `allowed` / `not_family` (reviewed); `isolation.test.ts` covers the route from the table.

**Shared tests changed deliberately**
- `visibility.test.ts`: the teen day asserts `screen_time` (the blocked count is the activity's); Maya's sites, titles and blocked targets are asserted on the activity builder.
- `db-guard.test.ts` (OK-105b AC4): the protected-domain read check uses the activity builder (a day no longer lists sites).
- `one-device-one-child.test.ts`: `total_minutes` → `screen_time`.
- The OK-129 snapshot `transparency.v1` was regenerated (the fact `blocked_attempts` renamed `blocked_targets`, so the usage-table lint, which matches the table's name, passes); unreleased, so not a breaking change for any client.

**Deviations**
- The day DTO also carries `categories` for the detail tier (§5.9 allows it); no blocked attempts on the day (they are the activity's, OK-136).
- No device route reads the day yet (OK-139); the contract has a JSON-schema snapshot but no shared fixture or Rust type until then.
- App names come from the usage rows (`app_name`); the rule note is structured, and OK-131 renders "Limit 1 h 30 a day".

# OK-136 (Batch 2b, wave B)

Activity API: detail and category variants (FR-43, FR-44, FR-46, FR-47, FR-5; ADR-0006, ADR-0007; architecture §5.2). Same branch and database.

**Tests added (written first)**
- `packages/contracts/test/child-activity.test.ts` (4): the detail variant (sites with `blocked` and `attempts`, apps, optional videos, devices, `ACTIVITY_FOOTER_FACTS`); the category variant refuses `sites`, `apps`, `videos`, `blocked` and an `app` inside a category; the range (`today` by default, or `7d`).
- `apps/api/test/child-activity.test.ts` (8), usage through `POST /v1/device/usage`:
  - AC1: Maya today: `total:155`; sites youtube.com 30, khanacademy.org 25, then roblox.com `{minutes:null, visits:0, blocked:true, attempts:2}` (a blocked-only site takes its category from `category_map`); apps Minecraft 70, Chrome 45, Khan Academy 40; the title (flag on); the MacBook; `footer_facts: ['messages_never_shown']`. With the child's flag off there is no `videos` key; an iPhone adds `ios_totals_only`.
  - AC2: Sam today deep-equals `{tier:'category', badge:{age:15}, teen_age:13, total:95, budget:{minutes:120, bonus_minutes:0}, categories:[games 60 (63 percent), communication 35 (37 percent)], blocked_count:2, footer_facts}`; no `sites`, `apps`, `videos`, `blocked` or `target` key, no `discord`.
  - AC3: `7d` is 27 Oct – 2 Nov (26 Oct's 500 minutes left out): Maya 215, Minecraft 130, youtube.com 50 min / 5 visits; Sam 125, budget 1140 (the seven weekdays' budgets), games 72, communication 28 percent.
  - AC4: kidshelpphone.ca, uploaded (ingestion drops it) and stored with the trigger off (the read drops it): 0 occurrences, today and 7d.
  - AC5: one `activity` view row; AC6: `range=week`, `range=` and an unknown key are 400 `validation_failed`, another family's child 404, and nothing is logged.
- Red: contracts 3 failed; API 6 of 8 failed (no route; the two that passed check only absence).

**What was built**
- `child-activity.ts`: `ACTIVITY_RANGES`, `ACTIVITY_FOOTER_FACTS`, `activitySite`, `activityDetailDTO`, `activityCategoryDTO`, `activityDTO`, `activityQuery`; the old `Activity*DTO` interfaces in `visibility.ts` are replaced (same names; `FamilyExportDTO` follows). JSON-schema snapshots `activity.v1`, `activity.query`.
- `visibility.shapeActivity(q, child, range, now, ctx)` (`ctx`: the child's rules and devices line; still four required parameters, no reader input):
  - detail: the sites and blocked site targets merged per domain, sorted by minutes (null as 0), tries, domain; apps by minutes; videos only when `child_profiles.youtube_titles` is on; protected entries dropped (the existing shield); devices; footer facts from the devices' platforms;
  - category: age from birth month and year, `jurisdiction_teen_age`, the range's budget (the sum of each date's weekday budget, null if a day has none) and bonuses, categories with their share of the categories' total (rounded), the blocked count.
- `family/service.childActivity` and `GET /v1/family/children/:id/activity?range=` (404 another family, 400 bad range, then `recordView(…, 'activity')`). Route-audience snapshot `allowed` / `not_family`.

**Shared tests changed deliberately**
- `visibility.test.ts`: the teen builders' table list adds `child_profiles` and `daily_bonuses` (no usage content); `total_minutes` → `total`; Maya's activity asserts the merged site (`blocked`, `attempts`) and sets her titles flag.
- `db-guard.test.ts`: the blocked target is read from `sites[].blocked`.

**Deviations and findings**
- `footer_facts` are on both variants (FR-46: every activity view ends with "Messages and posts are never shown."); `total` is on both.
- **Finding (not changed):** ingestion keeps titles when the *jurisdiction's* flag is on (`usage/index.ts`, `jurisdictionRules(...).youtube_titles`), while OK-140 stores the flag on the child at creation and the activity read uses the child's flag. A child created before a jurisdiction turned titles on has titles stored but not shown; the ingestion check should read the child's flag (follow-up).
- Blocked apps (`kind = 'app'`) are not listed per app on the activity (the AC lists apps by time only); they stay counted for the teen.

# OK-142a (Batch 2b, wave B)

Downgrade protection: the pending change and the tier hold (FR-4, NFR-9, E14, ADR-0006; architecture §4.3 `pending_profile_changes`, §5.2). Same branch and database.

**Tests added (written first)**
- `packages/contracts/test/downgrade.test.ts` (2): `PENDING_CHANGE_FIELDS` (birth year, birth month, jurisdiction), `DOWNGRADE_PENDING_KEY`; `rulesNotice` (`{kind:'downgrade_cancelled', change_id}`, strict) and `family-rules.v1` accepting the CI-signed fixture with and without it.
- `apps/api/test/downgrade.test.ts` (8):
  - AC1: Sam (15) `{birth_year: 2014}` → 202 `{pending_change:{id, fields:['birth_year'], effective_at:null}}`; the stored profile and `GET` unchanged (2011, teen); one row `{changes:{birth_year:2014}, requested_by: Ana}`; audit `profile.downgrade_requested` `{fields, change_id}` with no value; no `child.edited`. Zoe (13, CA) moved to CA-QC (teen at 14) → 202 `['jurisdiction']`. `{birth_year, color}` → 202 with the colour applied (`child.edited {fields:['color']}`) and the year held; the new change replaces the open one.
  - AC2: `childForTier(Sam).pending_downgrade = {effective_at: null}`, `tierAt` is category now and in 30 days; an upload with apps and sites stores 0 rows in `usage_app_days`, `activity_sites`, `video_views`.
  - AC4: `message_key: 'family.downgrade.pending'` and the sentence in English; in French with the parent's locale.
  - AC3: `DELETE …/pending-change` → 204; `cancelled_at` set; audit `profile.downgrade_cancelled {change_id}`; the revision moved; the next signed rules carry `notice:{kind:'downgrade_cancelled', change_id}` (none before); the profile unchanged; a second DELETE 404; nine days later no notice. Another family's child or a non-uuid 404.
  - AC5: Sam `{birth_year: 2010}` (still a teen) and Maya (under 13) `{birth_year, display_name}` → 200, applied, `child.edited` with field names only, no pending row.
- `child-erasure.test.ts` seeds a (withdrawn) pending change for each child.
- Red: contracts 2 failed; API 7 of 8 failed and the erasure file failed in setup (no table).

**What was built**
- Migration **090_pending_profile_changes.sql**: a family table (organization_id NOT NULL, FORCE RLS, tenant policy, composite FK to `child_profiles` with cascade); `changes` CHECKed to the three tier fields; `requested_by`/`cancelled_by` → users (SET NULL); `delivered_at`, `acknowledged_at`, `effective_at`, `applied_at` (OK-142b), `cancelled_at`; one open change per child (partial unique index). Added to `CHILD_ERASURE_TABLES`. Lint and erasure registry pass.
- `visibility`: `pending_downgrade.effective_at` may be null (not yet delivered): `tierAt` keeps `category` while a change is open and not yet effective. `pendingDowngradeSql(col)` is selected by `childForTier`, `familyToday` and the alerts list, and `tierChildOf` fills it.
- `family/service.updateChild`: computes the new boundary (`make_date(year + jurisdiction_teen_age(j), month, 1)`) for a child who is category tier now; when it is after the child's local today, the tier fields stay, the row is upserted (`ON CONFLICT` on the open index: a new edit replaces and restarts it), `profile.downgrade_requested` is audited, and the route answers 202 `ChildPendingResponse {pending_change, message_key, message, child}`. Other fields apply at once. Every applied edit is audited `child.edited` with the edit's own keys (sorted, less the held ones), then the revision moves.
- `cancelPendingChange` + `DELETE /v1/family/children/:id/pending-change` (204; 404 when none); the revision moves; `signedRules` adds `notice` while the child's latest change is a withdrawn one younger than 8 days (`RULES_VALID_MS`).
- `ChildDTO.pending_change` (optional; field names, `requested_at`, `effective_at`) for OK-158.
- Contracts: `rulesNotice`, `RULES_NOTICE_KINDS` and the optional `notice` in `familyRulesPayloadV1` (additive; the JSON-schema snapshot `family-rules.v1` updated); `PENDING_CHANGE_FIELDS`, `DOWNGRADE_PENDING_KEY`, `PendingChangeDTO`, `ChildPendingResponse`. The no-stealth allow-list has one reviewed entry: `family-rules.v1 notice` (a notice to show, not a suppression).
- Rust: `FamilyRulesDocument.notice: Option<RulesNotice>` (serde default) and a unit test reading it; `cargo test -p rd-agent-core` 327 + 17 passed, clippy `-D warnings` and fmt clean. The signed fixtures are unchanged (no notice in them).
- Catalogue (EN, FR): `family.downgrade.pending`.

**Shared tests changed deliberately**
- `teen-boundary.test.ts` (counsel F2): Sam's CA-QC move and the +1 birth year are now 202 (held), the boundary and tier still unchanged, as F2 wanted.
- The audit action `family.child_updated` is now `child.edited` (the AC's name): `family.test.ts`, `add-child.test.ts`, `who-looked.test.ts` read the new name; `who-looked` lists both actions, so older rows still show.

**Deviations**
- `PATCH` 202's body also carries `child` (the child as it is now), so the screen needn't refetch.
- The signed `notice` for the cancellation stops after 8 days, or as soon as a newer change exists; the acknowledgement (`child_acknowledgements`) and the `downgrade` notice are OK-142b.
- `retention.run` deletes applied or withdrawn rows after 90 days (OK-148).
- Red → green test corrections (no code change for them): audit rows carry `actor_role` too, so the downgrade tests compare `fields`/`change_id` rather than the whole metadata; the erasure seed's pending change is a withdrawn one (an open change holds the child in the category tier, so the under-13 Maya got a teen tombstone).

# OK-148 (Batch 2b, wave B)

Retention for the new family tables (FR-8, NFR-3, ADR-0007; architecture §4.4). Same branch and database.

**Tests added (written first)** — `apps/api/test/family-retention.test.ts` (11), two families with rows at N−1 and N+1 days:
- AC3, AC4: with a probe trigger making family B's `family_alerts` delete fail, `runRetention` rejects ("retention failed for 1 family"), family A is done, none of B's rows went (one transaction per family), and `retention_last_success_timestamp` is not set. The rerun finishes B, counts `retention_rows_deleted_total{table}` and sets the success time; a third run deletes nothing. A probe trigger on `view_log` records `rd.org_id` for every deleted row: always that row's own family (never `*`); `retention.run` is a registered system job.
- AC1: 30 days — `screen_time_days`, `usage_category_days`, `usage_app_days`, `activity_sites`, `video_views`, `blocked_attempts`, `daily_bonuses` (29 days kept, 31 deleted, both families); 90 days — `time_requests` (notes), `family_alerts`, `notifications`, `view_log`, finished `pending_profile_changes` (89 kept, 91 deleted); `rules_limit_history` keeps each child's latest revision whatever its age and drops superseded ones older than 8 days; `child_tombstones` after 90 days.
- No log line during a run names a seeded domain, title or note; the `retention.run` audit row holds counts only.
- AC2: `rd_audit_purge()` deletes the 13-month-old audit row, keeps the 11-month one, and logs `audit.purged {rows}`.
- AC5: three families each with a consent record, a device attestation and an acknowledgement; each child removed (OK-144a) — the rows stay; accounts closed (`organizations.purge`) 3 years + 2 days ago and 2 years ago: only the first's keep-list rows are deleted; the open account's stay.
- Red: 9 of 11 failed (AC2 and the log line test already held).

**What was built** (`modules/retention/service.ts`)
- `FAMILY_RETENTION`: table, days and the age condition. `runRetention` (system job `retention.run`, hourly) now ends with `familyRetention`:
  - family ids selected in `withSystemScope('retention.run')`, then for each family one transaction in `withScope(org)` deleting by age (local dates against the UTC date, lag ≤ 24 h); a failing family is rolled back alone and counted, the rest continue;
  - in the system scope: `child_tombstones` older than 90 days, and each keep-list table's rows whose organization no longer exists and whose deletion certificate is older than 3 years.
- Counts per table go to the audit row (with `failed_families`) and `retention_rows_deleted_total{table}`; on any failure the job throws (the queue retries) and `retention_last_success_timestamp` is not set.
- The usage-table lint (OK-105a) lists `modules/retention/service.ts` beside the erasure branch: it names those tables only to delete old rows.

**Deviations and follow-ups**
- `rd_audit_purge()` stays its own daily system job (`audit.purge`, already scheduled); this story tests it, unchanged.
- Not deleted yet: `erasure_ledger` (35 days past the last backup, tied to the backup replay), and ended device rows after the 7-day lifecycle delivery (`devices` is an inherited Track table whose delete cascades into Track data; OK-404 / E3).
- Usage dates are compared with the UTC date: a row can live up to a day longer in a timezone west of UTC (the schedule's lag allowance).

# OK-142a follow-up (Batch 2b, wave B): superseded changes and two shared tests

- Red → green (`downgrade.test.ts`, 1 test): an applied edit of a tier field (a teen's older birth year, an under-13's edit) withdraws the open downgrade it supersedes, audited `profile.downgrade_cancelled {change_id, superseded: true}`; otherwise OK-142b would later apply stale values.
- The full suite found two shared tests that relied on the old immediate edit, changed deliberately:
  - `family-schema.test.ts` (OK-104 AC3): the "edit keeps the boundary in step" edit is made at 23:59 the night before Dec's boundary (once Dec is a teen, the same edit waits). It passed before only because the database clock (real time) had not reached the test clock's boundary.
  - `removal-protection.test.ts` (CR2v-1): the `protection_until` monotonicity test uses an under-13 (born 2015-06, `2033-06-01`): a teen's younger birth date no longer reaches the profile.

# OK-131 (Batch 2b, wave C)

A child's day screen, under-13 and teen (FR-32, FR-5, NFR-15, NFR-16, NFR-22; board `ChildDay.dc.html`), on OK-130's `GET /v1/family/children/:id/day`. Web lane, wave C; branch from `sdlc/parent-web` at `eaa94dd`; no API or contract change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/childDay.test.ts` (6): "Maya’s day" / "La journée de Maya"; AC1 "2 h 35 of 3 h" (the bonus added, "· No limit today" without one), the meter's text value ("2 hours 35 minutes used of 3 hours", capped at the budget), the rule notes ("Limit 1 h 30 a day", "Always allowed", "Not allowed", none; French), the devices line ("MacBook online · iPhone last seen 4 min ago", at a time, not seen yet; French); AC2 a teen's rules ("Games has a time limit", "2 apps not allowed", "1 app always allowed"; French); AC3 the empty day.
- Web unit `apps/web/src/components/family/child-day.test.tsx` (5): AC1 the meter (`role="meter"` with `aria-valuetext`), "Apps today" as one list of name, rule and time, the devices line, the links to the activity, the rules (`/family/rules?child=`) and the settings; AC4 no Pause, +15 or timeline; AC2 Sam's categories and rules, no "Apps today"; AC3; AC5 the removed child with a link to Today.
- E2E `tests/e2e/specs/child-day.spec.ts` (6 per project): Maya from her Today card (the screen time and budget equal the API's, the meter's text, the Minecraft row, her MacBook's line, the rules and activity links, no stretch control, axe); the board's rows with a mocked day ("Minecraft Limit 1 h 30 a day 1 h 10", "Khan Academy Always allowed 40 min", "Roblox Not allowed 0 min"); Sam (category tier: "Time by category", no "Apps today", none of `SEED.samDetail` in the text or the markup, axe); Leo's empty day; an unknown child; French (no missing key, axe). The OK-131 `fixme` journeys in `batch2.fixme.spec.ts` are replaced by this file.

**Red → green.** Red: both unit files failed on missing modules; e2e 6 of 6 failed on desktop (the unit files set aside for the build, which type-checks them). Green: the two unit files 11/11 with `quality` 20/20; `child-day` and `today` 50/50 on the three projects; the quality gate's `children` routes 33/33.

**Decisions**
- `/family/children/[id]` is now the day itself (large title "Maya’s day", the date above): Screen time (the board's "2 h 35 of 3 h", a `role="meter"` with a text value, the devices line), then Apps today (under 13) or Time by category and Rules today (a teen: the categories with a limit and counts of blocked and always-allowed apps; no app, no per-app minutes), then "More about Maya": Maya’s activity, Maya’s rules, Maya’s settings. Nothing used: "Nothing used yet today." in the list's place. A removed child (404, or not in the children list): "This child is no longer in your family." with a link to Today.
- The page's old tabs move to their own pages, and the old `?tab=` addresses redirect: Rules → `/family/rules?child=<id>`, What Maya can see → `/family/children/<id>/preview`, Settings → `/family/children/<id>/settings` (both moved as they were; OK-158 rebuilds them). The route table lists the new pages and their teen paths for the DOM sweep.
- `rd.family` gains `day`, `activity`, `views` and `cancelPendingChange`; `updateChild` is typed with the 202 `ChildPendingResponse` (OK-142a).

**Deviations.** Pause now, +15 min today and the hourly timeline (stretch OK-174, OK-178, OK-177) are absent, and the board's "Sites and videos" top link is "Maya’s activity" in the links section (the board is annotated by this note). No date picker: the screen shows the child's local today (the API takes `?date=`).

# OK-137 (Batch 2b, wave C)

The under-13 activity screen (FR-43, FR-46, FR-45, NFR-15, NFR-16, NFR-22; board `Activity.dc.html`), on OK-136's `GET /v1/family/children/:id/activity?range=`. Web lane, wave C; no API or contract change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/activity.test.ts` (5): AC1 the site lines ("Search · SafeSearch on", "Search" with SafeSearch off, "Games · 2 tries", "Other · 1 try", "School · always allowed"; French "Jeux · 2 tentatives", "Recherche · SafeSearch activé"), a site's time ("12 min", "1 h 15", "2 visits" without minutes, a blocked site 0 min; French), an app's category; AC3 the footer ("From Maya’s MacBook." / "Maya can see this same list." / "Messages and posts are never shown.", two devices with the iPhone fact, no device, French); AC5 the empty check.
- Web unit `apps/web/src/components/family/activity.test.tsx` (5): the tablist reads exactly "Websites | Apps and social" with Websites selected and a tabpanel; no YouTube tab and no video title even when `videos` is sent; the rows "google.com Search · SafeSearch on 12 min" and "roblox.com Games · 2 tries Blocked"; the apps tab; the footer; "No activity yet for this day."
- E2E `tests/e2e/specs/activity.spec.ts` (5 per project): Maya from her day (the tabs, khanacademy.org, casino.example with its tries and "Blocked", the footer, no YouTube tab, axe, ArrowRight to Apps and social with Minecraft); Today and 7 days (radios, the `range=7d` request, the checked state, axe); the board's rows from a mocked activity; Leo (9, `CA`) with the same tabs and "No activity yet for this day."; French (the tabs, "7 jours", the footer, no missing key, axe).

**Red → green.** Red: both unit files failed on missing modules; e2e 5 of 5 failed on desktop. Green: unit 10/10 with `quality`; `activity` and `child-day` 33/33 on the three projects; the quality gate's `activity` routes 9/9.

**Decisions**
- Page `/family/children/[id]/activity` (route table: Maya's path, and Sam's for the DOM sweep): the large title "Maya’s activity" with a link back to "Maya’s day" above it, the range as native radios (Segmented, "Period": Today | 7 days), then the tabs and the footer. The server picks the tier; the page renders `ActivityDetailView` or the teen view (OK-138).
- Tabs are an ARIA tablist (arrow keys, Home and End, only the selected tab in the Tab order), as the Rules tabs.
- Site lines take SafeSearch and "always allowed" from the child's rules in force (`GET …/rules`, under 13 only); a known search engine reads "Search" rather than its category. A blocked site shows its tries in the line and "Blocked" as a text badge in place of the time; a site without minutes (Android, DNS only) shows its visits.
- The footer is built from `footer_facts` and the devices: the iPhone and Android facts are added when the server sends them.

**Deviations.** The board's YouTube tab (FR-43b, stretch OK-180) is absent even if `videos` is sent; Social is merged with the apps (S2-24). The board's "Games · MacBook" device suffix per site is not shown (the DTO has no per-site device).

# OK-138 (Batch 2b, wave C)

The teen activity screen (FR-44, FR-5, NFR-2, RK-16, ADR-0006; board `TeenActivity.dc.html`), on the category variant of OK-136's activity. Web lane, wave C; no API or contract change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/teenActivity.test.ts` (5): AC1 "TEEN · 15" / "ADO · 15" and "Since Sam turned 13 you see time by category only: not the apps, sites or videos." (French); AC4 "Since Maya turned 14 …" from `teen_age`; the total ("3 h 10 of 4 h", with the bonus, "· No limit"; French); AC6 the bar's text value ("Social, 1 h 05, 34%", French "Réseaux sociaux, 1 h 05, 34 %"); AC2 the blocked line as a count only ("Blocked today: 2 tries · Sam saw the block page", 1 try, none, the last 7 days, French).
- Web unit `apps/web/src/components/family/teen-activity.test.tsx` (3): badge, intro, total, "Time by category" as a list whose bars are images named by their text value, the blocked line, the footer; AC5 no "Talk about it" and no link at all; the empty line.
- E2E `tests/e2e/specs/teen-activity.spec.ts` (4 per project): Sam from his day (the badge, the line, the total and budget equal to the API's, the Games bar's name, the blocked line from `blocked_count`, no "Talk about it", axe); AC3 the DOM sweep (text and markup, `SEED.samDetail` plus the blocked category "adult") on Today and on 7 days; AC4 a category activity for Maya (Québec, teen at 14, mocked): "Since Maya turned 14", "TEEN · 14", no tablist; French (no missing key, axe).

**Red → green.** Red: unit 7 of 8 failed (the lib file on missing exports; the stub view rendered nothing); e2e 4 of 4 failed on desktop. Green: web unit 43 files, 421 passed; `teen-activity` and `activity` 27/27 on the three projects; the quality gate's `activity` routes (incl. Sam's sweep) 9/9. One test correction in green: the French bar's category is "Réseaux sociaux", not "Social".

**Decisions**
- `TeenActivityView` renders only what the category DTO has: the badge, the line, the total for the range (the section is titled Today or 7 days), the categories (time, and a decorative bar that is `role="img"` named "Social, 1 h 05, 34%"), the blocked count and the footer ("Sam can see this same list. Messages and posts are never shown."). The range switch is the same as under 13; there are no tabs.
- The percentage follows the language ("34%" in English, "34 %" in French with a no-break space), so the EN text value reads "34%" rather than the AC's "34 %".

**Deviations.** The board's "on an adult site" is replaced by "Sam saw the block page" (PRD wins; FR-44). The "Talk about it with Sam: tips for parents" link is absent until stretch OK-182 adds the page (S2-14). The board's `apps` sample field has nothing to bind to.

# OK-158 (Batch 2b, wave C)

The Family tab and child settings (FR-14, FR-47, FR-2, FR-4, NFR-9, NFR-15, NFR-16, NFR-22; review S1-3; child settings is not on a board, O-7), with OK-129 AC8 (the rule facts as a definition list) on the preview and OK-144b's Remove dialog, which this screen opens. Web lane, wave C; on OK-140's PATCH, OK-142a's `DELETE …/pending-change`, OK-132's `GET …/views` and OK-129's transparency; no API or contract change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/childSettings.test.ts` (8): AC1 the rows ("12 years old · 1 device", "15 years old · Teen · 2 devices", "No devices", French); AC2 the PATCH body is only the changed fields (the name trimmed); AC3 the downgrade sentence and "Waiting for Sam’s device to show this change." / "It takes effect on 11 Nov." (French); CCb-7 "Maya’s day will follow Paris time from tomorrow." (Los Angeles with a space); AC4 "Ana looked at Maya’s day at 16:07", "… on 2 Nov at 16:07", the parent's first name from a full display name, "Birth year changed on 2 Nov", "Name and colour changed on 2 Nov", French.
- Web unit `apps/web/src/lib/preview.test.ts` (5): the title with French elision ("Ce qu’Ana et Marc Moreno peuvent voir", "Ce que Jin Lee peut voir"); the under-13 and teen lists in the child's register (a teen's has time by category and "Which apps, websites or videos you use." under never, no apps or sites); OK-129 AC8 the groups in order with their headings and lines (app ids named, the web line qualified by browsers, the child's asking and help lines; French); REC-5 no browser → "Adult sites aren’t blocked yet…", the admin line; the protection lines per device in the child's language.
- Web unit `apps/web/src/components/family/child-settings.test.tsx` (5): the Family tab section (initial, name, age, devices, settings links, Add a child); the banner with **Cancel the change**; Who looked (an `h2`, a `time` per line); none in 90 days; the preview with `lang="fr-CA"`, the title, a `dl` of `dt` headings and `dd` lines.
- E2E `tests/e2e/specs/child-settings.spec.ts` (9 per project): AC1 the Family tab (axe); AC2/AC7 Maya's colour edited and saved with the keyboard → PATCH `{color:'teal'}` 200, "Saved.", the newest `child.edited` audit row has `fields: ['color']` and no value, axe, then restored; AC3 Sam's birth year 2014 → 202, the banner sentence and the wait, the form back to 2011, **Cancel the change** → 204 and the banner gone; AC4 Ana opens Maya's day then Who looked lists "Ana looked at Maya’s day at …" with a `time`; AC4 the exact lines from a mocked list; AC5 Maya's preview in French (`lang="fr-CA"`, the title, her register, the `dl`, axe); AC5 Sam's (time by category, no apps or sites, `SEED.samDetail` in neither text nor markup); AC6 (OK-144b) the dialog: the explanation, Remove disabled until "Maya" is typed exactly, axe, Escape closes it and focus returns to the trigger, then Remove (the DELETE answered by the test, so the seed's Maya stays) lands on the Family tab with "Maya was removed."; French. The edit tests hold the rules lock (an edit moves the family's revision).

**Red → green.** Red: the three unit files failed on missing modules; e2e 9 of 9 failed on desktop. Green: web unit 50 files, 530 passed; `child-settings` 27/27 on the three projects; the quality gate on every `children` and `members` route with `child-day`, `hig`, `a11y`: 254 passed. Test corrections in green: React writes the `time` element's attribute as `dateTime` (the unit regex); the preview has two `dl` (rules and devices), so the e2e takes the first; the dialog's sentence says "about Maya" (below); the French change line is "Changement le 2 Nov : Année de naissance".

**Decisions**
- **Family tab** (`/family/members`): the Children section lists each child (initial on their colour, name, "12 years old · Teen · 1 device"), each to the child's settings, then Add a child; Computers and Your account as before.
- **Child settings** (`/family/children/[id]/settings`, from the Family tab and the day): a large title "Maya’s settings" with a link back to her day; the downgrade banner (a region "A change is waiting": the OK-142a sentence, the wait or the date, **Cancel the change**); the time zone note (CCb-7); Profile (name, colour radios, the language on her devices, time zone, birth month and year, where she lives) saved by one PATCH of the changed fields: 200 "Saved." (`role="status"`), 202 shows the banner and the form returns to the values in force; Who looked (newest first, 20 then "Show all N", each line in a `time`; "No one has looked … in the last 90 days."); "Preview what Maya sees" (a row to the preview page); Remove Maya (the dialog).
- **Preview** (`/family/children/[id]/preview`): the transparency document rendered in the **child's** language (`tFor(child.language)`, a `lang` attribute on the card) and the child's register, from its structured fields — `parent_sees`, `never_seen`, the facts and each device's `line` — with the web catalogue `fam.kid.*` copied from the server's (`facts.*`, `family.see.*`, `family.never.*`, `child.protection.*`). The rule facts are a `dl` with one `dt` heading per group (Screen time, Bedtime, School and homework, Apps, Websites, Asking for more time, Help and health; "On this computer" for an admin account) and a `dd` per line (OK-129 AC8). The server's `can_see`, `never_sees`, `summary` and `devices[].lines` are in the parent's language, so the page does not show them.
- **Who looked** names the parent by first name ("Ana looked at…"), as the AC and the board write it; the API sends the display name ("Ana Moreno"). Profile changes list field names only.
- Dead code removed: the old child page's `ChildForm`, `AgeLine`, `BudgetMeter`, `NowLines`, `LastSeen` (ChildBits keeps `ColorDot` and `OS_NAME`) and `rd.family.today` (the one-child shim before OK-121).
- "Maya was removed." is a one-shot line kept in memory only (no name in a URL or in storage).

**Deviations**
- OK-144b AC1's sentence reads "… delete what it keeps about Maya." instead of "about her": Openkin stores no gender (as OK-141 decided). The rest of OK-144b (typed name, Remove disabled, Escape and focus, failure keeps the dialog open with "That didn’t work…", landing on the Family tab) is built here; its own e2e beyond AC6 above is left to OK-144b.
- The Rules page still has no summary; OK-129 AC8's definition list is on the preview (the child's screen), the one place on these screens that shows the facts.

# Nav cleanup (Batch 2b, wave C): Track-only settings hidden for a family

A family parent's sidebar (and ⌘K palette, which reads the same groups) listed the workforce product's "Organization data" and "Support access" under Settings. Web lane, wave C; no API change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/misc.test.ts`: the family navigation's links for a family parent end with `/me/settings` (no `/admin/data`, `/admin/support`); a Track (`business`) organization's admin keeps both, and its employees have neither.
- E2E `tests/e2e/specs/track-routes.spec.ts`: on the three projects, a family parent's navigation (opened through Menu on phones) has "Your account" and no "Organization data" or "Support access" link.

**Red → green.** Red: unit 2 of 9 failed, e2e 3 of 3. Green: unit 9/9; `track-routes` and `hig` 26/26.

**Decisions.** A new capability `trackAdmin` (`isAdmin && !family`; family vs Track is `organization.kind`, as `accessFor` already reads it for the route guard) replaces `admin` on the two rows. The pages and their route-table entries are unchanged (the quality gate still visits them, and they answer a family as before).

# OK-139 (Batch 2b, wave C)

Child parity: device mirrors for every surface (FR-45, FR-2, NFR-26; ADR-0006; architecture §5.3; S2-14; code counsel CCb-6, CCb-19). Server lane, branch from `sdlc/parent-web` at `eaa94dd`. Private test database `openkin_test_2bcs`.

**Tests added (written first)**
- Shared fixtures `child-day.v1.json` (3 valid: an under-13 day, a teen's day, a day with no limit; 7 invalid: a teen's apps, a teen's limit naming the app or its minutes, a bad date, a limit note without minutes, viewer metadata, negative time) and `activity.v1.json` (3 valid; 7 invalid: a teen's sites, blocked targets, an app inside a category, a share over 100, an unknown range, a video without title, an unknown footer fact), registered in `contracts.json`.
- `packages/contracts/test/device-mirrors.test.ts` (5): `DEVICE_MIRRORS` (six surfaces, device route beside the parents'), each mirror's contract in `FAMILY_WIRE_CONTRACTS` with a registered fixture and Rust type, `deviceAlertsQuery` (cursor only), `DEVICE_READ_LIMITS`, CCb-6 `usedElsewhere` on `heartbeat.v1.response`.
- `apps/api/test/device-parity.test.ts` (11): AC1 for Maya (detail) and Sam (category), each device read deep-equals the parents' DTO: activity today/7d/default, day today/an earlier date, alerts, requests, who looked, transparency; a teen's mirrors carry no app, site, title or target; a device read logs no view. AC2: `?child=` is 400 on every mirror, another child's alert cursor or request 404, another family's device reads its own child, a parent session 401. AC4: no consent → 403 `consent_required` on all six. CCb-19: Sam's second computer, whose ask lost (409 `request_open`), reads the open request. CCb-6: the heartbeat's `used_elsewhere`.
- `apps/api/test/device-read-rate.test.ts` (5, production limits, frozen clock): the 31st read in a minute across the mirrors is 429 `rate_limited` (another credential unaffected; a minute later fine); 11 reads a minute for 5 minutes → exactly one `data_access_log` row `{actor_type:'device', actor_id, organization_id, child_id, reason:'device_read_rate', surface:'device_reads', window_start}`, still one through a 6th minute; 10 sustained minutes → two rows 5 minutes apart; 10 a minute, or a quiet minute in between → none; `rd_app` has no SELECT or INSERT on the log.
- Red: contracts 5 failed; Rust `contract_fixtures` 2 failed (no type for the new fixtures); API 16 of 18 failed (no routes).

**What was built**
- Contracts `device-mirrors.ts` (new): `DEVICE_MIRRORS`, `deviceAlertsQuery` (JSON schema `device-alerts.query`), `DEVICE_READ_LIMITS`, `DEVICE_READ_RATE_REASON`, `usedElsewhere`; `heartbeatV1Response.used_elsewhere` optional (snapshot `heartbeat.v1.response` updated, additive).
- Rust: `ChildDayT` and `ActivityT` in `contract_fixtures.rs` (strict, tagged on `tier`, the category variants with no app/site/title field; `Validate` for dates, sizes, shares); `api::HeartbeatResponse.used_elsewhere: Option<UsedElsewhere>` (lenient: malformed → None) with a unit test.
- Migration **100_device_reads.sql**: `device_read_minutes` (family table, FORCE RLS, composite FK to devices; in `DEVICE_ERASURE_TABLES`; retention 1 day); `data_access_log` gains actor `device`, `reason`, `window_start` and a unique `(actor_id, window_start)` for `device_read_rate`; definer `rd_log_device_read_rate(device, window_start)` (allow-list entry, rd_system, the caller's family scope only; no row whose window overlaps an earlier one).
- `devices/limits.spendDeviceRead`: the shared `request_reads` token (30/min) and the minute counter in one committed transaction before the read; the 11th read of a minute after four such minutes calls the definer. Every mirror uses it (`/requests`, `/requests/:id`, `/views`, `/transparency` moved to it).
- Routes `GET /v1/device/activity`, `/day`, `/alerts` (device, `vpc: true`). `family/service`: `dayOf` and `activityOf` are the one builder, the parents' routes add the view; `deviceDay`, `deviceActivity`. `alerts`: `alertsOf` (one builder), `deviceAlerts` (own child; a cursor of another child 404). Route-audience snapshot: three rows, `allowed` / `not_family`.
- CCb-6 decided: `used_elsewhere {local_date, minutes, as_of}` on the heartbeat answer: `visibility.usedElsewhereOf` sums today's folded screen time of the child's other computers (fingerprint fold as Today's), `as_of` the newest upload counted (null when none).

**Shared tests changed deliberately**
- `heartbeat.test.ts` (OK-156 AC1): the answer's keys add `used_elsewhere`.

**Deviations**
- Parity is asserted with the child's and the parent's language equal (transparency is rendered in the reader's language: the only viewer metadata besides the view log).
- "Another child's id is not addressable": the mirrors take no child id (`?child=` is 400 by the strict queries); the only ids a device can pass (an alert cursor, a request id) are 404 for another child.
- The sustained-read row is per sliding window: a row is written for the 5 minutes ending with the read that makes the fifth minute exceed 10, and none while an earlier row's window overlaps.

# OK-142b (Batch 2b, wave C)

Downgrade protection: the signed notice, the acknowledgement and the apply job (FR-4, NFR-9, E14, ADR-0006, ADR-0008). Same branch and database.

**Tests added (written first)**
- `packages/contracts/test/downgrade-notice.test.ts` (2): `RULES_NOTICE_KINDS` `downgrade`, `downgrade_cancelled`, `downgrade_applied`; `downgrade` needs its `version`, `downgrade_applied` its `applied_at`, no value ever; `acknowledgementV1` `{kind:'downgrade', version ≥ 1}` strict and its response; both in `FAMILY_WIRE_CONTRACTS`.
- Shared fixture `acknowledgement.v1.json` (1 valid, 4 invalid, a response), registered; Rust `Acknowledgement` / `AcknowledgementResponse` (`rd_agent_core::api`); Rust unit test `reads_the_open_and_the_applied_downgrade_notices` (`RulesNotice.version`, `applied_at`).
- `apps/api/test/downgrade-notice.test.ts` (9), two computers for Sam (15):
  - AC1: Sam `{birth_year: 2014}` → 202; the revision moves and is stored as `notice_revision`; the next signed rules carry `notice:{kind:'downgrade', version, change_id}`, tier still `category`. The acknowledgement → 200 `{kind, version, acknowledged_at}`, one `child_acknowledgements` row (device, `downgrade`, version as text), `acknowledged_at` set; a second one from the other computer keeps the first time and writes nothing; it never sets `effective_at`. Unknown version 404, bad body 400, another child's device 404.
  - AC2: a heartbeat behind the revision delivers nothing; the first at it sets `delivered_at` and `effective_at = +7 days`; a later one from the other computer changes nothing; the parents' `pending_change.effective_at` shows it.
  - AC3/AC4 (frozen clock): `SYSTEM_JOBS['profile.apply_pending']`; a minute before `effective_at` nothing applies; after it the profile is 2014 with `category_tier_from = 2027-03-01`, `applied_at`, the revision moved, one `profile.downgrade_applied {change_id, fields:['birth_year'], acknowledged:true}` (no value), the who-looked change item, the signed `notice:{kind:'downgrade_applied', change_id, applied_at}` with tier `detail`; a second run applies nothing and moves nothing; a change never delivered, or withdrawn, never applies.
- Red: contracts 8 failed; Rust did not compile; API: the module was missing, and OK-142a AC3 (now expecting the open notice) failed.

**What was built**
- Contracts: `rulesNotice` is one strict object with optional `version` and `applied_at` and refinements tying them to the kind (a discriminated union would remove properties from the `family-rules.v1` JSON schema: not additive); `ACKNOWLEDGEMENT_KINDS`, `acknowledgementV1`, `acknowledgementV1Response` (JSON schema snapshots added; `family-rules.v1` snapshot additive).
- Migration **101_downgrade_notice.sql**: `pending_profile_changes.notice_revision`; `child_profiles_tier_from()` gains the one override 047 announced: the boundary may move later only for the change named in the transaction-local `rd.downgrade_apply`, of this child, applied and effective.
- `modules/family/downgrade.ts` (new): `noticeHeldChange` (bump + `notice_revision`, called by `updateChild` for a held change; a replacing edit clears it first), `rulesNoticeFor` (moved from the service: open → `downgrade`; withdrawn or applied within 8 days → that notice), `deliverDowngradeNotice` (heartbeat with `applied_policy_revision`), `acknowledgeNotice`, `runApplyPending` (system job `profile.apply_pending`, every 5 minutes, `forEachOrganization`; rows locked and stamped `applied_at` first, audit actor `system`).
- Route `POST /v1/device/acknowledgements` (device, `vpc: true`); route-audience snapshot `allowed` / `not_family`. Registry: `profile.apply_pending` (system-scope reason, job), `JobKind`, runner, schedule.
- Signed fixtures regenerated with `UPDATE_FIXTURES=1`: only random ids changed (no notice in them), so they were left as committed. The no-stealth allow-list entry `family-rules.v1 notice` still covers it.

**Shared tests changed deliberately**
- `downgrade.test.ts` (OK-142a AC3): while the change is open the signed rules carry `notice.kind = 'downgrade'` (was: no notice).
- `packages/contracts/test/downgrade.test.ts`: the kinds now contain `downgrade_cancelled` among three.

**Deviations**
- `version` is the policy revision that first carried the notice: the delivery rule (AC2) and the acknowledgement name the same number; an edit that replaces the open change gets a new version (and starts over).
- `applied_at` in the applied notice gives the device the date for OK-143's "Your settings changed on <date>".

# OK-110b (Batch 2b, wave C)

Re-enrolment across families and after a removal (FR-18, FR-78, FR-4, RK-15, ADR-0013, ADR-0014; review S2-3). Same branch and database.

**Tests added (written first)** — `apps/api/test/reenrolment.test.ts` (7):
- AC1: Ava's laptop (family A, fingerprint F) linked by family B for Bo: A's device then fetches a lifecycle-only signed document `{state:'ended', reason:'reenrolled'}` (no rules) and every other route is 401 `device_revoked`; after the jobs, A has one `device_reenrolled` alert `{child: Ava, device: the laptop, data: {device_name: 'Ava’s laptop'}}` and B one `{child: Bo, device: null, data: {device_name: 'Family PC'}}` (data keys asserted exactly); each family's alert list contains none of the other family's name, id, parent email or name, child id or name. A second drain writes nothing; a computer with no device elsewhere raises nothing; the definer is on the allow-list.
- AC2: Tess (16) removed (tombstone), 10 days later Una (10) bound to Tess's computer: tier `category`, one open pending change `{birth_year: 2016}` with a `notice_revision`, the parents' `pending_change`, audit `profile.downgrade_requested {fields:['birth_year'], change_id, reason:'tombstone'}`.
- AC3: Wes (16) removed, his tombstone aged to 91 days (by the owner: rd_system has no UPDATE on it), Vic (10) bound to it: `detail`, no pending change.
- Red: 6 of 7 failed (AC3 already held).

**What was built**
- Migration **102_computer_rebound.sql**: definer `rd_computer_rebound(link_request, now) → (ended, tombstoned)` (allow-list): from an **approved link request of the caller's own family** it takes the fingerprint HMAC, ends every active device of another family with it as `endFamilyDevices` does (reason `reenrolled`, own `protection_until`, credential revoked), queues that family's `family.device_reenrolled` job, and reads whether a tombstone is younger than 90 days. It returns a count and a boolean only.
- `modules/devices/rebound.ts`: `reboundComputer` (called by `approveLinkRequest` for a family with a fingerprint: this family's alert with its own request's device name; the tombstone hold, an open pending change of the child's own birth year when the child would be detail tier, audited and noticed as OK-142b's), `deviceReenrolledJob` (the other family's alert with its own device's name, and a revision bump so its held sync wakes). `JobKind` and runner `family.device_reenrolled` (an organization job, not a system one). `EndReason` adds `reenrolled`.

**Deviations**
- The end happens at B's approval (as the AC says), before B's computer enrols; one-active-per-fingerprint is per family (069), so the end is what keeps the computer in one family.
- The tombstone hold reuses OK-142a/b: the pending change holds the category tier, the device is told (`notice: downgrade`), and the change (the same birth year) applies 7 days after delivery, which ends the hold.

# Wave B finding: YouTube titles stored by the child's own flag (Batch 2b, wave C)

The OK-136 finding, fixed test-first. Ingestion kept titles when the **jurisdiction's** flag was on (`jurisdictionRules(...).youtube_titles`), while the reads (OK-136 activity, OK-129 transparency) use the **child's** flag, stored at creation (OK-140): a child created before a jurisdiction turned titles on had titles stored that were never shown.

- Red: `apps/api/test/youtube-titles-ingestion.test.ts` (2): jurisdiction on and child off → 0 `video_views` rows; child on and jurisdiction off → 1. Both failed.
- Green: `usage/index.ts` reads `facts.youtubeTitlesOf(child)` (the same function the reads use); the jurisdiction lookup is gone from ingestion.
- Shared tests changed deliberately: `usage-ingest.test.ts` (`withTitles` sets the child's flag too) and `usage-filter.test.ts` (the family's children have the flag on; OK-116b AC4 now toggles the child's flag, renamed "video titles follow the child's flag").

# OK-147 (Batch 2b, wave C)

Seed data v2: every state for every screen (FR-48, FR-77, FR-82, FR-81, FR-5). Additive to OK-119: the Morenos (Ana, Marc; Maya 12, Leo 9, Sam 15) and the Lees (Jin, Ada) are unchanged in who and what devices they have; `tests/e2e` `SEED` constants unchanged.

**Tests added (written first)** — `apps/api/test/seed-v2.test.ts` (7):
- AC1: Sam's unblock approved and more time expired, Maya's more time not now and open, and Ana's list has all four statuses; alerts of every R1 kind for Maya and Sam, every kind but `request_outcome` for Leo (he has no device and no request), Sam's limit stored in category form; the Okafors' `Kemi’s family PC` on an admin account with Edge's extension missing, last seen 2 h ago; Sam's pending downgrade (`{birth_year: 2014}`, still a teen, 2011 shown); titles stored for Maya (her flag on); view rows.
- AC2: `assertSeedCoverage` passes, and fails naming the missing state when the expired request is reopened.
- AC3: a family in each consent state (none, pending, rejected, verified), each with a child; the pending family's parent signs in.
- Idempotent: a second run adds no request, alert, pending change or family.
- Red: 6 of 7 failed (the idempotence case held trivially).

**What was built** (`apps/api/src/seed/families.ts`)
- `OTHERS`: the Garcias (consent `pending`), the Nguyens (`rejected`), the Patels (none), the Okafors (verified; Kemi's PC). `FamilySeed.consent`, `ChildSeed.titles` (Maya's YouTube titles flag; the seed refuses production); Maya's week now posts a video a day.
- `seedStates` (first run only; dedupe keys and "exists" checks make a second run a no-op):
  - the asks through `POST /v1/device/requests`, signed by the seeded devices: Sam `unblock_site code.org` (Ana allows), Maya `more_time 60` (Marc: not now) and `more_time 30` (open); Sam `more_time 15`, moved back 31 minutes and expired through `expireRequests` (the job's path, so its outcome alert exists);
  - alerts of the other nine kinds for Maya, Leo and Sam through `alertsWriter.write` (the one writer; device kinds carry the child's device, none for Leo);
  - Sam's pending downgrade through `updateChild` (the PATCH's service); views through `childDay` / `childActivity` (Ana: Maya's day; Marc: Sam's activity);
  - the Okafors' heartbeat through `POST /v1/device/heartbeat` (admin account, Edge missing), then its `last_seen_at` set 2 h back;
  - the seeded bell notices marked read but the open request's (see the finding below).
- End of seed: `assertSeedPrivacy` now covers every seeded family; `assertSeedCoverage` (new) throws naming the first missing state. `seed.ts` prints the new sign-ins.

**Deviations and findings**
- The parents' answers, edit and views go through the services the routes call (the seed has no parent session; MFA may be required locally). Alerts whose real source is a device event the seed can't stage (silence, clock, age notice, a reinstall elsewhere) are written by the alerts writer.
- Leo has no `request_outcome` alert: he has no device, so no request (and the e2e suite needs him deviceless).
- The device states are on a new family's computer (the Okafors), not on Maya's or Sam's: the e2e suite reads the Morenos' devices and protection lines.
- Seeded values were chosen not to collide with what e2e specs write (`code.org`, not `scratch.mit.edu`, and Sam's rather than Maya's, whose rules the web-rules spec compares with her document; 60 and 30 minutes, not 15; Roblox and Communication limits, not Minecraft and Games; the seeded alerts a day and more back, the silences oldest, so an alerts page is not all the seed's).
- **Finding (web, not changed):** with more than 9 unread notifications the bell's visible badge is not part of its accessible name (`label-content-name-mismatch`, axe serious) — seen when the seed first left ~30 notices unread. The seed now leaves one unread; the bell should put its visible count in the label (or hide the badge text) — for the web lane.

**Shared tests changed deliberately**
- `today.test.ts` (OK-120/OK-121): the suite expires the seeded open request first, and its own expiries touch open requests only (the seeded answered ones keep their CHECKed status).
- `tests/e2e/slice1/slice1-exit.spec.ts` (OK-126): step 5 ends Maya's open request (the seed's, OK-147) before the agent asks, as `tests/e2e/requests.ts` `openRequest` does (one open request per child, FR-34).

**E2E** (final, after the wave): `pnpm e2e` 520 passed, 23 skipped, 0 failed; `pnpm e2e:slice1` 1 passed; `scripts/e2e-agent.sh` E2E OK. An earlier full run had `rules.spec.ts` "a stale save" time out at 30 s under load (it passed alone and in the final run), as the pre-wave baseline had one load failure (`pwa.spec.ts` offline Today).

# OK-152 (Batch 2b, wave C)

Weekly privacy check query (NFR-2, G-5, FR-5, FR-77; ADR-0006; S1-16, S2-11). Same branch and database.

**Tests added (written first)** — `apps/api/test/privacy-weekly-check.test.ts` (10), two families, rows planted as a buggy writer would (the owner, guards off for the insert):
- AC1: a clean database → `{violations:0, detail_rows:0, alert_keys:0, notification_text:0, protected_rows:0}` and the gauge 0; a teen's app row in each family counts 2 (an under-13's none); Zoe's detail on the day she switched is tolerated 3 h after the switch and counted 2 days later; alert data with `app`/`minutes` or `browser` for a teen written after the switch counts, a category-form alert or an under-13's browser does not; a notification titled "Sam reached his Discord limit" counts, a catalogue-key one does not; a protected site for an under-13 counts; the log line has no id, name, app or domain.
- AC2: `SYSTEM_JOBS['privacy.weekly_check']`, its system-scope reason allowed in `modules/privacy/weekly-check.ts` only; an org-less queued job runs it; scheduled every 7 days.
- AC3: `privacy_check_violations` is an E1 metric with a Terraform alarm `sev1`, `GreaterThanThreshold 0`, runbook `privacy-invariants.md`, which names it.
- Red: the module did not exist (the file failed to import).

**What was built**
- `modules/privacy/weekly-check.ts`: `runPrivacyCheck` under `withSystemScope('privacy.weekly_check')`, four counts: detail rows (`usage_app_days`, `activity_sites`, `video_views`, a `blocked_attempts` target) of each category-tier child dated on or after the day they became category (their boundary, or the day an open pending downgrade began holding them), skipping a child whose switch was less than 24 h ago; alert data keys `app`/`domain`/`minutes`/`browser` of such a child created after the switch; family notifications whose title or body is not a catalogue key; protected domains and app ids in sites, apps and blocks for any child. Gauge `privacy_check_violations` (the total); one JSON log line with the counts only.
- Registry (`privacy.weekly_check`, job), `JobKind`, runner, schedule (7 days); `E1_METRICS`; Terraform alarm (Sev-1, Maximum > 0, 1 h period); runbook `privacy-invariants.md` explains it; `metrics.gaugeValue` (read for tests).

**Shared tests changed deliberately**
- `observability.test.ts` (OK-151): the flow runs the privacy check, so the new E1 metric is emitted.

**Deviations**
- "Alert data keys for a category-tier child" counts alerts written after the child's switch: alerts from before it legitimately hold detail and are shaped at read (OK-133).
- A detail row's date (not an insert time: usage tables have none) decides the 24 h tolerance.
- Firing the alarm in staging and paging on-call stays the beta-gate check (E4 OK-412); the Terraform plan test here is the static check of the alarm's definition, as OK-151's.
- The usage-table lint (OK-105a) lists `modules/privacy/weekly-check.ts` beside the seed's privacy assertions: it reads those tables only to count forbidden rows.

# OK-144b (Batch 2b, wave D)

Remove a child: the confirmation dialog (FR-14, NFR-15, NFR-16). Web lane, wave D, branch from `sdlc/parent-web` at `918d21b`. Wave C (OK-158) built the dialog on child settings; this item audits it against every AC and adds what was missing. No API or contract change (OK-144a's `DELETE /v1/family/children/:id {confirm_name}` as it is).

**Audit of the wave C dialog**

| AC | Built in wave C | Missing |
|---|---|---|
| 1 explanation and "type Maya" | the sentence (with "about Maya", below) as a paragraph, the field | the sentence was not the dialog's accessible description, so a screen reader heard only "Remove Maya" |
| 2 wrong name disabled; right name calls OK-144a, Family tab "Maya was removed." | yes (exact compare after trim); the e2e answered the DELETE itself | Enter in the field did nothing; composed and decomposed accents compared unequal (the API compares NFC); no test removed a child for real |
| 3 focus trapped, Escape returns focus, EN and FR, axe | Escape and focus return (native `<dialog>`), axe EN | focus opened on the close button, not the field; Tab past the last control left the dialog for the browser; FR untested |
| 4 failure: nothing changed, dialog stays open | built ("That didn't work. Nothing changed. Try again in a moment.") | untested |

**Tests added (written first)**
- Web unit `apps/web/src/lib/childSettings.test.ts` (+1): `removeNameMatches` (exact, case-sensitive, spaces around ignored, a Cyrillic look-alike refused, composed = decomposed).
- E2E `tests/e2e/specs/remove-child.spec.ts` (4 per project): AC1–AC3 keyboard only: a throwaway child "Noa" added to the Lees (Jin) through the API under the rules lock, Remove Noa opened with Enter; the dialog's accessible description is the sentence; the field has focus; six Tab and six Shift+Tab presses stay inside the open dialog; "Noah" keeps Remove disabled, "Noa" enables it (≥ 44 × 44 on phones); axe; Enter in the field sends `DELETE {confirm_name:"Noa"}` → 204, the Family tab's status "Noa was removed.", Noa gone from the list and `GET /v1/family/children`, one `child.removed` audit row. AC4 ×2: a 503 and a network failure each leave the dialog open with the alert, the typed name and Remove enabled, the URL unchanged, axe. AC3 FR: "Retirer Maya", the French description, "Tapez Maya pour confirmer", axe, "Maya ne fait plus partie de la famille." on the Family tab, no raw key, no `[i18n]` warning.

**Red → green.** Red (commit `OK-144b red`): unit 1 of 8 failed (NFC); e2e AC1–AC3 and FR failed on the three projects (no accessible description); AC4 passed already (built in wave C). Green: unit 8/8; `remove-child` and `child-settings` 39/39 on the three projects. Test correction in green: the removed child's `users` row is on OK-161's keep-list, so the e2e asserts the family list and the audit row instead of the row's absence.

**What was built**
- `ChildSettings.RemoveChild`: the sentence is the dialog's `description` (`aria-describedby`); the field sits in a form whose submit is Remove (`type="submit" form=…`), so Enter removes once the name matches; `removeNameMatches` (NFC, trimmed, non-empty) decides; the name sent is NFC-trimmed.
- `ui/Dialog` (shared by every dialog and sheet): Tab and Shift+Tab wrap inside the dialog; after `showModal()` an element marked `data-autofocus` takes focus (else the browser's first control, as before).

**Decisions**
- "No gendered pronouns: Openkin stores no gender" stands: "… delete what it keeps about Maya." (EN) and "… au sujet de Maya." (FR), as wave C wrote them.

# OK-150b (Batch 2b, wave D)

Board checklists and screenshots for every E1 board (NFR-22; shared DoD 6). Web lane, wave D. No API, contract or app change: the review artifacts, the O-7 annotations on the boards, and two checks.

**Tests added (written first)**
- Web unit `apps/web/src/quality/boards.test.ts` (36): the manifest `docs/design/review/boards.json` lists exactly the ten E1 boards (ParentToday, ChildDay, Rules, Requests, Activity, TeenActivity, AddChild, ConnectDevices, Protection, AllowRemoval; the child phone and computer boards are E2/E3), each with its board file; per board, `docs/design/review/<Board>.md` links the board, has the sections Section order, Copy, Tokens, States and Screenshots, at least 8 checked items and no unchecked one, and links a PNG per profile whose width is twice the profile's CSS width (scale 2: 2560, 780, 824); the fourteen O-7 annotations (`O-7.1` – `O-7.14`) are each on their board as `<p data-annotation="…">` outside the drawn `<x-dc>` frame.
- E2E `tests/e2e/specs/board-review.spec.ts` (11 per project): the manifest and the spec name the same boards; per board, the screen in the board's state (Maya's request mocked on Today and Requests; the Protection device list mocked to the board's two states, so removal-protection.spec's writes don't change it; Add a child typed as on the board with the clock fixed), the board's copy that the checklist marks as matching (in the open sheet, else in `main`), axe 0 serious/critical, and the screenshot at device scale factor 2 (phones: the viewport the board frames; desktop: the full page; a sheet as it sits). `BOARD_SCREENSHOTS=1` writes them into `docs/design/review/screenshots/<Board>/<project>.png`; otherwise they are attached to the report. Requests checks its answers after the shot: in the card on desktop, in the sheet on phones.

**Red → green.** Red (commit `OK-150b red`): unit 34 of 36 failed (no checklists, screenshots or annotations). The e2e's first run with each board's own copy failed 15 of 33: ChildDay ("of 3 h" on one line with the time, "Sites and videos", "Always allowed"), TeenActivity ("Blocked attempts still show."), Protection (the footer's "and Maya or Leo"), and on phones the copy looked for outside `main` and the Requests answers in the sheet. Those are the checklists' deviations (PRD wins or recorded); the spec now asserts the app's copy where it matches the board. Green: unit 36/36; `board-review` 33/33 on the three projects.

**What was built**
- `docs/design/review/`: `boards.json` (boards, routes, stories, projects, the O-7 annotation map), ten checklists (`<Board>.md`), thirty screenshots (4.5 MB).
- Annotations on nine boards (`docs/design/screens/*.dc.html`, an `<aside data-annotations>` after `</x-dc>`, outside the canvas frame): TeenActivity O-7.1 – O-7.3, Activity O-7.4, Requests O-7.5 – O-7.6, Rules O-7.7, ChildDay O-7.8, ParentToday O-7.9 (the bell, Family tab, child settings and `/connect` not on boards), Protection O-7.10 – O-7.11, AllowRemoval O-7.12, CantRemove O-7.13 – O-7.14.

**Deviations and findings for the designer**
- O-7's v1.2.2 text says CantRemove on Android is an in-app screen; design system rev 3 (PRD v1.4.3, Q-19 closed; commit `acc8d01`) made it Openkin's guard sheet again, as the board draws it. O-7.14 records the later decision.
- Still open on the boards (annotated, not drawn): the macOS "managed" notice on Protection (O-7.11), the step-up prompt on AllowRemoval (O-7.12; the bottom confirm button is drawn), the computer CantRemove sheet (O-7.13).
- Recorded, not changed: the Protection footer ("we tell you." vs the board's "we tell you and Maya or Leo."); the AddChild and ConnectDevices boards' "she" (Openkin stores no gender); Rules' Pause section and save bar, not on the board; Connect lists computers first.
- CantRemove is annotated but has no checklist or screenshot: it is a child device board (E2).

# Bell a11y: more than nine unread (Batch 2b, wave D)

With more than nine unread notifications the bell showed "9+" but was named "Notifications, 12 unread": axe `label-content-name-mismatch` (serious; WCAG 2.5.3 Label in Name) in `apps/web/src/components/shell/NotificationBell.tsx`. The seed leaves one unread to stay clear of it; the tests make the state themselves. Web lane, wave D; no API change.

**Tests added (written first)**
- Web unit `apps/web/src/lib/notifications.test.ts` (+1): `bellLabel` for 9, 10 and 42 ("Notifications, 9 unread", "Notifications, 9+ unread"), French ("Notifications, 9+ non lues", "Notifications, 3 non lues"), and every label contains its badge.
- E2E `tests/e2e/specs/bell.spec.ts` (+2 per project, EN and FR): under the requests lock, twelve unread rows for Marc written as `notify()` writes them (one Sam category alert as the reference); the button named "Notifications, 9+ unread" / "…9+ non lues", its text "9+", axe 0 serious; the panel's description is the exact count ("12 unread" / "12 non lues"). Marc's bell, so the specs running axe as Ana meanwhile never see the state.

**Red → green.** Red (commit `Bell a11y red`): unit 1 failed; e2e 6 of 6 (no button named with 9+). Green: unit 18/18 (notifications, shell); `bell` 18/18; full suite below.

**What was built.** `bellLabel(unread, tr = t)` names the bell with the badge's own words ("9+" past nine); the exact count stays in the panel's description. The translator argument lets the unit test check French.

# Wave D (web lane) final runs

`pnpm -r typecheck`, `pnpm lint`, web build (in the e2e setup), contracts 312, API 946 (+2 todo, 93 files, `openkin_test_2bdw`), web unit 569 (51 files); `pnpm e2e` 664 passed, 11 skipped (the `fixme` Batch 2 journeys), 0 failed, 0 flaky (desktop-chromium 222, iPhone 14 221, Pixel 7 221; `openkin_e2e_2bdw`, ports 4561/3561); `pnpm e2e:slice1` 1 passed.

# OK-163b (Batch 2b, wave D)

Removal protection: the attempt alert and the `removal` request (FR-7, FR-38 case (d), FR-87, FR-28, FR-34; ADR-0016; architecture §16.1; code counsel v1.2 CC-6, CC-8, CC-9, CC-11; Batch 2 CCb-5). Server lane, wave D, branch from `sdlc/parent-web` at `918d21b`. Private test database `openkin_test_2bds`; Rust `CARGO_TARGET_DIR=agent/target/2bds`.

**Tests added (written first)**
- `packages/contracts/test/removal-attempt.test.ts` (16): `removal_attempt` is an alert kind; its detail data `{attempt, count, last_at, admin_removal?}` (`admin_removal` iff `admin_uninstall`; no app; count ≥ 1); the category form `{count, last_at, admin_removal?}` refuses the attempt kind; the DTOs; `device_silent {after: removal_approval|removal_code}` and `informational`; CC-6 `event_id` (UUID), any short-code kind accepted (`storedAttemptKind` → `other`), an extra field still refused; `deviceEventsResponse` `{accepted, results[{result, event_id?}]}`; `device-request.v1` kind `removal` (note only); `REMOVAL_REQUEST_LIFETIME_MS` = 24 h; `RequestDTO.device_id/device_name`; `removalApprovalRequest {request_id?}`; email templates `removal_request`, `removal_approved`.
- Shared fixtures: new `device-events.v1.json` (3 valid, 5 invalid, a response; registered in `contracts.json` with Rust `device-events.v1` / `device-events.v1.response`); `device-request.v1.json` + a removal ask (valid) and two invalid (minutes, target); `alert-list.v1.json` + a valid list of attempt alerts (an under-13's naming the kind, a teen's counting only, an admin removal, an informational silence) and two invalid (a teen's attempt naming the setting, a count of 0).
- Rust: `contract_fixtures.rs` (`AlertKindT::RemovalAttempt`, `AttemptKindT`, `SilenceAfterT`, the new fields, count ≥ 1 and `last_at` checks; `DeviceEventsRequest` / `DeviceEventsResponse` registered and round-tripped); `family_requests::tests::ok163b_a_removal_request_carries_the_note_only`.
- `apps/api/test/removal-attempt.test.ts` (24), two families, Maya (under 13, two computers), Sam (13), Bo (family B):
  - AC1: one alert inline (≤ 5 s), `{attempt:'uninstall', count:1, last_at}`, both parents' bell notices (keys only), the child's devices woken (`child_inbox`), `tamper_alert_latency_seconds{case=d}` observed; on the parents' list and the child's other device the same item; a second and third attempt within 24 h counted on the open alert (count 3, `last_at` the latest), no new alert or notice, devices woken again; after 24 h a new alert; one batch of two → count 2; another device its own alert; `admin_uninstall` its own alert with `admin_removal`, never counted with blocked attempts; Sam's alerts store and read `{count, last_at[, admin_removal]}` only (no `vpn`/`permission` anywhere, bell included); a detail alert read after the child became a teen loses the kind; bell keys `notify.alert.removal_attempt` and `…removal_attempt.admin_uninstall`; two-family isolation.
  - CC-6: a result per event; a resend with the same `event_id` is `duplicate` (stored and counted once), the same id from another device is its own; an unknown kind stored and alerted as `other`; `device_events_total{kind, result}`.
  - AC2 / CCb-5: 201 when asking is off and beside an open time request, expires 24 h later; a second open removal from the same device 409 `request_open` (and the DB index `time_requests_one_open_removal`), the other device may ask; 10 asks already today → a removal is still 201 (11 counted), a time ask 429; the parents' notices use `removal_request` with no child data; the request names its device; the bell `notify.request.removal` without the note; "Not now" answers it with the CCb-4 outcome, approve via the answer route 422.
  - CC-9: `POST …/removal-approvals {request_id}` approves and closes the request in one transaction (status `approved`, `answered_by`), `device_removal_approvals.request_id` and the audit `request_id`; the device reads `approved`; the co-parent (only) gets `removal_approved`; a second Allow 409; the code route with `request_id` closes it too; another device's request or a time request 409, another family's 404, a malformed id 400, nothing approved; Bea sees and answers only her own.
  - CC-11: `removal_approvals_total`, `removal_code_views_total`, `removal_started_total{via, result}`, `step_up_required_total{route}`.
  - AC3 / CC-8: an approval with no `removal-started` and a silence 31 min later → one `device_silent {after:'removal_approval'}`, read as `informational: true`, in the bell as `notify.alert.device_silent.after_removal_approval`, no email job, still one per 24 h; a shown, unused code → `{after:'removal_code'}`; no approval, or one older than 24 h → the usual alert, emailed (one job per parent).
  - Retention: `device_removal_events` 90 days by `received_at`.
- Red: contracts 28 failed; Rust `contract_fixtures` did not compile (no `DeviceEventsRequest`); API 25 failed (plus the two changed shared tests).
- Green: contracts 332; API 982 + 2 todo (94 files; was 946 + 2 todo, 93 files); web 531; Rust `rd-agent-core` all passed, clippy `-D warnings` and fmt clean.

**What was built**
- Contracts: `alerts.ts` (`removal_attempt` kind and data, `SILENCE_AFTER`, `REMOVAL_ATTEMPT_COUNT_MAX`, DTO fields `count`, `last_at`, `admin_removal`, `after`, `informational`, detail-only `attempt`); `removal-protection.ts` (`STORED_REMOVAL_ATTEMPT_KINDS`, `storedAttemptKind`, tolerant `removalAttemptEvent` with `event_id`, `deviceEventsResponse`, `DEVICE_EVENT_RESULTS`, `removalApprovalRequest`); `device-requests.ts` (`removalRequestV1` in the union, `REMOVAL_REQUEST_LIFETIME_MS`); `requests.ts` (`device_id`, `device_name`); `engine.ts` (two templates); `FAMILY_WIRE_CONTRACTS` `device-events.v1` and `.response`. JSON-schema snapshots: two new, four additive (`alert-list.v1`, `device-request.v1`, `device-request-list.v1`, `request-answer.v1.response`).
- Rust (`rd-agent-core`): `api::DeviceRequestKind::Removal` (Validate: no minutes, no target), `family_requests::removal(note)`; `api::DeviceEvent::RemovalAttempt {kind, at, event_id}`, `DeviceEventsRequest` (Validate: 1–50, short-code kind, RFC 3339 time), `DeviceEventsResponse`, `DeviceEventResult`, `DeviceEventOutcome`, `REMOVAL_ATTEMPT_KINDS` (types for OK-221 / OK-511; the agent sends no events yet).
- Migrations **110_removal_attempts.sql** (`device_removal_events.event_id` + unique `(device_id, event_id)`, kind `other`, a `received_at` index; `time_requests_one_open_removal`; `notifications_email_template_check` + the two templates, NOT VALID) and **111_removal_attempts_validate.sql** (no-transaction VALIDATE).
- `alerts.alertsWriter.removalAttempt` (advisory lock per device; the open alert of the same class — attempt or admin removal — younger than 24 h gets `count + 1` and the latest `last_at`, wakes the devices, notifies no one; else a new alert through the one writer, tier form by the writer); `TAMPER_CASE.removal_attempt = 'd'`; `AlertWrite.occurredAt` (the latency is timed from the device's event time); `deviceSilent` looks for an unstarted approval (app first) or shown code of the last 24 h and writes `{after}`; an informational silence is in-app only. `visibility.shapeAlert` keys + `informational`; `family-bell` keys.
- `removal.recordDeviceEvents`: one DB time for the batch, `INSERT … ON CONFLICT (device_id, event_id) DO NOTHING`, a result per event, the alert inline; `approveRemoval` / `showRemovalCode` take `{request_id}` (`closeRemovalRequest`: lock, 404/409, `approved`, outcome alert), set `device_removal_approvals.request_id`, audit it; an approval tells the co-parent (`removal_approved`); counters; `assertStepUp(…, route)`.
- `requests.createDeviceRequest`: a `removal` skips FR-28 and the one-open-per-child rule, is one open per device, counted but never refused by the cap, 24 h, `removal_request` notices. `REQUEST_SELECT` joins the device name; `shapeRequest` names the device of a removal request.
- Catalogue EN/FR `notify.family.removal_request.*`, `email.family.removal_request.*`, `…removal_approved.*`; `FAMILY_EMAIL_PATH`; retention `device_removal_events` 90 days.

**Shared tests changed deliberately**
- `removal-protection.test.ts` (OK-163a AC10): the events answer has `results`; an unknown short-code kind is now stored (as `other`), so the refusal case uses a non-code kind.
- `packages/contracts/test/removal-protection.test.ts`: same for the zod schema; `alerts.test.ts`: the kinds list adds `removal_attempt`.
- `family-email-guard.test.ts`, `integration/family-email-privacy.test.ts` (OK-159): the registry and the sendable keys add `removal_request` and `removal_approved` (9 sendable).
- `seed-v2.test.ts` (OK-147) and the seed's coverage check: `removal_attempt` is not seeded, so it is left out of "every kind".

**Deviations**
- The alert's `created_at` and its 24 h window are the server's (database) time of receipt; the device's time of the attempt is `last_at`, and `tamper_alert_latency_seconds{case=d}` is timed from it (so an offline device's late report shows as latency).
- An administrator's removal (`admin_uninstall`) is its own alert, counted apart from the blocked attempts, so "Openkin was removed by an administrator of <device>" is never folded into "tried to turn off".
- A removal request counts toward the 10 a day and is never refused by the cap (CCb-5's suggestion; the owner is to confirm). It lasts 24 h (contract constant), not until local midnight. No minor bump: `removal` is a new kind; an older server refuses it at `kind`.
- The silence sweep is still OK-207: AC3 is built in the sweep's writer (`alertsWriter.deviceSilent`) and tested by calling it. The attempt-alert E2E and the web wording of the new keys (`notify.alert.removal_attempt[.admin_uninstall]`, `notify.alert.device_silent.after_removal_*`, `count`, `admin_removal`, `informational`) are the web lane's (OK-164); until then the web falls back to its generic alert text.
- CC-11's counters are emitted but not in `E1_METRICS` (that registry requires an alarm and a runbook; dashboards and paging are the E4 ops story). The seed is unchanged: it skips `removal_attempt` so the e2e alert counts stay as they are.

# OK-143 (Batch 2b, wave D)

A teen who never acknowledges a downgrade (FR-4, E14; PRD Q-18 assumption A-1, recheck N-5). Same branch and database. Most of the rule was built by OK-142b (delivery sets `effective_at = delivered_at + 7 days`; the apply job ignores `acknowledged_at`); this story pins it with frozen-clock tests and adds the keys the device and the parents read.

**Tests added (written first)** — `apps/api/test/downgrade-unacknowledged.test.ts` (6), Sam (two devices' worth of tests on one laptop), Leo (no device), Zoe (a laptop that stays behind):
- Keys: `RULES_NOTICE_KEYS` (`notice.downgrade`, `notice.downgrade_cancelled`, `notice.downgrade_applied`); EN "Your settings changed on {date}. Your parents can now see more detail." and FR; every key worded in both; `rulesNotice` takes only its kind's key. `DOWNGRADE_STATUS_KEYS` (`family.downgrade.waiting_for_device` "Waiting for {name}’s device to show this change.", `family.downgrade.takes_effect`), EN and FR.
- AC1: delivery on day 0 → `effective_at = +7 days`; the open notice carries `message_key: 'notice.downgrade'`; the parents' pending change says `takes_effect`; nothing a minute before day 7; at day 7 applied with `profile.downgrade_applied {acknowledged: false}`; the next signed rules carry `{kind: 'downgrade_applied', change_id, applied_at, message_key: 'notice.downgrade_applied'}` and tier `detail`.
- AC2: Leo (no device): 202 with `effective_at: null` and `waiting_for_device`; 30 days later still pending, nothing delivered or applied; the same on `GET …/children/:id`. Zoe's laptop reports a revision before the notice: no delivery and no apply 20 days later.
- AC3: acknowledged on day 2: `effective_at` unchanged; not applied on day 6 or a second before day 7; applied at day 7 with `acknowledged: true`.
- Rust: `family_rules::tests::ok143_the_applied_notice_carries_its_catalogue_key` (`RulesNotice.message_key`, absent from an older document).
- Red: 8 failed (the keys and the two OK-142 tests below); Rust did not compile.
- Green: API 988 + 2 todo (95 files); contracts 332; web 531; Rust 331 lib tests and the integration tests, clippy and fmt clean.

**What was built**
- Contracts: `RULES_NOTICE_KEYS`; `rulesNotice.message_key` (optional, refined to its kind's key; `family-rules.v1` JSON-schema snapshot additive; the no-stealth allow-list entry for `notice` now names it); `DOWNGRADE_STATUS_KEYS`; `PendingChangeDTO.message_key` (optional in the type so older fixtures still compile; the server always sends it).
- `downgrade.rulesNoticeFor` adds each notice's key; `service.pendingDTO` adds the status key (waiting while `effective_at` is null). Catalogue EN/FR: the two statuses and the three device notices (the device's own words are E2 OK-203; the server catalogue holds the reference text).
- Rust: `RulesNotice.message_key: Option<String>`.

**Shared tests changed deliberately**
- `downgrade-notice.test.ts` (OK-142b AC1, AC3) and `downgrade.test.ts` (OK-142a AC3): the signed notices carry `message_key`.

**Deviations**
- The parents' DTO carries the key, not the sentence: the web words it (it already shows "waiting" from `effective_at`, OK-158); the web lane can switch to the key.
- The assumption itself (A-1) is unchanged and still pending the owner (Q-18); a different answer changes `deliverDowngradeNotice` / `runApplyPending` and these tests only.

# OK-153 (Batch 2b, wave D)

Performance budget with 10k families (NFR-10, NFR-11; code counsel Batch 2 CCb-12, which closes CR2b-14). Same branch and database; the perf runs used their own database (`openkin_perf_2bds`, dropped afterwards).

**Tests added (written first)**
- `apps/api/test/perf-write-load.test.ts` (7, in the normal suite): `device_rate_buckets` and `device_leases` are `UNLOGGED` with `fillfactor=50`; `takeDeviceToken` is one statement per take, still 429 when empty and refilling at the rate; an unchanged heartbeat within 5 minutes doesn't rewrite `last_seen_at`, a state change does at once, and after 5 minutes it does; the parents still see the device online between writes; three plan tests (`EXPLAIN` with sequential scans priced out): each folded usage subquery (`FOLDED_SQL`: screen time, categories, apps) reaches its table's index with `child_id` in the index condition.
- `apps/api/test/perf-budget.test.ts` (3, **opt-in**: skipped unless `PERF_FAMILIES` is set) with the generator `apps/api/test/perf/generate-families.ts`: AC1 reads p95 ≤ 300 ms (Today, a child's day, activity 7 d, rules; 40 sampled families' parents × 3 rounds, 8 in flight, one warm-up each); AC3 50 runs of rule save → device sync wake → signed fetch → heartbeat at that revision (p95 ≤ 60 s) and device ask → the parent's bell shows it (p95 ≤ 10 s); CCb-12 write load (`PERF_AGENTS` = 400 generated devices × 3 simulated minutes: heartbeat, usage upload, a held sync; 16 in flight; p95 ≤ 300 ms for heartbeat and usage).
- Red: `perf-write-load.test.ts` failed to load (no `FOLDED_SQL`, no `LAST_SEEN_WRITE_MS`); the opt-in harness passed at 30 families once the generator worked (it measures, it builds nothing).
- Green: API 995 + 3 skipped (the opt-in harness) + 2 todo (97 files).

**What was built**
- Generator (test code, not in the API bundle; refuses `NODE_ENV=production`): set-based SQL on the owner connection in batches of 500 families: organizations, subscriptions, two parents (one shared password hash), 2.2 children (birth years 2011–2019, a third teens), consent verified, two devices per child (callable: a credential per device and one shared test Ed25519 key, `PERF_DEVICE_KEY`), 30 days of screen time and three categories per device-day, three apps and two sites per device-day for under-13s only (the detail guard stays on). Ids are md5-derived v4 UUIDs (`pg_temp.perf_uuid`), so the harness and k6 find them.
- Migration **112_hot_tables_unlogged.sql**: `device_rate_buckets` and `device_leases` `SET UNLOGGED, SET (fillfactor = 50)`.
- `devices/limits.takeDeviceToken`: one `INSERT … ON CONFLICT DO UPDATE … WHERE <refilled> >= 1 RETURNING`; no row → 429.
- `devices/heartbeat`: `LAST_SEEN_WRITE_MS` (5 min); the device row is rewritten only on a state change (D4's), a new agent version, floor, skew or going-offline, or when `last_seen_at` is 5 minutes old. The rest of the heartbeat (receipts, propagation, delivery, alerts) runs every time.
- `visibility.FOLDED_SQL` exported for the plan test.
- Staging: `infra/perf/k6/family-reads.js` (constant arrival rate, thresholds p95 ≤ 300 ms per route), `infra/perf/lighthouse/lighthouserc.cjs` (Moto G-class, Slow 4G, 5 runs; LCP ≤ 2.5 s, TBT ≤ 200 ms as the lab proxy for INP), `infra/perf/README.md`. CI job `perf-1k` (push to `main`): `PERF_FAMILIES=1000` on the harness.

**Numbers (this machine: one Postgres 16, the API in-process via `app.inject`; ms)**

| Families | Generated | Today p50/p95 | Day p50/p95 | Activity p50/p95 | Rules p50/p95 | Heartbeat p95 | Usage p95 | Save → applied p95 | Ask → bell p95 |
|---|---|---|---|---|---|---|---|---|---|
| 30 | 2 s | 55 / 143 | 45 / 60 | 43 / 64 | 32 / 48 | 84 | 121 | 80 | 41 |
| 1,000 (2,200 children, 4,400 devices, 0.97 M usage rows, 238 MB) | 57 s | 50 / 103 | 37 / 69 | 35 / 54 | 32 / 50 | 66 | 105 | 72 | 43 |
| 3,000 (6,600 children, 13,200 devices, 2.9 M usage rows, 699 MB) | 185 s | 48 / 99 | 41 / 69 | 40 / 57 | 38 / 51 | 78 | 123 | 67 | 40 |

All within budget (300 ms; 60 s; 10 s) with a wide margin, and flat from 1k to 3k families (every read is an index range per child; the plan test pins it). A held sync (200 ms hold here) answered in 234 / 269 ms p50/p95.

**Deviations**
- **10k families was not run on this machine**: it has 2.8 GB of free disk and 10k families is about 2.4 GB plus WAL. The generator scales linearly (≈ 1 min per 1k families, 240 MB per 1k), the latencies did not move from 1k to 3k, and AC1's measurement of record is the k6 run in staging (architecture §7.1), as the story says. Run: `PERF_FAMILIES=10000 … vitest run test/perf-budget.test.ts`.
- AC2 (Lighthouse) and the staging k6 runs are configured, not run here (no staging, no Lighthouse in this environment); lab Lighthouse cannot measure INP, so TBT is asserted and INP p75 is the RUM check.
- AC3 here is the server path with a simulated device (in-process); the real agent's end of it is the slice-1 harness (`pnpm e2e:slice1`), green at the end of this wave. The device write-load driver is Node, not k6: device calls are Ed25519-signed (OK-111) and k6 has no Ed25519.
- CCb-12's midnight refetch jitter (agent, amends OK-115a AC5) is not done here: it changes the agent's schedule and its AC; left for the E2 agent work (OK-204/OK-207 sweep) with the amendment.

**Wave D (server lane) final runs.** `pnpm -r typecheck`, `pnpm lint` green; API 995 passed + 3 skipped (the opt-in perf harness) + 2 todo (97 files); contracts 332; web 531; Rust `rd-agent-core` (331 lib + integration tests), clippy `-D warnings`, fmt clean. `pnpm e2e` 613 passed, 11 skipped, 0 failed; `pnpm e2e:slice1` 1 passed; `scripts/e2e-agent.sh` E2E OK.
- **Shared e2e spec changed deliberately:** `tests/e2e/specs/removal-protection.spec.ts` (OK-164) marks read, at its end, the co-parent notices its own device caused (turned on, code viewed, and OK-163b's new "removal allowed"). The first full run had 4 iPhone-14 Rules specs fail on axe `label-content-name-mismatch`: Marc's bell reached 10 unread ("9+" badge not in the accessible name), the known bell finding of wave C, one notice over the edge because of the new co-parent approval notice. The bell's own fix stays the web lane's.


# Batch 2b gate fixes, lane 2

Alerts, notifications, the bell, the privacy check, the web alert wording and the `notifications` indexes, from the Batch 2b Phase 4 gate (code counsel CCc-4 – CCc-8 and CCc-10 in part; code review 1 CR1c-1 – CR1c-5, CR1c-8, CR1c-10, CR1c-11; code review 2 CR2c-3, CR2c-7). Branch from `sdlc/parent-web` at `fb5cd70`. Private databases `openkin_test_fix2` (API) and `openkin_e2e_fix2` (e2e, API 4591, web 3591), dropped at the end. Migrations **125** and **126**. Lane 1 (device identity, links, rebound, downgrade internals, child deletion, device-row erasure, migrations 120–124) works in parallel: this lane changed `modules/devices` not at all, `family/downgrade.ts` by one argument (CCc-10's `{isolate: true}`), and `family/erasure.ts` not at all (CCc-8's plan test shows its notification delete already reaches an index once 126 exists).

## CCc-5: real words for every alert and notice key

- **Red** `c6b9b9d`: `packages/contracts/test/alert-message-keys.test.ts` (5), `apps/web/src/lib/alert-keys.test.ts` (8), `apps/api/test/alert-keys.test.ts` (2) all failed on missing exports.
- **Green** `7d091cb`.
- **Contracts** (`alerts.ts`, `engine.ts`; constants and a function, no wire shape, so no JSON-schema snapshot changes):
  - `ALERT_MESSAGE_KEYS: Record<AlertKind, readonly string[]>` lists every bell/list key, with its variants: `removal_attempt[.admin_uninstall]`, `device_silent[.after_removal_approval|.after_removal_code]`, `device_reenrolled.left|.joined` (CCc-4), the limit rules and the outcome decisions.
  - `allAlertMessageKeys()` flattens that list. `alertMessageKey(row|dto)` is the one rule from an alert to its key. It replaces the bell's private `alertKey`; `family-bell.bellMessageKey` now calls it.
  - `REQUEST_MESSAGE_KEYS` is `notify.request.<kind>` for each kind. `FAMILY_NOTICE_KEYS` lists each family template's `notify.family.<t>`, plus `removal_protection_changed.on/off`.
- **Tests that make it impossible to forget a key:**
  - web: the test's sample table must equal the listed keys. Each sample maps back to its key. No listed key falls to `fam.alerts.other` or to the server's generic text, in EN or FR, and FR ≠ EN.
  - API: every `FAMILY_NOTICE_KEYS` title and body is in both server catalogues, worded apart.
- **Words, EN/FR** (`lib/alerts.ts`, `lib/notifications.ts`, catalogues):
  - "Leo tried to turn off Openkin on Leo’s tablet". The body is "Openkin stayed on.", or "3 attempts, the last at 4:58 pm. Openkin stayed on." from `count` and `last_at`. The words are the same for a teen, and the detail form's `attempt` is never shown.
  - "Openkin was removed by an administrator of Maya’s MacBook".
  - "<device> stopped checking in after you allowed its removal" / "…after a parent code was shown", with "Openkin was probably removed while it was offline. There’s nothing else to do."
  - A removal request's outcome reads "Ana allowed Openkin to be removed from Leo’s device" / "For 10 minutes, on that device only."
  - The bell (no device name, CCb-15): "Leo tried to turn off Openkin on a device", "Openkin was removed by an administrator of Leo’s device", and the two informational silences.
- **Emails** stay the generic templates (`needs_attention`, `removal_request`, `removal_approved`). They carry no child data, and `FAMILY_NOTICE_KEYS` pins their server text.
- **Shared test changed deliberately:** `apps/web/src/lib/bell.test.ts` "every kind has words": `device_reenrolled` → `.left` and `.joined`. The plain key no longer exists.

## CCc-4: the family whose device left is told like a tamper alert

- **Red** `3afa772`: `apps/api/test/reenrolled-alert.test.ts` (3). A's two parents get no email, so it failed. The `.left` key test already passed after CCc-5.
- **Green** `dcece9f`.
- **What changed:**
  - `alerts.emailed(kind, data, deviceId)` adds a second email case beside the tamper cases (unless informational): `device_reenrolled` about the family's **own** device (`device_id` set). That is the alert `deviceReenrolledJob` writes for family A.
  - B's alert from the link (no device) stays in-app.
  - The email is `needs_attention`, 10 minutes later, only if unread. It carries no child data (tested: no child, device or other-family name).
- **Words:** A reads "Ava’s laptop is no longer connected to your family" / "It was connected in another Openkin account. If you didn’t expect this, remove it from Connect devices." B reads "… was connected to your family" / "It was connected in another Openkin account before.". The bell reads "Ava’s device is no longer connected to your family". All EN/FR.
- **Keyed for lane 1:** the side is the alert's `device_id`.
  - A's writer (`deviceReenrolledJob`) is about its own device.
  - B's (the link's) has none.
  - Whatever event lane 1 makes end A's device should keep raising A's alert through `deviceReenrolledJob`, or through any `device_reenrolled` write with A's `device_id`.
  - The alert DTO is unchanged, so neither the Rust fixture nor its types change.
- **Not done here:** the FR-38 table row in the PRD (counsel's "add (e)") is the owner's document.

## CCc-6: "Review, then Allow" closes the removal request

- **Red** `3c94704`:
  - API: `removal-request-close.test.ts` CCc-6 block (3; 2 failed: an approval or code view without `request_id` left the request open).
  - Web: `lib/removal-review.test.ts` (4, all failed) and `components/family/requests.test.tsx` (the Review link).
  - E2E: `tests/e2e/specs/removal-review.spec.ts` failed at the URL. The web build type-checks the test files, so the new unit file was moved aside for that run.
- **Green** `227da07`.
- **API** (`family/removal.ts`):
  - Without `request_id`, an approval or a code view answers the device's open `removal` request (`openRemovalRequest`; at most one, index 110), in the same transaction.
  - The other parent's Not now is then 409 `already_answered`. The child never reads "Not now" during an open window.
  - The stale comment in `answerRequest` is fixed. The 422 for `approve` there stays (Allow needs step-up).
- **Web:**
  - `lib/removal.reviewHref` → `/family/protection?device=<id>&request=<id>`. `removalReview(params)` reads it back.
  - The Protection page opens the Allow sheet once on that device and passes `requestId`.
  - `rd.family.approveRemoval(id, requestId?)` and `removalCode(id, requestId?)` post `{request_id}`.
- **E2E** (desktop only, one run):
  - Marc has the request open.
  - Ana: Requests → Review → Protection with the sheet on Maya’s MacBook, axe clean → Allow. The DB shows the request `approved` by Ana and the approval's `request_id`.
  - Marc taps Not now: "Ana already answered: Allowed", no buttons, axe clean.
  - Both parents' Requests read "Allowed".
  - It holds the requests write lock and a new **removal lock** (`holdRemoval`, 124_002).
- **Shared tests changed deliberately:**
  - `removal-protection.spec.ts` holds the removal lock while it works on Maya’s MacBook.
  - `requests.test.tsx` expects the new href.

## CCc-7: a flapping extension notifies once per 24 h

- **Red** `5ef9ae2`: `apps/api/test/alerts-reopen.test.ts` (4; 3 failed: 6 notices for 3 flaps, a read item stayed read, 2 emails after the extension came back at 2 minutes).
- **Green** `420adaa`.
- **What changed:**
  - A reopen (`once24h`) writes no notification and no email. It marks the alert's existing bell items unread, and still wakes the child's devices.
  - `sendFamilyNotificationEmail` skips a `family_alert` row whose alert has `closed_at` set at send time.

## CR1c-1: a reopened alert takes the new event's data

- **Red** `54b72ef`: three more tests in `alerts-reopen.test.ts`, all failed. They cover a silence, back online, an approval, then a silence again; an informational silence reopening as a plain one; and Chrome off, back, then Edge off.
- **Green** `42b3d31`.
- **What changed:**
  - The reopen stores the new event's data in the child's tier form now (`tierForm`, shared with `write`) and updates `tier_at_write`.
  - A silence after an approval reads `after: removal_approval` and `informational`, with the bell key `…after_removal_approval`, and queues no email.
  - Edge's alert names Edge.
  - Defined: an informational alert that reopens as a tamper case (the approval no longer counts) notifies and emails then, because it was never emailed.
- In the green commit, the test's extension states were typed as the contract's (`installed_enabled`, `alive`).

## CR1c-3: a teen's limit-alert key holds the category

- **Red** `9fdf33f`: `apps/api/test/limit-alert-key.test.ts` (2).
  - Two limited Games apps make one alert, keyed `…:app_limit:games`, with no app id. This passes on the code and kills mutant X1.
  - The database refusing an app id in the key failed.
- **Green** `24a22ce`: **migration 125** `family_alerts_category_key`.
  - A category-tier `limit_reached` row's `dedupe_key` must end `:daily_budget` or `:app_limit:<category>` (the eight `PRODUCT_CATEGORIES`).
  - It is a family-only table, so there is no lock concern. A rollback note is included.
- **Shared tests and seed changed deliberately:**
  - The dev seed's limit keys end in the category.
  - `privacy-weekly-check.test.ts`'s planted category row is keyed `k2:app_limit:games`.
  - The e2e planted rows (`ec9d0a8` bell.spec, and the requests-alerts spec in `18e34ce`) end in `:app_limit:<category>`.

## CR1c-4 / CR2c-7: closing a removal request resolves its notices, and a second code view is no dead end

- **Red** `d106c06`: `removal-request-close.test.ts` (4; 3 failed: 2 unread notices left after an Allow or a code view; a second code view was 409).
- **Green** `9b9c875`.
- **What changed:**
  - `requests.resolveRequestNotices` is exported and called by `closeRemovalRequest`, the third path to a closed request.
  - Defined behaviour: a **code view** with the `request_id` of a request already approved by this device's approval or code view is idempotent (FR-87). It returns the code again (the same step's code), writes no second outcome and is audited with the request id.
  - A code view for a request answered Not now, or expired, is still 409.
  - A second **Allow** for the same request stays 409, as the OK-163b test pins.

## CCc-8: indexes on `notifications`, and retention only where there is something to delete

- **Red** `4d7de5c`: `apps/api/test/notifications-plan.test.ts` (5, all failed). These are plan tests in OK-153's manner: `EXPLAIN` with `enable_seqscan = off`, asserting the index and an `organization_id` index condition.
- **Green** `d1ea003`:
  - **Migration 126** (no-transaction, CONCURRENTLY, `IF NOT EXISTS`) builds `notifications_org_created (organization_id, created_at)` and `notifications_ref (organization_id, ref_type, ref_id) WHERE ref_id IS NOT NULL`.
  - The plan test covers retention's delete by age, `resolveRequestNotices`, the reopen's unread update and erasure's notice delete.
- **Retention:** `familiesToRetain` selects, in the system scope, only the families with a row past a cutoff (one `EXISTS` per `FAMILY_RETENTION` table). The hourly run opens a transaction only there.
- **Expiry** already selects only families with due requests. The answer and erasure paths are per request or per child and now reach the indexes.
- In the green commit the test setup's old row moved from a usage day to an alert: `screen_time_days` needs a device.

## CR1c-2 and CR1c-5: the weekly privacy check

- **Red** `9697bca`:
  - CR1c-2: a French child on `kidshelpphone.ca` (a CA entry) counted 1. This failed.
  - CR1c-5 (pins the code; verified red against mutants P3 `least`→`coalesce` and P4 `+ 30 days`, then restored):
    - Maya, held by an open change requested 3 days ago, with a detail row → 1; cancelled → 0.
    - Zoe, switched 39 h ago, with a browser-naming alert 30 h ago → 1.
- **Green** `6ab944e`: protected rows match `protected_resources` only in `jurisdiction_chain(child's jurisdiction)`, the predicate of ingestion and the guards (039, 045). An FR protected entry seen by the FR child counts 1.

## CR2c-3: the regional YouTube-titles flag is a kill switch again

- **Red** `16d637a`: `apps/api/test/youtube-titles-region.test.ts` (2, failed). Child on and region off still stored titles; turning the region off kept storing and showing them.
- **Green** `ac1de3d`: `family/jurisdiction.youtubeTitlesOn` is the child's flag (wave C's ingestion rule, kept) AND the region's flag now (`jurisdictionRules`). `facts.youtubeTitlesOf` is now that function.
  - It is used at ingestion, in the activity read (and its device mirror) and in the transparency `parent_sees`.
  - With the region off, nothing new is stored and the stored titles are hidden.
- **The dev seed:** `enableSeedTitleRegions(ownerUrl)` turns on CA-QC (Maya's region) through the owner connection, because no app role may write `jurisdiction_rules`. `seed.ts` calls it, and the seed tests call it with `TEST_DB`.
- **Shared tests changed deliberately:**
  - `youtube-titles-ingestion.test.ts`: "whatever the jurisdiction says now" → the jurisdiction on too.
  - `child-activity.test.ts` keeps the region on for its reads.
  - `transparency.test.ts`: off until the region is on.
  - `seed.test.ts`, `seed-v2.test.ts`, `today.test.ts`, `integration/batch1-exit.test.ts` and `visibility.test.ts` call `enableSeedTitleRegions` (the last two found by the full run, fixed in a follow-up commit).

## CR1c-8, CR1c-10, CR1c-11

- **CR1c-8** `bfaf022`, test only: in `child-activity.test.ts`, blocked tries at `988.ca` and at a protected app, planted with the guards off, are not in Maya's activity. It is red against mutant M3 (the filter dropped) and green on the code.
- **CR1c-10** `18e34ce`, e2e:
  - The who-looked mocked line pins the page clock (noon in Toronto) and is 5 minutes before it ("at 11:55 a.m.").
  - The alerts specs seed from an anchor: now, or 00:10 Toronto when the suite runs before that. They pin the page clock to it, so "Earlier today" / "Plus tôt aujourd’hui" hold at any hour.
  - No product code changed. The failure is a clock edge, shown by reasoning, not by a run at midnight.
- **CR1c-11** `5d5c8bc`: the dead `BELL_REF_TYPES` export is removed.

## CCc-10 (this lane's part): per-family isolation and the privacy check's own alarm

- **Red** `708230c`: `apps/api/test/jobs-isolation.test.ts` (6, all failed).
  - A test trigger poisons one family's `child_profiles` updates. `apply_pending` and `timezone_change` then stopped at it.
  - No `jobs_family_failures_total`, no age gauge, no alarms.
- **Green** `8999dc1`:
  - `forEachOrganization(…, {isolate: true})` catches per family. It counts `jobs_family_failures_total{kind}` and logs `{"msg":"job.family_failed","job","organization_id","code"}`: the internal id and the error code only, never the message. The others are done and the next run retries.
  - `profile.apply_pending` and `family.timezone_change` pass it. Downgrade.ts changed by that argument only.
  - The privacy check sets `privacy_check_last_success_timestamp` (dashboard).
  - `ops.gauges` (every 5 minutes) sets `privacy_check_age_seconds` from the queue's last completed `privacy.weekly_check`. It reports 10⁹ s when the check never ran.
- **E1 metrics and Terraform** (`app-metrics.tf`):
  - `privacy_check_age` is Sev-1: Maximum > 691 200 s (8 days), missing **breaching**.
  - `jobs_failures_apply_pending` and `jobs_failures_timezone` are Sev-2: Sum > 0 for 5 minutes.
- **Runbooks:** `privacy-invariants.md` (the age alarm) and `jobs.md` (both jobs, what a stall means for a family — "Sam stays a teen past the date the parents were shown" — and the privacy check).
- **Deviation:** the alarm is on the age, not on the timestamp. A gauge set once a week can't be alarmed for "8 days of silence" in CloudWatch, so the timestamp is the dashboard's and the age is the Sev-1. The test was adjusted in the green commit to expect the age only in `E1_METRICS`.
- **Not done here** (lane 1, or the E4 ops story): `family.device_reenrolled` failures, `retention.run`'s family id in its log, and an `isolate` default for every system job.

## Migrations, contracts and shared files

- **Migrations:** 125 `alert_category_key.sql` (CHECK) and 126 `notifications_family_indexes.sql` (no-transaction, CONCURRENTLY).
- **Contracts:** `ALERT_MESSAGE_KEYS`, `AlertMessageKey`, `allAlertMessageKeys`, `alertMessageKey`, `REQUEST_MESSAGE_KEYS` (alerts.ts) and `FAMILY_NOTICE_KEYS` (engine.ts). They are additive constants with no wire change: no JSON-schema snapshot or Rust fixture changes, and no Rust built.
- **Shared code touched:**
  - API: `engine/notify.ts`, `engine/family-bell.ts`, `alerts/index.ts`, `requests/index.ts` (export, comment), `family/removal.ts`, `retention/service.ts`, `privacy/weekly-check.ts`, `facts/index.ts`, `visibility/index.ts`, `family/jurisdiction.ts`, `usage/index.ts` (comment), `jobs/system-jobs.ts`, `lib/ops-metrics.ts`, `family/downgrade.ts` (one argument), `family/timezone.ts` (one argument), `seed/families.ts`, `seed.ts`.
  - Infra and docs: `infra/terraform/modules/monitoring/app-metrics.tf`, `docs/runbooks/jobs.md`, `docs/runbooks/privacy-invariants.md`.
  - Web: `lib/alerts.ts`, `lib/notifications.ts`, `lib/removal.ts`, `lib/api.ts`, `components/family/RequestsScreen.tsx`, `components/family/AllowRemovalSheet.tsx`, `app/(app)/family/protection/page.tsx`, `lib/messages/{en,fr}.ts`.
  - E2E: `tests/e2e/requests.ts` (`holdRemoval`).

## Final runs (lane 2)

`pnpm -r typecheck` and `pnpm lint` green. Contracts 337 passed (34 files); web unit 581 passed (53 files); API on a fresh database 1034 passed, 3 skipped (the opt-in perf harness), 2 todo (105 files). `pnpm e2e`: 664 passed, 13 skipped, 1 failed — `add-child.spec.ts` "a sixth child" on iPhone 14 (`apiResponse.json: Response has been disposed` inside its route mock; a spec this lane did not touch), which passed 21/21 when the spec was rerun alone. `pnpm e2e:slice1`: 1 passed, using the existing `rd-agent` binary through `E2E_AGENT_BIN` (the agent is unchanged; no Rust build).

# Batch 2b gate fixes, lane 1

Device identity, protection, downgrade and erasure findings of the Batch 2b Phase 4 gate (code counsel `04-code-counsel-batch2b.md`, code review 2 `04-code-review2-batch2b.md`, code review 1 `04-code-review1-batch2b.md`). Branch from `sdlc/parent-web` at `fb5cd70`; test-first, one red and one green commit per item. Migrations 120–123 (124 unused). Owner-default decisions are marked **Decision (owner default)** and recorded as amendment notes in the PRD (§11) and the architecture (§17, v1.2.8); they await the owner's confirmation.

## CCc-3 + CR2c-1 + CR2c-6 (Critical): another family can't end a protected device without the computer

- **Decision (owner default, FR-78/E16 vs FR-7; ADR-0013, ADR-0016).** Another family's approval never ends family A's device. A's device ends only on (a) **proof from that computer**: A's device, signed with its own device key, calls `POST /v1/device/leaving {link_request_id}` for B's request (`rd-agent login --force` sends it before re-linking), and B's enrolment from that request then completes within the hour; (b) **A's parent's word**: a removal approval (FR-87, step-up) on the held device ends it (`reenrolled`); (c) A removes the child (OK-144a). Without proof, B's enrolment completes (one device one child holds within B, 069), A's device stays active and protected, and A's parents are told (security notice and email `device_move_held`: no child, no device name, nothing of B; audit `device.move_held {device_id}`). **B is told only of a computer that left by its own proof** (`device_reenrolled {device_name}` with B's own name): B never learns whether a machine id is enrolled elsewhere (the oracle CR2c-1 names). "Both families are told what happened": A always; B only when A's device actually left by proof (telling B of a held move would be the oracle).
- **Red** (`ac4b79a`): `apps/api/test/computer-move.test.ts` 8 failed (CR2c-1's probe reproduced: B's approval alone ended A's device); `contract_fixtures` 2 failed (new `device-leaving.v1.json`, `link-request.v1.json` with the fingerprint required); `rd-agent` `ccc3_a_forced_relink_says_it_is_leaving_signed_with_the_old_key` did not compile.
- **Green** (`1d55ef8`):
  - Migration **122**: `rd_computer_rebound` dropped; `rd_computer_tombstoned(link, now)` (at approval: the tombstone hold only); `rd_computer_moved(link, now) → (ended, held)` (at enrolment, from a **used** link request of the caller's family: ends another family's device that said it is leaving for this request, holds every other, queueing `family.device_reenrolled` or `family.device_move_held` in that family); `devices.leaving_link_request_id`, `leaving_at`, `move_held_at`; the `notifications_email_template_check` gains `device_move_held` and `child_removed` (NOT VALID); **123** validates it.
  - `modules/devices/rebound.ts`: `holdIfTombstoned`, `moveComputer` (called by `enroll`), `recordLeaving`, `deviceMoveHeldJob`; `approveRemoval` ends a held device. Route `POST /v1/device/leaving` (device, signed, `vpc`), route-audience snapshot updated.
  - **CR2c-6:** `install_fingerprint` is required on `link-request.create`; an older request without one is 422 `fingerprint_required` for a family child.
  - Contracts: `deviceLeavingV1` (+response) in `FAMILY_WIRE_CONTRACTS` (snapshots added); templates `device_move_held`, `child_removed` (EN/FR catalogue). Rust: `DeviceLeaving`/`DeviceLeavingResponse`, `ApiClient::device_leaving`, `LinkRequestCreate.install_fingerprint: String` (no machine id → "Openkin can't read this computer's identity, so it can't connect it."), `setup::announce_leaving`, called by `login --force`. Fixture `device-leaving.v1.json` registered in `contracts.json` and `contract_fixtures.rs`.
- **Deviation (contract):** making `install_fingerprint` required is not additive within v1. Done as the lead asked; the `link-request.create` JSON-schema snapshot was updated by hand (the additive check would otherwise refuse it). The only clients are our agent (it always sent one when it could read a machine id) and the e2e/test helpers.
- **Shared tests changed deliberately:** every link request in the API tests and two e2e specs (`connect`, `quality-gate`) carries a fingerprint (`fixtures.newFingerprint()`, `linkChild` defaults to a fresh one); `reenrolment.test.ts` AC1 uses the proof path; the family email registry tests count the two new templates.
- **Residual:** the fingerprint stays self-asserted; it can no longer end anything, only hold a move (one notice to A). Before R2, key this on attested device keys (CCc-14).

## CCc-1 (Critical): delivered means shown

- **Amends OK-142b AC2, OK-143 and Q-18:** "the notice reached a device" now means a device **that can show it** reported the notice's revision, or the teen acknowledged it. `heartbeat.v1` minor 1 adds `capabilities` (`DEVICE_CAPABILITIES = ['downgrade_notice']`, strict enum); `deliverDowngradeNotice` runs on a heartbeat only with that capability; the acknowledgement delivers an undelivered notice. Today's desktop agent declares none (Rust `FamilyHeartbeat.capabilities`, empty), so its heartbeats start no clock and the change stays pending (the safe side); the tombstone hold follows the same rule.
- **Red** (`51e1d81`): `downgrade-shown.test.ts` 4 failed, `heartbeat.test.ts` 2 (fixture), contracts 5, Rust `contract_fixtures` 1.
- **Green** (`1da11a0`). JSON-schema snapshot `heartbeat.v1` additive. Signed `accepts` now names heartbeat minor 1 (signed fixtures unchanged: the signed shape didn't change).
- **Shared tests changed deliberately:** the downgrade tests' heartbeats declare the capability; OK-142b's acknowledgement test now expects delivery by the acknowledgement; `heartbeat.test.ts` "minor above the server's" uses 2.

## CCc-2 (Critical): the tombstone hold can't be cancelled

- Migration **120**: `pending_profile_changes.reason` (`parent_edit` | `tombstone`), backfilled from the OK-110b audit rows. `DELETE …/pending-change` on a tombstone hold is 409 `hold_not_cancellable` (`error.hold_not_cancellable`, EN/FR); a parent's replacing edit keeps the reason; a superseded tombstone hold signs no `downgrade_cancelled`. The signed `downgrade` notice of a tombstone hold carries `notice.downgrade_tombstone` (the contract refinement takes it; signed shape unchanged); the parents' sentence `family.downgrade.tombstone`. `PendingChangeDTO.reason`. Web (child settings): the banner's tombstone wording (`fam.set.pendingTombstone`, EN/FR) and no Cancel button.
- **Red** (`994eaa1`): `downgrade-tombstone-hold.test.ts` 7 failed; web 2. **Green** (`7e290b3`).
- The weekly privacy check needed no change: it already treats any open hold as category.

## CR2c-5 (Medium): the teen boundary by the database

- Migration **121**: the override in `child_profiles_tier_from()` requires `applied_txid = txid_current()` and the profile's new values to be the change's own. `rd_apply_pending_change(change, now)` (owner rd_system, **EXECUTE for rd_system only**, allow-listed) is the only path that stamps `applied_at`; `rd_deliver_pending_change(child, revision, now)` the only one that stamps `delivered_at`/`effective_at` (+7 days, never before `requested_at`). `rd_app` and `rd_platform` lose INSERT/UPDATE of `delivered_at`, `effective_at`, `applied_at`, `applied_txid` (column grants); a replacing edit clears its delivery by the trigger `pending_profile_changes_restart`.
- **Red** (`5ec9e25`): `downgrade-boundary-guard.test.ts` 4 failed (probe 2 reproduced: 2023 → 2029). **Green** (`71724ca`).
- **Shared test helper:** `env.worker` (deps on an rd_system pool, as `worker.ts`); the downgrade tests run the apply job through it.
- **Residual:** the times passed to the definers are the caller's (the database clock in production via `dbNow`; frozen in tests). The API can't apply at all; it can only deliver, never earlier than the parent's request, so nothing applies sooner than 7 days after a parent asked.

## CR2c-2 (Medium): removing a child needs step-up

- `removeChild` asserts step-up (`step_up_required_total{route: child_removal}`) before anything is written, and tells the other parents (`child_removed`: security, ref the family, no child id or name; EN/FR email). Web: the Remove dialog runs the DELETE through `useStepUp` (the removal-approval pattern).
- **Red** (`4f756b4`): `child-removal-step-up.test.ts` 2 failed. **Green** (`18fd3b0`).
- Closes the open point of architecture §16 ("device and child removal release protection without step-up"); device removal by a parent (FR-20) has no route yet.

## CR2c-4 (Medium, reproduced), CCc-15 and the OK-140 finding

- Retention now scrubs each family's `ended`/`released` devices 7 days after `lifecycle_at` (`DEVICE_SCRUB_DAYS`): fingerprint HMAC, device public key and the leaving proof set to null; counted `devices.scrubbed`. The rows stay (an inherited Track table whose delete cascades, OK-404); an erased child's keep "Erased device", a child still in the family keeps its own device name. The 90-day tombstone is its own row and keeps its schedule. `erasure.ts`'s comment now says this.
- OK-140 finding: a family's `device.link_approved` audit row no longer holds the device name (Track's unchanged). Rows written before this stay until the audit purge (13 months); the audit log is append-only.
- **Red** (`e0fd5be`): `erasure-device-scrub.test.ts` 3 failed. **Green** (`5614a53`). No migration needed.

## CR1c-6, CR1c-7, CR1c-9: the surviving mutants

- `gate-mutants-2b.test.ts` (`ccc250c`), test-only: each passes on the code and fails on its mutant, run by hand — D1 (`effective_at` → `delivered_at` in the job's select **and** the definer), D4 (`<` → `<=`), E4b (the link condition matching nothing). D1 in the job's select alone is now an equivalent mutant: `rd_apply_pending_change` re-checks `effective_at` (CR2c-5).

- **Follow-up** (`f3a270f`, for lane 2's side-aware `device_reenrolled` wording): B's alert of a move by proof carries B's new device id; A's parent allowing the removal of a held device queues `family.device_reenrolled` for A (A's alert with A's device id), as a move by proof does.

## Runs

On a fresh database after the last commit: `pnpm -r typecheck`, `pnpm lint` green; API 104 files, 1041 passed + 3 skipped (opt-in perf) + 2 todo; contracts 339; web 571; Rust `rd-agent-core` 331 lib + integration tests, `rd-agent` lib and integration tests, `cargo clippy -p rd-agent-core -p rd-agent --all-targets -D warnings` and `cargo fmt --check` clean, except `rd-agent/tests/family_sync.rs` `ok125_ask_then_the_answer_and_the_signed_bonus_arrive_after_the_wake`, which fails on Saturdays only (its stub's Saturday budget is `100 + revision`, and the answer moves the revision; pre-existing, unrelated, passes the other six days). `pnpm e2e` 664 passed, 11 skipped; `pnpm e2e:slice1` 1 passed; `scripts/e2e-agent.sh` E2E OK (Track and Family).
