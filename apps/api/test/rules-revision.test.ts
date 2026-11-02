import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { withScope } from '../src/db/tenant-scope';
import { signedRulesForDevice } from '../src/modules/family/service';
import { runTeenSwitch } from '../src/modules/family/revision';
import { CI_KEY_SET, CI_SIGNING_KEY } from './fixtures/ci-keys';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { Client, TEST_APP_DB, TEST_DB, login, testEnv, type TestEnv } from './helpers';

/**
 * CR1-2, CR1-4 / CR2-2 / counsel F1 and F2 (server side): the device orders documents by
 * (revision, issued_at), so the server re-issues the same revision with a fresh issued_at; it
 * bumps the revision on every input of the payload that a parent or time changes (child edits,
 * the protected list, a child reaching the teen tier); and it reads the payload from one snapshot.
 */

let env: TestEnv;
let f: FamilyFixture;
let other: FamilyFixture;
let ana: Client;
let dev: EnrolledDevice;
let maya: string;
let sam: string;
let owner: pg.Client;

afterAll(async () => {
  await owner.end();
  await env.close();
});
beforeAll(async () => {
  env = await testEnv({ policySigningKey: CI_SIGNING_KEY });
  // 30 Oct 2026, 10:00 in Toronto. Sam (born Nov 2013, CA) becomes a teen on 1 Nov 2026.
  env.clock.t = new Date('2026-10-30T14:00:00Z').getTime();
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Sam', birthYear: 2013, birthMonth: 11, jurisdiction: 'CA' },
    ],
  });
  other = await makeFamily(env.deps, { name: 'The Lees', parents: ['Min'], consent: 'verified', children: [{ name: 'Jun', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
  maya = f.children[0]!.id;
  sam = f.children[1]!.id;
  dev = await enrollDevice(env.deps, f.children[0]!, CI_KEY_SET);
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
});

const revision = async (org = f.orgId) => (await env.sys.query('SELECT policy_revision FROM organizations WHERE id = $1', [org])).rows[0].policy_revision as number;

async function fetchPayload(d = dev) {
  const r = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: { authorization: `Device ${d.credential}` } });
  expect(r.statusCode, r.body).toBe(200);
  return JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8'));
}

describe('CR1-4 / CR2-2 the same revision is re-issued with a fresh issued_at', () => {
  it('a quiet family fetched a day later gets the same revision, a later issued_at and a later not_after', async () => {
    const first = await fetchPayload();
    env.clock.t += 86_400_000;
    const second = await fetchPayload();
    expect(second.revision).toBe(first.revision);
    expect(Date.parse(second.issued_at)).toBeGreaterThan(Date.parse(first.issued_at));
    expect(Date.parse(second.not_after) - Date.parse(first.not_after)).toBe(86_400_000);
    // The agent accepts it (rd-agent-core: accepts_the_same_revision_with_a_later_issued_at…).
    expect(Date.parse(second.not_after) - Date.parse(second.issued_at)).toBe(8 * 86_400_000);
    env.clock.t -= 86_400_000;
  });
});

describe('counsel F1: every family input of the payload bumps the revision', () => {
  it('editing, adding and removing a child bump it', async () => {
    let before = await revision();
    expect((await ana.req('PATCH', `/v1/family/children/${maya}`, { color: 'teal' })).status).toBe(200);
    expect(await revision()).toBe(before + 1);
    before = await revision();
    const added = await ana.post('/v1/family/children', { display_name: 'Leo', birth_year: 2018, birth_month: 3, region: 'CA', color: 'sky' });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(await revision()).toBe(before + 1);
    before = await revision();
    expect((await ana.req('DELETE', `/v1/family/children/${added.body.id}`)).status).toBe(200);
    expect(await revision()).toBe(before + 1);
  });

  it('a protected-list edit bumps every family', async () => {
    const mine = await revision();
    const theirs = await revision(other.orgId);
    await owner.query(`INSERT INTO protected_resources (jurisdiction, domain, name_en, name_fr, kind, reviewed_at) VALUES ('CA', 'newline.example.ca', 'New line', 'Nouvelle ligne', 'crisis', '2026-10-30')`);
    expect(await revision()).toBe(mine + 1);
    expect(await revision(other.orgId)).toBe(theirs + 1);
    const payload = await fetchPayload();
    expect(payload.protected_domains).toContain('newline.example.ca');
    await owner.query(`DELETE FROM protected_resources WHERE domain = 'newline.example.ca'`);
    expect(await revision()).toBe(mine + 2);
  });

  it('a protected-list edit by a role that cannot see every family is refused', async () => {
    const c = new pg.Client({ connectionString: TEST_APP_DB });
    await c.connect();
    try {
      await expect(c.query(`UPDATE protected_resources SET reviewed_at = reviewed_at WHERE domain = 'kidshelpphone.ca'`)).rejects.toThrow();
    } finally {
      await c.end();
    }
  });

  it('the teen switch job bumps a family once, on the day a child reaches the category tier', async () => {
    const before = await revision();
    expect(await runTeenSwitch(env.deps)).toBe(0);
    expect(await revision()).toBe(before);
    env.clock.t = new Date('2026-11-01T14:00:00Z').getTime();
    try {
      expect(await runTeenSwitch(env.deps)).toBe(1);
      expect(await revision()).toBe(before + 1);
      expect(await runTeenSwitch(env.deps)).toBe(0);
      expect(await revision()).toBe(before + 1);
    } finally {
      env.clock.t = new Date('2026-10-30T14:00:00Z').getTime();
    }
    expect(sam).toBeDefined();
  });
});

describe('CR1-2 the payload is read from one snapshot', () => {
  it('a rules save committed while the payload is being built never pairs new rules with the old revision, or the reverse', async () => {
    const v = (await ana.get(`/v1/family/children/${maya}/rules`)).body.version;
    let fired = false;
    let saved: Promise<unknown> | null = null;
    // A pool whose transactions run a parent's save right after the payload's first rules read.
    const pool = {
      begin: async (...args: unknown[]) => {
        const c = await (env.deps.pool.begin as (...a: unknown[]) => Promise<pg.PoolClient>)(...args);
        const query = c.query.bind(c) as (text: string, values?: unknown[]) => Promise<pg.QueryResult>;
        return new Proxy(c, {
          get(t, p) {
            if (p !== 'query') return Reflect.get(t, p);
            return async (text: string, values?: unknown[]) => {
              const r = await query(text, values);
              if (!fired && typeof text === 'string' && /FROM family_rules/.test(text)) {
                fired = true;
                saved = ana.put(`/v1/family/children/${maya}/rules`, { rules: { allow_requests: false }, version: v });
                await Promise.race([saved, new Promise((res) => setTimeout(res, 1500))]);
              }
              return r;
            };
          },
        });
      },
    };
    const before = await revision();
    const env2 = { ...env.deps, pool: pool as unknown as typeof env.deps.pool };
    const signed = await withScope(f.orgId, () => signedRulesForDevice(env2, { kind: 'device', deviceId: dev.id, userId: maya, organizationId: f.orgId }));
    await saved;
    expect(fired).toBe(true);
    const payload = JSON.parse(Buffer.from(signed.payload_b64, 'base64').toString('utf8'));
    expect(await revision()).toBe(before + 1);
    // One snapshot: the old rules with the old revision (or the new with the new), never mixed.
    expect([payload.revision, payload.rules.allow_requests]).toEqual([before, true]);
  });
});

describe('counsel F6 versioning: the payload names its minor and what the server accepts', () => {
  it('carries minor 0 and accepts {usage.v1: USAGE_V1_MINOR, heartbeat.v1: HEARTBEAT_V1_MINOR}', async () => {
    const { USAGE_V1_MINOR, HEARTBEAT_V1_MINOR, FAMILY_RULES_V1_MINOR } = await import('@openkin/contracts');
    const p = await fetchPayload();
    expect(p.schema).toBe('family-rules.v1');
    expect(p.minor).toBe(FAMILY_RULES_V1_MINOR);
    expect(p.accepts).toEqual({ 'usage.v1': USAGE_V1_MINOR, 'heartbeat.v1': HEARTBEAT_V1_MINOR });
  });
});
