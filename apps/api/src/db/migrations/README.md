# Migrations

Numbered SQL files, applied once each in order by `src/db/migrate.ts` (one transaction per file).

## Tenant isolation is fail-closed (ADR-0014, since 031)

Every tenant table has **FORCE**d row-level security with the `tenant_isolation` policy
`rd_org_visible(organization_id)`. The scope is the setting `rd.org_id`, set
transaction-locally by `db/pool.ts`:

- `'none'` (NO_SCOPE, the default for every request and outside any scope) matches nothing;
- an organization id matches that organization's rows;
- `'*'` matches every row **only for the `rd_system` role** (the worker). For `rd_app` (the API)
  and `rd_platform` it matches nothing.

Superusers bypass RLS, so in development (owner `rd`) migrations see everything. In production
the migration owner is not a superuser: a migration that must read or write tenant rows runs
those statements after `SET LOCAL ROLE rd_system; SELECT set_config('rd.org_id', '*', true);`
(the owner is a member of `rd_system`, see `infra/terraform/modules/ecs/db-role.mjs`).

## Roles and grants

Grants are made here (031 grants the three roles; later migrations narrow them), not by
`db-role.mjs`. Pre-authentication lookups are `SECURITY DEFINER` functions owned by
`rd_system` with a pinned `search_path` (032); CI checks the set against the allow-list
(OK-101b).

## New tenant tables

Need `organization_id NOT NULL`, `ENABLE`/`FORCE ROW LEVEL SECURITY`, a `tenant_isolation`
policy using `rd_org_visible(organization_id)` and, for family tables, the composite foreign
keys; the migration lint (OK-103) checks this.

## Locks (CR2-10)

Every file runs in one transaction, so every lock it takes is held until the file ends.
On a table that is (or may be) populated in production — every inherited Track table
(`users`, `devices`, `organizations`, `notifications`, `child_profiles`, `policy_receipts`, …) —
a migration must not take a long `ACCESS EXCLUSIVE` lock or scan the table while holding one:

- a unique key: `CREATE UNIQUE INDEX CONCURRENTLY` in a **no-transaction** file, then
  `ALTER TABLE … ADD CONSTRAINT … UNIQUE USING INDEX …` in the next file;
- a foreign key or CHECK: `ADD CONSTRAINT … NOT VALID` (brief lock, no scan), then
  `VALIDATE CONSTRAINT` in a later file (no-transaction; it takes only `SHARE UPDATE EXCLUSIVE`);
- a new column: `ADD COLUMN` without a volatile default and without a CHECK, then the CHECK as above.

A no-transaction file starts with the line `-- migrate: no-transaction`. `migrate.ts` runs it one
statement at a time (split on `;` at a line end, so no function bodies) and records it when every
statement succeeded; it must therefore be safe to re-run (`IF NOT EXISTS`, `IF EXISTS`).

**Batch 1 (031–050), recorded:** 035 (`UNIQUE` on `devices` and `child_profiles`, the
`policy_receipts` foreign key) and 040 (`notifications ADD COLUMN … CHECK`) lock and scan inherited
tables in one transaction; 036 drops `child_profiles.region`. They were written before this rule
and run before any family exists. Before they run on a populated production database (the
Track tables are not empty), they are replaced by the two-step forms above, or run in a
maintenance window: measured on a copy of production first, with the lock time written down.
Migrations on family-only tables (037–039, 042–049) touch empty tables and are exempt. From the
E1 exit onwards each migration also carries a rollback note in its header.
