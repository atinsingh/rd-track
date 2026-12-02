import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '../src/db/tenant-scope';
import { assertNotBlocked, protectedFor } from '../src/modules/protected';
import { makeFamily, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-106 (FR-77, ADR-0012): help lines and health sites are always open and never reported.
 * The server owns the list per jurisdiction; a rules document that blocks one is refused.
 */
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
const HELP_LINE_EN = 'This is a help line. Clearkin keeps help lines open for every child.';
const HELP_LINE_FR = 'C’est une ligne d’aide. Clearkin garde les lignes d’aide ouvertes pour tous les enfants.';

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
});
afterAll(() => env.close());

describe('OK-106 AC1 the seeded list', () => {
  it('holds, for CA and CA-QC, the crisis and health lines plus a sexual-health and an LGBTQ+ youth site, in EN and FR, reviewed', async () => {
    for (const j of ['CA', 'CA-QC']) {
      const list = await withScope(fam.orgId, () => protectedFor(env.deps.pool, [j]));
      const names = list.map((r) => r.name_en);
      for (const n of ['Kids Help Phone', '988 Suicide Crisis Helpline', 'The Trevor Project', 'Interligne', '811']) expect(names.some((x) => x.startsWith(n)), `${j}: ${n}`).toBe(true);
      expect(list.map((r) => r.name_fr)).toEqual(expect.arrayContaining(['Jeunesse, J’écoute']));
      expect(list.some((r) => r.kind === 'sexual_health' && r.domain), `${j} sexual health`).toBe(true);
      expect(list.some((r) => r.kind === 'lgbtq_youth' && r.domain), `${j} lgbtq youth`).toBe(true);
      for (const r of list) {
        expect(['crisis', 'health', 'sexual_health', 'lgbtq_youth']).toContain(r.kind);
        expect(r.name_en && r.name_fr && r.reviewed_at, JSON.stringify(r)).toBeTruthy();
      }
      expect(list.map((r) => r.domain)).toEqual(expect.arrayContaining(['kidshelpphone.ca']));
    }
    // Québec children also get Québec's own lines.
    const qc = await withScope(fam.orgId, () => protectedFor(env.deps.pool, ['CA-QC']));
    const ca = await withScope(fam.orgId, () => protectedFor(env.deps.pool, ['CA']));
    expect(qc.length).toBeGreaterThan(ca.length);
  });

  it('AC4: the API role can read the list but never write it', async () => {
    expect((await env.deps.pool.query('SELECT count(*)::int AS n FROM protected_resources')).rows[0].n).toBeGreaterThan(5);
    await expect(env.deps.pool.query(`INSERT INTO protected_resources (jurisdiction, domain, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'x.ca', 'X', 'X', 'crisis', now())`)).rejects.toThrow(/permission denied/);
    await expect(env.deps.pool.query(`UPDATE protected_resources SET name_en = 'X'`)).rejects.toThrow(/permission denied/);
    await expect(env.deps.pool.query(`DELETE FROM protected_resources`)).rejects.toThrow(/permission denied/);
  });
});

describe('OK-106 AC2 GET /v1/family/protected-resources', () => {
  it('lists the entries for the family’s children’s jurisdictions, in the parent’s language', async () => {
    const en = await ana.get('/v1/family/protected-resources');
    expect(en.status).toBe(200);
    const kh = en.body.items.find((r: { domain?: string }) => r.domain === 'kidshelpphone.ca');
    expect(kh).toMatchObject({ name: 'Kids Help Phone', kind: 'crisis' });
    // Maya lives in Québec: Québec's lines are included once.
    expect(en.body.items.filter((r: { domain?: string }) => r.domain === 'kidshelpphone.ca')).toHaveLength(1);
    await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [fam.parents[0]!.id]);
    const fr = await ana.get('/v1/family/protected-resources');
    expect(fr.body.items.find((r: { domain?: string }) => r.domain === 'kidshelpphone.ca').name).toBe('Jeunesse, J’écoute');
    await env.sys.query(`UPDATE users SET locale = NULL WHERE id = $1`, [fam.parents[0]!.id]);
  });
});

describe('OK-106 AC3 refusing a block of a help line', () => {
  it('refuses a family document that blocks kidshelpphone.ca, with the help-line message, and saves nothing', async () => {
    const before = (await ana.get('/v1/family/rules')).body;
    const r = await ana.put('/v1/family/rules', { rules: { web: { block_adult: true, safe_search: true, blocked_domains: ['roblox.com', 'kidshelpphone.ca'], allowed_domains: [] } }, version: before.version });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'protected_resource', message: HELP_LINE_EN, details: { message_key: 'error.protected_resource' } });
    const after = (await ana.get('/v1/family/rules')).body;
    expect(after.revision).toBe(before.revision);
    expect(after.document).toEqual(before.document);
  });

  it('refuses a subdomain of a protected domain on a child’s document, in French for a French reader', async () => {
    const maya = fam.children.find((c) => c.displayName === 'Maya')!.id;
    const r = await env.app.inject({
      method: 'PUT',
      url: `/v1/family/children/${maya}/rules`,
      headers: { cookie: ana.cookie, 'x-rd-csrf': '1', 'accept-language': 'fr-CA' },
      payload: { rules: { web: { block_adult: true, safe_search: true, blocked_domains: ['chat.kidshelpphone.ca'], allowed_domains: [] } }, version: 0 },
    });
    expect(r.statusCode).toBe(422);
    expect(JSON.parse(r.body).error).toMatchObject({ code: 'protected_resource', message: HELP_LINE_FR });
  });

  it('CR1-1: refuses KidsHelpPhone.ca. (capitals, trailing dot) and a URL form; stores block and allow lists normalised', async () => {
    for (const d of ['KidsHelpPhone.ca.', 'CHAT.kidshelpphone.ca']) {
      const r = await ana.put('/v1/family/rules', { rules: { web: { blocked_domains: [d] } }, version: (await ana.get('/v1/family/rules')).body.version });
      expect(r.status, d).toBe(422);
      expect(r.body.error.code).toBe('protected_resource');
    }
    for (const d of ['https://kidshelpphone.ca/chat', 'kidshelpphone.ca:443', 'kidshelpphone.ca/chat']) {
      const r = await ana.put('/v1/family/rules', { rules: { web: { blocked_domains: [d] } }, version: (await ana.get('/v1/family/rules')).body.version });
      expect(r.status, d).toBe(400);
    }
    const ok = await ana.put('/v1/family/rules', {
      rules: { web: { blocked_domains: ['Roblox.COM.'], allowed_domains: ['jeunessejécoute.ca', 'KhanAcademy.org'] }, blocked_apps: ['Com.Roblox.Client'], always_allowed_apps: ['Com.Khan.App'] },
      version: (await ana.get('/v1/family/rules')).body.version,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.document).toMatchObject({
      web: { blocked_domains: ['roblox.com'], allowed_domains: ['xn--jeunessejcoute-jkb.ca', 'khanacademy.org'] },
      blocked_apps: ['com.roblox.client'],
      always_allowed_apps: ['com.khan.app'],
    });
  });

  it('still saves an ordinary block list', async () => {
    const r = await ana.put('/v1/family/rules', { rules: { web: { block_adult: true, safe_search: true, blocked_domains: ['roblox.com'], allowed_domains: [] } }, version: (await ana.get('/v1/family/rules')).body.version });
    expect(r.status).toBe(200);
  });

  it('assertNotBlocked is the one check: domains, their subdomains, and protected apps', () => {
    const list = [
      { id: '1', jurisdiction: 'CA', domain: 'kidshelpphone.ca', app_id: null, phone: null, name_en: 'Kids Help Phone', name_fr: 'Jeunesse, J’écoute', kind: 'crisis' as const, reviewed_at: '2026-10-01' },
      { id: '2', jurisdiction: 'CA', domain: null, app_id: 'ca.kidshelpphone.app', phone: null, name_en: 'Kids Help Phone app', name_fr: 'Appli', kind: 'crisis' as const, reviewed_at: '2026-10-01' },
    ];
    expect(() => assertNotBlocked({ web: { block_adult: true, safe_search: true, blocked_domains: ['roblox.com'], allowed_domains: [] } }, list)).not.toThrow();
    expect(() => assertNotBlocked({ web: { block_adult: true, safe_search: true, blocked_domains: ['www.kidshelpphone.ca'], allowed_domains: [] } }, list)).toThrow(/protected_resource|help line/);
    expect(() => assertNotBlocked({ web: { block_adult: true, safe_search: true, blocked_domains: ['notkidshelpphone.ca'], allowed_domains: [] } }, list)).not.toThrow();
    expect(() => assertNotBlocked({ blocked_apps: ['ca.kidshelpphone.app'] }, list)).toThrow();
    expect(() => assertNotBlocked({}, list)).not.toThrow();
  });
});
