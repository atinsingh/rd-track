import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { DATABASE_URL, ROOT } from './env';
import { SEED } from './helpers';
import { seriousViolations } from './quality';

/**
 * Shared state of the seeded families' rules (OK-114, OK-127, OK-128), for the specs that save
 * them. The three projects run in parallel against one seed, and a save is refused when another
 * save moved the document's version (409). So every test that **saves** rules holds this lock: a
 * Postgres advisory lock on the E2E database, held on its own connection until released.
 */
const require = createRequire(path.join(ROOT, 'apps/api/package.json'));
const LOCK = 127_128;

export async function holdRules(): Promise<() => Promise<void>> {
  const { Client } = require('pg') as typeof import('pg');
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  await c.query('SELECT pg_advisory_lock($1)', [LOCK]);
  return async () => {
    await c.end().catch(() => undefined);
  };
}

/** The web app's own writes carry this header (the API refuses a cross-site write without it). */
export const CSRF = { 'x-rd-csrf': '1' };

export type Project = 'desktop-chromium' | 'iPhone 14' | 'Pixel 7';
/** Who edits whose rules in each project (as rules.spec.ts): Ana–Maya, Marc–Leo, Jin–Ada. */
export const RULES_BY_PROJECT: Record<Project, { email: string; child: string }> = {
  'desktop-chromium': { email: SEED.ana, child: 'Maya' },
  'iPhone 14': { email: SEED.marc, child: 'Leo' },
  'Pixel 7': { email: SEED.jin, child: 'Ada' },
};

/** Each child's own document in the seed (apps/api/src/seed/families.ts). */
export const SEEDED_DOC: Record<string, Record<string, unknown>> = {
  Maya: { daily_budget: { mon: 120, tue: 120, wed: 120, thu: 120, fri: 150 } },
  Leo: { blocked_apps: ['com.roblox.client'] },
  Sam: { daily_budget: { sat: 240, sun: 240 } },
  Ada: {},
};

export interface RulesDoc {
  document: Record<string, unknown>;
  resolved: { web: Record<string, unknown>; routines: { id: string; start: string; end: string; days: string[]; allow_apps: string[] }[]; always_allowed_apps: string[] };
  grants: { id: string; target: string }[];
  version: number;
}

export async function childIdByName(request: APIRequestContext, name: string): Promise<string> {
  const body = (await (await request.get('/v1/family/children')).json()) as { items: { id: string; display_name: string }[] };
  return body.items.find((k) => k.display_name === name)!.id;
}
export const childRulesUrl = (id: string) => `/v1/family/children/${id}/rules`;
export async function childRules(request: APIRequestContext, id: string): Promise<RulesDoc> {
  return (await (await request.get(childRulesUrl(id))).json()) as RulesDoc;
}

/** Puts the child's document back to the seed's. */
export async function restoreChild(request: APIRequestContext, name: string) {
  const id = await childIdByName(request, name);
  const cur = await childRules(request, id);
  if (JSON.stringify(cur.document) === JSON.stringify(SEEDED_DOC[name])) return;
  const r = await request.put(childRulesUrl(id), { headers: CSRF, data: { rules: SEEDED_DOC[name], version: cur.version } });
  expect(r.ok(), await r.text()).toBe(true);
}

/** Opens Rules on `name`'s tab and returns its panel. */
export async function openChildTab(page: Page, name: string) {
  await page.goto('/family/rules');
  await page.getByRole('tablist', { name: 'Whose rules' }).getByRole('tab', { name }).click();
  return page.getByRole('tabpanel', { name });
}

export const phone = (page: Page) => page.viewportSize()!.width < 600;
export const SAVED = (name: string) => `Saved. ${name}’s devices will use the new rules within a minute.`;

/**
 * axe with the page scrolled to its end. The rules' Save bar is sticky to the bottom of the
 * viewport, so mid-page it overlays whatever row is under it, and axe counts that row's 44px
 * controls as obscured targets; at the end the bar sits in its own place below the rules.
 */
export async function seriousViolationsAtEnd(page: Page) {
  await page.evaluate(() => {
    for (const el of [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll]')]) if (el) el.scrollTop = el.scrollHeight;
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  return seriousViolations(page);
}
