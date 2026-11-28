# Openkin API

Fastify + PostgreSQL. Tests: `TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/openkin_test npx vitest run`.

## Seed data (OK-119)

`pnpm db:seed` (from the repository root) migrates the database named by `DATABASE_URL` (in
development the owner role, default `postgres://rd:rd@localhost:5432/openkin`) and seeds two
families. It refuses to run when `NODE_ENV=production`, and it is idempotent: run it again and
the row counts stay the same (device credentials are renewed; the week's day snapshots are
posted again).

| Family | People | Computers |
|---|---|---|
| **The Morenos** | Ana and Marc Moreno (parents, `ana@morenos.example`, `marc@morenos.example`); Maya (12, `CA-QC`, French, under-13 detail tier); Leo (9, `CA`, no computer); Sam (15, `CA`, teen: category tier) | Maya's MacBook, Sam's Windows laptop |
| **The Lees** | Jin Lee (`jin@lees.example`); Ada (10, `CA`) | Ada's laptop |

Password: `DEMO_PASSWORD` (default `openkin-demo-2026`). Each family has a `seeded`, verified
consent record (allowed outside production only, OK-108).

**Usage goes in through the API**, not SQL: the seed posts seven days of `usage.v1` per computer
to `POST /v1/device/usage` (`src/seed/families.ts`, `MORENO_USAGE`). It deliberately posts
Sam's apps and sites, a `kidshelpphone.ca` visit and a `sexandu.ca` visit for Maya; the
ingestion filter must drop them, and the seed ends with assertions (`assertSeedPrivacy`):
0 detail rows for Sam and 0 rows naming a protected resource. A failing assertion fails the seed.
