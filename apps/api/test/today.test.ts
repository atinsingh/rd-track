import { ageOn } from '@openkin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UserActor } from '../src/context';
import type { Queryable } from '../src/db/pool';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { familyToday } from '../src/modules/family/service';
import { shapeOpenRequest } from '../src/modules/visibility';
import { enableSeedTitleRegions, seedFamilies, type SeededFamilies } from '../src/seed/families';
import { deviceInject, enrollDevice, makeFamily, nextSeq } from './fixtures';
import { Client, login, testEnv, type TestEnv, TEST_DB } from './helpers';

/**
 * OK-120: `GET /v1/family/today` — one call, one tier-shaped card per child (FR-31, FR-5,
 * ADR-0006): top apps for the under-13 detail tier, categories for a teen, the shared budget,
 * the state, the devices and open requests; a fixed number of queries.
 */

let env: TestEnv;
let seeded: SeededFamilies;
let ana: Client;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  // Monday 26 Oct 2026, 18:00 in Toronto: after school, before bedtime.
  env.clock.t = new Date('2026-10-26T22:00:00Z').getTime();
  // CR2c-3: titles show where Maya's region's flag is on too (the owner sets it, as seed.ts does).
  await enableSeedTitleRegions(TEST_DB);
  seeded = await seedFamilies(env.deps, env.app);
  // OK-147 seeds an open request for Maya; these cards start with none (the follow-up below opens its own).
  await env.sys.query(`UPDATE time_requests SET status = 'expired' WHERE status = 'open'`);
  ana = await login(env.app, seeded.morenos.parents.ana.email, seeded.morenos.parents.ana.password);
});

type Card = Record<string, unknown> & { child_id: string; tier: string };
const cardOf = (body: { children: Card[] }, id: string) => body.children.find((c) => c.child_id === id)!;

describe('OK-120 AC1 the Today call', () => {
  it('returns the date, the family name and one card per child, shaped by tier', async () => {
    const r = await ana.get('/v1/family/today');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ date: '2026-10-26', family_name: 'The Morenos' });
    expect(r.body.children).toHaveLength(3);
    const maya = cardOf(r.body, seeded.morenos.children.maya!);
    expect(maya).toMatchObject({ tier: 'detail', display_name: 'Maya', date: '2026-10-26', state: expect.any(String), open_requests: [] });
    expect((maya.top_apps as unknown[]).length).toBeGreaterThan(0);
    expect((maya.top_apps as unknown[]).length).toBeLessThanOrEqual(3);
    expect(maya.top_apps).toEqual([expect.objectContaining({ app_id: 'com.mojang.minecraft', name: 'Minecraft' }), expect.anything(), expect.anything()]);
    // Monday: Maya's own weekday budget (120) over the family's (90).
    expect(maya.budget).toEqual({ weekday: 'mon', minutes: 120, bonus_minutes: 0 });
    const sam = cardOf(r.body, seeded.morenos.children.sam!);
    expect(sam).toMatchObject({ tier: 'category', display_name: 'Sam', budget: { weekday: 'mon', minutes: 90, bonus_minutes: 0 } });
    expect((sam.categories as unknown[]).length).toBeLessThanOrEqual(3);
    expect(sam.categories).toEqual([
      { category: 'games', minutes: 100 },
      { category: 'social', minutes: 63 },
      { category: 'school', minutes: 27 },
    ]);
  });

  it('replaces the per-child today route (deleted, no alias)', async () => {
    expect((await ana.get(`/v1/family/children/${seeded.morenos.children.maya}/today`)).status).toBe(404);
  });
});

describe('OK-120 AC2 one shared budget across a child’s devices', () => {
  it('time_left = budget + bonus − the sum of both devices', async () => {
    const f = await makeFamily(env.deps, { name: 'Two devices', consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' }] });
    const parent = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    const v = (await parent.get('/v1/family/rules')).body.version;
    expect((await parent.put('/v1/family/rules', { rules: { daily_budget: { mon: 120 } }, version: v })).status).toBe(200);
    for (const [name, minutes] of [['MacBook', 50], ['iPad', 30]] as const) {
      const d = await enrollDevice(env.deps, f.children[0]!, undefined, { name });
      const res = await deviceInject(env, d, {
        method: 'POST',
        url: '/v1/device/usage',
        payload: { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days: [{ local_date: '2026-10-26', total_minutes: minutes, categories: [] }] },
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    const card = cardOf((await parent.get('/v1/family/today')).body, f.children[0]!.id);
    expect(card).toMatchObject({ used_minutes: 80, time_left: 40, state: 'normal' });
    expect((card.devices_line as unknown[]).length).toBe(2);
  });
});

describe('OK-120 AC3 a teen’s card', () => {
  it('has no top_apps key and no seeded app string', async () => {
    const body = (await ana.get('/v1/family/today')).body;
    const sam = cardOf(body, seeded.morenos.children.sam!);
    const raw = JSON.stringify(sam);
    expect(sam).not.toHaveProperty('top_apps');
    for (const s of ['Fortnite', 'Discord', 'com.epicgames', 'com.discord', 'reddit', 'tiktok', 'adult.example']) expect(raw).not.toContain(s);
  });
});

describe('OK-120 AC4 a child with no devices', () => {
  it('says no_devices', async () => {
    const leo = cardOf((await ana.get('/v1/family/today')).body, seeded.morenos.children.leo!);
    expect(leo).toMatchObject({ state: 'no_devices', devices_line: [], used_minutes: 0 });
  });
});

describe('OK-120 AC5 the devices line', () => {
  it('marks a device seen within 10 minutes online, and otherwise gives the last-seen time', async () => {
    // The seed set last_seen_at to its own clock (now).
    const seen = new Date(env.clock.t).toISOString();
    const at = async (offsetMin: number) => {
      const t = env.clock.t;
      env.clock.t += offsetMin * 60_000;
      try {
        return cardOf((await ana.get('/v1/family/today')).body, seeded.morenos.children.maya!).devices_line;
      } finally {
        env.clock.t = t;
      }
    };
    expect(await at(9)).toEqual([{ device_id: seeded.morenos.devices.maya!.id, name: 'Maya’s MacBook', os: 'macos', online: true, last_seen_at: seen }]);
    expect(await at(11)).toEqual([{ device_id: seeded.morenos.devices.maya!.id, name: 'Maya’s MacBook', os: 'macos', online: false, last_seen_at: seen }]);
  });
});

describe('OK-120 states', () => {
  it('is limit_reached past the budget, paused while paused, in a routine during one, else normal', async () => {
    const f = await makeFamily(env.deps, { name: 'States', consent: 'verified', children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const parent = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    const kim = f.children[0]!.id;
    const d = await enrollDevice(env.deps, f.children[0]!);
    const state = async () => cardOf((await parent.get('/v1/family/today')).body, kim).state;
    const put = async (rules: object) => {
      const v = (await parent.get('/v1/family/rules')).body.version;
      expect((await parent.put('/v1/family/rules', { rules, version: v })).status).toBe(200);
    };
    await put({ routines: [], daily_budget: { mon: 30 } });
    expect(await state()).toBe('normal');
    await deviceInject(env, d, {
      method: 'POST',
      url: '/v1/device/usage',
      payload: { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days: [{ local_date: '2026-10-26', total_minutes: 45, categories: [] }] },
    });
    expect(await state()).toBe('limit_reached');
    await put({ routines: [{ id: 'evening', kind: 'custom', name: 'Evening', days: ['mon'], start: '17:30', end: '19:00', allow_apps: [] }], daily_budget: { mon: 30 } });
    expect(await state()).toBe('routine');
    await put({ routines: [], daily_budget: { mon: 30 }, pause_until: '2026-10-26T23:00:00Z' });
    expect(await state()).toBe('paused');
  });
});

describe('OK-120 AC6 a fixed number of queries', () => {
  function recording(q: Queryable): { q: Queryable; n: () => number } {
    let n = 0;
    return {
      q: { query: (text: string, values?: unknown[]) => (n++, q.query(text, values)) } as Queryable,
      n: () => n,
    };
  }

  async function queriesFor(orgId: string, userId: string): Promise<number> {
    const actor: UserActor = { kind: 'user', userId, organizationId: orgId, orgRole: 'org_admin', displayName: 'P', sessionId: 's', mfaVerified: true };
    return withScope(orgId, () =>
      withTx(env.deps.pool, async (tx) => {
        const rec = recording(tx);
        await familyToday(env.deps, rec.q, actor);
        return rec.n();
      }),
    );
  }

  it('issues at most 6 queries, and no more for five children than for two', async () => {
    // The same tier mix (under-13 and teen); a category-only family needs fewer (no app reads).
    const small = await makeFamily(env.deps, {
      consent: 'verified',
      children: [
        { name: 'Kid', birthYear: 2015, birthMonth: 2 },
        { name: 'Teen', birthYear: 2010, birthMonth: 2 },
      ],
    });
    const big = await makeFamily(env.deps, {
      consent: 'verified',
      children: [
        { name: 'A', birthYear: 2015, birthMonth: 2 },
        { name: 'B', birthYear: 2016, birthMonth: 3, jurisdiction: 'CA-QC' },
        { name: 'C', birthYear: 2017, birthMonth: 4 },
        { name: 'D', birthYear: 2010, birthMonth: 5 },
        { name: 'E', birthYear: 2011, birthMonth: 6 },
      ],
    });
    for (const c of [...small.children, ...big.children]) await enrollDevice(env.deps, c);
    // With open requests in both families (OK-121 follow-up: their fields come from the head query).
    for (const c of [small.children[0]!, small.children[1]!, big.children[0]!, big.children[3]!]) {
      await env.sys.query(
        `INSERT INTO time_requests (organization_id, child_id, kind, target, note, local_date, created_at, expires_at)
         SELECT organization_id, user_id, 'unblock_site', 'scratch.mit.edu', 'please', '2026-10-26', $2, $3 FROM child_profiles WHERE user_id = $1`,
        [c.id, new Date(env.clock.t).toISOString(), new Date(env.clock.t + 3_600_000).toISOString()],
      );
    }
    const forTwo = await queriesFor(small.orgId, small.parents[0]!.id);
    const forFive = await queriesFor(big.orgId, big.parents[0]!.id);
    const ana = (await env.sys.query(`SELECT id FROM users WHERE email = $1`, [seeded.morenos.parents.ana.email])).rows[0].id;
    expect(forFive).toBeLessThanOrEqual(6);
    expect(forFive).toBe(forTwo);
    expect(await queriesFor(seeded.morenos.orgId, ana)).toBe(forTwo);
  });
});

describe('OK-121 follow-up: open requests and age on the Today card', () => {
  const at = () => new Date(env.clock.t).toISOString();
  const later = () => new Date(env.clock.t + 3_600_000).toISOString();
  async function open(childId: string, kind: 'more_time' | 'unblock_site', note: string) {
    await env.sys.query(
      `INSERT INTO time_requests (organization_id, child_id, kind, minutes, target, note, local_date, created_at, expires_at)
       SELECT organization_id, user_id, $2, $3, $4, $5, '2026-10-26', $6, $7 FROM child_profiles WHERE user_id = $1`,
      [childId, kind, kind === 'more_time' ? 30 : null, kind === 'unblock_site' ? 'scratch.mit.edu' : null, note, at(), later()],
    );
  }

  it('an under-13 child’s open request carries its minutes, note and target', async () => {
    const maya = seeded.morenos.children.maya!;
    try {
      await open(maya, 'more_time', 'Finishing my build');
      const card = cardOf((await ana.get('/v1/family/today')).body, maya);
      expect(card.open_requests).toEqual([{ id: expect.any(String), kind: 'more_time', created_at: at(), minutes: 30, note: 'Finishing my build' }]);
      await env.sys.query(`UPDATE time_requests SET status = 'expired' WHERE child_id = $1 AND status = 'open'`, [maya]);
      await open(maya, 'unblock_site', 'For my project');
      const again = cardOf((await ana.get('/v1/family/today')).body, maya);
      expect(again.open_requests).toEqual([{ id: expect.any(String), kind: 'unblock_site', created_at: at(), target: 'scratch.mit.edu', note: 'For my project' }]);
    } finally {
      await env.sys.query(`DELETE FROM time_requests WHERE child_id = $1`, [maya]);
    }
  });

  it('a teen’s open request keeps its kind and minutes, never its note or target (they could name an app or site)', async () => {
    const sam = seeded.morenos.children.sam!;
    try {
      await open(sam, 'unblock_site', 'reddit for school');
      let card = cardOf((await ana.get('/v1/family/today')).body, sam);
      expect(card.tier).toBe('category');
      expect(card.open_requests).toEqual([{ id: expect.any(String), kind: 'unblock_site', created_at: at() }]);
      expect(JSON.stringify(card)).not.toMatch(/scratch|reddit for school/);
      await env.sys.query(`UPDATE time_requests SET status = 'expired' WHERE child_id = $1 AND status = 'open'`, [sam]);
      await open(sam, 'more_time', 'one more game');
      card = cardOf((await ana.get('/v1/family/today')).body, sam);
      expect(card.open_requests).toEqual([{ id: expect.any(String), kind: 'more_time', created_at: at(), minutes: 30 }]);
      expect(JSON.stringify(card)).not.toContain('one more game');
    } finally {
      await env.sys.query(`DELETE FROM time_requests WHERE child_id = $1`, [sam]);
    }
  });

  it('the visibility builder drops note and target for the category tier only', () => {
    const row = { id: 'r1', kind: 'unblock_site', created_at: '2026-10-26T22:00:00.000Z', minutes: null, note: 'hi', target: 'scratch.mit.edu' };
    expect(shapeOpenRequest(row, 'detail')).toEqual({ id: 'r1', kind: 'unblock_site', created_at: '2026-10-26T22:00:00.000Z', note: 'hi', target: 'scratch.mit.edu' });
    expect(shapeOpenRequest(row, 'category')).toEqual({ id: 'r1', kind: 'unblock_site', created_at: '2026-10-26T22:00:00.000Z' });
    expect(shapeOpenRequest({ ...row, kind: 'more_time', minutes: 15, target: null }, 'category')).toEqual({ id: 'r1', kind: 'more_time', created_at: '2026-10-26T22:00:00.000Z', minutes: 15 });
  });

  it('each card has the child’s age in whole years, from birth month and year', async () => {
    const body = (await ana.get('/v1/family/today')).body;
    const births = (await env.sys.query(`SELECT user_id, birth_year, birth_month FROM child_profiles WHERE organization_id = $1`, [seeded.morenos.orgId])).rows;
    expect(births).toHaveLength(3);
    for (const b of births) expect(cardOf(body, b.user_id).age, b.user_id).toBe(ageOn(b.birth_year, b.birth_month, new Date(env.clock.t)));
  });
});
