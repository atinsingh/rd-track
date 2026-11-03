// OK-153 AC2 (NFR-10): Lighthouse CI on a Moto G-class profile over throttled 4G for Today, a
// child's day and Activity: LCP p75 ≤ 2.5 s and INP ≤ 200 ms. Run in staging against the
// 10k-family data (a signed-in parent: `PERF_COOKIE` from a login as perf-<i>-0@perf.test):
//   npx @lhci/cli@0.15.1 autorun --config=infra/perf/lighthouse/lighthouserc.cjs
// Lab Lighthouse has no INP (it needs real interaction): Total Blocking Time ≤ 200 ms is the lab
// proxy here, and INP p75 comes from the web-vitals RUM beacon in staging.
const base = process.env.PERF_WEB_URL || 'https://app.staging.example';
const child = process.env.PERF_CHILD_ID || '';
module.exports = {
  ci: {
    collect: {
      url: [`${base}/family`, `${base}/family/children/${child}/day`, `${base}/family/children/${child}/activity`],
      numberOfRuns: 5,
      settings: {
        // A Moto G Power-class phone and Lighthouse's "Slow 4G" (its default mobile profile).
        formFactor: 'mobile',
        screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false },
        throttlingMethod: 'simulate',
        throttling: { rttMs: 150, throughputKbps: 1638.4, cpuSlowdownMultiplier: 4 },
        extraHeaders: JSON.stringify({ cookie: process.env.PERF_COOKIE || '' }),
      },
    },
    assert: {
      // Each URL's median of 5 runs; the p75 over real users is the RUM check.
      assertions: {
        'largest-contentful-paint': ['error', { maxNumericValue: 2500, aggregationMethod: 'median' }],
        'total-blocking-time': ['error', { maxNumericValue: 200, aggregationMethod: 'median' }],
      },
    },
    upload: { target: 'filesystem', outputDir: '.lighthouseci' },
  },
};
