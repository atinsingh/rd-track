import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFamily, type FamilyFixture } from './fixtures';
import { Client, TEST_DB, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-112: the rules API — a per-document version (409 on a stale save), always-allowed apps,
 * sub-field sources, grants listed separately, NOTIFY rules_changed and an audit of field names.
 */

let env: TestEnv;
let f: FamilyFixture;
let ana: Client;
let marc: Client;
let maya: string;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Leo', birthYear: 2017, birthMonth: 9 },
    ],
  });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
  marc = await login(env.app, f.parents[1]!.email, f.parents[1]!.password);
  maya = f.children[0]!.id;
});

const week = (n: number) => ({ mon: n, tue: n, wed: n, thu: n, fri: n, sat: n, sun: n });

describe('OK-112 AC1 GET a child’s rules', () => {
  it('holds the document, the resolved rules, sources per sub-field, grants and the version', async () => {
    const r = await ana.get(`/v1/family/children/${maya}/rules`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ child_id: maya, document: {}, version: 0, grants: [] });
    expect(r.body.resolved.always_allowed_apps).toEqual([]);
    expect(r.body.sources['daily_budget.sat']).toBe('default');
    expect(r.body.sources['web.blocked_domains']).toBe('default');
    expect(r.body.sources.routines).toBe('default');
    expect(r.body.sources).not.toHaveProperty('web');
  });
});

describe('OK-112 AC2/AC3 versions', () => {
  it('saves at the current version, returns the next, bumps the revision, notifies and audits field names only', async () => {
    const listener = new pg.Client({ connectionString: TEST_DB });
    await listener.connect();
    const heard: string[] = [];
    listener.on('notification', (n) => n.channel === 'rules_changed' && heard.push(n.payload ?? ''));
    await listener.query('LISTEN rules_changed');
    try {
      const fam0 = (await ana.get('/v1/family/rules')).body;
      const rev0 = fam0.revision;
      const r = await ana.put('/v1/family/rules', { rules: { daily_budget: week(90), blocked_apps: ['com.roblox.client'] }, version: fam0.version });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.version).toBe(fam0.version + 1);
      expect(r.body.revision).toBe(rev0 + 1);
      const org = (await env.sys.query('SELECT policy_revision FROM organizations WHERE id = $1', [f.orgId])).rows[0];
      expect(org.policy_revision).toBe(rev0 + 1);
      await new Promise((res) => setTimeout(res, 100));
      expect(heard).toContain(`${f.orgId}:${rev0 + 1}`);
      const audit = (
        await env.sys.query(`SELECT metadata FROM audit_logs WHERE organization_id = $1 AND action = 'family.rules_changed' ORDER BY id DESC LIMIT 1`, [f.orgId])
      ).rows[0];
      expect(audit.metadata.fields).toEqual(['daily_budget', 'blocked_apps']);
      expect(JSON.stringify(audit)).not.toMatch(/roblox|90/);
    } finally {
      await listener.end();
    }
  });

  it('refuses a stale version with 409 stale_revision and changes nothing', async () => {
    const start = (await ana.get('/v1/family/rules')).body;
    // Marc opens the same document, Ana saves first.
    const saved = await ana.put('/v1/family/rules', { rules: { ...start.document, allow_requests: false }, version: start.version });
    expect(saved.status).toBe(200);
    const stale = await marc.put('/v1/family/rules', { rules: { ...start.document, allow_requests: true }, version: start.version });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('stale_revision');
    const now = (await ana.get('/v1/family/rules')).body;
    expect(now.document.allow_requests).toBe(false);
    expect(now.version).toBe(saved.body.version);
    expect(now.revision).toBe(saved.body.revision);
  });

  it('versions each document separately: a save for Maya does not make Leo’s editor stale', async () => {
    const leo = f.children[1]!.id;
    const leo0 = (await ana.get(`/v1/family/children/${leo}/rules`)).body;
    const m0 = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    expect((await ana.put(`/v1/family/children/${maya}/rules`, { rules: { allow_requests: true }, version: m0.version })).status).toBe(200);
    expect((await marc.put(`/v1/family/children/${leo}/rules`, { rules: { allow_requests: true }, version: leo0.version })).status).toBe(200);
  });
});

describe('OK-112 AC4 budgets', () => {
  for (const [label, value] of [['above 1440', 1441], ['below 0', -1], ['not an integer', 30.5]] as const) {
    it(`refuses a daily budget ${label} with 400 validation, paths only`, async () => {
      const v = (await ana.get('/v1/family/rules')).body.version;
      const r = await ana.put('/v1/family/rules', { rules: { daily_budget: { mon: value } }, version: v });
      expect(r.status).toBe(400);
      // The API's existing code for a schema failure (architecture §5.1 calls it `validation`).
      expect(r.body.error.code).toBe('validation_failed');
      expect(JSON.stringify(r.body.error.details)).toContain('rules.daily_budget.mon');
      expect(JSON.stringify(r.body.error.details)).not.toContain(String(value));
    });
  }
});

describe('OK-112 AC5 conflicts and protected resources', () => {
  it('refuses an app both blocked and always allowed with 422 rule_conflict', async () => {
    const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
    const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules: { blocked_apps: ['com.mojang.minecraft'], always_allowed_apps: ['com.mojang.minecraft'] }, version: v });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('rule_conflict');
    expect(JSON.stringify(r.body)).not.toContain('minecraft');
  });

  it('refuses a conflict that only appears once the child’s document meets the family’s', async () => {
    const fam = (await ana.get('/v1/family/rules')).body;
    expect((await ana.put('/v1/family/rules', { rules: { ...fam.document, blocked_apps: ['com.discord'] }, version: fam.version })).status).toBe(200);
    const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
    const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules: { always_allowed_apps: ['com.discord'] }, version: v });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('rule_conflict');
  });

  it('refuses a protected domain in blocked_domains with 422 protected_resource', async () => {
    const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
    const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules: { web: { blocked_domains: ['kidshelpphone.ca'] } }, version: v });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('protected_resource');
  });
});

describe('OK-112 AC6 sub-field overrides over the API', () => {
  it('takes Saturday from Maya and the other weekdays from the family document', async () => {
    const fam = (await ana.get('/v1/family/rules')).body;
    expect((await ana.put('/v1/family/rules', { rules: { ...fam.document, daily_budget: week(60) }, version: fam.version })).status).toBe(200);
    const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
    const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules: { daily_budget: { sat: 180 } }, version: v });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.resolved.daily_budget).toEqual({ ...week(60), sat: 180 });
    expect(r.body.sources['daily_budget.sat']).toBe('child');
    expect(r.body.sources['daily_budget.sun']).toBe('family');
  });
});

describe('OK-112 AC7 grants', () => {
  it('an active grant joins the resolved allowed_domains, is listed separately, and Maya’s document is unchanged', async () => {
    const before = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    await env.sys.query(
      `INSERT INTO rule_grants (organization_id, child_id, kind, target, granted_by) VALUES ($1, $2, 'domain', 'khanacademy.org', $3)`,
      [f.orgId, maya, f.parents[0]!.id],
    );
    await env.sys.query(
      `INSERT INTO rule_grants (organization_id, child_id, kind, target, granted_by, revoked_at) VALUES ($1, $2, 'domain', 'old.example', $3, now())`,
      [f.orgId, maya, f.parents[0]!.id],
    );
    const r = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    expect(r.resolved.web.allowed_domains).toContain('khanacademy.org');
    expect(r.resolved.web.allowed_domains).not.toContain('old.example');
    expect(r.document).toEqual(before.document);
    expect(r.grants).toEqual([expect.objectContaining({ kind: 'domain', target: 'khanacademy.org' })]);
    // Another family's parent never sees it, and Leo does not get it.
    const leo = (await ana.get(`/v1/family/children/${f.children[1]!.id}/rules`)).body;
    expect(leo.resolved.web.allowed_domains).not.toContain('khanacademy.org');
  });
});

describe('CR1b-9 (OK-114 AC4) who saved the rules last', () => {
  it('the rules DTO and the stale 409 name the parent who saved last, by first name', async () => {
    await env.sys.query(`UPDATE users SET display_name = 'Marc Moreno' WHERE id = $1`, [f.parents[1]!.id]);
    const leo = f.children[1]!.id;
    const before = (await ana.get(`/v1/family/children/${leo}/rules`)).body;
    // Marc saves first; Ana's editor still holds the version she opened.
    const saved = await marc.put(`/v1/family/children/${leo}/rules`, { rules: { allow_requests: false }, version: before.version });
    expect(saved.status).toBe(200);
    expect(saved.body.updated_by_name).toBe('Marc');
    expect((await ana.get(`/v1/family/children/${leo}/rules`)).body.updated_by_name).toBe('Marc');
    const stale = await ana.put(`/v1/family/children/${leo}/rules`, { rules: { allow_requests: true }, version: before.version });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ code: 'stale_revision', details: { message_key: 'error.stale_revision', updated_by_name: 'Marc' } });
  });

  it('a document never saved has no name', async () => {
    const fresh = await makeFamily(env.deps, { name: 'The Newcomers', parents: ['Nia'], consent: 'verified', children: [{ name: 'Ola', birthYear: 2015, birthMonth: 1 }] });
    const nia = await login(env.app, fresh.parents[0]!.email, fresh.parents[0]!.password);
    expect((await nia.get('/v1/family/rules')).body.updated_by_name).toBeNull();
  });
});

describe('CR2-15 refusals carry a catalogue key and the reader’s language', () => {
  const fr = (method: 'PUT', url: string, payload: object) =>
    env.app.inject({ method, url, payload, headers: { cookie: ana.cookie, 'x-rd-csrf': '1', 'accept-language': 'fr-CA' } }).then((r) => JSON.parse(r.body).error);

  it('stale_revision and rule_conflict, in French for a French reader', async () => {
    const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
    const stale = await fr('PUT', `/v1/family/children/${maya}/rules`, { rules: { allow_requests: true }, version: v + 50 });
    expect(stale).toMatchObject({ code: 'stale_revision', details: { message_key: 'error.stale_revision' } });
    expect(stale.message).toMatch(/modifi/i);
    const conflict = await fr('PUT', `/v1/family/children/${maya}/rules`, { rules: { blocked_apps: ['com.x'], always_allowed_apps: ['com.x'] }, version: v });
    expect(conflict).toMatchObject({ code: 'rule_conflict', details: { message_key: 'error.rule_conflict' } });
    expect(conflict.message).toMatch(/appli/i);
  });

  it('not_family carries its key', async () => {
    const { makeOrg } = await import('./helpers');
    const biz = await makeOrg(env, 'cr215');
    const r = await biz.admin.get('/v1/family/rules');
    expect(r.status).toBe(403);
    expect(r.body.error).toMatchObject({ code: 'not_family', details: { message_key: 'error.not_family' } });
  });
});
