import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_JOBS } from '../src/jobs/system-jobs';
import { runApplyPending } from '../src/modules/family/downgrade';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-142b: downgrade protection, the signed notice, the acknowledgement and the apply job
 * (FR-4, NFR-9, E14, ADR-0006, ADR-0008). A held change is carried to the teen's devices as
 * `notice: {kind: 'downgrade', version, change_id}`; the first heartbeat that applied that
 * revision delivers it (`effective_at = delivered_at + 7 days`); the device may acknowledge it;
 * the `profile.apply_pending` system job applies it once it is effective, once.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
let laptop: EnrolledDevice;
let desktop: EnrolledDevice;
let changeId: string;
let noticeRevision: number;

const SAM = () => fam.children[0]!.id;
const LEO = () => fam.children[1]!.id;
const revision = async () => (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [fam.orgId])).rows[0].policy_revision as number;
const change = async (id = changeId) => (await env.sys.query(`SELECT * FROM pending_profile_changes WHERE id = $1`, [id])).rows[0];
const audits = async (action: string, child = SAM()) =>
  (await env.sys.query(`SELECT metadata FROM audit_logs WHERE action = $1 AND target_user_id = $2 ORDER BY id`, [action, child])).rows.map((r) => r.metadata);

async function signedRules(d: EnrolledDevice) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  return JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'));
}
async function beat(d: EnrolledDevice, applied: number | null) {
  env.clock.advance(61_000);
  // CCc-1: a device that shows the notice says so (heartbeat.v1 minor 1); only it delivers.
  const body = { schema: 'heartbeat.v1', minor: 1, capabilities: ['downgrade_notice'], client_version: '0.4.0', applied_policy_revision: applied, revision_floor: applied, extension_state: {}, account_type: 'standard' };
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: body });
  expect(r.statusCode, r.body).toBe(200);
}
const ack = (d: EnrolledDevice, body: unknown) => deviceInject(env, d, { method: 'POST', url: '/v1/device/acknowledgements', payload: body });

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
      { name: 'Leo', birthYear: 2012, birthMonth: 1, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  // The clock moves by days here: keep Ana signed in.
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  laptop = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop' });
  desktop = await connectChildDevice(env, fam, SAM(), { name: 'Sam desktop' });
});
afterAll(() => env.close());

describe('OK-142b AC1 the signed notice and the acknowledgement', () => {
  it('a held change moves the revision; the next signed rules carry {kind: downgrade, version, change_id}', async () => {
    const before = await revision();
    const r = await ana.req('PATCH', `/v1/family/children/${SAM()}`, { birth_year: 2014 });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    changeId = r.body.pending_change.id;
    noticeRevision = await revision();
    expect(noticeRevision).toBeGreaterThan(before);
    expect((await change()).notice_revision).toBe(noticeRevision);
    const doc = await signedRules(laptop);
    // OK-143: each notice names its catalogue key.
    expect(doc.notice).toEqual({ kind: 'downgrade', version: noticeRevision, change_id: changeId, message_key: 'notice.downgrade' });
    // The teen is still the category tier while it waits.
    expect(doc.child.tier).toBe('category');
  });

  it('POST /v1/device/acknowledgements records child_acknowledgements and acknowledged_at, once', async () => {
    const r = await ack(laptop, { kind: 'downgrade', version: noticeRevision });
    expect(r.statusCode, r.body).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ kind: 'downgrade', version: noticeRevision, acknowledged_at: env.clock.iso() });
    const rows = (await env.sys.query(`SELECT organization_id, child_id, device_id, kind, version FROM child_acknowledgements WHERE child_id = $1`, [SAM()])).rows;
    expect(rows).toEqual([{ organization_id: fam.orgId, child_id: SAM(), device_id: laptop.id, kind: 'downgrade', version: String(noticeRevision) }]);
    expect(new Date((await change()).acknowledged_at).toISOString()).toBe(env.clock.iso());
    // Again (from the other computer): the first time stays, no second row.
    const t = env.clock.iso();
    env.clock.advance(60_000);
    const again = await ack(desktop, { kind: 'downgrade', version: noticeRevision });
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.body).acknowledged_at).toBe(t);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM child_acknowledgements WHERE child_id = $1`, [SAM()])).rows[0].n).toBe(1);
    // CCc-1: the teen read it on screen, so the acknowledgement delivers an undelivered notice:
    // the 7 days run from the first acknowledgement (never shortened by a later one).
    const first = await change();
    expect(new Date(first.delivered_at).toISOString()).toBe(t);
    expect(new Date(first.effective_at).getTime()).toBe(Date.parse(t) + 7 * DAY);
    // Undone here so AC2 below tests the heartbeat's delivery on its own.
    await env.sys.query(`UPDATE pending_profile_changes SET delivered_at = NULL, effective_at = NULL WHERE id = $1`, [changeId]);
  });

  it('a version no open notice carries is 404; a bad body 400; another child’s device 404', async () => {
    expect((await ack(laptop, { kind: 'downgrade', version: noticeRevision + 50 })).statusCode).toBe(404);
    expect((await ack(laptop, { kind: 'teen_switch', version: noticeRevision })).statusCode).toBe(400);
    expect((await ack(laptop, { kind: 'downgrade', version: noticeRevision, note: 'ok' })).statusCode).toBe(400);
    const leo = await connectChildDevice(env, fam, LEO(), { name: 'Leo laptop' });
    expect((await ack(leo, { kind: 'downgrade', version: noticeRevision })).statusCode).toBe(404);
  });
});

describe('OK-142b AC2 delivery: the first heartbeat that applied the notice’s revision', () => {
  it('a heartbeat behind it delivers nothing; the first at or past it sets delivered_at once, effective 7 days later', async () => {
    await beat(laptop, noticeRevision - 1);
    expect((await change()).delivered_at).toBeNull();
    await beat(laptop, noticeRevision);
    const delivered = env.clock.iso();
    const c = await change();
    expect(new Date(c.delivered_at).toISOString()).toBe(delivered);
    expect(new Date(c.effective_at).toISOString()).toBe(new Date(Date.parse(delivered) + 7 * DAY).toISOString());
    // Another of Sam's devices, later and further: unchanged.
    await beat(desktop, noticeRevision + 3);
    expect(new Date((await change()).delivered_at).toISOString()).toBe(delivered);
    expect((await ana.get(`/v1/family/children/${SAM()}`)).body.pending_change.effective_at).toBe(new Date(Date.parse(delivered) + 7 * DAY).toISOString());
  });
});

describe('OK-142b AC3, AC4 the apply job (frozen clock)', () => {
  it('is the registered system job profile.apply_pending', () => {
    expect(SYSTEM_JOBS['profile.apply_pending']).toBeDefined();
  });

  it('before effective_at nothing applies', async () => {
    const c = await change();
    env.clock.t = Date.parse(new Date(c.effective_at).toISOString()) - 60_000;
    expect(await runApplyPending(env.worker)).toBe(0);
    expect((await change()).applied_at).toBeNull();
    expect((await env.sys.query(`SELECT birth_year FROM child_profiles WHERE user_id = $1`, [SAM()])).rows[0].birth_year).toBe(2011);
  });

  it('once it passes: applied, the boundary recomputed, the revision moved, audited; the who-looked change item; the applied notice', async () => {
    const c = await change();
    env.clock.t = Date.parse(new Date(c.effective_at).toISOString()) + 60_000;
    const rev = await revision();
    expect(await runApplyPending(env.worker)).toBe(1);
    const p = (await env.sys.query(`SELECT birth_year, birth_month, jurisdiction, category_tier_from::text AS from FROM child_profiles WHERE user_id = $1`, [SAM()])).rows[0];
    expect(p).toEqual({ birth_year: 2014, birth_month: 3, jurisdiction: 'CA', from: '2027-03-01' });
    const applied = await change();
    expect(new Date(applied.applied_at).toISOString()).toBe(env.clock.iso());
    expect(await revision()).toBeGreaterThan(rev);
    const a = await audits('profile.downgrade_applied');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ change_id: changeId, fields: ['birth_year'], acknowledged: true });
    // Field names only: no value in the audit row.
    expect(JSON.stringify(a[0])).not.toContain('2014');
    const views = await ana.get(`/v1/family/children/${SAM()}/views`);
    expect(views.body.items).toContainEqual({ kind: 'change', field_names: ['birth_year'], at: expect.any(String) });
    const doc = await signedRules(laptop);
    expect(doc.notice).toEqual({ kind: 'downgrade_applied', change_id: changeId, applied_at: env.clock.iso(), message_key: 'notice.downgrade_applied' });
    expect(doc.child.tier).toBe('detail');
    expect((await ana.get(`/v1/family/children/${SAM()}`)).body).toMatchObject({ birth_year: 2014, teen: false });
  });

  it('run twice, it applies once', async () => {
    const rev = await revision();
    env.clock.advance(3_600_000);
    expect(await runApplyPending(env.worker)).toBe(0);
    expect(await revision()).toBe(rev);
    expect(await audits('profile.downgrade_applied')).toHaveLength(1);
  });

  it('a change never delivered, or withdrawn, never applies', async () => {
    // Leo (14) moved to an under-13 birth year: held, never delivered (no device beat it).
    const r = await ana.req('PATCH', `/v1/family/children/${LEO()}`, { birth_year: 2015 });
    expect(r.status).toBe(202);
    env.clock.advance(30 * DAY);
    expect(await runApplyPending(env.worker)).toBe(0);
    expect((await change(r.body.pending_change.id)).applied_at).toBeNull();
    expect((await ana.req('DELETE', `/v1/family/children/${LEO()}/pending-change`)).status).toBe(204);
    await env.sys.query(`UPDATE pending_profile_changes SET delivered_at = $2, effective_at = $2 WHERE id = $1`, [r.body.pending_change.id, env.clock.iso(-DAY)]);
    expect(await runApplyPending(env.worker)).toBe(0);
    expect((await env.sys.query(`SELECT birth_year FROM child_profiles WHERE user_id = $1`, [LEO()])).rows[0].birth_year).toBe(2012);
  });
});
