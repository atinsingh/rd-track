# Performance budget (OK-153)

NFR-10 and NFR-11 with 10k families (2.2 children, 2 devices each, 30 days of usage).

| What | Where | Budget |
|---|---|---|
| Generator | `apps/api/test/perf/generate-families.ts` (set-based SQL on the owner connection; opt-in only) | — |
| Reads (AC1): Today, a child's day, activity, rules | `apps/api/test/perf-budget.test.ts` (`PERF_FAMILIES=1000` in CI on `main`, `10000` locally or in staging); `k6/family-reads.js` in staging | p95 ≤ 300 ms |
| Writes (CCb-12): heartbeat, usage, held sync | `perf-budget.test.ts` (`PERF_AGENTS`; device calls are Ed25519-signed, which k6 can't sign, so the driver is Node) | p95 ≤ 300 ms |
| Propagation (AC3): rule save → applied, request → parent notification, 50 runs | `perf-budget.test.ts` (the server path, a simulated device); the slice-1 harness with the real agent | p95 ≤ 60 s and ≤ 10 s |
| Front end (AC2): Today, a child's day, Activity on a Moto G-class profile, throttled 4G | `lighthouse/lighthouserc.cjs` (staging) | LCP p75 ≤ 2.5 s, INP ≤ 200 ms |

Run locally: `PERF_FAMILIES=10000 TEST_DATABASE_URL=… pnpm --filter @openkin/api exec vitest run test/perf-budget.test.ts`.
Each run prints its numbers as JSON lines (`{"perf": …}`); they are recorded in `sdlc-openkin/04-implementation-notes.md`.
