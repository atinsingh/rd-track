import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { DATABASE_URL, ROOT } from './env';
import { SEED } from './helpers';
import { sql } from './quality';

/**
 * Shared state of the seeded family's requests (OK-124), for the specs that write them.
 *
 * A child may have one open request (FR-34), and an answer adds to Today's numbers (FR-36), while
 * the three projects run in parallel. So a test that opens or answers a real request holds the
 * **write** lock, and a test that compares Maya's Today numbers with the API holds the **read**
 * lock: a Postgres advisory lock on the E2E database, exclusive or shared, held on its own
 * connection until released. Tests that mock the API need neither.
 */
const require = createRequire(path.join(ROOT, 'apps/api/package.json'));
const LOCK = 124_001;

export async function holdRequests(mode: 'write' | 'read'): Promise<() => Promise<void>> {
  const { Client } = require('pg') as typeof import('pg');
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  await c.query(mode === 'write' ? 'SELECT pg_advisory_lock($1)' : 'SELECT pg_advisory_lock_shared($1)', [LOCK]);
  return async () => {
    await c.end().catch(() => undefined);
  };
}

/**
 * The removal lock (Batch 2b gate, CCc-6): removal-protection.spec and removal-review.spec both
 * open and clear removal approvals on Maya's MacBook; each holds this while it does.
 */
export async function holdRemoval(): Promise<() => Promise<void>> {
  const { Client } = require('pg') as typeof import('pg');
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  await c.query('SELECT pg_advisory_lock($1)', [LOCK + 1]);
  return async () => {
    await c.end().catch(() => undefined);
  };
}

/** A child's id in the seeded family, by name. */
export async function childId(name: string): Promise<string> {
  const { rows } = await sql(
    `SELECT u.id FROM users u JOIN organizations o ON o.id = u.organization_id WHERE o.name = $1 AND u.display_name = $2 AND u.org_role = 'child'`,
    [SEED.family, name],
  );
  return (rows[0] as { id: string }).id;
}

/**
 * Opens a request for `name` as their device would have (OK-122), and returns its id. Hold the
 * write lock: any open request the child still has (from a test that stopped half way) is
 * expired first, so the one-open rule lets this one in.
 */
export async function openRequest(name: string, over: { minutes?: number; note?: string | null } = {}): Promise<string> {
  const child = await childId(name);
  await sql(`UPDATE time_requests SET status = 'expired' WHERE child_id = $1 AND status IN ('open', 'talking') AND kind <> 'removal'`, [child]);
  const { rows } = await sql(
    `INSERT INTO time_requests (organization_id, child_id, kind, minutes, note, local_date, created_at, expires_at)
     SELECT u.organization_id, u.id, 'more_time', $2, $3, current_date, now() - interval '2 minutes', now() + interval '28 minutes'
       FROM users u WHERE u.id = $1 RETURNING id`,
    [child, over.minutes ?? 15, over.note === undefined ? 'Finishing my Minecraft build with Zoe' : over.note],
  );
  return (rows[0] as { id: string }).id;
}

export const removeRequest = (id: string) => sql('DELETE FROM time_requests WHERE id = $1', [id]);

/** A phone or tablet profile: the answers are in the sheet (NFR-21); on desktop, in the card. */
export const phone = (page: Page) => page.viewportSize()!.width < 1024;

/** The request's card (or history row), by id. */
export const cardOf = (page: Page, id: string): Locator => page.locator(`[data-request-id="${id}"]`);

/**
 * Where the answers are: the card on desktop; on a phone, the sheet (Today's Answer opens it on
 * the request it names; otherwise the card's Answer does).
 */
export async function answerArea(page: Page, id: string, title = 'Maya asks for more time'): Promise<Locator> {
  await expect(cardOf(page, id)).toBeAttached();
  if (!phone(page)) return cardOf(page, id);
  const sheet = page.getByRole('dialog', { name: title });
  // Opened on this request (`?request=`), the sheet opens by itself; otherwise the card's Answer.
  if (!new URL(page.url()).searchParams.has('request', id)) await cardOf(page, id).getByRole('button', { name: `Answer: ${title}` }).click();
  await expect(sheet).toBeVisible();
  return sheet;
}

export interface TodayCard {
  child_id: string;
  display_name: string;
  budget: { minutes: number | null; bonus_minutes: number };
  time_left: number | null;
  open_requests: { id: string }[];
}

export async function todayCard(request: APIRequestContext, name: string): Promise<TodayCard> {
  const r = await request.get('/v1/family/today');
  expect(r.status()).toBe(200);
  return ((await r.json()) as { children: TodayCard[] }).children.find((c) => c.display_name === name)!;
}
