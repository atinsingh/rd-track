import { familyRulesPayloadV1 } from '@openkin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceInject, enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { Client, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-128 (PRD FR-25, FR-26, FR-77; ADR-0005, ADR-0011): web rules and always-allowed apps.
 * The categories one by one, the domain lists (≤ 500, validated), the help-line refusal, the
 * always-allowed/blocked conflict, and removing a grant from an approved request.
 */

let env: TestEnv;
let f: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let maya: string;
let leo: string;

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
  other = await makeFamily(env.deps, { name: 'The Lees', parents: ['Jin'], consent: 'verified', children: [{ name: 'Ada', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
  maya = f.children[0]!.id;
  leo = f.children[1]!.id;
});

async function putChild(id: string, rules: object) {
  const v = (await ana.get(`/v1/family/children/${id}/rules`)).body.version;
  return ana.put(`/v1/family/children/${id}/rules`, { rules, version: v });
}

describe('OK-128 AC1 categories and SafeSearch', () => {
  it('saves each category on its own and resolves them for the child', async () => {
    const r = await putChild(maya, { web: { block_gambling: false, safe_search: false } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.document).toEqual({ web: { block_gambling: false, safe_search: false } });
    expect(r.body.resolved.web).toMatchObject({ block_adult: true, block_malware: true, block_phishing: true, block_gambling: false, safe_search: false });
    expect(r.body.sources['web.block_gambling']).toBe('child');
    expect(r.body.sources['web.block_malware']).toBe('default');
  });

  it('signs the categories into the device’s family-rules.v1 (minor 2: social media, off by default)', async () => {
    const dev = await enrollDevice(env.deps, f.children[0]!);
    const res = await deviceInject(env, dev, { method: 'GET', url: '/v1/device/family-rules' });
    expect(res.statusCode, res.body).toBe(200);
    const payload = familyRulesPayloadV1.parse(JSON.parse(Buffer.from(JSON.parse(res.body).payload_b64, 'base64').toString('utf8')));
    expect(payload.minor).toBe(2);
    expect(payload.rules.web).toMatchObject({ block_gambling: false, block_malware: true, block_phishing: true, block_adult: true, block_social: false });
  });
});

describe('OK-128 AC2, AC4 domain lists', () => {
  it('refuses "khan academy" (not a domain) with 400, and nothing is saved', async () => {
    const before = (await ana.get(`/v1/family/children/${leo}/rules`)).body;
    const r = await ana.put(`/v1/family/children/${leo}/rules`, { rules: { web: { allowed_domains: ['khan academy'] } }, version: before.version });
    expect(r.status).toBe(400);
    expect((await ana.get(`/v1/family/children/${leo}/rules`)).body.version).toBe(before.version);
  });

  it('keeps 500 sites and refuses 501 with 400, saving nothing', async () => {
    const sites = (n: number) => Array.from({ length: n }, (_, i) => `site${i}.example`);
    const ok = await putChild(leo, { web: { blocked_domains: sites(500) } });
    expect(ok.status, JSON.stringify(ok.body).slice(0, 300)).toBe(200);
    expect(ok.body.resolved.web.blocked_domains).toHaveLength(500);
    const r = await ana.put(`/v1/family/children/${leo}/rules`, { rules: { web: { blocked_domains: sites(501) } }, version: ok.body.version });
    expect(r.status).toBe(400);
    expect((await ana.get(`/v1/family/children/${leo}/rules`)).body.version).toBe(ok.body.version);
    expect((await putChild(leo, {})).status).toBe(200);
  });
});

describe('OK-128 AC3 help lines (FR-77)', () => {
  it('refuses kidshelpphone.ca in a child’s blocked sites with 422 protected_resource and the help-line message', async () => {
    const before = (await ana.get(`/v1/family/children/${leo}/rules`)).body;
    const r = await ana.put(`/v1/family/children/${leo}/rules`, { rules: { web: { blocked_domains: ['kidshelpphone.ca'] } }, version: before.version });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'protected_resource', message: 'This is a help line. Openkin keeps help lines open for every child.' });
    expect((await ana.get(`/v1/family/children/${leo}/rules`)).body.version).toBe(before.version);
  });
});

describe('OK-128 AC5 always-allowed apps', () => {
  it('lists Khan Academy as always allowed for the child', async () => {
    const r = await putChild(maya, { always_allowed_apps: ['org.khanacademy.app'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.resolved.always_allowed_apps).toEqual(['org.khanacademy.app']);
  });

  it('refuses an app that is blocked with 422 rule_conflict', async () => {
    const r = await putChild(maya, { blocked_apps: ['org.khanacademy.app'], always_allowed_apps: ['org.khanacademy.app'] });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('rule_conflict');
  });
});

describe('OK-128 AC6 removing a grant from an approved request', () => {
  const grant = async (childId: string, orgId: string, target: string) =>
    (
      await env.sys.query<{ id: string }>(`INSERT INTO rule_grants (organization_id, child_id, kind, target) VALUES ($1, $2, 'domain', $3) RETURNING id`, [
        orgId,
        childId,
        target,
      ])
    ).rows[0]!.id;

  it('DELETE …/grants/:id answers 204, drops it from the rules, bumps the revision and audits without the target', async () => {
    const id = await grant(maya, f.orgId, 'scratch.mit.edu');
    const before = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    expect(before.grants.map((g: { id: string }) => g.id)).toContain(id);
    expect(before.resolved.web.allowed_domains).toContain('scratch.mit.edu');

    const r = await ana.req('DELETE', `/v1/family/children/${maya}/grants/${id}`);
    expect(r.status).toBe(204);
    const after = (await ana.get(`/v1/family/children/${maya}/rules`)).body;
    expect(after.grants.map((g: { id: string }) => g.id)).not.toContain(id);
    expect(after.resolved.web.allowed_domains).not.toContain('scratch.mit.edu');
    expect(after.revision).toBe(before.revision + 1);
    const row = (await env.sys.query('SELECT revoked_at FROM rule_grants WHERE id = $1', [id])).rows[0];
    expect(row.revoked_at).not.toBeNull();
    const audit = (
      await env.sys.query(`SELECT metadata, target_type FROM audit_logs WHERE organization_id = $1 AND action = 'family.grant_removed' ORDER BY id DESC LIMIT 1`, [f.orgId])
    ).rows[0];
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toMatch(/scratch/);
  });

  it('answers 404 for a grant already removed, another child’s grant, or another family’s', async () => {
    const id = await grant(maya, f.orgId, 'code.org');
    expect((await ana.req('DELETE', `/v1/family/children/${leo}/grants/${id}`)).status).toBe(404);
    expect((await ana.req('DELETE', `/v1/family/children/${maya}/grants/${id}`)).status).toBe(204);
    expect((await ana.req('DELETE', `/v1/family/children/${maya}/grants/${id}`)).status).toBe(404);
    const theirs = await grant(other.children[0]!.id, other.orgId, 'code.org');
    expect((await ana.req('DELETE', `/v1/family/children/${other.children[0]!.id}/grants/${theirs}`)).status).toBe(404);
    expect((await ana.req('DELETE', `/v1/family/children/${maya}/grants/not-a-uuid`)).status).toBe(404);
  });
});
