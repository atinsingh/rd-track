import AxeBuilder from '@axe-core/playwright';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { DATABASE_URL, ROOT } from './env';

/**
 * The quality checks every page must pass (OK-150a; stories §3.3 shared DoD 4 and 5), shared by
 * the route harness (specs/quality-gate.spec.ts) and the screen specs.
 */

/** axe with the WCAG 2.2 AA tags: the serious and critical violations, short enough to read in a report. */
export async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
}

/**
 * Collects the web app's translation warnings (`[i18n]`, logged by `translate` for a key missing
 * from a catalogue, which would fall back to English). Read the array at the end of the test.
 */
export function i18nWarnings(page: Page): string[] {
  const out: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('[i18n]')) out.push(m.text());
  });
  return out;
}

/** A catalogue key printed as text instead of its translation ("fam.rules.save"). */
export const RAW_KEY = /\b(?:fam|connect|common|error|rp|nav|offline|shell|auth|dur|settings)\.[a-z][A-Za-z]*\.[a-zA-Z.]+\b/;

const require = createRequire(path.join(ROOT, 'apps/api/package.json'));

/** One statement against the E2E database (to set up a state the UI can't, such as an expired code). */
export async function sql(text: string, args: unknown[] = []) {
  const { Client } = require('pg') as typeof import('pg');
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    return await c.query(text, args);
  } finally {
    await c.end();
  }
}
