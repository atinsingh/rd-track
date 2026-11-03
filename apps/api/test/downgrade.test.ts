import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { childForTier, tierAt } from '../src/modules/visibility';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-142a: downgrade protection, the pending change and the tier hold (FR-4, NFR-9, E14,
 * ADR-0006). An edit of birth year, birth month or jurisdiction that would make a teen
 * detail tier is held as a pending change (202): the profile is unchanged, the tier stays
 * category and ingestion still drops detail; a parent can cancel it, which the signed rules
 * tell the device. Any other edit applies at once (200), audited with field names only.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
let env: TestEnv;
let fam: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let samDev: EnrolledDevice;
let seq = 1;

const MAYA = () => fam.children[0]!.id;
const SAM = () => fam.children[1]!.id;
const ZOE = () => fam.children[2]!.id;
const PENDING_EN = 'This change makes Sam’s settings less private. Sam will be told, and it takes effect 7 days after Sam’s device shows it.';

const audits = async (action: string, child: string) =>
  (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = $1 AND target_user_id = $2 ORDER BY id`, [action, child])).rows.map((r) => r.metadata);
const pendingRows = async (child: string) =>
  (await env.sys.query(`SELECT id, changes, requested_by, applied_at, cancelled_at, effective_at FROM pending_profile_changes WHERE child_id = $1 ORDER BY requested_at`, [child])).rows;
const profile = async (child: string) => (await env.sys.query(`SELECT birth_year, birth_month, jurisdiction, color FROM child_profiles WHERE user_id = $1`, [child])).rows[0];

async function signedRules(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  return JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'));
}

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA' },
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
      { name: 'Zoe', birthYear: 2013, birthMonth: 5, jurisdiction: 'CA' },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2011, birthMonth: 2 }] });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  samDev = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop' });
});
afterAll(() => env.close());
beforeEach(() => {
  env.clock.t = NOW;
});

describe('OK-142a AC1 a downgrading edit is held', () => {
  it('birth year: 202 {pending_change: {effective_at: null}}; the profile is unchanged; row and audit with field names only', async () => {
    const r = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2014 });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.pending_change).toMatchObject({ fields: ['birth_year'], effective_at: null });
    expect(r.body.pending_change.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await profile(SAM())).toMatchObject({ birth_year: 2011, birth_month: 3, jurisdiction: 'CA' });
    expect((await ana.get(`/v1/family/children/${SAM()}`)).body).toMatchObject({ birth_year: 2011, teen: true });
    const rows = await pendingRows(SAM());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ changes: { birth_year: 2014 }, requested_by: fam.parents[0]!.id, applied_at: null, cancelled_at: null, effective_at: null });
    const a = await audits('profile.downgrade_requested', SAM());
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ fields: ['birth_year'], change_id: rows[0].id });
    expect(JSON.stringify(a)).not.toContain('2014');
    // Nothing applied: no edit audit.
    expect(await audits('child.edited', SAM())).toEqual([]);
  });

  it('jurisdiction: moving a 13-year-old to Québec (teen at 14) is held too', async () => {
    const r = await ana.req('PATCH', `/v1/family/children/${ZOE()}`, { jurisdiction: 'CA-QC' });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.pending_change.fields).toEqual(['jurisdiction']);
    expect(await profile(ZOE())).toMatchObject({ jurisdiction: 'CA' });
  });

  it('other fields in the same edit apply at once; the tier fields wait', async () => {
    const r = await ana.req('PATCH', `/v1/family/children/${ZOE()}`, { birth_year: 2015, color: 'teal' });
    expect(r.status).toBe(202);
    expect(await profile(ZOE())).toMatchObject({ birth_year: 2013, color: 'teal', jurisdiction: 'CA' });
    // One open change per child: the new one replaces the earlier one.
    const open = (await pendingRows(ZOE())).filter((x) => !x.cancelled_at && !x.applied_at);
    expect(open.map((x) => x.changes)).toEqual([{ birth_year: 2015 }]);
    expect((await audits('child.edited', ZOE())).at(-1).fields).toEqual(['color']);
  });
});

describe('OK-142a AC2 the tier holds while the change waits', () => {
  it('tierAt stays category and ingestion stores 0 detail rows for Sam', async () => {
    const child = await withScope(fam.orgId, () => withTx(env.deps.pool, (tx) => childForTier(tx, SAM())));
    expect(child.pending_downgrade).toEqual({ effective_at: null });
    expect(tierAt(child, env.clock.now())).toBe('category');
    expect(tierAt(child, new Date(NOW + 30 * 86_400_000))).toBe('category');
    const body = {
      schema: 'usage.v1',
      seq: seq++,
      sent_at: env.clock.iso(),
      days: [{ local_date: '2026-11-02', total_minutes: 40, categories: [{ category: 'games', minutes: 40 }], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 40 }], sites: [{ domain: 'roblox.com', minutes: 5, visits: 1 }] }],
    };
    const up = await deviceInject(env, samDev, { method: 'POST', url: '/v1/device/usage', payload: body });
    expect(up.statusCode, up.body).toBe(200);
    for (const t of ['usage_app_days', 'activity_sites', 'video_views']) {
      expect((await env.sys.query(`SELECT count(*)::int AS n FROM ${t} WHERE child_id = $1`, [SAM()])).rows[0].n, t).toBe(0);
    }
  });
});

describe('OK-142a AC4 the parent’s response names what happens', () => {
  it('the catalogue key and the sentence, in English and French', async () => {
    const r = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_month: 12, birth_year: 2014 });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ message_key: 'family.downgrade.pending', message: PENDING_EN });
    await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [fam.parents[0]!.id]);
    const fr = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2014 });
    await env.sys.query(`UPDATE users SET locale = NULL WHERE id = $1`, [fam.parents[0]!.id]);
    expect(fr.body.message).toBe('Ce changement rend les réglages de Sam moins privés. Sam en sera informé, et il prendra effet 7 jours après que l’appareil de Sam l’aura affiché.');
  });
});

describe('OK-142a AC3 a parent cancels it before it applies', () => {
  it('DELETE …/pending-change: withdrawn, audited, and the next signed rules carry the cancellation', async () => {
    const open = (await pendingRows(SAM())).find((x) => !x.cancelled_at)!;
    const rev = (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [fam.orgId])).rows[0].policy_revision;
    const before = await signedRules(samDev);
    // OK-142b: while it is open, the signed rules carry the downgrade itself.
    expect(before.notice).toMatchObject({ kind: 'downgrade', change_id: open.id });
    const del = await ana.req('DELETE', `/v1/family/children/${SAM()}/pending-change`);
    expect(del.status, JSON.stringify(del.body)).toBe(204);
    expect((await pendingRows(SAM())).find((x) => x.id === open.id)!.cancelled_at).not.toBeNull();
    expect((await audits('profile.downgrade_cancelled', SAM())).at(-1).change_id).toBe(open.id);
    expect((await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [fam.orgId])).rows[0].policy_revision).toBeGreaterThan(rev);
    const after = await signedRules(samDev);
    expect(after.notice).toEqual({ kind: 'downgrade_cancelled', change_id: open.id, message_key: 'notice.downgrade_cancelled' });
    expect(await profile(SAM())).toMatchObject({ birth_year: 2011, birth_month: 3 });
    // Nothing left to cancel.
    expect((await ana.req('DELETE', `/v1/family/children/${SAM()}/pending-change`)).status).toBe(404);
    // A week later the notice is gone (the signed document lives 8 days at most).
    env.clock.t = NOW + 9 * 86_400_000;
    expect(await signedRules(samDev)).not.toHaveProperty('notice');
  });

  it('another family’s child is 404', async () => {
    expect((await ana.req('DELETE', `/v1/family/children/${other.children[0]!.id}/pending-change`)).status).toBe(404);
    expect((await ana.req('DELETE', `/v1/family/children/not-a-uuid/pending-change`)).status).toBe(404);
  });
});

describe('OK-142a AC5 an edit that keeps a teen a teen, or of an under-13, applies at once', () => {
  it('200 and `child.edited` with field names only', async () => {
    const teen = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2010 });
    expect(teen.status, JSON.stringify(teen.body)).toBe(200);
    expect(teen.body).toMatchObject({ birth_year: 2010, teen: true });
    expect((await audits('child.edited', SAM())).at(-1).fields).toEqual(['birth_year']);
    const young = await ana.req('PATCH', `/v1/family/children/${MAYA()}`, { birth_year: 2017, display_name: 'Maya M.' });
    expect(young.status).toBe(200);
    expect(young.body).toMatchObject({ birth_year: 2017, display_name: 'Maya M.' });
    const a = await audits('child.edited', MAYA());
    expect(a.at(-1).fields).toEqual(['birth_year', 'display_name']);
    expect(JSON.stringify(a)).not.toMatch(/2017|Maya M/);
    expect(await pendingRows(MAYA())).toEqual([]);
  });

  it('an applied edit of a tier field withdraws the open change it supersedes (it would apply stale values)', async () => {
    expect((await pendingRows(ZOE())).filter((x) => !x.cancelled_at)).toHaveLength(1);
    const r = await ana.req('PATCH', `/v1/family/children/${ZOE()}`, { birth_year: 2012 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await profile(ZOE())).toMatchObject({ birth_year: 2012 });
    expect((await pendingRows(ZOE())).filter((x) => !x.cancelled_at)).toEqual([]);
    expect(r.body.pending_change).toBeNull();
    expect((await audits('profile.downgrade_cancelled', ZOE())).length).toBe(1);
  });
});
