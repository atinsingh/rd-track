# ADR-0013: Family identity and tenancy — children keyed by `child_profiles`, with a recorded path to guardianships and households

- **Status:** accepted (v1.1)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, product owner, privacy officer
- **Source:** Architecture counsel REC-2; Review 2 R2-4; Review 1 R1-7/R2-22 (device identity)

## Context
Openkin inherited Track's identity model (ADR-0001). A family is an `organizations` row with `kind = 'family'`; parents are `users` with `org_role = 'org_admin'`; a child is also a `users` row (`org_role = 'child'`, reserved `@family.invalid` address, `030_family.sql`, `family/service.ts:126`) with a `child_profiles` row (PK `user_id`). This reuse gave RLS, erasure and audit for free, but it hard-codes three things:
- `users.organization_id NOT NULL` and `users_email_unique` (001) mean one person, one family.
- Children are login-capable principals by schema; only code checks (`auth/service.ts`, `auth/identity.ts`) stop a child signing in, and children are created with `tracking_enabled = true`.
- Every planned E1 table referenced `users.id` as `child_id`, and several had no `organization_id`, so RLS could not apply (R2-4).

Three roadmap items are identity changes: two households per child (FR-86), a teen graduating to their own controls (FR-85, FR-16b), and a parent in two families. Changing the FK target after 60–80 M usage rows is expensive; changing it on empty tables now is free.

## Decision drivers
- Tenant isolation by construction on every family table (NFR-6).
- No child can authenticate or be tracked by Track's capture, by schema (NFR-1, FR-6).
- Keep R1 simple: one household per child (FR-86 is Later).
- Make the later model a policy change, not a data re-key.

## Options considered
1. **Keep `users` as the child identity; new tables FK `users.id`.** Pros: no change. Cons: R2-4 stays open; the later migration re-keys every table.
2. **Key new tables to `child_profiles` with composite FKs and `organization_id`; record the target model; build nothing more now.** Pros: free today; RLS works; later model reachable. Cons: `users` still carries the child's row (needed by existing auth, audit and erasure code).
3. **Build person / guardianship / household now.** Pros: final model. Cons: rewrites auth, RLS and every module before the value hypothesis is tested.

## Decision
Option 2.
- Every new family table has `organization_id uuid NOT NULL`, FORCE RLS (`tenant_isolation`), and a composite FK `(organization_id, child_id) → child_profiles(organization_id, user_id) ON DELETE CASCADE` (a `UNIQUE (organization_id, user_id)` on `child_profiles` is added), plus `(organization_id, device_id) → devices(organization_id, id)` where relevant. A CI migration lint enforces this.
- CHECK on `users`: `org_role <> 'child' OR (password_hash IS NULL AND tracking_enabled = false)`. `createChild` inserts `tracking_enabled = false`; a migration fixes existing children.
- `child_profiles` gains `jurisdiction` (ISO 3166-1/-2, FK to `jurisdiction_rules`) and `category_tier_from` (the one tier boundary, ADR-0006). `organizations` gains `data_region` (default `ca`), read into the request context.
- Device identity for FR-78: the client sends `SHA-256(os_machine_id ‖ "openkin-device-v1")`; the server stores `HMAC(pepper, ·)` and never returns it. Residual risk: an OS reinstall changes the machine id (PIA).
- **Target model (not built):** `persons` (any human), `guardianships (person ↔ child, role, household_id)`, `households` as the tenant and billing boundary, and child-scoped RLS `rd_child_visible(child_id)` that admits any household holding a guardianship. Reaching it means adding those tables, back-filling one guardianship per existing parent–child pair, and swapping the RLS policy on child-keyed tables; the child-keyed rows themselves do not move.

## Consequences
- Positive: R2-4 closed; children cannot sign in or be Track-tracked even if code regresses; FR-86/FR-85/multi-family parents become a policy change.
- Negative: two identity rows per child (`users` + `child_profiles`) until the later model; composite FKs add index cost (small).
- Follow-ups: the migration to the target model is deferred (architecture §13.4) with the trigger "FR-86 or FR-85 enters a release, or D-7 shows demand"; the abuse model for two households (I6) is designed with it.

## Links
FR-4, FR-13, FR-16b, FR-78, FR-85, FR-86, NFR-1, NFR-6; ADR-0001, ADR-0006, ADR-0014; architecture §4.
