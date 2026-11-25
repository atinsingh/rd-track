import pg from 'pg';
import { childTransparencyV1, ruleFactsDTO } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-129: the rules summary facts and the child's transparency document (FR-2, FR-7, FR-30,
 * FR-82, FR-77; architecture §3.3 `facts`, §5.2, §5.5, §16.1). One builder for the parent's
 * rules summary, the parent's preview and `GET /v1/device/transparency`: the same structured
 * rule facts, rendered in each reader's language and register; enforcement lines that name
 * their coverage; the protection line from each device's effective state.
 */
let env: TestEnv;
let fam: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let bea: Client;
let maya: EnrolledDevice;
let sam: EnrolledDevice;
let bo: EnrolledDevice;

const MAYA = () => fam.children[0]!.id;
const SAM = () => fam.children[1]!.id;
const BOTH = { chrome: { state: 'installed_enabled', alive: true }, edge: { state: 'installed_enabled', alive: true } };

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = Date.parse('2026-11-02T20:00:00Z');
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana Moreno', 'Marc Moreno'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA-QC', locale: 'fr-CA' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA', locale: 'en-CA' },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  bea = await login(env.app, other.parents[0]!.email, other.parents[0]!.password);
  maya = await connectChildDevice(env, fam, MAYA(), { name: 'MacBook', os: 'macos' });
  sam = await connectChildDevice(env, fam, SAM(), { name: 'Windows laptop', os: 'windows' });
  bo = await connectChildDevice(env, other, other.children[0]!.id, { name: 'Bo laptop' });
  await env.sys.query(`UPDATE users SET locale = 'en-CA' WHERE id = $1`, [fam.parents[0]!.id]);
  // Maya's rules: Minecraft limited, Khan Academy always allowed (the board's rows).
  const put = await ana.put(`/v1/family/children/${MAYA()}/rules`, {
    rules: { app_limits: [{ app: 'com.mojang.minecraft', minutes: 90 }], always_allowed_apps: ['org.khanacademy.app'] },
    version: 0,
  });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
});
afterAll(() => env.close());
beforeEach(async () => {
  // A standard account, protection on and confirmed, the extension in Chrome and Edge.
  await env.sys.query(
    `UPDATE devices SET account_type = 'standard', removal_protection = 'on', protection_state = 'on', extension_state = $2::jsonb, os = CASE WHEN id = $3 THEN 'macos' ELSE os END
     WHERE organization_id = $1`,
    [fam.orgId, JSON.stringify(BOTH), maya.id],
  );
});

async function device(d: EnrolledDevice) {
  const res = await env.app.inject({ method: 'GET', url: '/v1/device/transparency', headers: signedHeaders(env, d, 'GET', '/v1/device/transparency') });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
const preview = async (childId: string) => (await ana.get(`/v1/family/children/${childId}/transparency`)).body;
const summary = async (childId: string) => (await ana.get(`/v1/family/children/${childId}/rules`)).body;
const groups = (facts: { groups: { group: string }[] }) => facts.groups.map((g) => g.group);

describe('OK-129 AC1 the facts module', () => {
  it('gives one group each, in order, with apps always allowed and the web coverage', async () => {
    const r = await summary(MAYA());
    const facts = ruleFactsDTO.parse(r.facts);
    expect(groups(facts)).toEqual(['daily_budget', 'bedtime', 'school', 'apps', 'apps_always', 'websites', 'asking', 'protected']);
    expect(facts.groups.find((g) => g.group === 'apps_always')).toEqual({ group: 'apps_always', apps: ['org.khanacademy.app'] });
    expect(facts.groups.find((g) => g.group === 'apps')).toEqual({ group: 'apps', blocked: [], limits: [{ app: 'com.mojang.minecraft', minutes: 90 }] });
    expect(facts.groups.find((g) => g.group === 'websites')).toMatchObject({
      coverage: { adult: 'resolver', malware: 'resolver', phishing: 'resolver', gambling: 'openkin_list', social: 'openkin_list' },
      // OK-1001: gambling's list isn't in force before OK-208, so it is pending, never called blocked.
      blocked_categories: ['adult', 'malware', 'phishing'],
      pending_categories: ['gambling'],
    });
  });
});

describe('OK-129 AC2 the parent’s summary and the child’s device have the same facts', () => {
  it('deep-equal facts; Ana reads them in English, Maya in French, each in their own register', async () => {
    const parent = await summary(MAYA());
    const prev = await preview(MAYA());
    const dev = await device(maya);
    expect(dev.status, JSON.stringify(dev.body)).toBe(200);
    const child = childTransparencyV1.parse(dev.body);
    expect(child.facts).toEqual(parent.facts);
    expect(prev.facts).toEqual(parent.facts);
    expect(parent.summary).toContain('Help lines and health sites are always open and private.');
    expect(child.summary).toContain('Les lignes d’écoute et les sites de santé te sont toujours ouverts et ne sont jamais montrés à tes parents.');
    expect(child.summary).toContain('Les sites pour adultes sont bloqués dans Chrome et Edge');
    expect(parent.summary).toContain('com.mojang.minecraft: 1 h 30 a day');
    // The device's own child, never another: Bo's device reads Bo's document.
    expect((await device(bo)).body.child_id).toBe(other.children[0]!.id);
  });
});

describe('OK-129 AC3 an enforcement line names its coverage', () => {
  it('“Adult sites blocked in Chrome and Edge”, never the unqualified line', async () => {
    const parent = await summary(MAYA());
    expect(parent.facts.groups.find((g: { group: string }) => g.group === 'websites').browsers).toEqual(['chrome', 'edge']);
    expect(parent.summary).toContain('Adult sites blocked in Chrome and Edge');
    expect(parent.summary).not.toContain('Adult sites blocked');
    // Chrome only on one of the computers: the line says what holds on every computer.
    await env.sys.query(`UPDATE devices SET extension_state = $2::jsonb WHERE id = $1`, [maya.id, JSON.stringify({ chrome: BOTH.chrome, edge: { state: 'missing', alive: false } })]);
    expect((await summary(MAYA())).summary).toContain('Adult sites blocked in Chrome');
    // No browser with the extension: no promise at all.
    await env.sys.query(`UPDATE devices SET extension_state = NULL WHERE id = $1`, [maya.id]);
    const none = (await summary(MAYA())).summary as string[];
    expect(none.filter((l) => l.startsWith('Adult sites blocked'))).toEqual([]);
    expect(none).toContain('Adult sites aren’t blocked yet: no browser has the Openkin extension on.');
  });
});

describe('OK-129 AC4 an admin account, and the protection line from the effective state', () => {
  const computerOn = 'Only a parent can remove Openkin from your account. An adult with this computer’s admin password can also remove it.';
  const told = 'Your parent is told if Openkin is removed.';
  const adminLine = 'An adult with this computer’s admin password can remove Openkin.';
  const lines = async (d: EnrolledDevice) => (await device(d)).body.devices.find((x: { device_id: string }) => x.device_id === d.id).lines as string[];

  it('an admin account: both sides say some rules can be turned off; the child is told an adult can remove it', async () => {
    await env.sys.query(`UPDATE devices SET account_type = 'admin' WHERE id = $1`, [sam.id]);
    expect((await summary(SAM())).summary).toContain('Some rules can be turned off on this computer');
    const child = (await device(sam)).body;
    expect(child.summary).toContain('Some rules can be turned off on this computer');
    expect(child.facts.admin_account).toBe(true);
    expect(await lines(sam)).toEqual([told, adminLine]);
  });

  it('standard account, protection on and confirmed: “Only a parent …”, in English and French', async () => {
    expect(await lines(sam)).toEqual([computerOn]);
    expect(await lines(maya)).toEqual(['Seul un parent peut retirer Openkin de ton compte. Un adulte qui a le mot de passe administrateur de cet ordinateur peut aussi le retirer.']);
  });

  it('a standard account reporting `unsupported` or `off` never shows “Only a parent”', async () => {
    for (const state of ['unsupported', 'off', null]) {
      await env.sys.query(`UPDATE devices SET protection_state = $2 WHERE id = $1`, [sam.id, state]);
      const l = await lines(sam);
      expect(l, String(state)).toEqual([told]);
      expect((await device(maya)).body.devices[0].lines.join(' '), 'Maya is still on').toMatch(/Seul un parent/);
      await env.sys.query(`UPDATE devices SET protection_state = $2 WHERE id = $1`, [maya.id, state]);
      expect(await lines(maya), String(state)).toEqual(['Ton parent est averti si Openkin est retiré.']);
      await env.sys.query(`UPDATE devices SET protection_state = 'on' WHERE id = $1`, [maya.id]);
    }
  });

  it('the parent’s switch off: “Your parent is told …”', async () => {
    await env.sys.query(`UPDATE devices SET removal_protection = 'off' WHERE id = $1`, [sam.id]);
    expect(await lines(sam)).toEqual([told]);
  });

  it('an iPhone and an Android phone, protection on (PRD FR-7 v1.4.3)', async () => {
    await env.sys.query(`UPDATE devices SET os = 'ios' WHERE id = $1`, [sam.id]);
    expect(await lines(sam)).toEqual(['Removing Openkin needs your parent’s approval in Family Sharing.']);
    await env.sys.query(`UPDATE devices SET os = 'android' WHERE id = $1`, [sam.id]);
    expect(await lines(sam)).toEqual(['Only a parent can remove Openkin.']);
    await env.sys.query(`UPDATE devices SET os = 'windows' WHERE id = $1`, [sam.id]);
  });

  it('the parent’s preview shows the same lines, in the parent’s language', async () => {
    const prev = await preview(SAM());
    expect(prev.devices.map((d: { lines: string[] }) => d.lines)).toEqual([[computerOn]]);
  });
});

describe('OK-129 AC5 help lines are always open', () => {
  it('the parent’s summary and the child’s equivalent', async () => {
    expect((await summary(SAM())).summary).toContain('Help lines and health sites are always open and private.');
    expect((await device(sam)).body.summary).toContain('Help lines and health sites are always open to you, and never shown to your parents.');
  });
});

describe('OK-129 AC6, AC7 the adults, what they see and what is never seen', () => {
  it('names the adults: “What Ana and Marc Moreno can see”', async () => {
    const t = (await device(sam)).body;
    expect(t.adults).toEqual([{ name: 'Ana Moreno' }, { name: 'Marc Moreno' }]);
    expect(t.title).toBe('What Ana and Marc Moreno can see');
    expect((await device(maya)).body.title).toBe('Ce qu’Ana et Marc Moreno peuvent voir');
  });

  it('a teen: time by category, never apps, sites or videos', async () => {
    const t = (await device(sam)).body;
    expect(t.tier).toBe('category');
    expect(t.parent_sees).toContain('time_by_category');
    for (const k of ['time_by_app', 'sites', 'youtube_titles', 'blocked_targets']) expect(t.parent_sees).not.toContain(k);
    expect(t.never_seen).toContain('apps_sites_videos');
    expect(t.can_see.join(' ')).not.toMatch(/\bapps?\b|websites?|videos?/i);
  });

  it('under-13: sites, apps and, where the flag is on, YouTube titles', async () => {
    const t = (await device(maya)).body;
    expect(t.tier).toBe('detail');
    expect(t.parent_sees).toEqual(expect.arrayContaining(['time_by_app', 'sites']));
    expect(t.parent_sees).not.toContain('youtube_titles');
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [MAYA()]);
    // CR2c-3: titles are seen only while the region's flag is on too.
    expect((await device(maya)).body.parent_sees).not.toContain('youtube_titles');
    const owner = new pg.Client({ connectionString: TEST_DB });
    await owner.connect();
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = (SELECT jurisdiction FROM child_profiles WHERE user_id = $1)`, [MAYA()]);
    const on = (await device(maya)).body;
    expect(on.parent_sees).toContain('youtube_titles');
    expect(on.can_see).toContain('Les titres des vidéos YouTube que tu regardes.');
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = NULL WHERE code = (SELECT jurisdiction FROM child_profiles WHERE user_id = $1)`, [MAYA()]);
    await owner.end();
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = false WHERE user_id = $1`, [MAYA()]);
  });
});

describe('OK-129 isolation and audience', () => {
  it('another family’s child is 404; a parent session cannot call the device route', async () => {
    expect((await ana.get(`/v1/family/children/${other.children[0]!.id}/transparency`)).status).toBe(404);
    expect((await bea.get(`/v1/family/children/${MAYA()}/transparency`)).status).toBe(404);
    expect((await ana.get('/v1/device/transparency')).status).toBe(401);
  });
});
