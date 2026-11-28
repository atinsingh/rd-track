# Code review 2: Epic 1 Batch 2 (architecture alignment, security and maintainability)

- **Scope:** `7e34339..7d12b29` (55 commits; `sdlc-openkin/` and `docs/` excluded). That covers link requests, attestation, enrolment with a device key, one device per child, the public write path, the PWA worker, `heartbeat.v1` with the Postgres limits, device requests and answers, the keep-list, the Rust agent (link, enrol, sync, usage, ask, offline queue), the Today and Requests screens, the contract gate and the slice-1 exit CI job.
- **Spec checked against:**
  - ADRs 0006, 0007, 0008, 0013, 0014 and 0016;
  - architecture §5 (§5.1 and §5.3), §6, §8 and §16;
  - the PRD FRs and NFRs listed in the brief;
  - the builders' deviations in `04-implementation-notes.md` after "# OK-163a".
- **Reviewer:** Code Review 2 (Phase 4 gate). Date: 2026-11-02.

## Tests run

I ran these in a scratch worktree at `7d12b29`, with `pnpm install --frozen-lockfile` and a private database `openkin_cr2b`:

| Suite | Result |
|---|---|
| API (`apps/api`, vitest, private DB) | **69 files, 700 passed + 2 todo**: green. This includes the migration lint, the definer allow-list test, the route-audience snapshot, the `public-write:` two-family tests and the Batch 1 exit test. |
| Contracts (`packages/contracts`) | **21 files, 197 passed** |
| Web (`apps/web`, unit) | **28 files, 368 passed** |

I wrote one probe, in the scratch copy only. It reproduces the `preParsing` hook from `app.ts` on a Fastify route with `bodyLimit` set to 1 MB. A 40 MB chunked body (no `content-length`) was **fully buffered by the hook (40.0 MB)** before Fastify answered 413. That confirms CR2b-2.

I did not run the Rust tests or the Playwright suites; the builders' notes report them green. The Rust findings below come from reading the code.

## Findings

| ID | Severity | File:line | Finding | Fix |
|---|---|---|---|---|
| CR2b-1 | **High** | `agent/crates/rd-agent-core/src/device_key.rs:131`, `:152`; `api.rs:1144`; `family_agent.rs:792` | **A device whose clock is more than 5 minutes off can never sign a request the server accepts, and it never recovers.**<br>• The signature time is the wall clock plus an in-memory offset (`AtomicI64::new(0)`). Nothing persists that offset.<br>• The only place the offset is learned is `on_heartbeat`, after a **successful** heartbeat.<br>• After a restart or a reboot on a skewed clock, the first heartbeat is signed with `t` off by more than 300 s. The server answers 401 `unauthenticated`, so the offset is never learned, and every later call fails too: rules, sync, heartbeat, usage and ask.<br>• This is easy to trigger: a child changes the system clock and reboots, or a dual-boot machine keeps its hardware clock in local time.<br>• Once triggered, the device silently stops getting rule changes and answers ("+15 min" never arrives). Parents only see silence. The notes (OK-115b "Signature time") say the offset defends against a moved clock; it does so only inside one run that already had a good heartbeat.<br>• Nothing tests a cold start on a skewed clock. | Learn the offset without needing a signed call to succeed first. Any one of these works:<br>(a) read the HTTP `Date` header of every response, the 401 included;<br>(b) have the server's signature refusal carry `server_time` (and a distinct code such as `signature_time_skew`), then retry once;<br>(c) persist the last offset, or sign with trusted time (anchored on a verified `issued_at`) when it is known.<br>Add a Rust test: cold start at wall clock +1 h, and the first heartbeat ends 200 after at most one retry. |
| CR2b-2 | Medium | `apps/api/src/app.ts:185-192` | **The signature hook reads the whole request body into memory before `bodyLimit` applies** (confirmed by the probe above).<br>• For every `auth: 'device'` route, the `preParsing` hook concatenates the raw stream with no cap.<br>• With chunked transfer encoding there is no `content-length` for Fastify to check first, so one authenticated device can send gigabytes and exhaust an API task's heap.<br>• Device credentials and keys sit in the child's own data directory on the CLI and Linux (CR2b-6), so a motivated teen holds such a credential. | Cap the hook at `req.routeOptions.bodyLimit` (or the app's `bodyLimit`): count bytes while reading and throw 413 at the cap. Better still, hash in a `Transform` that passes the stream through, so nothing is buffered twice. Add a test with a chunked body over the limit. |
| CR2b-3 | Medium | `apps/api/src/app.ts:194`; `migrations/059_device_key.sql` | **Whether a device must sign is decided only by whether a key exists on its row.**<br>• `if (!req.device \|\| !req.deviceKey) return;`: any device without a key, family or not, is accepted unsigned.<br>• Today only the Batch 1 test fixture `enrollDevice` creates key-less family devices; `enroll` refuses a child without a key (good). Nothing enforces the invariant, though: no CHECK, no auth-time rule. A future path that inserts a family child's device without a key (a data fix, a restore of Batch 1 rows, a new enrol shape) silently brings back bearer-only auth, which architecture §8.1 and S3 rule out.<br>• No device can downgrade itself (the client cannot change the row), so this is defence in depth, not an open hole. | In the device auth hook, refuse a family-org device with no key: 401 `device_key_required`. Move the Batch 1 fixtures to `connectChildDevice()`, the deviation's own plan. Optionally, a trigger or constraint so that a device of a `child` user in a family org has a non-null `device_public_key`. |
| CR2b-4 | Medium | `agent/crates/rd-agent-core/src/family_agent.rs:765-772` | **The heartbeat fallback is a sticky, one-way downgrade that can no longer succeed.**<br>• On any 400 `validation_failed` the agent sets `legacy_heartbeat = true` for the rest of the run and sends the Track shape.<br>• Since OK-156, a family organization's heartbeat accepts **only** `heartbeat.v1` (`agent-routes.ts`). So a single transient validation failure (a new field, a value out of range) turns every later heartbeat into a 400 until a restart.<br>• That means no `last_seen`, no `revision_floor`, no extension or protection state, and the E2 silence alarms fire on a healthy device. The notes call it a stopgap "while OK-156 is built in parallel"; OK-156 is now merged. | Remove the legacy path for family identities, or at least make it non-sticky (try `v1` again on the next interval) and limit it to the base server's exact refusal. Delete `legacy_body` once no server needs it. |
| CR2b-5 | Medium | `apps/api/src/modules/family-routes.ts:130-147`; `devices/heartbeat.ts:46`; `family-routes.ts:170` | **Gaps in the per-credential limits** (architecture §5.3, §8.2 S3 "rate limits"):<br>• `POST /v1/device/requests`, `GET /v1/device/requests[/:id]` and `GET /v1/device/family-rules` have no per-credential limit. Refused asks (409 or 429) cost a `FOR UPDATE` and several queries each, and every device read also writes (`markDelivered`).<br>• The client picks the bucket: a device that always says `trigger: 'state_change'` gets 10 heartbeats a minute instead of 2.<br>• Because tokens are given back on rollback, uploads that fail validation late in `ingestUsage` are not limited at all.<br>• The FR-34 cap of 10 a day itself is correct and cannot be bypassed: it is counted per child-local day under a row lock, every kind counted, and expired requests still count. | Add a `takeDeviceToken` bucket to the device request and read routes (for example 30 a minute). Count state-change heartbeats against the interval bucket too, or cap the state-change bucket per hour. For usage, take the token in a separate committed statement, or count refusals in their own bucket. |
| CR2b-6 | Medium | `agent/crates/rd-agent/src/config.rs:40`; `setup.rs:24-33`, `:488` | **The device key and credential sit in the child's own home directory**, in `0600` files (`~/.local/share/rd-agent/secrets/`) or the user's keychain. `keychain` is off by default.<br>• On a standard account, the child owns these files, so they can copy both the key and the token. That defeats the S3 mitigation "device-key binding (a copied token alone fails)", which architecture §8.2 lists as residual only for **admin** accounts.<br>• The notes record this for the removal secret only (OK-220 and OK-221). It applies equally to the device key. | Record it as a tracked deviation on the device key as well, with OK-220 and OK-221 as owners. Until then the beta gate should say that key binding is not effective on desktop. When the service or daemon lands, keep the key in the service-only store (DPAPI LocalMachine, the System keychain, a root-owned `0600` file). |
| CR2b-7 | Low | `apps/api/src/modules/devices/signature.ts:23-31` | **A signed request can be replayed for ±300 s**: there is no nonce or replay cache. Given TLS and the `x-ok-sig` redaction in logs, exposure is small. Replaying an ask is mostly absorbed by the one-open-request rule; heartbeat and usage replays are idempotent snapshots. | Accept for slice 1 and note it in §8.2. To close it, add a per-device `(t, signature)` replay cache in Postgres covering the skew window, or narrow the window to ±120 s once CR2b-1 makes the offset reliable. |
| CR2b-8 | Low | `apps/api/src/db/migrations/056_device_link_attestation.sql:131`; `devices/service.ts` (enrol `UPDATE device_attestations`) | **Keep-list records can be changed by the app role.** Only `DELETE` is revoked from `rd_app`, so `UPDATE` of `child_id`, `parent_id`, `statement_version` or `attested_at` on a legal record (FR-78) is possible. The same holds for `guardian_attestations`, `child_acknowledgements` and `consent_records`. | `REVOKE UPDATE` on the keep-list tables and `GRANT UPDATE (device_id) ON device_attestations TO rd_app`. Also add a `BEFORE UPDATE` trigger that refuses any change except `device_id` going from NULL to a value. Extend the family-table lint so a keep-list table has no table-wide `UPDATE` grant. |
| CR2b-9 | Low | `apps/api/src/modules/devices/links.ts:220` (approve) | **The "networks differ" extra confirmation (§5.2, S5) is enforced in the browser only** (`canApprove` in `apps/web/src/lib/connect.ts`). A phished approval made with a scripted request skips it. | Have `linkApprove` carry `nearby: true`, and when the network prefixes differ, refuse without it: 422 `presence_required`. |
| CR2b-10 | Low | `apps/web/public/sw.js:108` | **The offline Today is cleared only on logout or login, or on a 401 or 403 from Today.**<br>• A session that ends some other way (idle timeout, "sign out everywhere", a password change elsewhere) leaves the last Today, with an under-13's request notes and targets, on a shared device until the next online Today fetch.<br>• While offline, the worker serves that cache to whoever opens the app.<br>• Otherwise the worker matches AC5: it stores only `GET /v1/family/today`, uses a generation counter against races, and caches nothing before Today has been shown. | Expire the cached Today after a bounded age (for example 24 h, using `x-openkin-saved-at`). Clear it whenever `/v1/me` answers 401. |
| CR2b-11 | Low | `apps/api/src/modules/devices/links.ts:269` | The link poll compares the secret hash with `!==` (not constant time). It is low value (32-byte random secret, SHA-256 compared), but the module uses `timingSafeEqual` for the nonce. | Use `timingSafeEqual` on the hex digests for consistency. |
| CR2b-12 | Low | `apps/api/src/modules/requests/index.ts:135` | New-request notifications go to `org_role = 'org_admin'` only. Link approval notifies `org_admin` and `super_admin`, and `assertFamily` lets both answer. A `super_admin` parent is never told about requests (FR-39 "each parent"). | Use `org_role IN ('org_admin','super_admin')`, and put the parent set in one helper. |
| CR2b-13 | Low | `apps/api/src/modules/family/service.ts:496` | Today judges "open request" and today's bonus on `deps.now()` (the API clock), while the answer, the device read and the expiry job use `dbNow` (CC-1). An instance with a skewed clock can show a request as open on Today after the API has refused to answer it (410). | Read `dbNow(deps, q)` once in `familyToday`. |
| CR2b-14 | Low (perf) | `apps/api/src/modules/visibility/index.ts:110` | `FOLDED_SCREEN_TIME` is an unfiltered subquery: it groups the family's whole `screen_time_days` joined to `devices`, then filters by child and date outside. At 90 days × devices this is acceptable now but grows without bound per read. | Push the `child_id` and `local_date` predicates into the subquery: make it a function of `(children, dates)`, or a lateral join. |
| CR2b-15 | Low (migration) | `057_one_device_one_child.sql:18`; `063_device_requests.sql:44`; `064_request_answers.sql` | Several new foreign keys with `ON DELETE SET NULL` or a cascade have no supporting index on the referencing columns, so deleting a device or user scans the referencing table:<br>• `devices (organization_id, replaced_by)`;<br>• `time_requests (organization_id, device_id)`;<br>• `time_requests.answered_by`;<br>• `daily_bonuses.granted_by`. | Add the indexes, `CONCURRENTLY` in a no-transaction migration for `devices`. |
| CR2b-16 | Low (maintainability) | `apps/api/src/lib/metrics.ts:36` | `observe()` keeps count, sum and last value, in memory, per process. It cannot give the p95 that NFR-11 (`answer_to_device_seconds`, `rules_propagation_seconds`) is stated in, and nothing exports it. | Use fixed histogram buckets, or hand off to the metrics exporter planned in E4. Record that the NFR-11 p95 is measured by the OK-126 timings until then. |
| CR2b-17 | Info (tracked) | `devices/links.ts` (approve); notes OK-110a | **One computer, one family is not enforced yet.**<br>• The same fingerprint can be active in two families: §5.2 asks for revoke plus `device_reenrolled` to both families, which is deferred to OK-110b.<br>• No other family's existence leaks: the 409 `device_bound` check and the fold are both limited to the approver's organization.<br>• Device-key rotation is not built either (re-enrol only), nor is the `rotate_credential` or `key_rotation` heartbeat field (§8.1, credential rotation every 30 days or less). The next policy key is pinned. | Keep OK-110b and the rotation story on the Batch 3 board. Neither may slip past the beta gate. |

## What I checked and found sound

**Tenancy**
- Every new table (`family_alerts`, `device_attestations`, `device_rate_buckets`, `device_leases`, `policy_revision_saves`, `time_requests`, `daily_bonuses`, `guardian_attestations`, `child_acknowledgements`) has `organization_id`, ENABLE and FORCE RLS and the `tenant_isolation` policy. The family-table lint enforces this and is green.
- `device_link_requests` is now behind FORCE RLS. Pending rows (no organization) are reachable only through the definer functions.
- New definer functions (`rd_link_request_create`, `rd_link_request_set`, `rd_signup_create_org`, the recreated `rd_link_request` and `rd_auth_device`):
  - they are on `DEFINER_ALLOWLIST`;
  - they are owned by `rd_system`;
  - each has `SET search_path = pg_catalog, public`, `REVOKE … FROM PUBLIC` and narrow grants;
  - the CI equality test is green.
- `PUBLIC_ROUTES` classifies every public route. Each tenant writer has a `public-write:` two-family test with byte-for-byte digests of the other family. All new user and device routes are in the audience snapshot.
- `requests.expire` is a registered system job: it selects organization ids in `withSystemScope` and works in `withScope(org)` per family.

**Link and enrol**
- **Codes and secrets:**
  - the nonce is an HMAC of the request id with `DEVICE_PEPPER`, domain-separated from the fingerprint HMAC, and compared in constant time;
  - view and deny require the nonce;
  - the TTL is 5 minutes;
  - the user code is 40 bits from an unbiased 32-letter alphabet, for visual comparison only;
  - the enrolment code is 50 bits, and the link-issued one lives 30 minutes.
- **Raw fingerprint never stored:** the server keeps only its HMAC.
- **No cross-family approval:** a parent of family A cannot approve a request into family B.
  - `rd_link_request_set` binds the request to the approver's organization, requires the child and the approver to be active members of it, and never touches a request already bound elsewhere;
  - `loadFor` returns 404 for a request bound to another organization.
- **Attestation:** it is required for families, stored on the keep-list, and filled with the `device_id` at enrolment. The co-parent notice is generic.
- **Key required for a child's device:** enrolment refuses a family child's device without a key before the code is used. The key is validated as a real Ed25519 point.
- **Reinstall fold:** it stays within the same organization and child.
- **Business-only code routes:** `/v1/admin/enrollment-codes` and `/v1/me/enrollment-code` are `business` audience only, so a family cannot mint a code that skips the attestation.
- **Startup checks:** `DEVICE_PEPPER` must be at least 32 bytes and `POLICY_SIGNING_KEY_NEXT_PEM` is required in production. Terraform creates both as operator secrets set to `REPLACE_ME` with `ignore_changes`, and that placeholder fails both checks at start. The next key id is in Terraform.

**Device auth**
- **Signed fields:** method, path with query, SHA-256 of the raw body and time, under a domain tag.
- **Verification fails closed:** a malformed header, a time skew or a bad key all give 401.
- **No client downgrade:** whether a call must be signed depends only on the stored key, which the client cannot remove (see CR2b-3 for the missing invariant).
- **Logs:** `x-ok-sig` is redacted.
- **Rust agent:**
  - it refuses to run a family identity without its key;
  - it signs every authenticated call;
  - unverified `server_time` never moves trusted time.

**Requests**
- The first answer wins: one conditional UPDATE, with 409 naming who answered and 410 when expired.
- **Answer side effects:**
  - grants and bonuses are written for the request's own `child_id` in the actor's organization;
  - `rule_change` and `removal` cannot be approved here (fail closed);
  - the revision is bumped so the signed `bonus` reaches the device;
  - the audit row holds the decision, kind and minutes, never the note or target.
- **On the device:** time comes only from the signed document (`budget_for`). The offline queue is held 7 days and is limited on the server by one open request and 10 a day.
- **Protected targets:** they are refused both in code (422) and by a trigger that fails closed. URL-shaped targets and never-collected keys get 400 `forbidden_field`.

**Privacy**
- **Tiers:**
  - a teen's Today card leaves out the note and target;
  - the Requests list and the device read show requests as asked (PRD §5.9 "teen's own requests");
  - parent notifications and emails carry a template key and reference only (FR-39);
  - the uninstall alert carries `{}`.
- **No bodies in logs**, with one exception: the e2e script echoes a test note, which is seeded test data.
- **Usage producer:** it sends domains only; protected apps and domains are not counted.
- **Service worker:** it stores only the Today DTO and the shell, and clears them at logout or login.
- **Rate limits:** the Postgres token bucket and the sync lease are correct across tasks. The row lock serialises takes, the lease is taken over when it expires, and the sync runs on the autocommit pool, so other tasks see the lease immediately.

**Migrations**
- On the inherited `devices`, `time_requests` and `consent_records` tables, CHECKs and foreign keys are added `NOT VALID` and validated in separate no-transaction migrations, and the fingerprint index is built `CONCURRENTLY`.
- New columns are nullable with no default, and each migration has a rollback note.

**CI**
- The contract gate (zod against Rust serde fixtures, the additive JSON Schema check, no-stealth) and the slice-1 exit job are wired in.
- Neither job prints a secret.

**Maintainability**
- Modules are cohesive: `requests`, `devices/{heartbeat,limits,signature,links}`.
- One builder (`shapeRequest`) serves both the parents and the device.
- Duplication is modest:
  - two same-organization triggers (`device_attestation_same_org` and `family_assert_same_org`); folding the first into the second would match architecture §4.3's "one trigger";
  - the parent recipient query is repeated (CR2b-12).

## Verdict

**Changes requested: one High, then pass.** CR2b-1 makes a family device unusable, silently, on a common clock condition, and it is easy to trigger on purpose. It must be fixed and tested before the slice-1 exit counts as met. I recommend fixing CR2b-2 to CR2b-4 in the same pass, since each is small. CR2b-5 and CR2b-6 can be tracked to the beta gate with named owners. The Low items are housekeeping for Batch 3. There are no Critical findings. Tenancy, the public write path, the definer discipline and the link-flow authorization are sound, and all suites are green.

## Resolution (Batch 2 review fixes, 2026-11-03)

Server, web and contract side. Contract decisions shared with the parallel Rust batch: **D1** signature refusals carry the server time and every response has `Date`; **D2** `client_request_id`; **D3** `local_date`; **D4** the server picks the heartbeat bucket and clamps the skew. Details in `04-implementation-notes.md`, "Batch 2 review fixes (server/web)".

| ID | Resolution | Proof or owner |
|---|---|---|
| CR2b-1 | **Fixed, server side (D1).** Every refused device signature (missing, malformed, wrong key, time outside ±300 s) answers 401 `{error: 'unauthenticated', code, message, request_id, server_time}`; `device_key_required` too. Every response's `Date` header comes from the clock that checks signatures. The agent's offset learning and retry are the Rust batch's. | `device-auth-hardening.test.ts` "D1 (CR2b-1) …" (7 tests, including a retry signed with the learned offset). Red 7/7 → green. |
| CR2b-2 | **Fixed.** The `preParsing` hook hashes the body as it streams to the parser (nothing buffered) and stops at the route's `bodyLimit` with 413; its errors are always handled. | `device-auth-hardening.test.ts` "CR2b-2 …": a 40 MiB chunked body is 413 after < 2 MiB read (red: 40 MiB read). |
| CR2b-3 | **Fixed.** A family organisation's device without a stored key is 401 `device_key_required` (with `server_time`); only business (Track) devices stay unsigned. `enrollDevice` stores a key, `deviceInject()` signs fixture calls, the seed's devices sign their uploads; every family-device call in the suites is signed, the Batch 1 exit test included. | `device-auth-hardening.test.ts` "CR2b-3 …"; the API suite. |
| CR2b-4 | **Agent side**, the Rust batch. On the server, D4 makes `trigger` irrelevant to the limit. | Rust review-fix batch. |
| CR2b-5 | **Fixed.** Per-device Postgres buckets on `POST /v1/device/requests` (10 a minute) and the request reads (30 a minute, list and one); the take is committed before the work, so refused asks and late-refused usage uploads keep their token spent; D4 for the heartbeat bucket. | `device-limits.test.ts` "CR2b-5 …" (3 tests) and "D4 …" (6 tests). Red → green. |
| CR2b-6 | **Recorded deviation**, owners OK-220 and OK-221: on a standard desktop account the device key and credential sit in the child's own data directory, so key binding is not effective on desktop until the service or daemon store lands. | Architecture §16.1 (v1.2.6) and §8.2 S3; OK-111 notes. |
| CR2b-7 | **Accepted and recorded.** The window stays ±300 s (`DEVICE_SIGNATURE_MAX_SKEW_S`), no replay cache; recorded in §8.2 S3 and §5.3. Narrowing it (±120 s once agents learn the offset, D1) or a `(t, signature)` cache: OK-407. | OK-407. |
| CR2b-8 | **Fixed.** 071 revokes `UPDATE` on `device_attestations`, `guardian_attestations` and `child_acknowledgements` from `rd_app` and `rd_platform`, and grants `UPDATE (device_id)` on `device_attestations` for enrolment. `consent_records` keeps `UPDATE` (the consent state machine). | `keep-list.test.ts` "CR2b-8 …" (red: the grant was there). |
| CR2b-9 | **Fixed.** `link-request.approve` gains optional `nearby`; a family's approval from another network than the request's is 422 `presence_required` without `nearby: true`, and nothing is written. The page sends it. | `device-link-attestation.test.ts` "CR2b-9 …"; web `connect.test.ts`. |
| CR2b-10 | **Fixed.** Any 401 `unauthenticated` the page sees clears every Openkin cache and the offline context; the worker never serves a Today saved more than 24 h ago, and clears it. | web `signout.test.ts` "CR2b-10 …", `sw.test.ts` "CR2b-10 …". |
| CR2b-11 | **Deferred** to OK-110b (the link module's next change): constant-time compare of the poll secret hash. | OK-110b. |
| CR2b-12 | **Deferred** to OK-134 (notifications): `super_admin` parents on request notifications, one recipients helper. | OK-134. |
| CR2b-13 | **Deferred** to OK-135: Today reads `dbNow` once. | OK-135. |
| CR2b-14 | **Deferred** to OK-153 (performance budget): predicates pushed into the folded subqueries (now three of them). | OK-153. |
| CR2b-15 | **Deferred** to OK-148 (retention: deletes on the family tables): the referencing-column indexes. | OK-148. |
| CR2b-16 | **Deferred** to OK-151 (E1 metrics): histogram buckets; the NFR-11 p95 is measured by the OK-126 timings until then. | OK-151. |
| CR2b-17 | **Tracked**: one computer, one family is OK-110b; key rotation is OK-407. Both before the beta gate. | OK-110b, OK-407. |
