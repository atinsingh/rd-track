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
