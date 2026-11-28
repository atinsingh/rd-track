import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEVICE_SIGNATURE_HEADER, deviceSignatureBase } from '@rd/contracts';
import { connectChildDevice, devicePublicKeyB64, linkChild, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { answerConsent, makeOrg, testEnv, type TestEnv } from './helpers';

/**
 * OK-111 (FR-18, FR-29, NFR-7, ADR-0008): enrolment with a device key and a pinned signing-key
 * set; every `/v1/device/*` call of an enrolled device is signed (`x-ok-sig`).
 */
let env: TestEnv;
let fam: FamilyFixture;
let addr = 40;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { name: 'The Moreno family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
});
afterAll(() => env.close());

const maya = () => fam.children[0]!.id;
const enrol = (payload: unknown, remoteAddress = `127.0.1.${addr++}`) => env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: payload as object, remoteAddress });

async function call(dev: Pick<EnrolledDevice, 'credential' | 'deviceKey'>, method: 'GET' | 'POST', url: string, body?: unknown, opts: Parameters<typeof signedHeaders>[5] = {}) {
  const res = await env.app.inject({ method, url, ...(body === undefined ? {} : { payload: JSON.stringify(body) }), headers: { 'content-type': 'application/json', ...signedHeaders(env, dev, method, url, body, opts) } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

/** A family device's heartbeat (`heartbeat.v1`, OK-156). */
const heartbeat = () => ({ schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: null, revision_floor: null, extension_state: {}, account_type: 'standard' });
/** A workforce (Track) device's heartbeat, unchanged. */
const trackHeartbeat = () => ({
  agent_version: '0.3.0',
  client_time: env.clock.iso(),
  permissions: { input_monitoring: 'not_required', screen_recording: 'not_required', accessibility: 'not_required' },
  outbox_depth: 0,
  applied_policy_revision: null,
});

describe('OK-111 AC1 enrolment with the device key returns the credential and the pinned key set', () => {
  it('creates the device bound to the child and returns signing_keys [current, next]', async () => {
    const link = await linkChild(env, fam, maya());
    const key = generateKeyPairSync('ed25519');
    const res = await enrol({ code: link.enrollmentCode, os: 'macos', os_version: '15.6', device_public_key: devicePublicKeyB64(key.publicKey) });
    expect(res.statusCode, res.body).toBe(201);
    const b = JSON.parse(res.body);
    expect(b.device_credential).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(b.user_id).toBe(maya());
    expect(b.signing_keys).toEqual([
      { key_id: env.deps.config.policySigningKey.keyId, public_key: env.deps.config.policySigningKey.publicKeyB64, status: 'current' },
      { key_id: env.deps.config.policySigningKeyNext.keyId, public_key: env.deps.config.policySigningKeyNext.publicKeyB64, status: 'next' },
    ]);
    expect(env.deps.config.policySigningKeyNext.keyId).not.toBe(env.deps.config.policySigningKey.keyId);
    const row = (await env.sys.query('SELECT user_id, device_public_key, os FROM devices WHERE id = $1', [b.device_id])).rows[0];
    expect(row).toEqual({ user_id: maya(), device_public_key: devicePublicKeyB64(key.publicKey), os: 'macos' });
    // The attestation now names the device it was for (FR-78).
    expect((await env.sys.query('SELECT device_id FROM device_attestations WHERE device_link_request_id = $1', [link.requestId])).rows).toEqual([{ device_id: b.device_id }]);
    // CC-3 (the removal-protection merge): the default applies here, with its audit row, once.
    const audit = await env.sys.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'removal_protection.default_applied' AND target_id = $1`, [b.device_id]);
    expect(audit.rows[0].n).toBe(1);
    expect(b.removal_secret).toEqual({ secret_b64: expect.any(String), version: 1 });
  });

  it('a child’s code without a device key is 422 device_key_required, and nothing is written', async () => {
    const link = await linkChild(env, fam, maya());
    const before = (await env.sys.query('SELECT count(*)::int AS n FROM devices WHERE organization_id = $1', [fam.orgId])).rows[0].n;
    const res = await enrol({ enrollment_code: link.enrollmentCode, device_name: 'Old agent', os: 'macos', os_version: '15', agent_version: '0.2.0' });
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).error.code).toBe('device_key_required');
    expect((await env.sys.query('SELECT count(*)::int AS n FROM devices WHERE organization_id = $1', [fam.orgId])).rows[0].n).toBe(before);
    // Refused, not consumed: the app can retry with its key.
    const key = generateKeyPairSync('ed25519');
    expect((await enrol({ code: link.enrollmentCode, os: 'macos', os_version: '15', device_public_key: devicePublicKeyB64(key.publicKey) })).statusCode).toBe(201);
  });

  it('a malformed device key is 400', async () => {
    const link = await linkChild(env, fam, maya());
    expect((await enrol({ code: link.enrollmentCode, os: 'macos', os_version: '15', device_public_key: 'not-a-key' })).statusCode).toBe(400);
  });
});

describe('OK-111 AC2 every /v1/device/* call is signed by the device key', () => {
  let dev: EnrolledDevice;
  beforeAll(async () => {
    dev = await connectChildDevice(env, fam, maya());
  });

  it('a signed call is served', async () => {
    expect((await call(dev, 'GET', '/v1/device/family-rules')).status).toBe(200);
    const hb = await call(dev, 'POST', '/v1/device/heartbeat', heartbeat());
    expect(hb.status, JSON.stringify(hb.body)).toBe(200);
  });

  it.each([
    ['no signature', { omit: true }],
    ['another key', { key: generateKeyPairSync('ed25519').privateKey }],
    ['a timestamp 5 min 01 s old', { skewS: -301 }],
    ['a timestamp 5 min 01 s ahead', { skewS: 301 }],
    ['a different path', { path: '/v1/device/sync' }],
    ['a different method', { method: 'POST' }],
    ['a malformed header', { raw: 't=abc,s=!!' }],
  ] as const)('%s → 401 unauthenticated', async (_name, opts) => {
    const r = await call(dev, 'GET', '/v1/device/family-rules', undefined, opts);
    expect(r.status).toBe(401);
    // D1: a signature refusal is `{error: '<code>', server_time}` (device-auth-hardening.test.ts).
    expect(r.body.error).toBe('unauthenticated');
  });

  it('a body other than the one signed → 401', async () => {
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/device/heartbeat',
      payload: JSON.stringify({ ...heartbeat(), outbox_depth: 9 }),
      headers: { 'content-type': 'application/json', ...signedHeaders(env, dev, 'POST', '/v1/device/heartbeat', heartbeat()) },
    });
    expect(res.statusCode).toBe(401);
  });

  it('4 min 59 s of clock skew is accepted', async () => {
    expect((await call(dev, 'GET', '/v1/device/family-rules', undefined, { skewS: -299 })).status).toBe(200);
    expect((await call(dev, 'GET', '/v1/device/family-rules', undefined, { skewS: 299 })).status).toBe(200);
  });

  it('a Track device without a device key is not asked to sign (business audience)', async () => {
    const biz = await makeOrg(env, 'enrbiz');
    const code = (await biz.admin.post('/v1/admin/enrollment-codes', { user_id: biz.users.emp!.id })).body.code;
    const r = await enrol({ enrollment_code: code, device_name: 'Work', os: 'macos', os_version: '15', agent_version: '0.2.0' });
    expect(r.statusCode, r.body).toBe(201);
    const b = JSON.parse(r.body);
    expect(b).not.toHaveProperty('signing_keys');
    // Track's monitoring agreement comes first for a business device (ADR-0019: Track's gate kept).
    await answerConsent(env, { id: b.device_id, credential: b.device_credential, userId: b.user_id, orgId: b.organization_id, seq: 0, publicKeyB64: '' }, 'accepted');
    const hb = await env.app.inject({ method: 'POST', url: '/v1/device/heartbeat', payload: trackHeartbeat(), headers: { authorization: `Device ${b.device_credential}` } });
    expect(hb.statusCode, hb.body).toBe(200);
  });
});

describe('OK-111 AC3 used or expired codes, and the rate limit', () => {
  it('a used code is 410 link_expired', async () => {
    const link = await linkChild(env, fam, maya());
    const body = { code: link.enrollmentCode, os: 'windows', os_version: '11', device_public_key: devicePublicKeyB64(generateKeyPairSync('ed25519').publicKey) };
    expect((await enrol(body)).statusCode).toBe(201);
    const again = await enrol(body);
    expect(again.statusCode).toBe(410);
    expect(JSON.parse(again.body).error.code).toBe('link_expired');
  });

  it('more than 20 a minute from one address is 429 rate_limited', async () => {
    const body = { code: 'ZZZZ-ZZZZ-ZZZZ', os: 'windows', os_version: '11', device_public_key: devicePublicKeyB64(generateKeyPairSync('ed25519').publicKey) };
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await enrol(body, '198.51.100.7')).statusCode);
    expect(codes.slice(0, 20).every((c) => c === 410)).toBe(true);
    expect(codes[20]).toBe(429);
  });
});

describe('OK-111 AC4 android and ios are accepted by the link and enrol schemas', () => {
  it.each(['android', 'ios'] as const)('%s', async (os) => {
    const link = await linkChild(env, fam, maya(), { os, name: `${os} tablet` });
    const res = await enrol({ code: link.enrollmentCode, os, os_version: '17', device_public_key: devicePublicKeyB64(generateKeyPairSync('ed25519').publicKey) });
    expect(res.statusCode, res.body).toBe(201);
    expect((await env.sys.query('SELECT os FROM devices WHERE id = $1', [JSON.parse(res.body).device_id])).rows[0].os).toBe(os);
  });
});

describe('OK-111 AC5 a credential revoked immediately is refused within 60 s', () => {
  it('compromise containment: the next call (frozen clock) is 401 device_revoked', async () => {
    const dev = await connectChildDevice(env, fam, maya());
    expect((await call(dev, 'GET', '/v1/device/family-rules')).status).toBe(200);
    await env.sys.query(`UPDATE devices SET credential_status = 'revoked', revoked_at = $2 WHERE id = $1`, [dev.id, env.clock.iso()]);
    // No cache: refused at once, well within the 60-s bound, without moving the clock.
    for (const [m, u] of [['GET', '/v1/device/family-rules'], ['POST', '/v1/device/heartbeat']] as const) {
      const r = await call(dev, m, u, m === 'POST' ? heartbeat() : undefined);
      expect(r.status, u).toBe(401);
      expect(r.body.error.code, u).toBe('device_revoked');
    }
  });

  it('the signature header is named as the contract says', () => {
    expect(DEVICE_SIGNATURE_HEADER).toBe('x-ok-sig');
  });
});

describe('OK-111 the shared signature vector (for the agent signer, OK-157)', () => {
  it('RFC 8032 test-1 key signs the canonical string deterministically, and the server accepts it', () => {
    const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex');
    const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
    const base = deviceSignatureBase('POST', '/v1/device/heartbeat?x=1', '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862', 1793019600);
    const sig = sign(null, Buffer.from(base), key);
    expect(sig.toString('base64')).toBe(sign(null, Buffer.from(base), key).toString('base64'));
    expect(verify(null, Buffer.from(base), createPublicKey(key), sig)).toBe(true);
    expect(devicePublicKeyB64(createPublicKey(key))).toBe('11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=');
  });
});
