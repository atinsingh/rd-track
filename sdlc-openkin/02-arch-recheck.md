# 02 — Architecture re-check (independent)

**Checked:** [02-architecture.md](02-architecture.md) v1.1 with Appendix A, [02-adrs/](02-adrs/) 0001–0015, against [02-arch-review1.md](02-arch-review1.md), [02-arch-review2.md](02-arch-review2.md), [02-arch-counsel.md](02-arch-counsel.md) and [01-prd.md](01-prd.md) v1.3 · **Date:** 2026-11-02
**Rule:** no phase proceeds with open Critical findings.
**Method:** For each Critical I read the mechanism in the architecture body, not only in Appendix A. I then checked every "today" claim it rests on against the code it names: `apps/api/src/app.ts:58–60`, `db/tenant-scope.ts`, `db/pool.ts:32`, `jobs/runner.ts:21`, migration `003_row_level_security.sql`, `030_family.sql`, `modules/engine/notify.ts:41–107`, `email/templates.ts:45`, `packages/contracts/src/engine.ts:50`, `modules/family/service.ts:126`, `modules/lifecycle/{person.ts:200–227,tables.ts:7–8}`, `infra/terraform/modules/database/main.tf:47,112` and `modules/ecs/db-role.mjs`. Every cited location exists and behaves as the architecture describes.

## 1. Critical findings

| Item | Status | Evidence |
|---|---|---|
| **R1-1** Child data in family emails | **Closed** | §5.6 names each change: the `FAMILY_EMAIL_TEMPLATES` enum; migration 034 adds `email_template`, `ref_type` and `ref_id`, with a CHECK that family rows hold catalogue keys only; `notify()` stores references, not text; `sendNotificationEmail` never selects `title` or `body` and refuses a family row without a template (`email_refused_total`, which pages); `familyNotificationEmail()` carries no organisation name and links to a generic page; family categories are kept out of `MANDATORY_CATEGORIES`; a CI test renders every family email in EN and FR. The code confirms the leak path: `notify.ts:81–83` stores rendered text, `:92–107` sends it, and `templates.ts:45` uses `subject: p.title`. The fix lands in slice 0, before any family notification exists (§13.2). The CHECK also catches today's `devices` redirect (`notify.ts:52–58`), which sends notices about a child's computer to the parents and puts the child id in the link. Buildable. |
| **R1-2** Teen detail survives in stored artefacts | **Closed** | `visibility.shapeAlert`, `shapeNotification`, `shapeSummary` and `shapeExport` run at read time with `tierAt(child, now)`, which reads the single `category_tier_from` column (§3.3, §4.2). The alerts reader never trusts `tier_at_write` (§5.2). Notifications store references only. The weekly summary is never stored. `exports/family.ts` builds exports from the builders, and `tableCsv` refuses family tables; the code confirms `tableCsv` is `SELECT *` today. §6.8 specifies the one-transaction rewrite or purge at the teen switch, an extended privacy query, and an integration test that runs across the boundary. Reads are correct from E1 even though the switch job ships in E3. Buildable. |
| **R2-1** RLS fails open | **Closed, with Major RC-1** | The code confirms that the scope fails open today: `app.ts:58–60` starts every request in `SYSTEM_SCOPE`, `currentScope()` falls back to `'*'`, `runner.ts:21` uses `?? SYSTEM_SCOPE`, and migration 003 makes `'*'` true for any role. The fix fails closed at two layers. In code, `NO_SCOPE` is the default and `withSystemScope` is lint-restricted to a `SYSTEM_JOBS` registry. In the database, `'*'` is true only when `current_user = 'rd_system'`. An unset or `'none'` scope already evaluates false in `rd_org_visible`, so a lost scope returns no rows. Other parts: the route `audience` allow-list is enforced at startup; platform reads go only through `withGrantScope` and `data_access_log`; three DB roles are added to `db-role.mjs`; CI tests the routes and runs two-family job tests (§5.1, §8.1, ADR-0014). One gap remains, RC-1: public routes that **write** tenant rows have no stated mechanism. It fails closed (the write is refused, nothing leaks), so it does not reopen the Critical. |
| **R2-2** Child data in Postgres slow-query logs | **Closed** | `main.tf:47` sets only `log_min_duration_statement` today. §8.5 adds `log_parameter_max_length = 0`, `log_parameter_max_length_on_error = 0`, `log_error_verbosity = terse` and `log_statement = none`. A lint forbids value interpolation in SQL. The scrubbing test greps the Postgres server log at 0 ms. Retention is stated for every log store (RDS 90 d → 14 d). These are standard RDS PG16 parameters. Buildable. Minor RC-10 applies. |
| **R2-3** No breach detection, scoping or notification | **Closed (beta gate), with Major RC-2** | §8.4 and ADR-0015 provide: a `security-baseline` Terraform module (CloudTrail org trail to a log-archive account with object lock; GuardDuty with RDS, S3 and ECS runtime protection; Security Hub and Config; WAF; an AWS Backup vault in a second account); detection sources with paging routes; `data_access_log`; the affected-families query; containment levers (session revoke, signed `paused`, bulk credential rotation proven by the device key, rotation of the pinned key set, secrets, WAF, read-only mode); a Law 25, PIPEDA and COPPA notification matrix; `incident_register`; and a drill before the beta. The module does not exist yet (`infra/terraform/modules` has no such folder) and is correctly scheduled as a beta-gate item (§13.2). Gap RC-2: no DB principal is named for the affected-families query. |
| **R2-4** Family tables without `organization_id` | **Closed** | §4.3 rules: `organization_id NOT NULL`, ENABLE and FORCE RLS, and a composite FK to `child_profiles(organization_id, user_id)` (`030_family.sql:20–22` already has both columns; v1.1 adds `UNIQUE`), plus `devices(organization_id, id)`. A migration lint uses an explicit global allow-list. Deferring partitioning removes the per-partition problem. Buildable. Minors RC-7 and RC-11 are edge cases in the lint and FK rules. |

**Result: 6 of 6 Criticals have a concrete, buildable mechanism. None is open.**

## 2. Major findings (spot check, 10 of 30)

| Item | Status | Evidence |
|---|---|---|
| R1-3 Teen limit alerts name the app | Closed | §5.4 step 1: a category-tier child's `limit_events` with `app_id` → 400. Step 9 resolves `rule_index` against the signed rules of that revision, giving `{rule_kind, category}`. |
| R1-5 Approvals overwrite the parent's rules | Closed | `rule_grants` table (§4.3), unioned by the resolver; sub-field resolution for `web` and `daily_budget.<weekday>` (§3.3, §5.2). The answer endpoint never writes the parent's documents. |
| R1-6 `blocked_attempts` double count | Closed | `device_id` is in the PK; counts are summed at read (§4.3); the two-device replay test is in Appendix A. |
| R1-11 Tamper detection takes 5 + 5 min | Closed | §6.7: installation-based state, a `setUninstallURL` signal (`POST /v1/x/u/:nonce`), 60-s liveness while the browser runs, an out-of-cycle heartbeat and an inline alert. The latency budget adds up to well under 5 min. PRD FR-57 is amended. |
| R1-14 Erasure misses family tables and honours holds | Closed (Minor RC-7) | §3.3 `eraseChild` family branch, keep-list, `erasure_ledger`, table registry test. The code confirms `person.ts:200–227` deletes only a fixed Track list today. |
| R1-15 Children Track-tracked | Closed | CHECK `org_role <> 'child' OR (password_hash IS NULL AND tracking_enabled = false)` (§4.2). `users.password_hash` is nullable in `001_init.sql:45`, so the CHECK is valid. Track routes are `audience: 'business'`; the columns are dropped by the beta gate. |
| R2-5 Global tables writable by the app role | Closed | `rd_app` has SELECT only; `rd_platform` writes with two-person approval; no `rd_app` grant on `misuse_reports` and similar tables (ADR-0014, §7.2). |
| R2-6 Replay and staleness of signed rules | Closed | `issued_at`, `not_after` (8 d), `server_time`; revision floor in a service-owned store; `rules_stale` and `rules_replay` alerts (§5.3, §6.3, §6.6). |
| R2-8 Link-flow phishing and open view/deny | Closed in architecture (PRD conflict RC-3) | Nonce-gated view/deny, network-prefix comparison with an extra confirmation, notice to the other parent, 5-min TTL (§5.2, §8.2 S5). |
| R2-14 No tested backup or restore | Closed (beta gate) | Cross-account vault with vault lock, quarterly and pre-beta restore drills with a measured RTO, `erasure_ledger` replay, consent bucket with object lock (§2, §4.4, §7.2, §11). `main.tf:112` `delete_automated_backups = false` is called out for change. |

## 3. Counsel "Incorporate now"

| Item | Status | Evidence |
|---|---|---|
| REC-1 Fail-closed scope and audience allow-list | Present | §5.1, §8.1, §5.5 `SYSTEM_JOBS`, ADR-0014. The two-family job test is in ADR-0014's follow-ups and the CI list (§7.1). |
| REC-2 FKs to `child_profiles`, child CHECK, identity ADR | Present | §4.1, §4.3 rules, §4.2 CHECK, ADR-0013 with the target model. The migration itself is deferred with a trigger (§13.4). |
| REC-3 Thin slice first, contract tests, re-enrolment fold, defer partitioning | Present | §13.2 slices 0, 1 and 2; §5.1 contract policy item 5 (zod → JSON Schema vs Rust serde, plus a CI-signed payload); §4.3 budget fold via `devices.replaced_by`; partitioning deferred with a 5 M-row or R2 trigger. |
| REC-4 Multi-key pinning before the first beta enrolment | Present | §5.3 enrolment returns `signing_keys` (current and next); `key_rotation` message; signer (§7.2); slice 1 exit check; ADR-0008 follow-up updated. Minor RC-8: some ADR-0008 text is stale. |
| REC-5 ISO 3166 jurisdiction, `jurisdiction_rules`, `data_region` | Present | §4.2 (`jurisdiction` with a format CHECK and FK, `data_region` read into the request context), §4.3 `jurisdiction_rules` with a fallback chain; PRD FR-13 amended. |

The "Consider later" items (REC-6, REC-7, REC-8) are deferred in §13.4, each with a trigger and a seam. For REC-8, the push-reach metrics promised "in E1" are not in §9 (Minor RC-9).

## 4. PRD v1.3 consistency

| Amendment or check | Status | Evidence |
|---|---|---|
| FR-13 ISO jurisdictions | Consistent | PRD FR-13 matches §4.2 and `jurisdiction_rules`. |
| FR-26 gambling source | Consistent | PRD FR-26 matches C6, ADR-0005 and §5.5 facts (`gambling: 'openkin_list'`). |
| FR-39 family name and E1 guard | Consistent | PRD FR-39 and §9.2 match §5.6 and §13.2 slice 0. |
| FR-57 heartbeat ≤ 60 s plus on state change; NFR-12 unchanged | Consistent | Matches §5.3 and §6.7. |
| NFR-1 rewording | Consistent | Matches §4.2 CHECK, audience, and columns dropped by the beta gate. |
| FR-65 / T3 "last shared position" | Consistent | Matches §15 A-6 and the 24-h parent row. |
| FR-81 teen alert wording | Consistent | Matches §5.5 (`unsupported_browser = {}`). |
| FR-2, FR-14, FR-18, FR-29 E1 status; thin-first order | Consistent | PRD E1 column and §9.2 match §13.1, §13.2 and §14. |
| **FR-18 / E13 link-code expiry** | **Inconsistent (RC-3)** | PRD: "Link codes expire after 10 min". Architecture §3.3, §4.2, §6.2 and §8.2 S5: 5-min TTL (R2-8). |
| **FR-14 / FR-20 acceptance tests** | **Inconsistent (RC-4)** | PRD: after removal, `/v1/device/family-rules` → 401, and the device's next call → 401. Architecture §6.6: the server first issues a signed `ended`, and the credential stays valid for `family-rules` and `lifecycle-ack` until the ack or for 7 days. Implemented as written, the acceptance test fails against the design. |
| FR-4 wording | Minor (RC-11) | Still says "birth year or region"; the architecture now uses `jurisdiction`. |

## 5. New findings from this re-check

| ID | Sev | Finding | Fix |
|---|---|---|---|
| RC-1 | Major | §5.1 and §8.1 say public routes "never get a tenant scope" and use only six read-only definer lookups. But several public routes **write** tenant rows: the Stripe webhook (`billing_webhook_events`, `subscriptions`), enroll (`devices`), the uninstall signal (`family_alerts`, inline), and signup (a new org). Under FORCE RLS in `NO_SCOPE`, those writes fail the `WITH CHECK`. This fails closed, but as written the design cannot be built. | State the rule: after an allow-listed definer function verifies a secret (webhook signature, enrolment code, nonce hash) and returns an `organization_id`, the route may enter `withScope(thatOrg)`. Otherwise, add named definer write functions to the CI allow-list. Add one isolation test per public writer. |
| RC-2 | Major | The affected-families query (§8.4) joins RLS-protected tables (`audit_logs`, `view_log`, `data_access_log`). No principal is named that can run it: `rd_platform` in `NO_SCOPE` sees nothing, and `'*'` works only for `rd_system`. | Run it as a registered `SYSTEM_JOBS` entry (`incident.scope`) under `withSystemScope`, started from `/platform` with two-person approval and logged. Prove it in the pre-beta drill. |
| RC-3 | Major | The PRD and the architecture disagree on the link-code TTL (10 min vs 5 min). | PRD v1.3.1: FR-18 and E13 use 5 min (R2-8). |
| RC-4 | Major | The PRD's FR-14 and FR-20 acceptance tests (immediate 401) contradict §6.6 (signed `ended` first). | PRD v1.3.1: "after removal the device receives a signed `ended`, stops enforcing, acks; then calls → 401 (or 401 after 7 days without an ack)". |
| RC-5 | Minor | The number of definer functions is inconsistent: §5.1 and ADR-0014 say "six", but ADR-0014 adds "plus the uninstall-nonce lookup". The CI set-equality test needs the exact list. | List seven, or name the seventh in §5.1. |
| RC-6 | Minor | A `SECURITY DEFINER` function runs as its owner, so `rd_org_visible` sees `current_user` = the owner. No owner is stated. If the migration owner owns these functions, they return no rows from FORCE-RLS tables. | Say the definer functions are owned by `rd_system` (or by a dedicated non-login role covered by the `'*'` rule) and pin `search_path`. |
| RC-7 | Minor | The keep-list tables (`child_acknowledgements`, `device_attestations`) get composite FKs `ON DELETE CASCADE` to `child_profiles`. If `eraseChild` deletes the profile, the cascade deletes the records that must be kept for account + 3 years. | State that `eraseChild` keeps a de-identified `child_profiles` row, or use `ON DELETE NO ACTION` / `SET NULL` for keep-list tables. Add a registry-test case. |
| RC-8 | Minor | ADR-0008 still says "Negative: one signing key … not yet built", and names `bonus_today`. The v1.1 text says key set and `bonus {local_date, minutes}`. | Edit ADR-0008 so it matches v1.1. |
| RC-9 | Minor | The REC-8 push-reach and per-channel latency metrics are promised "in E1" (§13.4, ADR-0002) but are missing from the §9 metrics table. | Add `parent_push_enabled_share{platform}` and `request_to_answer_seconds{channel}`. |
| RC-10 | Minor | The R2-2 settings remove `DETAIL` and bound parameters, but not the error **message** itself. The trigger exceptions (`teen_detail_forbidden`, `protected_resource`) must not interpolate a domain or app into it. Separately, the email-privacy test covers only notification emails, while `certificateEmail` puts the organisation (family) name in the subject (`templates.ts:136`). | Fixed `RAISE` messages carrying codes only. Extend the email-privacy test to every email a family org can receive. |
| RC-11 | Minor | `data_access_log` carries `organization_id` and `child_id` but is not on the global allow-list. The lint would therefore require a cascading composite FK, which would delete 2-year breach records when a child is erased. `child_tombstones` has no RLS and is not on the allow-list either. PRD FR-4 still says "region". | Add both tables to the allow-list (`data_access_log` readable by `rd_platform` and `rd_system` only), and update the FR-4 wording. |

## 6. Verdict

**Gate passed.**

All six Criticals (R1-1, R1-2, R2-1, R2-2, R2-3, R2-4) have a concrete mechanism in the architecture body. Each rests on code locations that exist and behave as described. All five counsel "Incorporate now" items are present. The 10 Majors sampled are closed.

No Critical is open. This re-check found no new Critical: the gaps it found fail closed or are inconsistencies in the specification.

**Conditions** (Major; close before the affected Phase 3 stories are accepted, not blockers for the phase):
- **RC-1:** a public-route write mechanism, before slice 0.
- **RC-2:** a principal for the affected-families query, before the beta drill.
- **RC-3 and RC-4:** a PRD v1.3.1 patch for link-code TTL and the removal acceptance tests, before the E1 story for FR-14/FR-18 is written.

Minors RC-5 to RC-11 go to the Phase 3 backlog.
