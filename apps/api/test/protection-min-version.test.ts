import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';

/**
 * Code counsel Batch 2, CCb-1 (server, belt and braces): a desktop agent can't light the
 * parent's "Protected" line by saying `on`. `FAMILY_PROTECTION_MIN_VERSIONS` names, per desktop
 * platform, the first agent version whose platform guard holds protection (OK-220, OK-221).
 * A heartbeat reporting `on` from a desktop agent below it — or on a platform with no minimum
 * yet, which is every desktop today — is stored as `unsupported` with reason `agent_version`.
 */

let env: TestEnv;
let f: FamilyFixture;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ removalProtectionDefault: 'on' });
  f = await makeFamily(env.deps, { name: 'The Morenos', parents: ['Ana'], consent: 'verified', children: [{ name: 'Leo', birthYear: 2015, birthMonth: 3 }] });
});

const heartbeat = (client_version: string, protection: object) => ({
  schema: 'heartbeat.v1',
  client_version,
  trigger: 'state_change',
  applied_policy_revision: null,
  revision_floor: null,
  extension_state: {},
  account_type: 'standard',
  protection,
});
const beat = (d: EnrolledDevice, version: string, protection: object) => deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: heartbeat(version, protection) });
const stored = async (id: string) => (await env.sys.query(`SELECT protection_state, protection_reason FROM devices WHERE id = $1`, [id])).rows[0];

describe('CCb-1 protection `on` from a desktop agent below the minimum is stored as unsupported', () => {
  it('with no minimum configured (every desktop today), `on` is stored unsupported (agent_version) on windows, macos and linux', async () => {
    expect(env.deps.config.familyProtectionMinVersions).toEqual({});
    for (const os of ['windows', 'macos', 'linux'] as const) {
      const d = await enrollDevice(env.deps, f.children[0]!, undefined, { name: `Leo ${os}`, os });
      const r = await beat(d, '9.9.9', { state: 'on' });
      expect(r.statusCode, r.body).toBe(200);
      expect(await stored(d.id), os).toEqual({ protection_state: 'unsupported', protection_reason: 'agent_version' });
    }
  });

  it('`off` and `unsupported` are stored as sent', async () => {
    const d = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Leo off' });
    await beat(d, '0.4.0', { state: 'off', reason: 'protection_off' });
    expect(await stored(d.id)).toEqual({ protection_state: 'off', protection_reason: 'protection_off' });
    await beat(d, '0.4.0', { state: 'unsupported', reason: 'platform_guard_missing' });
    expect(await stored(d.id)).toEqual({ protection_state: 'unsupported', protection_reason: 'platform_guard_missing' });
  });

  it('at or above the platform’s minimum `on` is stored; below it, or on another platform, it is not', async () => {
    env.deps.config.familyProtectionMinVersions = { macos: '0.5.0' };
    try {
      const mac = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Leo mac', os: 'macos' });
      await beat(mac, '0.4.9', { state: 'on' });
      expect(await stored(mac.id)).toEqual({ protection_state: 'unsupported', protection_reason: 'agent_version' });
      await beat(mac, '0.5.0', { state: 'on' });
      expect(await stored(mac.id)).toEqual({ protection_state: 'on', protection_reason: null });
      const win = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Leo pc', os: 'windows' });
      await beat(win, '0.5.0', { state: 'on' });
      expect(await stored(win.id)).toEqual({ protection_state: 'unsupported', protection_reason: 'agent_version' });
    } finally {
      env.deps.config.familyProtectionMinVersions = {};
    }
  });

  it('the parent sees the effective state unsupported, never "on"', async () => {
    const d = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Leo laptop' });
    await beat(d, '0.4.0', { state: 'on' });
    const ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
    const row = (await ana.get('/v1/family/devices')).body.items.find((x: { id: string }) => x.id === d.id);
    expect(row).toMatchObject({ protection: 'protected', effective: 'unsupported' });
  });

  it('a capped `on` repeated is no state change (D4): the second goes in the interval bucket', async () => {
    const d = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Leo D4' });
    const interval = { ...heartbeat('0.4.0', { state: 'on' }), trigger: 'interval' };
    const send = () => deviceInject(env, d, { method: 'POST', url: '/v1/device/heartbeat', payload: interval });
    env.clock.advance(61_000);
    // The first stores `unsupported` (a change from nothing: the state-change bucket).
    expect((await send()).statusCode).toBe(200);
    // Two interval heartbeats a minute: the next two pass, the third is 429 — never 10.
    expect((await send()).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(429);
  });
});

describe('CCb-1 FAMILY_PROTECTION_MIN_VERSIONS', () => {
  it('reads <platform>=<MAJOR.MINOR.PATCH> for the desktop platforms; unset is none yet; a malformed entry refuses to start', () => {
    const before = process.env.FAMILY_PROTECTION_MIN_VERSIONS;
    try {
      delete process.env.FAMILY_PROTECTION_MIN_VERSIONS;
      expect(loadConfig().familyProtectionMinVersions).toEqual({});
      process.env.FAMILY_PROTECTION_MIN_VERSIONS = 'windows=0.9.0, macos=0.9.1';
      expect(loadConfig().familyProtectionMinVersions).toEqual({ windows: '0.9.0', macos: '0.9.1' });
      for (const bad of ['windows', 'android=1.0.0', 'macos=1.0']) {
        process.env.FAMILY_PROTECTION_MIN_VERSIONS = bad;
        expect(() => loadConfig(), bad).toThrow(/FAMILY_PROTECTION_MIN_VERSIONS/);
      }
    } finally {
      if (before === undefined) delete process.env.FAMILY_PROTECTION_MIN_VERSIONS;
      else process.env.FAMILY_PROTECTION_MIN_VERSIONS = before;
    }
  });
});
