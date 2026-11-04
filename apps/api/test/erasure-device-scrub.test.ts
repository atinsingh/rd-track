import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fingerprintHmac } from '../src/modules/devices/links';
import { runRetention } from '../src/modules/retention/service';
import { connectChildDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';

/**
 * Batch 2b gate, lane 1: CR2c-4 (reproduced), CCc-15 and the OK-140 finding. A removed child's
 * device rows stay only so each device can fetch its signed `ended` (7 days, arch §6.6). After
 * that, retention scrubs what ties the computer to the child: the fingerprint HMAC, the device
 * public key (and the leaving proof). The 90-day tombstone (FR-4, R2-9) is its own row and stays
 * its 90 days. An ended device of a child still in the family loses the same identifiers (its
 * name stays the family's). The `device.link_approved` audit row no longer keeps the device's
 * name (it outlived the erasure for a year).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
const DAY = 86_400_000;
const FP = (c: string) => c.repeat(64);
let env: TestEnv;
let fam: FamilyFixture;
let tessLaptop: EnrolledDevice;
let tessDesktop: EnrolledDevice;
let leoLaptop: EnrolledDevice;
let leoTablet: EnrolledDevice;

const row = async (d: EnrolledDevice) =>
  (await env.sys.query(`SELECT name, install_fingerprint_hmac, device_public_key, lifecycle_state FROM devices WHERE id = $1`, [d.id])).rows[0];

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    name: 'The Gamma family',
    parents: ['Cy'],
    consent: 'verified',
    children: [
      { name: 'Tess', birthYear: 2010, birthMonth: 2 },
      { name: 'Leo', birthYear: 2015, birthMonth: 2 },
    ],
  });
  tessLaptop = await connectChildDevice(env, fam, fam.children[0]!.id, { name: 'Tess laptop', fingerprint: FP('1') });
  tessDesktop = await connectChildDevice(env, fam, fam.children[0]!.id, { name: 'Tess desktop', fingerprint: FP('2') });
  leoLaptop = await connectChildDevice(env, fam, fam.children[1]!.id, { name: 'Leo laptop', fingerprint: FP('3') });
  leoTablet = await connectChildDevice(env, fam, fam.children[1]!.id, { name: 'Leo tablet', fingerprint: FP('4') });
  const cy = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  expect((await cy.req('DELETE', `/v1/family/children/${fam.children[0]!.id}`, { confirm_name: 'Tess' })).status).toBe(204);
  // Leo's laptop ended in the family (as a removal or a move does); his tablet stays active.
  await env.sys.query(`UPDATE devices SET lifecycle_state = 'ended', lifecycle_reason = 'reenrolled', lifecycle_at = $2, credential_status = 'revoked', revoked_at = $2 WHERE id = $1`, [
    leoLaptop.id,
    new Date(NOW).toISOString(),
  ]);
});
afterAll(() => env.close());

describe('CR2c-4 an erased child’s device rows are scrubbed after the 7-day delivery', () => {
  it('within 7 days the rows keep what the signed `ended` needs', async () => {
    env.clock.t = NOW + 6 * DAY;
    await runRetention(env.worker);
    const r = await row(tessLaptop);
    expect(r.name).toBe('Erased device');
    expect(r.install_fingerprint_hmac).not.toBeNull();
    expect(r.device_public_key).not.toBeNull();
  });

  it('after 7 days: no fingerprint HMAC, no public key; the tombstone stays its 90 days', async () => {
    env.clock.t = NOW + 8 * DAY;
    await runRetention(env.worker);
    for (const d of [tessLaptop, tessDesktop]) {
      expect(await row(d)).toMatchObject({ name: 'Erased device', install_fingerprint_hmac: null, device_public_key: null });
    }
    const tomb = (await env.sys.query(`SELECT count(*)::int AS n FROM child_tombstones WHERE install_fingerprint_hmac = ANY($1)`, [[fingerprintHmac(env.deps, FP('1')), fingerprintHmac(env.deps, FP('2'))]])).rows[0].n;
    expect(tomb).toBe(2);
  });

  it('CCc-15: an ended device of a child still here loses the same identifiers; an active device keeps them', async () => {
    expect(await row(leoLaptop)).toMatchObject({ name: 'Leo laptop', install_fingerprint_hmac: null, device_public_key: null });
    const t = await row(leoTablet);
    expect(t.install_fingerprint_hmac).not.toBeNull();
    expect(t.device_public_key).not.toBeNull();
  });
});

describe('OK-140 finding: the link approval’s audit row keeps no device name', () => {
  it('device.link_approved holds the os and the attestation only', async () => {
    const rows = (await env.sys.query(`SELECT metadata FROM audit_logs WHERE organization_id = $1 AND action = 'device.link_approved'`, [fam.orgId])).rows;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.metadata).not.toHaveProperty('device_name');
      expect(JSON.stringify(r.metadata)).not.toContain('Tess');
    }
  });
});
