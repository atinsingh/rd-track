import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOWNGRADE_STATUS_KEYS, RULES_NOTICE_KEYS, rulesNotice } from '@openkin/contracts';
import { lang } from '../src/i18n';
import { runApplyPending } from '../src/modules/family/downgrade';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-143: a teen who never acknowledges a downgrade (PRD FR-4, E14, Q-18 assumption A-1, recheck
 * N-5). The change applies 7 days after the notice reached one of the teen's devices,
 * acknowledged or not, and never if no device received it; acknowledging early does not shorten
 * the 7 days. Frozen clock throughout.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
let samLaptop: EnrolledDevice;
let zoeLaptop: EnrolledDevice;

const SAM = () => fam.children[0]!.id;
const LEO = () => fam.children[1]!.id;
const ZOE = () => fam.children[2]!.id;
const revision = async () => (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [fam.orgId])).rows[0].policy_revision as number;
const change = async (id: string) => (await env.sys.query(`SELECT * FROM pending_profile_changes WHERE id = $1`, [id])).rows[0];
const applied = async (child: string) =>
  (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = 'profile.downgrade_applied' AND target_user_id = $1 ORDER BY id`, [child])).rows.map((r) => r.metadata);

async function signedRules(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  return JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'));
}
async function beat(d: EnrolledDevice, appliedRevision: number | null) {
  env.clock.advance(61_000);
  // CCc-1: a device that shows the notice says so (heartbeat.v1 minor 1); only it delivers.
  const body = { schema: 'heartbeat.v1', minor: 1, capabilities: ['downgrade_notice'], client_version: '0.4.0', applied_policy_revision: appliedRevision, revision_floor: appliedRevision, extension_state: {}, account_type: 'standard' };
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: body });
  expect(r.statusCode, r.body).toBe(200);
}
async function hold(child: string): Promise<string> {
  const r = await ana.req('PATCH', `/v1/family/children/${child}`, { birth_year: 2014 });
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  return r.body.pending_change.id as string;
}
const job = async (at: number) => {
  env.clock.t = at;
  return runApplyPending(env.worker);
};

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
      // No device at all.
      { name: 'Leo', birthYear: 2012, birthMonth: 1, jurisdiction: 'CA' },
      { name: 'Zoe', birthYear: 2011, birthMonth: 6, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  // The clock moves by days here: keep Ana signed in.
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  samLaptop = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop' });
  zoeLaptop = await connectChildDevice(env, fam, ZOE(), { name: 'Zoe laptop' });
});
afterAll(() => env.close());

describe('OK-143 the notice keys (contracts and catalogue)', () => {
  it('each notice kind has a catalogue key the device words; the applied one names the date', () => {
    expect(RULES_NOTICE_KEYS).toEqual({ downgrade: 'notice.downgrade', downgrade_cancelled: 'notice.downgrade_cancelled', downgrade_applied: 'notice.downgrade_applied' });
    expect(lang('en-CA').t('notice.downgrade_applied', { date: 'November 9' })).toBe('Your settings changed on November 9. Your parents can now see more detail.');
    expect(lang('fr-CA').t('notice.downgrade_applied', { date: '9 novembre' })).toBe('Tes réglages ont changé le 9 novembre. Tes parents peuvent maintenant voir plus de détails.');
    for (const k of Object.values(RULES_NOTICE_KEYS)) for (const l of ['en-CA', 'fr-CA'] as const) expect(lang(l).t(k, { date: 'x' }), `${l} ${k}`).not.toBe(k);
    // The signed notice may carry it; any other key is refused.
    const id = '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    expect(rulesNotice.safeParse({ kind: 'downgrade_applied', change_id: id, applied_at: '2026-11-09T20:05:00.000Z', message_key: 'notice.downgrade_applied' }).success).toBe(true);
    expect(rulesNotice.safeParse({ kind: 'downgrade_applied', change_id: id, applied_at: '2026-11-09T20:05:00.000Z', message_key: 'notice.downgrade' }).success).toBe(false);
  });

  it('the parents’ statuses: waiting for a device, or taking effect on a date', () => {
    expect(DOWNGRADE_STATUS_KEYS).toEqual({ waiting: 'family.downgrade.waiting_for_device', scheduled: 'family.downgrade.takes_effect' });
    expect(lang('en-CA').t('family.downgrade.waiting_for_device', { name: 'Sam' })).toBe('Waiting for Sam’s device to show this change.');
    expect(lang('fr-CA').t('family.downgrade.waiting_for_device', { name: 'Sam' })).toBe('En attente de l’appareil de Sam pour afficher ce changement.');
    expect(lang('en-CA').t('family.downgrade.takes_effect', { name: 'Sam', date: 'November 9' })).toBe('This change takes effect on November 9, whether or not Sam says they’ve read it.');
  });
});

describe('OK-143 AC1 delivered on day 0, never acknowledged: applied on day 7', () => {
  it('nothing on day 7 minus a minute; on day 7 applied, audited {acknowledged: false}; the next signed rules carry the applied notice key', async () => {
    env.clock.t = NOW;
    const id = await hold(SAM());
    const rev = await revision();
    // Day 0: the laptop applies the notice's revision.
    await beat(samLaptop, rev);
    const delivered = new Date((await change(id)).delivered_at).getTime();
    expect(new Date((await change(id)).effective_at).getTime()).toBe(delivered + 7 * DAY);
    // The open notice carries its key too.
    expect((await signedRules(samLaptop)).notice).toEqual({ kind: 'downgrade', version: rev, change_id: id, message_key: 'notice.downgrade' });
    // The parents now see when it takes effect.
    expect((await ana.get(`/v1/family/children/${SAM()}`)).body.pending_change).toMatchObject({ id, message_key: 'family.downgrade.takes_effect' });
    expect(await job(delivered + 7 * DAY - 60_000)).toBe(0);
    expect((await change(id)).applied_at).toBeNull();
    expect(await job(delivered + 7 * DAY + 60_000)).toBe(1);
    expect(await applied(SAM())).toEqual([{ change_id: id, fields: ['birth_year'], acknowledged: false }]);
    const doc = await signedRules(samLaptop);
    expect(doc.notice).toEqual({ kind: 'downgrade_applied', change_id: id, applied_at: new Date(env.clock.t).toISOString(), message_key: 'notice.downgrade_applied' });
    expect(doc.child.tier).toBe('detail');
  });
});

describe('OK-143 AC2 never received (no device, or every device offline): stays pending, effective_at null', () => {
  it('Leo has no device: the parents see "Waiting for Leo’s device to show this change."; 30 days later it is still pending', async () => {
    env.clock.t = NOW;
    const r = await ana.req('PATCH', `/v1/family/children/${LEO()}`, { birth_year: 2014 });
    expect(r.status).toBe(202);
    expect(r.body.pending_change).toMatchObject({ effective_at: null, message_key: 'family.downgrade.waiting_for_device' });
    const id = r.body.pending_change.id as string;
    expect(await job(NOW + 30 * DAY)).toBe(0);
    expect(await change(id)).toMatchObject({ delivered_at: null, effective_at: null, applied_at: null });
    const child = (await ana.get(`/v1/family/children/${LEO()}`)).body;
    expect(child.pending_change).toMatchObject({ id, effective_at: null, message_key: 'family.downgrade.waiting_for_device' });
    // The web words the key in the parent's language ({name}: the child's).
    expect(lang('en-CA').t(child.pending_change.message_key, { name: 'Leo' })).toBe('Waiting for Leo’s device to show this change.');
  });

  it('Zoe’s laptop is offline (it never applies the notice’s revision): no delivery, no apply', async () => {
    env.clock.t = NOW;
    const before = await revision();
    const id = await hold(ZOE());
    // A heartbeat from before the notice (it was offline when the change was held), then silence.
    await beat(zoeLaptop, before);
    expect(await job(NOW + 20 * DAY)).toBe(0);
    expect(await change(id)).toMatchObject({ delivered_at: null, effective_at: null, applied_at: null });
    await ana.req('DELETE', `/v1/family/children/${ZOE()}/pending-change`);
  });
});

describe('OK-143 AC3 acknowledged on day 2: still applied on day 7 (the delay is not shortened)', () => {
  it('acknowledged early, applied only once 7 days have passed since delivery', async () => {
    env.clock.t = NOW + 40 * DAY;
    const id = await hold(ZOE());
    const rev = await revision();
    await beat(zoeLaptop, rev);
    const delivered = new Date((await change(id)).delivered_at).getTime();
    env.clock.t = delivered + 2 * DAY;
    const a = await deviceInject(env, zoeLaptop, { method: 'POST', url: '/v1/device/acknowledgements', payload: { kind: 'downgrade', version: rev } });
    expect(a.statusCode, a.body).toBe(200);
    expect(new Date((await change(id)).effective_at).getTime()).toBe(delivered + 7 * DAY);
    expect(await job(delivered + 6 * DAY)).toBe(0);
    expect(await job(delivered + 7 * DAY - 1000)).toBe(0);
    expect(await job(delivered + 7 * DAY)).toBe(1);
    expect(await applied(ZOE())).toEqual([{ change_id: id, fields: ['birth_year'], acknowledged: true }]);
  });
});
