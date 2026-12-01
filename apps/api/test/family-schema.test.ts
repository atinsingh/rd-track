import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate';
import { resolveJurisdiction, type JurisdictionRow } from '../src/modules/family/jurisdiction';
import { makeFamily, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-104: each child's rules and privacy tier follow where they live and their age, from one
 * stored date (`child_profiles.category_tier_from`).
 */
let env: TestEnv;
let fam: FamilyFixture;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC', timezone: 'America/Toronto', locale: 'fr-CA' },
      { name: 'Maya in Ontario', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA', timezone: 'America/Toronto' },
      { name: 'Dec', birthYear: 2013, birthMonth: 12, jurisdiction: 'CA', timezone: 'America/Toronto' },
      { name: 'Jan', birthYear: 2014, birthMonth: 1, jurisdiction: 'CA', timezone: 'America/Toronto' },
      { name: 'March', birthYear: 2014, birthMonth: 3, jurisdiction: 'CA', timezone: 'America/Toronto' },
      { name: 'Nina', birthYear: 2015, birthMonth: 6, jurisdiction: 'FR', timezone: 'Europe/Paris' },
    ],
  });
});
afterAll(() => env.close());

const child = (name: string) => fam.children.find((c) => c.displayName === name)!;
const tierFrom = async (id: string) => (await env.sys.query(`SELECT category_tier_from::text AS d FROM child_profiles WHERE user_id = $1`, [id])).rows[0]?.d;

describe('OK-104 ISO jurisdictions', () => {
  it('AC1: jurisdiction_rules is seeded with teen ages and fallback chains', async () => {
    const r = await env.sys.query<{ code: string; parent_code: string | null; teen_age: number | null }>(`SELECT code, parent_code, teen_age FROM jurisdiction_rules ORDER BY code`);
    const by = Object.fromEntries(r.rows.map((x) => [x.code, x]));
    for (const c of ['ZZ', 'EU', 'CA', 'CA-QC', 'US', 'GB', 'FR', 'DE']) expect(by[c], c).toBeDefined();
    for (const c of ['ZZ', 'EU', 'CA', 'US', 'GB', 'FR', 'DE']) expect(by[c]!.teen_age, c).toBe(13);
    expect(by['CA-QC']!.teen_age).toBe(14);
    expect(by['CA-QC']!.parent_code).toBe('CA');
    expect(by['FR']!.parent_code).toBe('EU');
    expect(by['EU']!.parent_code).toBe('ZZ');
    expect(by['ZZ']!.parent_code).toBeNull();
  });

  it('AC1: child_profiles.jurisdiction has the ISO format CHECK and a foreign key to jurisdiction_rules', async () => {
    await expect(env.sys.query(`UPDATE child_profiles SET jurisdiction = 'NZ' WHERE user_id = $1`, [child('Nina').id])).rejects.toThrow(/foreign key/);
  });

  it('AC6: a jurisdiction like ca-qc is rejected by the format CHECK, and QC (not a listed code) by the foreign key', async () => {
    await expect(env.sys.query(`UPDATE child_profiles SET jurisdiction = 'ca-qc' WHERE user_id = $1`, [child('Maya').id])).rejects.toThrow(/child_profiles_jurisdiction_format/);
    await expect(env.sys.query(`UPDATE child_profiles SET jurisdiction = 'QC' WHERE user_id = $1`, [child('Maya').id])).rejects.toThrow(/child_profiles_jurisdiction_fkey/);
  });

  it('AC2: an unlisted country falls back to the ZZ defaults; FR goes FR → EU → ZZ; CA-QC overrides CA', async () => {
    const rows: JurisdictionRow[] = [
      { code: 'ZZ', parent_code: null, teen_age: 13, vpc_methods: ['stripe_card', 'signed_form'], youtube_titles: false, teen_ack_blocking: false },
      { code: 'EU', parent_code: 'ZZ', teen_age: 13, vpc_methods: null, youtube_titles: null, teen_ack_blocking: true },
      { code: 'FR', parent_code: 'EU', teen_age: 13, vpc_methods: null, youtube_titles: null, teen_ack_blocking: null },
      { code: 'CA', parent_code: 'ZZ', teen_age: 13, vpc_methods: null, youtube_titles: true, teen_ack_blocking: null },
      { code: 'CA-QC', parent_code: 'CA', teen_age: 14, vpc_methods: null, youtube_titles: null, teen_ack_blocking: null },
    ];
    expect(resolveJurisdiction(rows, 'NZ')).toEqual({ code: 'ZZ', chain: ['ZZ'], teen_age: 13, vpc_methods: ['stripe_card', 'signed_form'], youtube_titles: false, teen_ack_blocking: false });
    expect(resolveJurisdiction(rows, 'FR')).toMatchObject({ code: 'FR', chain: ['FR', 'EU', 'ZZ'], teen_age: 13, teen_ack_blocking: true, vpc_methods: ['stripe_card', 'signed_form'] });
    expect(resolveJurisdiction(rows, 'CA-QC')).toMatchObject({ code: 'CA-QC', chain: ['CA-QC', 'CA', 'ZZ'], teen_age: 14, youtube_titles: true });
    // An unlisted subdivision falls back to its country.
    expect(resolveJurisdiction(rows, 'CA-ON')).toMatchObject({ code: 'CA', chain: ['CA', 'ZZ'], teen_age: 13 });
  });
});

describe('OK-104 the one tier boundary', () => {
  it('AC3: born 2014-05, Québec → category tier from 2028-05-01; elsewhere in Canada → 2027-05-01', async () => {
    expect(await tierFrom(child('Maya').id)).toBe('2028-05-01');
    expect(await tierFrom(child('Maya in Ontario').id)).toBe('2027-05-01');
    expect(await tierFrom(child('Nina').id)).toBe('2028-06-01');
  });

  it('AC3: month boundaries — December → January, and a daylight-saving month', async () => {
    expect(await tierFrom(child('Dec').id)).toBe('2026-12-01');
    expect(await tierFrom(child('Jan').id)).toBe('2027-01-01');
    expect(await tierFrom(child('March').id)).toBe('2027-03-01');
  });

  it('AC3: it follows an edit of the birth month or the jurisdiction', async () => {
    const id = child('Maya in Ontario').id;
    await env.sys.query(`UPDATE child_profiles SET jurisdiction = 'CA-QC' WHERE user_id = $1`, [id]);
    expect(await tierFrom(id)).toBe('2028-05-01');
    await env.sys.query(`UPDATE child_profiles SET birth_month = 4 WHERE user_id = $1`, [id]);
    expect(await tierFrom(id)).toBe('2028-04-01');
    await env.sys.query(`UPDATE child_profiles SET jurisdiction = 'CA', birth_month = 5 WHERE user_id = $1`, [id]);
    expect(await tierFrom(id)).toBe('2027-05-01');
  });

  it('AC3: ChildDTO.teen turns at local midnight of the boundary, from the stored date', async () => {
    const dec = child('Dec').id; // category tier from 2026-12-01, Toronto
    env.clock.t = new Date('2026-12-01T04:59:00Z').getTime(); // 23:59 on 30 Nov in Toronto
    const ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await ana.get(`/v1/family/children/${dec}`)).body).toMatchObject({ teen: false, jurisdiction: 'CA', category_tier_from: '2026-12-01' });
    env.clock.t = new Date('2026-12-01T05:00:00Z').getTime(); // 00:00 on 1 Dec
    expect((await ana.get(`/v1/family/children/${dec}`)).body.teen).toBe(true);
    // A parent's edit through the API keeps the boundary in step — before it is reached (once
    // the child is a teen, the same edit is a downgrade and waits, OK-142a). The database's own
    // clock decides "reached" (migration 050), so the child used here gets a boundary two years
    // after the real date: a fixed date would turn this test red the day it passed.
    const march = child('March').id;
    const y = new Date().getUTCFullYear() + 2;
    await env.sys.query(`UPDATE child_profiles SET birth_year = $2 WHERE user_id = $1`, [march, y - 13]);
    expect(await tierFrom(march)).toBe(`${y}-03-01`);
    env.clock.t = new Date(`${y}-03-01T04:59:00Z`).getTime(); // 23:59 on the last day of February in Toronto
    const later = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password); // the earlier session has expired by then
    const r = await later.req('PATCH', `/v1/family/children/${march}`, { region: 'CA-QC' });
    expect(r.body).toMatchObject({ teen: false, region: 'CA-QC', jurisdiction: 'CA-QC', category_tier_from: `${y + 1}-03-01` });
  });
});

describe('OK-104 child CHECKs and defaults', () => {
  it('AC4: a child can never hold a password or be Track-tracked (database CHECK)', async () => {
    const maya = child('Maya').id;
    await expect(env.sys.query(`UPDATE users SET password_hash = 'x' WHERE id = $1`, [maya])).rejects.toThrow(/users_child_no_login_no_tracking/);
    await expect(env.sys.query(`UPDATE users SET tracking_enabled = true WHERE id = $1`, [maya])).rejects.toThrow(/users_child_no_login_no_tracking/);
    const bad = await env.sys.query(`SELECT count(*)::int AS n FROM users WHERE org_role = 'child' AND (password_hash IS NOT NULL OR tracking_enabled)`);
    expect(bad.rows[0].n).toBe(0);
  });

  it('AC4: the migration turns tracking off (and drops any password) for children that existed before it', async () => {
    const admin = new pg.Client({ connectionString: TEST_DB });
    await admin.connect();
    const db = `openkin_mig_${process.pid}`;
    await admin.query(`DROP DATABASE IF EXISTS ${db}`);
    await admin.query(`CREATE DATABASE ${db}`);
    const url = new URL(TEST_DB);
    url.pathname = `/${db}`;
    try {
      await migrate(url.toString(), () => undefined, { before: '039' });
      const c = new pg.Client({ connectionString: url.toString() });
      await c.connect();
      try {
        const org = await c.query(`INSERT INTO organizations (name, slug, region, kind) VALUES ('Old family', 'old', 'ca-central-1', 'family') RETURNING id`);
        const u = await c.query(
          `INSERT INTO users (organization_id, email, display_name, org_role, tracking_enabled, password_hash) VALUES ($1, 'old-kid@family.invalid', 'Old kid', 'child', true, 'hash') RETURNING id`,
          [org.rows[0].id],
        );
        await c.query(`INSERT INTO child_profiles (user_id, organization_id, birth_year, birth_month, region) VALUES ($1, $2, 2014, 5, 'OTHER')`, [u.rows[0].id, org.rows[0].id]);
        await migrate(url.toString(), () => undefined);
        const after = await c.query(
          `SELECT u.tracking_enabled, u.password_hash, p.jurisdiction, p.category_tier_from::text AS tier_from, o.data_region
           FROM users u JOIN child_profiles p ON p.user_id = u.id JOIN organizations o ON o.id = u.organization_id WHERE u.id = $1`,
          [u.rows[0].id],
        );
        expect(after.rows[0]).toEqual({ tracking_enabled: false, password_hash: null, jurisdiction: 'ZZ', tier_from: '2027-05-01', data_region: 'ca' });
      } finally {
        await c.end();
      }
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
      await admin.end();
    }
  });

  it('AC5: children have their own locale and timezone, and a family’s data region is ca by default', async () => {
    const maya = (await env.sys.query(`SELECT timezone, locale FROM users WHERE id = $1`, [child('Maya').id])).rows[0];
    const nina = (await env.sys.query(`SELECT timezone, locale FROM users WHERE id = $1`, [child('Nina').id])).rows[0];
    expect(maya).toEqual({ timezone: 'America/Toronto', locale: 'fr-CA' });
    expect(nina.timezone).toBe('Europe/Paris');
    const org = (await env.sys.query(`SELECT data_region FROM organizations WHERE id = $1`, [fam.orgId])).rows[0];
    expect(org.data_region).toBe('ca');
  });
});
