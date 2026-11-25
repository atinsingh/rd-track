import { createHash, createPublicKey, verify } from 'node:crypto';
import { signedListPayloadV1 } from '@openkin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { KEEP_VERSIONS, MIN_FIRST_IMPORT, OPENKIN_ADDITIONS, importList, parseDomains } from '../src/modules/lists';
import { CI_KEY_SET, CI_SIGNING_KEY } from './fixtures/ci-keys';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice } from './fixtures';
import pg from 'pg';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * OK-1001, OK-208 (ADR-0005, ADR-0011, ADR-0012): the signed site lists. Imported by an operator
 * (rd_platform), never blocking a help line, never shrinking by half without `force`; served
 * signed to a child's device; the current versions travel in the signed rules. A tiny list, never
 * the real UT1 file.
 */

let env: TestEnv;
let dev: EnrolledDevice;
const platform = () => env.deps.platformPool!;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ policySigningKey: CI_SIGNING_KEY });
  const f = await makeFamily(env.deps, { name: 'The Lists', parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  dev = await enrollDevice(env.deps, f.children[0]!, CI_KEY_SET);
});

const HEARTBEAT = { schema: 'heartbeat.v1', client_version: '0.4.0', applied_policy_revision: null, revision_floor: null, extension_state: {}, account_type: 'standard' };
const importSocial = (domains: string[], force = false) => withTx(platform(), (q) => importList(q, 'social', domains, 'test fixture', { force }));

function verifies(envelope: { payload_b64: string; signature_b64: string }): boolean {
  const pub = CI_KEY_SET.keys.find((k) => k.status === 'current')!.public_key;
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pub, 'base64')]);
  return verify(null, Buffer.from(envelope.payload_b64, 'base64'), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(envelope.signature_b64, 'base64'));
}

describe('parseDomains (a UT1 domains file)', () => {
  it('keeps canonical domains, sorted and unique; drops comments, IPs and junk', () => {
    const { domains, rejected } = parseDomains('# comment\n.Facebook.com\nfacebook.com\n\ninstagram.com\r\n203.0.113.7\nnot a domain\nnajboljšionlinecasinos.si\n');
    expect(domains).toEqual(['facebook.com', 'instagram.com', 'xn--najboljionlinecasinos-wbe.si']);
    expect(rejected).toBe(2);
  });
});

describe('OK-1001 importing a list', () => {
  it('refuses a first version below the list’s floor unless forced: a truncated first download', async () => {
    await expect(importSocial(['facebook.com', 'tiktok.com'])).rejects.toThrow(/fewer than/);
    expect(MIN_FIRST_IMPORT.gambling).toBeGreaterThanOrEqual(10_000);
    expect((await env.sys.query(`SELECT 1 FROM signed_lists`)).rowCount).toBe(0);
  });

  it('adds Openkin’s additions and drops anything that would block a help line (ADR-0012)', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `site${i}.example.com`);
    const r = await importSocial(['facebook.com', 'kidshelpphone.ca', 'chat.988.ca', 'tiktok.com', ...many], true);
    expect(r.version).toBe(1);
    expect(r.droppedProtected.sort()).toEqual(['chat.988.ca', 'kidshelpphone.ca']);
    expect(r.count).toBe(22 + OPENKIN_ADDITIONS.social.length);
  });

  it('refuses a list that shrank by more than half unless forced', async () => {
    await expect(importSocial(['facebook.com'])).rejects.toThrow(/less than half/);
    const forced = await importSocial(['facebook.com'], true);
    expect(forced.version).toBe(2);
  });

  it(`keeps the last ${KEEP_VERSIONS} versions`, async () => {
    for (let i = 0; i < 3; i++) await importSocial(['facebook.com', 'tiktok.com']);
    const rows = await env.sys.query<{ version: number }>(`SELECT version FROM signed_lists WHERE list = 'social' ORDER BY version`);
    expect(rows.rows.map((r) => r.version)).toEqual([3, 4, 5]);
  });

  it('is written by rd_platform only: the API (rd_app) cannot', async () => {
    await expect(env.deps.pool.query(`DELETE FROM signed_lists`)).rejects.toThrow(/permission denied/);
  });
});

describe('OK-1001 a device fetching the lists', () => {
  it('finds the current versions in its signed rules', async () => {
    const r = await deviceInject(env, dev, { method: 'GET', url: '/v1/device/family-rules' });
    expect(r.statusCode, r.body).toBe(200);
    const payload = JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'));
    expect(payload.signed_lists).toEqual({ social: 5 });
  });

  it('gets the list signed with the policy key, its digest matching its domains', async () => {
    const r = await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social' });
    expect(r.statusCode, r.body).toBe(200);
    const envelope = JSON.parse(r.body);
    expect(verifies(envelope)).toBe(true);
    const payload = signedListPayloadV1.parse(JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8')));
    expect(payload).toMatchObject({ list: 'social', version: 5 });
    expect(payload.domains).toEqual([...new Set(['facebook.com', 'tiktok.com', ...OPENKIN_ADDITIONS.social])].sort());
    expect(createHash('sha256').update(payload.domains.join('\n')).digest('hex')).toBe(payload.sha256);
  });

  it('gets 304 when it holds the current version, and the list when it holds an older one', async () => {
    expect((await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social?version=5' })).statusCode).toBe(304);
    expect((await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social?version=4' })).statusCode).toBe(200);
  });

  it('gets 404 for a list with no version yet and for a list Openkin doesn’t serve', async () => {
    expect((await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/gambling' })).statusCode).toBe(404);
    expect((await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/news' })).statusCode).toBe(404);
  });

  it('is served the same signed bytes twice: signed once per version, not per request', async () => {
    const a = await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social' });
    const b = await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social' });
    expect(b.body).toBe(a.body);
  });

  it('learns a new version from its heartbeat, without its rules changing', async () => {
    await importSocial(['facebook.com', 'tiktok.com', 'snapchat.com']);
    const r = await deviceInject(env, dev, { method: 'POST', url: '/v1/device/heartbeat', payload: HEARTBEAT });
    expect(r.statusCode, r.body).toBe(200);
    expect(JSON.parse(r.body).signed_lists).toEqual({ social: 6 });
  });

  it('never gets a help line protected after the import: the list is filtered when served (ADR-0012)', async () => {
    // The owner: protected resources are written by migrations, never by an API role.
    const owner = new pg.Client({ connectionString: TEST_DB });
    await owner.connect();
    await owner.query(
      `INSERT INTO protected_resources (jurisdiction, domain, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'snapchat.com', 'A new line', 'Une nouvelle ligne', 'crisis', now())`,
    );
    try {
      const r = await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social' });
      const envelope = JSON.parse(r.body);
      expect(verifies(envelope)).toBe(true);
      const payload = signedListPayloadV1.parse(JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8')));
      expect(payload.domains).not.toContain('snapchat.com');
      expect(createHash('sha256').update(payload.domains.join('\n')).digest('hex')).toBe(payload.sha256);
    } finally {
      await owner.query(`DELETE FROM protected_resources WHERE domain = 'snapchat.com'`);
      await owner.end();
    }
  });

  it('refuses to sign stored entries that don’t match their digest', async () => {
    await platform().query(`UPDATE signed_lists SET sha256 = repeat('0', 64) WHERE list = 'social' AND version = 6`);
    try {
      expect((await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social' })).statusCode).toBe(500);
    } finally {
      await platform().query(`UPDATE signed_lists SET sha256 = $1 WHERE list = 'social' AND version = 6`, [
        createHash('sha256').update(['facebook.com', 'snapchat.com', 'tiktok.com', ...OPENKIN_ADDITIONS.social].sort().join('\n')).digest('hex'),
      ]);
    }
  });

  it('gets nothing on a paused device', async () => {
    await env.sys.query(`UPDATE devices SET lifecycle_state = 'paused', lifecycle_at = now() WHERE id = $1`, [dev.id]);
    expect((await deviceInject(env, dev, { method: 'GET', url: '/v1/device/lists/social' })).statusCode).not.toBe(200);
  });
});
