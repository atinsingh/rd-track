// OK-153 AC1 (NFR-10): the staging read budget with 10k generated families.
//
// Data: `PERF_FAMILIES=10000 pnpm --filter @openkin/api exec vitest run test/perf-budget.test.ts`
// against the staging database, or `apps/api/test/perf/generate-families.ts` directly (every
// parent signs in as perf-<i>-0@perf.test with PERF_PASSWORD).
//
// Run: k6 run -e BASE_URL=https://api.staging.example -e PERF_FAMILIES=10000 -e PERF_PASSWORD=… infra/perf/k6/family-reads.js
// Budget: p95 ≤ 300 ms for each of Today, a child's day, activity and rules (the thresholds fail the run).
import http from 'k6/http';
import { check } from 'k6';
import crypto from 'k6/crypto';

const BASE = __ENV.BASE_URL;
const FAMILIES = Number(__ENV.PERF_FAMILIES || 10000);
const PASSWORD = __ENV.PERF_PASSWORD;

export const options = {
  scenarios: {
    parents: { executor: 'constant-arrival-rate', rate: Number(__ENV.RATE || 50), timeUnit: '1s', duration: __ENV.DURATION || '10m', preAllocatedVUs: 100, maxVUs: 400 },
  },
  thresholds: {
    'http_req_duration{route:today}': ['p(95)<=300'],
    'http_req_duration{route:day}': ['p(95)<=300'],
    'http_req_duration{route:activity}': ['p(95)<=300'],
    'http_req_duration{route:rules}': ['p(95)<=300'],
    http_req_failed: ['rate<0.01'],
  },
};

/** md5(text) as a v4 uuid, as the generator makes the ids. */
function uuidOf(s) {
  const m = crypto.md5(s, 'hex');
  const h = `${m.slice(0, 12)}4${m.slice(13, 16)}8${m.slice(17)}`;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

const sessions = {};
function session(i) {
  if (sessions[i]) return sessions[i];
  const r = http.post(`${BASE}/v1/auth/login`, JSON.stringify({ email: `perf-${i}-0@perf.test`, password: PASSWORD }), { headers: { 'content-type': 'application/json' }, tags: { route: 'login' } });
  check(r, { 'signed in': (x) => x.status === 200 });
  sessions[i] = String(r.headers['Set-Cookie'] || '').split(';')[0];
  return sessions[i];
}

export default function () {
  const i = Math.floor(Math.random() * FAMILIES);
  const headers = { cookie: session(i) };
  const child = uuidOf(`perf-child-${i}-${Math.floor(Math.random() * 2)}`);
  for (const [route, path] of [
    ['today', '/v1/family/today'],
    ['day', `/v1/family/children/${child}/day`],
    ['activity', `/v1/family/children/${child}/activity?range=7d`],
    ['rules', `/v1/family/children/${child}/rules`],
  ]) {
    const r = http.get(`${BASE}${path}`, { headers, tags: { route } });
    check(r, { [`${route} 200`]: (x) => x.status === 200 });
  }
}
