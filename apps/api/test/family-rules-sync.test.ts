import { createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { familyRulesLifecycleV1, familyRulesPayloadV1 } from '@rd/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { notifyChildInbox } from '../src/modules/family/sync';
import { CI_KEY_SET, CI_SIGNING_KEY } from './fixtures/ci-keys';
import { signedHeaders, deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { Client, login, testEnv, type TestEnv } from './helpers';

/**
 * OK-113: the signed `family-rules.v1` payload and the `sync` long-poll (ADR-0008, §6.3).
 * The API signs with the CI key set here, so the payload it produces is also the fixture the
 * Rust verifier's tests read (AC7): `agent/crates/rd-agent-core/tests/fixtures/`.
 */

const FIXTURE = resolve(__dirname, '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/family-rules.v1.json');
/** The lifecycle-only `ended` after a child's removal (v1.2 review CR2v-3), for the same verifier. */
const ENDED_FIXTURE = resolve(__dirname, '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/family-rules-ended.v1.json');
const HOLD_MS = 600;

let env: TestEnv;
let f: FamilyFixture;
let ana: Client;
let maya: string;
let dev: EnrolledDevice;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv({ policySigningKey: CI_SIGNING_KEY, syncHoldMs: HOLD_MS });
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC', locale: 'fr-CA' },
      { name: 'Leo', birthYear: 2017, birthMonth: 9 },
    ],
  });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
  maya = f.children[0]!.id;
  dev = await enrollDevice(env.deps, f.children[0]!, CI_KEY_SET);
});


async function fetchRules(d = dev) {
  const r = await deviceInject(env, d, { method: 'GET', url: '/v1/device/family-rules' });
  expect(r.statusCode, r.body).toBe(200);
  const envelope = JSON.parse(r.body) as { payload_b64: string; signature_b64: string; key_id: string };
  return { envelope, payload: JSON.parse(Buffer.from(envelope.payload_b64, 'base64').toString('utf8')) };
}

function verifiesWith(envelope: { payload_b64: string; signature_b64: string }, publicKeyB64: string): boolean {
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyB64, 'base64')]);
  return verify(null, Buffer.from(envelope.payload_b64, 'base64'), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(envelope.signature_b64, 'base64'));
}

async function putMaya(rules: object) {
  const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
  const r = await ana.put(`/v1/family/children/${maya}/rules`, { rules, version: v });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

function sync(revision: number, d = dev) {
  const started = Date.now();
  return deviceInject(env, d, { method: 'GET', url: `/v1/device/sync?revision=${revision}&inbox=0` }).then((r) => ({ ...r, ms: Date.now() - started }));
}

describe('OK-113 AC1/AC2 the signed payload', () => {
  it('is an envelope signed by the current key, holding everything the device enforces and shows', async () => {
    await env.sys.query(`INSERT INTO rule_grants (organization_id, child_id, kind, target) VALUES ($1, $2, 'domain', 'khanacademy.org')`, [f.orgId, maya]);
    await putMaya({ daily_budget: { sat: 180 } });
    const { envelope, payload } = await fetchRules();
    expect(envelope.key_id).toBe('ci-1');
    expect(verifiesWith(envelope, CI_KEY_SET.keys[0]!.public_key)).toBe(true);
    expect(() => familyRulesPayloadV1.parse(payload)).not.toThrow();
    const now = env.clock.now();
    expect(payload).toMatchObject({
      type: 'family-rules',
      schema: 'family-rules.v1',
      device_id: dev.id,
      issued_at: now.toISOString(),
      not_after: new Date(now.getTime() + 8 * 86_400_000).toISOString(),
      server_time: now.toISOString(),
      lifecycle: { state: 'active' },
      protected_apps: [],
      signed_lists: {},
      resolver: { endpoint_id: expect.any(String) },
      child: { tier: 'detail', language: 'fr-CA', timezone: 'America/Toronto', adults: [{ name: 'Ana' }, { name: 'Marc' }] },
      bonus: { local_date: '2026-10-26', minutes: 0 },
    });
    expect(payload.revision).toBe((await ana.get('/v1/family/rules')).body.revision);
    expect(typeof payload.category_map_version).toBe('number');
    // Grants unioned into the resolved rules; Maya's Saturday override applied.
    expect(payload.rules.web.allowed_domains).toContain('khanacademy.org');
    expect(payload.rules.daily_budget.sat).toBe(180);
    // FR-77: the help lines of her jurisdiction chain (CA-QC → CA) travel with the rules.
    expect(payload.protected_domains).toEqual(expect.arrayContaining(['kidshelpphone.ca', 'telejeunes.com', 'sexandu.ca']));
    // Budget facts only until OK-129.
    expect(payload.facts).toEqual({ budget: { daily_minutes: payload.rules.daily_budget } });
  });

  it('names the adults only — no email — and carries no other child’s data', async () => {
    const { payload } = await fetchRules();
    const raw = JSON.stringify(payload);
    expect(raw).not.toMatch(/email|@family\.test/);
    expect(Object.keys(payload.child.adults[0])).toEqual(['name']);
    expect(raw).not.toContain(f.children[1]!.id);
    expect(raw).not.toContain('Leo');
  });

  it('says category for a teen', async () => {
    const teen = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Sam', birthYear: 2011, birthMonth: 3 }] });
    const d = await enrollDevice(env.deps, teen.children[0]!, CI_KEY_SET);
    expect((await fetchRules(d)).payload.child.tier).toBe('category');
  });
});

describe('OK-113 AC3/AC4 the sync long-poll', () => {
  it('holds 25 s by default', () => {
    expect(loadConfig().syncHoldMs).toBe(25_000);
  });

  it('answers at once when the device is behind', async () => {
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const r = await sync(rev - 1);
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ policy_revision: rev, inbox: false });
    expect(r.ms).toBeLessThan(HOLD_MS);
  });

  it('returns the new revision within 2 s of a rules save', async () => {
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const held = sync(rev);
    await new Promise((r) => setTimeout(r, 100));
    const saved = Date.now();
    const after = await putMaya({ allow_requests: false });
    const r = await held;
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ policy_revision: after.revision, inbox: false });
    expect(Date.now() - saved).toBeLessThan(2000);
  });

  it('with no change, answers 304 with no body when the hold ends', async () => {
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const r = await sync(rev);
    expect(r.statusCode).toBe(304);
    expect(r.body).toBe('');
    expect(r.ms).toBeGreaterThanOrEqual(HOLD_MS - 50);
  });

  it('wakes on child_inbox for this child without moving the revision', async () => {
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const held = sync(rev);
    await new Promise((r) => setTimeout(r, 100));
    await withScope(f.orgId, () => withTx(env.deps.pool, (tx) => notifyChildInbox(tx, maya)));
    const r = await held;
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ policy_revision: rev, inbox: true });
    expect(r.ms).toBeLessThan(HOLD_MS);
    expect((await ana.get('/v1/family/rules')).body.revision).toBe(rev);
  });

  it('ignores another family’s changes and another child’s inbox', async () => {
    const other = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 1 }] });
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const held = sync(rev);
    await new Promise((r) => setTimeout(r, 100));
    await withScope(f.orgId, () => withTx(env.deps.pool, (tx) => notifyChildInbox(tx, f.children[1]!.id)));
    await withScope(other.orgId, () => withTx(env.deps.pool, (tx) => notifyChildInbox(tx, other.children[0]!.id)));
    expect((await held).statusCode).toBe(304);
  });
});

describe('OK-113 AC5/AC6 refusals', () => {
  it('a revoked credential gets 401 device_revoked; no consent gets 403 consent_required', async () => {
    const d = await enrollDevice(env.deps, f.children[1]!, CI_KEY_SET);
    await env.sys.query(`UPDATE devices SET credential_status = 'revoked' WHERE id = $1`, [d.id]);
    const r = await sync(0, d);
    expect(r.statusCode).toBe(401);
    expect(JSON.parse(r.body).error.code).toBe('device_revoked');
    const noConsent = await makeFamily(env.deps, { children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const d2 = await enrollDevice(env.deps, noConsent.children[0]!, CI_KEY_SET);
    const r2 = await sync(0, d2);
    expect(r2.statusCode).toBe(403);
    expect(JSON.parse(r2.body).error.code).toBe('consent_required');
  });

  it('allows one sync at a time per credential: a second concurrent one gets 429', async () => {
    const rev = (await ana.get('/v1/family/rules')).body.revision;
    const first = sync(rev);
    await new Promise((r) => setTimeout(r, 100));
    const second = await sync(rev);
    expect(second.statusCode).toBe(429);
    expect(JSON.parse(second.body).error.code).toBe('rate_limited');
    expect((await first).statusCode).toBe(304);
    // Once it has ended, the next one is allowed.
    expect((await sync(rev - 1)).statusCode).toBe(200);
  });
});

describe('OK-113 AC7 the CI-signed fixture for the Rust verifier', () => {
  it('is a payload this server signs with the CI key set, committed for rd-agent-core', async () => {
    const { envelope, payload } = await fetchRules();
    // CR1-12: written only on request, so a deleted fixture fails here as well as in Rust.
    if (process.env.UPDATE_FIXTURES === '1') {
      const fixture = {
        note: 'Signed by the API test signer with the CI key set (apps/api/test/family-rules-sync.test.ts). Regenerate with UPDATE_FIXTURES=1.',
        now: env.clock.iso(),
        device_id: dev.id,
        key_set: CI_KEY_SET,
        envelope,
      };
      writeFileSync(FIXTURE, `${JSON.stringify(fixture, null, 2)}\n`);
    }
    expect(existsSync(FIXTURE), `${FIXTURE} is missing: regenerate with UPDATE_FIXTURES=1`).toBe(true);
    const committed = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    expect(committed.key_set).toEqual(CI_KEY_SET);
    expect(verifiesWith(committed.envelope, CI_KEY_SET.keys[0]!.public_key)).toBe(true);
    const fixturePayload = JSON.parse(Buffer.from(committed.envelope.payload_b64, 'base64').toString('utf8'));
    expect(() => familyRulesPayloadV1.parse(fixturePayload)).not.toThrow();
    // The committed fixture has the shape the server signs today (regenerate it when this fails).
    expect(Object.keys(fixturePayload).sort()).toEqual(Object.keys(payload).sort());
    expect(fixturePayload.device_id).toBe(committed.device_id);
  });

  it('a removed child’s device gets a CI-signed lifecycle-only ended, committed for rd-agent-core (CR2v-3)', async () => {
    const fam = await makeFamily(env.deps, { consent: 'verified', children: [{ name: 'Lu', birthYear: 2014, birthMonth: 5 }] });
    const d = await enrollDevice(env.deps, fam.children[0]!, CI_KEY_SET);
    const c = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
    expect((await c.req('DELETE', `/v1/family/children/${fam.children[0]!.id}`, { confirm_name: 'Lu' })).status).toBe(204);
    const { envelope, payload } = await fetchRules(d);
    expect(verifiesWith(envelope, CI_KEY_SET.keys[0]!.public_key)).toBe(true);
    expect(familyRulesLifecycleV1.parse(payload).lifecycle).toEqual({ state: 'ended', reason: 'child_removed' });
    if (process.env.UPDATE_FIXTURES === '1') {
      const fixture = {
        note: 'A lifecycle-only ended (child removed), signed by the API test signer with the CI key set (apps/api/test/family-rules-sync.test.ts). Regenerate with UPDATE_FIXTURES=1.',
        now: env.clock.iso(),
        device_id: d.id,
        key_set: CI_KEY_SET,
        envelope,
      };
      writeFileSync(ENDED_FIXTURE, `${JSON.stringify(fixture, null, 2)}\n`);
    }
    expect(existsSync(ENDED_FIXTURE), `${ENDED_FIXTURE} is missing: regenerate with UPDATE_FIXTURES=1`).toBe(true);
    const committed = JSON.parse(readFileSync(ENDED_FIXTURE, 'utf8'));
    expect(verifiesWith(committed.envelope, CI_KEY_SET.keys[0]!.public_key)).toBe(true);
    const fixturePayload = JSON.parse(Buffer.from(committed.envelope.payload_b64, 'base64').toString('utf8'));
    expect(familyRulesLifecycleV1.parse(fixturePayload).lifecycle.state).toBe('ended');
    expect(Object.keys(fixturePayload).sort()).toEqual(Object.keys(payload).sort());
  });
});

describe('CR1-6 the sync slot and the LISTEN connection', () => {
  it('a dropped request frees its slot at once: the reconnect is not 429', async () => {
    const { deviceSync } = await import('../src/modules/family/sync');
    const device = { kind: 'device' as const, deviceId: dev.id, userId: maya, organizationId: f.orgId };
    const rev = (await env.sys.query('SELECT policy_revision FROM organizations WHERE id = $1', [f.orgId])).rows[0].policy_revision;
    const ac = new AbortController();
    const started = Date.now();
    const first = withScope(f.orgId, () => deviceSync(env.deps, env.deps.pool, device, rev, ac.signal));
    setTimeout(() => ac.abort(), 50);
    expect(await first).toBeNull();
    expect(Date.now() - started).toBeLessThan(HOLD_MS - 100);
    const again = await sync(rev);
    expect(again.statusCode).toBe(304);
  });

  it('a lost LISTEN connection wakes every held sync so it re-reads the revision', async () => {
    const rev = (await env.sys.query('SELECT policy_revision FROM organizations WHERE id = $1', [f.orgId])).rows[0].policy_revision;
    const held = sync(rev);
    await new Promise((r) => setTimeout(r, 100));
    const owner = new (await import('pg')).default.Client({ connectionString: (await import('./helpers')).TEST_DB });
    await owner.connect();
    await owner.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN rules_changed%' AND pid <> pg_backend_pid()`);
    await owner.end();
    const r = await held;
    expect(r.statusCode).toBe(200);
    expect(r.ms).toBeLessThan(HOLD_MS - 100);
    expect(JSON.parse(r.body)).toEqual({ policy_revision: rev, inbox: false });
  });
});

describe('CR1-6 over a real socket', () => {
  it('a held sync is held for the whole hold (the abort fires only when the client goes away)', async () => {
    const address = await env.app.listen({ port: 0, host: '127.0.0.1' });
    const rev = (await env.sys.query('SELECT policy_revision FROM organizations WHERE id = $1', [f.orgId])).rows[0].policy_revision;
    const started = Date.now();
    const url = `/v1/device/sync?revision=${rev}&inbox=0`;
    const r = await fetch(`${address}${url}`, { headers: signedHeaders(env, dev, 'GET', url) });
    expect(r.status).toBe(304);
    expect(Date.now() - started).toBeGreaterThanOrEqual(HOLD_MS - 50);
  });
});
