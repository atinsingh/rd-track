import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_PREFERENCE_DEFAULTS, WHO_LOOKED_SETTING } from '@openkin/contracts';
import { runTimezoneChanges } from '../src/modules/family/timezone';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-140 (FR-13, FR-3, FR-4, NFR-9, NFR-18 (e)): the add-a-child API — ISO jurisdiction,
 * language, time zone, the five-child limit and the private defaults — and the pending time
 * zone of code counsel CCb-7. Two families on every route (fail-closed tenancy).
 */
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let bea: Client;
let owner: pg.Client;

beforeAll(async () => {
  env = await testEnv();
  // 26 Oct 2026, 13:00 UTC (09:00 in Toronto).
  a = await makeFamily(env.deps, { name: 'Alpha', consent: 'verified', timezone: 'America/Toronto' });
  b = await makeFamily(env.deps, { name: 'Beta', consent: 'verified', timezone: 'Europe/Paris', children: [{ name: 'Bruno', birthYear: 2015, birthMonth: 2, timezone: 'Europe/Paris' }] });
  await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [a.parents[0]!.id]);
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
});
afterAll(async () => {
  await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = NULL WHERE code = 'FR'`);
  await owner.end();
  await env.close();
});

const maya = { display_name: 'Maya', birth_year: 2014, birth_month: 5, jurisdiction: 'CA-QC', color: 'teal' };
const auditOf = async (orgId: string, action: string) =>
  (await env.sys.query(`SELECT target_user_id, metadata FROM audit_logs WHERE organization_id = $1 AND action = $2 ORDER BY created_at`, [orgId, action])).rows;

async function removeAll(c: Client) {
  for (const k of (await c.get('/v1/family/children')).body.items as { id: string; display_name: string }[]) {
    expect([200, 204]).toContain((await c.req("DELETE", `/v1/family/children/${k.id}`, { confirm_name: k.display_name })).status);
  }
}

describe('OK-140 AC1: add a child', () => {
  it('201 with an ISO jurisdiction; the language defaults to the parent’s and the time zone to the family’s', async () => {
    const r = await ana.post('/v1/family/children', maya);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      display_name: 'Maya',
      jurisdiction: 'CA-QC',
      region: 'CA-QC',
      color: 'teal',
      // Québec: teen settings at 14, from the first day of the birth month.
      category_tier_from: '2028-05-01',
      teen: false,
      language: 'fr-CA',
      timezone: 'America/Toronto',
      timezone_from: null,
    });
    const row = (await env.sys.query(`SELECT tracking_enabled, locale, timezone, org_role, password_hash FROM users WHERE id = $1`, [r.body.id])).rows[0];
    expect(row).toEqual({ tracking_enabled: false, locale: 'fr-CA', timezone: 'America/Toronto', org_role: 'child', password_hash: null });
    const created = await auditOf(a.orgId, 'child.created');
    expect(created.map((x: { target_user_id: string }) => x.target_user_id)).toContain(r.body.id);
    // Never the child's name or birth date in the audit row.
    expect(JSON.stringify(created)).not.toMatch(/Maya|2014/);
  });

  it('takes a language and a time zone when given, and still accepts the API v1 region', async () => {
    const r = await ana.post('/v1/family/children', { display_name: 'Leo', birth_year: 2017, birth_month: 9, jurisdiction: 'FR', language: 'en-CA', timezone: 'Europe/Paris' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ jurisdiction: 'FR', region: 'OTHER', language: 'en-CA', timezone: 'Europe/Paris' });
    const legacy = await ana.post('/v1/family/children', { display_name: 'Zoé', birth_year: 2016, birth_month: 1, region: 'CA' });
    expect(legacy.status).toBe(201);
    expect(legacy.body).toMatchObject({ jurisdiction: 'CA', region: 'CA' });
  });

  it('a country or subdivision the rules table does not list gets the nearest listed rules (CA-ON → CA, JP → ZZ)', async () => {
    const on = await ana.post('/v1/family/children', { display_name: 'Ona', birth_year: 2015, birth_month: 3, jurisdiction: 'CA-ON' });
    expect(on.status, JSON.stringify(on.body)).toBe(201);
    expect(on.body).toMatchObject({ jurisdiction: 'CA', category_tier_from: '2028-03-01' });
    const jp = await ana.post('/v1/family/children', { display_name: 'Jun', birth_year: 2015, birth_month: 3, jurisdiction: 'JP' });
    expect(jp.status).toBe(201);
    expect(jp.body).toMatchObject({ jurisdiction: 'ZZ', region: 'OTHER' });
    await removeAll(ana);
  });
});

describe('OK-140 AC2–AC4: refusals', () => {
  it('AC2: 400 for a name of 0 or 61 characters, a birth day, a jurisdiction that is not ISO, an unknown time zone; paths only', async () => {
    for (const bad of [
      { ...maya, display_name: '' },
      { ...maya, display_name: 'M'.repeat(61) },
      { ...maya, birth_day: 14 },
      { ...maya, jurisdiction: 'Quebec' },
      { ...maya, jurisdiction: 'ca-qc' },
      { ...maya, timezone: 'Mars/Olympus_Mons' },
    ]) {
      const r = await ana.post('/v1/family/children', bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.body.error.code).toBe('validation_failed');
      // The refused values are never echoed (paths only).
      expect(JSON.stringify(r.body)).not.toMatch(/Quebec|Olympus|MMMM/);
    }
    expect((await ana.get('/v1/family/children')).body.items).toEqual([]);
  });

  it('AC3: 422 `adult` at 18 or more on the creation date (FR-3 regression)', async () => {
    const r = await ana.post('/v1/family/children', { ...maya, display_name: 'Grown', birth_year: 2008, birth_month: 10 });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('adult');
    // One month younger is still a child.
    const ok = await ana.post('/v1/family/children', { ...maya, display_name: 'Nearly', birth_year: 2008, birth_month: 11 });
    expect(ok.status).toBe(201);
    await removeAll(ana);
  });

  it('AC4: 409 `family_full` with five children already, and nothing saved', async () => {
    for (let i = 0; i < 5; i++) expect((await ana.post('/v1/family/children', { ...maya, display_name: `Kid ${i}` })).status).toBe(201);
    const r = await ana.post('/v1/family/children', { ...maya, display_name: 'Sixth' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('family_full');
    expect((await ana.get('/v1/family/children')).body.items).toHaveLength(5);
    // Family B is not full because family A is.
    expect((await bea.post('/v1/family/children', { ...maya, display_name: 'Bianca' })).status).toBe(201);
    await removeAll(ana);
  });
});

describe('OK-140 AC5: privacy by default (NFR-18 (e))', () => {
  it('a new child has location sharing off and YouTube titles off unless the jurisdiction flag is on', async () => {
    const qc = await ana.post('/v1/family/children', maya);
    expect(qc.body.privacy).toEqual({ location_sharing: false, youtube_titles: false });
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = 'FR'`);
    const fr = await ana.post('/v1/family/children', { ...maya, display_name: 'Lou', jurisdiction: 'FR' });
    expect(fr.body.privacy).toEqual({ location_sharing: false, youtube_titles: true });
    // Stored, not computed on read: turning the flag off later does not change Lou's setting.
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = NULL WHERE code = 'FR'`);
    expect((await ana.get(`/v1/family/children/${fr.body.id}`)).body.privacy).toEqual({ location_sharing: false, youtube_titles: true });
    const stored = (await env.sys.query(`SELECT location_sharing, youtube_titles FROM child_profiles WHERE user_id = ANY($1) ORDER BY youtube_titles`, [[qc.body.id, fr.body.id]])).rows;
    expect(stored).toEqual([{ location_sharing: false, youtube_titles: false }, { location_sharing: false, youtube_titles: true }]);
    await removeAll(ana);
  });

  it('a new family’s parent has web push off and email only for requests and alerts', async () => {
    const h = await ana.get('/v1/family');
    expect(h.status).toBe(200);
    expect(h.body.preferences).toEqual(FAMILY_PREFERENCE_DEFAULTS);
    expect(h.body.preferences).toEqual({ web_push: false, email: { new_request: true, needs_attention: true, weekly_summary: false } });
  });

  it('"who looked" has no setting: no field in the family or child DTOs, and no column', async () => {
    const c = (await ana.post('/v1/family/children', maya)).body;
    const keys = (o: unknown, out: string[] = []): string[] => {
      if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) (out.push(k), keys(v, out));
      return out;
    };
    const header = (await ana.get('/v1/family')).body;
    expect([...keys(c), ...keys(header)].filter((k) => WHO_LOOKED_SETTING.test(k))).toEqual([]);
    const cols = (await owner.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('child_profiles', 'users', 'organizations', 'notification_preferences')`)).rows;
    expect(cols.filter((r: { column_name: string }) => WHO_LOOKED_SETTING.test(r.column_name))).toEqual([]);
    // A PATCH that tries to add one is refused.
    expect((await ana.req('PATCH', `/v1/family/children/${c.id}`, { who_looked: false })).status).toBe(400);
    await removeAll(ana);
  });
});

describe('OK-140: two families (fail-closed tenancy, every child route)', () => {
  it('family B can neither see, edit nor remove family A’s child; each list holds its own children only', async () => {
    const m = (await ana.post('/v1/family/children', maya)).body;
    const bruno = b.children[0]!.id;
    expect((await bea.get(`/v1/family/children/${m.id}`)).status).toBe(404);
    expect((await bea.req('PATCH', `/v1/family/children/${m.id}`, { display_name: 'Hacked' })).status).toBe(404);
    expect((await bea.req('DELETE', `/v1/family/children/${m.id}`, { confirm_name: 'Maya' })).status).toBe(404);
    expect((await ana.get(`/v1/family/children/${bruno}`)).status).toBe(404);
    expect((await bea.get('/v1/family/children')).body.items.map((c: { id: string }) => c.id)).not.toContain(m.id);
    expect((await ana.get('/v1/family/children')).body.items.map((c: { id: string }) => c.id)).toEqual([m.id]);
    expect((await ana.get(`/v1/family/children/${m.id}`)).body.display_name).toBe('Maya');
    // A child added by family B lands in family B, whatever the body says.
    const extra = await bea.post('/v1/family/children', { ...maya, display_name: 'Bob', organization_id: a.orgId });
    expect(extra.status).toBe(400);
    await removeAll(ana);
  });
});

describe('CCb-7: a time zone edit waits for the next local midnight of the old zone', () => {
  it('stores the pending zone and its effective time; bonuses and requests keep their stored local date', async () => {
    // 23:30 in Toronto on 26 Oct (03:30 UTC on the 27th).
    env.clock.t = new Date('2026-10-27T03:30:00Z').getTime();
    ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    const m = (await ana.post('/v1/family/children', { ...maya, timezone: 'America/Toronto' })).body;
    await env.sys.query(`INSERT INTO daily_bonuses (organization_id, child_id, local_date, minutes, source, updated_at) VALUES ($1, $2, '2026-10-26', 30, 'request', now())`, [a.orgId, m.id]);
    const rev0 = (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [a.orgId])).rows[0].policy_revision;

    const r = await ana.req('PATCH', `/v1/family/children/${m.id}`, { timezone: 'Europe/Paris' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Midnight in Toronto, 30 minutes on: not Paris's midnight, and not now.
    expect(r.body).toMatchObject({ timezone: 'America/Toronto', timezone_from: { tz: 'Europe/Paris', effective_at: '2026-10-27T04:00:00.000Z' } });
    const edited = await auditOf(a.orgId, 'family.child_updated');
    expect(edited.at(-1).metadata).toMatchObject({ fields: ['timezone'] });

    // Before the time: the job changes nothing.
    env.clock.advance(29 * 60_000);
    await runTimezoneChanges(env.deps);
    expect((await ana.get(`/v1/family/children/${m.id}`)).body).toMatchObject({ timezone: 'America/Toronto', timezone_from: { tz: 'Europe/Paris' } });
    // At midnight in Toronto: Paris from now on, the pending change cleared, the devices told.
    env.clock.advance(60_000);
    await runTimezoneChanges(env.deps);
    ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    expect((await ana.get(`/v1/family/children/${m.id}`)).body).toMatchObject({ timezone: 'Europe/Paris', timezone_from: null });
    const rev1 = (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [a.orgId])).rows[0].policy_revision;
    expect(rev1).toBeGreaterThan(rev0);
    // Idempotent.
    await runTimezoneChanges(env.deps);
    expect((await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [a.orgId])).rows[0].policy_revision).toBe(rev1);
    // The bonus stays on the date it was granted for.
    expect((await env.sys.query(`SELECT local_date::text AS d, minutes FROM daily_bonuses WHERE child_id = $1`, [m.id])).rows).toEqual([{ d: '2026-10-26', minutes: 30 }]);
    await removeAll(ana);
  });

  it('an edit at 00:30 takes effect at the following midnight (23 h 30 later); setting the zone back cancels it', async () => {
    // 00:30 in Toronto on 27 Oct (04:30 UTC).
    env.clock.t = new Date('2026-10-27T04:30:00Z').getTime();
    ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    const m = (await ana.post('/v1/family/children', { ...maya, timezone: 'America/Toronto' })).body;
    const r = await ana.req('PATCH', `/v1/family/children/${m.id}`, { timezone: 'Europe/Paris' });
    expect(r.body.timezone_from).toEqual({ tz: 'Europe/Paris', effective_at: '2026-10-28T04:00:00.000Z' });
    // Just before it applies, setting the zone back cancels it.
    env.clock.t = new Date('2026-10-28T04:00:00Z').getTime() - 60_000;
    ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    expect((await ana.req('PATCH', `/v1/family/children/${m.id}`, { timezone: 'America/Toronto' })).body).toMatchObject({ timezone: 'America/Toronto', timezone_from: null });
    // The language applies at once.
    expect((await ana.req('PATCH', `/v1/family/children/${m.id}`, { language: 'en-CA' })).body.language).toBe('en-CA');
    await removeAll(ana);
  });
});
