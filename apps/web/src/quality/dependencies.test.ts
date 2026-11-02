import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DENIED_PACKAGE, deniedPackages } from '@/lib/egress';

/**
 * OK-150a AC4 (NFR-5, S1-7): no analytics, ads, crash-reporting or session-replay package in the
 * parent web app. Every dependency is on a reviewed allow-list (apps/web/dependency-allowlist.json);
 * a new one fails here until someone reviews it and adds it, and a denied one fails whatever.
 */
const WEB = path.resolve(__dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(WEB, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
const allow = JSON.parse(fs.readFileSync(path.join(WEB, 'dependency-allowlist.json'), 'utf8')) as { reviewed: string; packages: Record<string, string> };
const deps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})];

describe('the deny patterns', () => {
  it('catch analytics, ads, crash reporting and session replay', () => {
    for (const name of [
      '@vercel/analytics',
      '@sentry/nextjs',
      'posthog-js',
      'mixpanel-browser',
      '@amplitude/analytics-browser',
      'react-ga4',
      '@segment/analytics-next',
      'logrocket',
      '@fullstory/browser',
      'hotjar',
      '@datadog/browser-rum',
      'newrelic',
      'bugsnag-js',
      '@bugsnag/js',
      'rollbar',
      'rrweb',
      '@openreplay/tracker',
      'react-google-adsense',
      '@vercel/speed-insights',
      '@microsoft/clarity',
      'heap-api',
    ])
      expect(DENIED_PACKAGE.some((re) => re.test(name)), name).toBe(true);
  });
  it('let the app’s own kind of packages through', () => {
    expect(deniedPackages(['next', 'react', 'react-dom', '@openkin/contracts', 'vitest', 'eslint', 'typescript', '@types/node'])).toEqual([]);
  });
});

describe('apps/web/package.json (OK-150a AC4)', () => {
  it('has no denied package', () => {
    expect(deniedPackages(deps)).toEqual([]);
  });
  it('has only reviewed packages', () => {
    expect(deps.filter((d) => !(d in allow.packages))).toEqual([]);
  });
  it('the allow-list has no stale entry and says why each package is there', () => {
    expect(Object.keys(allow.packages).filter((d) => !deps.includes(d))).toEqual([]);
    for (const [name, why] of Object.entries(allow.packages)) expect(why.trim().length, name).toBeGreaterThan(3);
    expect(allow.reviewed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
