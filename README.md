# Openkin

Transparent parental controls. Parents set screen time, routines, app and website rules for
their children's devices, and **each child sees exactly what their parent sees**. Nothing is
hidden, and messages, screenshots and typing are never collected.

- The plan: [docs/plan.md](docs/plan.md)
- Research on the market (Qustodio, Bark, Family Link, Screen Time…), what the platforms
  allow, and the law: [docs/research/recon.md](docs/research/recon.md)
- Brand, with the name checks still to run: [docs/research/brand.md](docs/research/brand.md)
- Where the code came from: [docs/origin.md](docs/origin.md)

## Principles

These are product rules, not options (plan §3):

1. **Always visible** on the child's device: a persistent notification on Android, the app and
   Screen Time's own UI on iOS, the tray icon on computers. No stealth mode, no hidden or
   renamed app.
2. **"What my parent can see"** is the child app's home screen, worded for the child's age. Every
   rule change shows up there.
3. **Minors only.** A profile is refused at 18 and ends then. The parent attests to being the
   guardian.
4. **Teen mode** from 13, or 14 in Québec: fewer details, and the teen can see the rules and ask
   for changes.
5. **Never collected:** message or call content, keystrokes, screenshots or camera, contacts.
6. **Protected, never hidden** (owner decision, 2026-11-02; PRD v1.4.1 FR-7). A child can't remove
   Openkin without a parent where the device allows it, and is always told who can remove it. An
   adult with the computer's admin password can always remove it. If a device stops checking in,
   or someone tries to remove Openkin, the parent and the child are told.
7. **Minimal data:** short retention, Canadian hosting, no ads, no analytics SDKs in the child
   apps.
8. **Abuse path:** reports of use against an adult go to support, and the terms forbid
   monitoring adults.

## Status

- **Phase 1, built:**
  - family accounts with parents and children (birth month, region, teen mode);
  - family rules with per-child overrides: daily screen time, routines, blocked apps and app
    limits, web filter and SafeSearch, pause, asking for more time;
  - signed rule delivery to devices;
  - "sign in to connect" with the parent picking the child;
  - the parent web app, in English and French.
- **Phase 2, next:** the child's computer app (Windows, macOS) enforcing the rules: a lock
  screen, budgets and routines, asking for more time, browser filtering, tamper alerts.
- **Then:** Android (Google Play only) and iOS (Apple's Screen Time framework, which needs the
  Family Controls distribution entitlement; file the request early).

## SDLC run (Epic 1: the parent web app)

The product's PRD, architecture and ADRs, the stories, the code reviews, the test plan, the UAT and the traceability matrix are in [`sdlc-openkin/`](sdlc-openkin/README.md). Start with [sdlc-openkin/README.md](sdlc-openkin/README.md). It has:
- what each phase produced;
- what Batch 1 built (the server-side safety rules, rules to the device, usage in, Today out);
- how to run every test suite and the Batch 1 exit test;
- the open owner decisions, legal sign-offs and ops blockers;
- the Batch 2 plan;
- slice 2g, removal protection and the Apple HIG look (§6): the parent's side and the API are built and tested (OK-162, OK-163a, OK-164), but no child device enforces protection until the native builds (OK-220, OK-221, OK-511, OK-807).

## Repository

| Path | What |
|---|---|
| `packages/contracts` | Shared types and zod schemas, including family rules and their resolver (`src/family.ts`) |
| `apps/api` | Fastify + PostgreSQL API, with plain SQL migrations and row-level security |
| `apps/web` | Next.js parent web app (`/family`), sign-in and sign-up, and the operator console (`/platform`) |
| `agent/` | Rust desktop app (Tauri) and CLI, which becomes the child's computer app; plus the browser extension |
| `infra/` | Local Postgres + MinIO (`docker compose`), and AWS Terraform (ECS Fargate, RDS, ALB) |
| `docs/` | Plan, research, ADRs, runbooks |

## Run it locally

Requirements: Node 22 + pnpm 10, PostgreSQL 16, Rust (for the agent).

```bash
pnpm install
```

```bash
docker compose -f infra/docker-compose.yml up -d     # or use a local Postgres
```

```bash
cp apps/api/.env.example apps/api/.env               # STORAGE=local needs no MinIO
```

```bash
pnpm db:seed                                         # migrates + "The Morenos" and "The Lees" (apps/api/README.md)
```

Then run each of these in its own terminal:

```bash
pnpm dev:api                                         # http://localhost:4000
```

```bash
pnpm dev:worker
```

```bash
pnpm dev:web                                         # http://localhost:3000
```

Sign in as `parent@family.example` with the password `openkin-demo-2026`. Set
`MFA_REQUIRED_FOR_ADMINS=false` locally, or enroll an authenticator on first sign-in. The family
has two children, Maya (12) and Leo (9), with a computer each.

Connect a computer the way a parent would: install the app on the child's computer, choose
**Sign in with your browser**, sign in as the parent, and pick the child.

```bash
cd agent && cargo build -p rd-agent
```

```bash
./target/debug/rd-agent login --server http://localhost:4000
```

Desktop builds connect to the server named by `OPENKIN_DEFAULT_SERVER_URL` at build time. There
is no built-in production server yet, so without it the app asks for one.

Operators use a separate console at `/platform`, with its own sign-in and an authenticator code
every time:

```bash
pnpm --filter @openkin/api platform:create-admin -- ops@example.com "Name"
```

## Tests

```bash
pnpm -r typecheck && pnpm -r lint
```

```bash
pnpm --filter @openkin/contracts test
```

```bash
pnpm --filter @openkin/api test             # integration tests on a real Postgres (TEST_DATABASE_URL)
```

```bash
pnpm --filter @openkin/web test
```

```bash
pnpm e2e                                    # parent web E2E (Playwright: desktop, iPhone 14, Pixel 7); seeds its own DB, see sdlc-openkin/05-functional-tests.md
```

```bash
cd agent && cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
```
