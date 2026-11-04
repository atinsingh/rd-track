import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEVICE_CAPABILITIES, DOWNGRADE_STATUS_KEYS, HEARTBEAT_V1_MINOR } from '@openkin/contracts';
import { runApplyPending } from '../src/modules/family/downgrade';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate, lane 1: CCc-1 (Critical). "Delivered" means a device that can show the notice
 * has shown it, never merely that a device applied the revision that carries it (PRD FR-4, E14,
 * Q-18 as amended). Today's desktop agent can't show it: its heartbeats at the revision start no
 * clock, and the change stays pending (the safe side). A device that declares
 * `capabilities: ['downgrade_notice']` delivers it with its heartbeat at the revision; an
 * acknowledgement (the teen read it on screen) delivers it too.
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
let samLaptop: EnrolledDevice;
let zoeLaptop: EnrolledDevice;
let leoLaptop: EnrolledDevice;

const SAM = () => fam.children[0]!.id;
const ZOE = () => fam.children[1]!.id;
const LEO = () => fam.children[2]!.id;
const revision = async () => (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [fam.orgId])).rows[0].policy_revision as number;
const change = async (id: string) => (await env.sys.query(`SELECT * FROM pending_profile_changes WHERE id = $1`, [id])).rows[0];

async function beat(d: EnrolledDevice, appliedRevision: number, capabilities?: string[]) {
  env.clock.advance(61_000);
  const body = {
    schema: 'heartbeat.v1',
    ...(capabilities ? { minor: 1, capabilities } : {}),
    client_version: '0.4.0',
    applied_policy_revision: appliedRevision,
    revision_floor: appliedRevision,
    extension_state: {},
    account_type: 'standard',
  };
  const r = await deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: body });
  expect(r.statusCode, r.body).toBe(200);
}
async function hold(child: string): Promise<string> {
  const r = await ana.req('PATCH', `/v1/family/children/${child}`, { birth_year: 2014 });
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  return r.body.pending_change.id as string;
}

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2011, birthMonth: 3, jurisdiction: 'CA' },
      { name: 'Zoe', birthYear: 2011, birthMonth: 6, jurisdiction: 'CA' },
      { name: 'Leo', birthYear: 2011, birthMonth: 8, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
  samLaptop = await connectChildDevice(env, fam, SAM(), { name: 'Sam laptop' });
  zoeLaptop = await connectChildDevice(env, fam, ZOE(), { name: 'Zoe laptop' });
  leoLaptop = await connectChildDevice(env, fam, LEO(), { name: 'Leo laptop' });
});
afterAll(() => env.close());

describe('CCc-1 the capability (contracts)', () => {
  it('heartbeat.v1 minor 1 declares what the device can show; `downgrade_notice` is the one known', () => {
    expect(HEARTBEAT_V1_MINOR).toBe(1);
    expect(DEVICE_CAPABILITIES).toEqual(['downgrade_notice']);
  });
});

describe('CCc-1 a device that can’t show the notice never starts the 7 days', () => {
  it('today’s agent (no capability) applies the revision: nothing delivered; 8 days later nothing applied; the parents still read "waiting"', async () => {
    const id = await hold(SAM());
    const rev = await revision();
    await beat(samLaptop, rev);
    await beat(samLaptop, rev + 1);
    const c = await change(id);
    expect(c.delivered_at).toBeNull();
    expect(c.effective_at).toBeNull();
    env.clock.advance(8 * DAY);
    expect(await runApplyPending(env.worker)).toBe(0);
    expect((await change(id)).applied_at).toBeNull();
    const dto = (await ana.get(`/v1/family/children/${SAM()}`)).body;
    expect(dto.pending_change).toMatchObject({ effective_at: null, message_key: DOWNGRADE_STATUS_KEYS.waiting });
    expect(dto.birth_year).toBe(2011);
  });

  it('an unknown capability is refused (400): a device declares only what this server knows', async () => {
    env.clock.advance(61_000);
    const body = { schema: 'heartbeat.v1', minor: 1, capabilities: ['everything'], client_version: '0.4.0', applied_policy_revision: 1, revision_floor: 1, extension_state: {}, account_type: 'standard' };
    const r = await deviceInject(env, samLaptop, { method: 'POST', url: '/v1/device/heartbeat', payload: body });
    expect(r.statusCode).toBe(400);
  });
});

describe('CCc-1 a device that declares it can show the notice delivers it', () => {
  it('a heartbeat at the revision with `downgrade_notice` sets delivered_at, effective 7 days later; it then applies', async () => {
    const id = await hold(ZOE());
    const rev = await revision();
    await beat(zoeLaptop, rev - 1, ['downgrade_notice']);
    expect((await change(id)).delivered_at).toBeNull();
    await beat(zoeLaptop, rev, ['downgrade_notice']);
    const at = env.clock.t;
    const c = await change(id);
    expect(new Date(c.delivered_at).getTime()).toBe(at);
    expect(new Date(c.effective_at).getTime()).toBe(at + 7 * DAY);
    env.clock.t = at + 7 * DAY + 60_000;
    expect(await runApplyPending(env.worker)).toBe(1);
    expect((await change(id)).applied_at).not.toBeNull();
  });

  it('the teen’s acknowledgement (read on screen) delivers it when nothing did before; the 7 days run from then', async () => {
    const id = await hold(LEO());
    const rev = await revision();
    await beat(leoLaptop, rev);
    expect((await change(id)).delivered_at).toBeNull();
    env.clock.advance(60_000);
    const r = await deviceInject(env, leoLaptop, { method: 'POST', url: '/v1/device/acknowledgements', payload: { kind: 'downgrade', version: rev } });
    expect(r.statusCode, r.body).toBe(200);
    const c = await change(id);
    expect(new Date(c.delivered_at).getTime()).toBe(env.clock.t);
    expect(new Date(c.effective_at).getTime()).toBe(env.clock.t + 7 * DAY);
  });
});
