import { generateKeyPairSync } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomToken, sha256Hex } from '../src/lib/crypto';
import { connectChildDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { answerConsent, makeOrg, testEnv, type TestEnv } from './helpers';

/**
 * Batch 2 review fixes on device authentication:
 * - D1 (CR2b-1): a refused device signature tells the device the server's time, so a device
 *   whose clock is off can learn its offset from the refusal itself; every response has `Date`.
 * - CR2b-2: a device route's body limit holds before the signature hook buffers anything.
 * - CR2b-3: a family child's device must have a key; only business (Track) devices sign nothing.
 */
let env: TestEnv;
let fam: FamilyFixture;
let dev: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, { name: 'The Moreno family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  dev = await connectChildDevice(env, fam, fam.children[0]!.id);
});
afterAll(() => env.close());

const heartbeat = () => ({ schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: null, revision_floor: null, extension_state: {}, account_type: 'standard' });

async function call(method: 'GET' | 'POST', url: string, body?: unknown, opts: Parameters<typeof signedHeaders>[5] = {}) {
  return env.app.inject({ method, url, ...(body === undefined ? {} : { payload: JSON.stringify(body) }), headers: { 'content-type': 'application/json', ...signedHeaders(env, dev, method, url, body, opts) } });
}

describe('D1 (CR2b-1): a signature refusal carries the server time', () => {
  it.each([
    ['no signature', { omit: true }],
    ['another key', { key: generateKeyPairSync('ed25519').privateKey }],
    ['a timestamp an hour old (a device clock an hour behind)', { skewS: -3600 }],
    ['a timestamp a day ahead (a child moved the clock)', { skewS: 86_400 }],
    ['a malformed header', { raw: 't=abc,s=!!' }],
  ] as const)('%s → 401 {error, server_time} and a Date header', async (_name, opts) => {
    const res = await call('GET', '/v1/device/family-rules', undefined, opts);
    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({ error: 'unauthenticated', server_time: env.clock.now().toISOString() });
    expect(new Date(body.server_time).toISOString()).toBe(body.server_time);
    expect(res.headers.date).toBe(env.clock.now().toUTCString());
  });

  it('a device that learns the offset from the refusal signs its retry right and is served', async () => {
    const skewS = 2 * 3600;
    const first = await call('POST', '/v1/device/heartbeat', heartbeat(), { skewS });
    expect(first.statusCode).toBe(401);
    const serverS = Math.floor(Date.parse(JSON.parse(first.body).server_time) / 1000);
    const deviceS = Math.floor(env.clock.t / 1000) + skewS;
    const retry = await call('POST', '/v1/device/heartbeat', heartbeat(), { skewS: skewS + (serverS - deviceS) });
    expect(retry.statusCode, retry.body).toBe(200);
  });

  it('every API response carries the standard Date header (served, refused, public, not found)', async () => {
    for (const res of [
      await call('GET', '/v1/device/family-rules'),
      await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: 'Device nope-nope-nope-nope-nope' } }),
      await env.app.inject({ method: 'GET', url: '/healthz' }),
      await env.app.inject({ method: 'GET', url: '/v1/nothing-here' }),
    ]) {
      expect(res.headers.date, `${res.statusCode}`).toBe(env.clock.now().toUTCString());
    }
  });
});

describe('CR2b-2: the body limit holds before the signature hook buffers', () => {
  it('a chunked body larger than the limit is 413 after reading at most the limit, not the whole body', async () => {
    const chunk = Buffer.alloc(64 * 1024, 0x20);
    let pulled = 0;
    const total = 40 * 1024 * 1024;
    const body = new Readable({
      read() {
        if (pulled >= total) return this.push(null);
        pulled += chunk.length;
        this.push(chunk);
      },
    });
    // A stream payload: no content-length, so only the hook's own cap can stop it.
    const res = await env.app.inject({
      method: 'POST',
      url: '/v1/device/heartbeat',
      payload: body,
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked', authorization: `Device ${dev.credential}` },
    });
    expect(res.statusCode).toBe(413);
    expect(JSON.parse(res.body).error.code).toBe('payload_too_large');
    // The heartbeat route's limit is 256 KiB; the stream may run ahead by a few chunks only.
    expect(pulled).toBeLessThan(2 * 1024 * 1024);
  });

  it('a body at the limit of its own route (usage: 1 MiB) is still read and hashed', async () => {
    const res = await call('POST', '/v1/device/usage', { schema: 'usage.v1', seq: 1, sent_at: env.clock.iso(), days: [{ local_date: '2026-10-26', total_minutes: 5 }], pad: 'x'.repeat(300 * 1024) });
    // Past the hook (the signature over 300 KiB verified); refused by the schema, not by size.
    expect(res.statusCode).toBe(400);
  });
});

describe('CR2b-3: a family child’s device must have a key', () => {
  it('a child device with no stored key is 401 device_key_required, with the server time', async () => {
    const credential = randomToken(32);
    await env.sys.query(
      `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash, credential_status, enrolled_at)
       VALUES ($1, $2, 'Keyless', 'macos', '15', '0.2.0', $3, 'active', now())`,
      [fam.orgId, fam.children[0]!.id, sha256Hex(credential)],
    );
    const res = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: `Device ${credential}` } });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body)).toMatchObject({ error: 'device_key_required', server_time: env.clock.now().toISOString() });
  });

  it('a business (Track) device without a key is still served unsigned', async () => {
    const biz = await makeOrg(env, 'authbiz');
    const code = (await biz.admin.post('/v1/admin/enrollment-codes', { user_id: biz.users.emp!.id })).body.code;
    const r = await env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: { enrollment_code: code, device_name: 'Work', os: 'macos', os_version: '15', agent_version: '0.2.0' } });
    expect(r.statusCode, r.body).toBe(201);
    // Track's monitoring agreement comes first for a business device (ADR-0019: Track's gate kept).
    const e = JSON.parse(r.body);
    await answerConsent(env, { id: e.device_id, credential: e.device_credential, userId: e.user_id, orgId: e.organization_id, seq: 0, publicKeyB64: '' }, 'accepted');
    const hb = await env.app.inject({
      method: 'POST',
      url: '/v1/device/heartbeat',
      payload: { agent_version: '0.3.0', client_time: env.clock.iso(), permissions: { input_monitoring: 'not_required', screen_recording: 'not_required', accessibility: 'not_required' }, outbox_depth: 0, applied_policy_revision: null },
      headers: { authorization: `Device ${JSON.parse(r.body).device_credential}` },
    });
    expect(hb.statusCode, hb.body).toBe(200);
  });
});
