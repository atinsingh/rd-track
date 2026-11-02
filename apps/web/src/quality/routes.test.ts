import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROUTES, routeOfPageFile } from '@/lib/routes';

/**
 * OK-150a AC1: the web router table. The quality-gate harness (tests/e2e/specs/quality-gate.spec.ts)
 * visits every route in it, so a page that is not in the table would escape the checks: this test
 * fails until a new page is added (and given its audience). The harness itself never changes.
 */
const APP = path.resolve(__dirname, '../app');

function pages(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return pages(p);
    return e.name === 'page.tsx' ? [path.relative(APP, p)] : [];
  });
}

describe('routeOfPageFile', () => {
  it('drops route groups and the file name', () => {
    expect(routeOfPageFile('page.tsx')).toBe('/');
    expect(routeOfPageFile('(app)/page.tsx')).toBe('/');
    expect(routeOfPageFile('(app)/family/rules/page.tsx')).toBe('/family/rules');
    expect(routeOfPageFile('platform/(console)/tenants/[id]/page.tsx')).toBe('/platform/tenants/[id]');
    expect(routeOfPageFile('(app)/[...rest]/page.tsx')).toBe('/[...rest]');
  });
});

describe('the router table (OK-150a AC1)', () => {
  const onDisk = [...new Set(pages(APP).map(routeOfPageFile))].sort();
  const inTable = ROUTES.map((r) => r.route).sort();

  it('has every page of the app, and nothing that isn’t one', () => {
    expect(inTable).toEqual(onDisk);
  });
  it('names each route once', () => {
    expect(new Set(inTable).size).toBe(inTable.length);
  });
  it('gives a concrete path for every dynamic route (a seeded child, or a placeholder the harness fills)', () => {
    for (const r of ROUTES) {
      const visit = r.path ?? r.route;
      expect(visit, r.route).not.toMatch(/\[/);
      expect(visit.startsWith('/'), r.route).toBe(true);
    }
  });
  it('the teen sweep covers the family pages that can show Sam', () => {
    const sweep = ROUTES.flatMap((r) => r.teen ?? []);
    expect(sweep).toEqual(expect.arrayContaining(['/family', '/family/children/{sam}', '/family/rules?child={sam}']));
    for (const p of sweep) expect(p.startsWith('/family')).toBe(true);
  });
  it('a teen’s own requests are allowed on Requests and alerts only (PRD §5.9; OK-150a AC3)', () => {
    const allowing = ROUTES.filter((r) => r.teenOwnRequests);
    expect(allowing.map((r) => r.route)).toEqual(['/family/requests']);
    expect(allowing[0]!.teen).toEqual(['/family/requests']);
  });
  it('only parent pages are visited signed in as a parent', () => {
    for (const r of ROUTES.filter((x) => x.audience === 'parent')) expect(r.route.startsWith('/platform'), r.route).toBe(false);
  });
});
