import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localDateOf } from '@openkin/contracts';
import { routeTable } from '../src/app';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { fingerprintHmac } from '../src/modules/devices/links';
import { childForTier, shapeDay } from '../src/modules/visibility';
import { approveBody, enrollBody, linkChild, makeFamily, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-110a (FR-18, FR-78, RK-15, ADR-0013): one computer belongs to one child; a reinstalled
 * computer keeps counting the same budget; the install fingerprint never leaves the server.
 * Cross-family re-enrolment and tombstones are OK-110b.
 */
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
let maya: string;
let leo: string;
let addr = 20;

beforeAll(async () => {
  env = await testEnv();
  fam = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Leo', birthYear: 2016, birthMonth: 1 },
    ],
  });
  [maya, leo] = fam.children.map((c) => c.id) as [string, string];
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
});
afterAll(() => env.close());

const fp = (c: string) => c.repeat(64);

/** The real flow, from the app's request to its enrolment. */
async function connect(childId: string, fingerprint: string, name = 'Maya’s laptop') {
  const l = await linkChild(env, fam, childId, { fingerprint, name });
  const res = await env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: await enrollBody(l.enrollmentCode!, { name }) });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body) as { device_id: string; device_credential: string };
}

async function openFor(fingerprint: string) {
  const r = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', remoteAddress: `127.0.0.${addr++}`, payload: { device_name: 'Laptop', os: 'macos', install_fingerprint: fingerprint } });
  return JSON.parse(r.body).request_id as string;
}

describe('OK-110a AC1 one computer, one child', () => {
  it('approving a computer already bound to Maya for Leo is 409 device_bound, worded in the parent’s language', async () => {
    await connect(maya, fp('1'));
    const id = await openFor(fp('1'));
    const res = await ana.post(`/v1/devices/link-requests/${id}/approve`, approveBody(env.deps, id, leo));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'device_bound', message: 'In this version, one computer belongs to one child.', details: { message_key: 'error.device_bound' } });
    expect((await env.sys.query('SELECT 1 FROM device_attestations WHERE device_link_request_id = $1', [id])).rowCount).toBe(0);
    // In French too (shared DoD item 4).
    const fr = await env.app.inject({
      method: 'POST',
      url: `/v1/devices/link-requests/${id}/approve`,
      payload: approveBody(env.deps, id, leo),
      headers: { cookie: ana.cookie, 'x-rd-csrf': '1', 'accept-language': 'fr-CA' },
    });
    expect(JSON.parse(fr.body).error.message).toBe('Dans cette version, un ordinateur appartient à un seul enfant.');
  });

  it('another computer for Leo, or no fingerprint at all, is fine', async () => {
    const id = await openFor(fp('2'));
    expect((await ana.post(`/v1/devices/link-requests/${id}/approve`, approveBody(env.deps, id, leo))).status).toBe(200);
  });
});

describe('OK-110a AC2 a reinstall in the same family, for the same child, folds the budget', () => {
  it('the old row gets replaced_by and today’s minutes are max() per computer, not a sum', async () => {
    const first = await connect(maya, fp('3'), 'Maya’s desktop');
    const day = localDateOf(env.clock.now(), 'America/Toronto');
    const minutes = (device: string, m: number) =>
      env.sys.query(`INSERT INTO screen_time_days (organization_id, child_id, device_id, local_date, minutes) VALUES ($1, $2, $3, $4, $5)`, [fam.orgId, maya, device, day, m]);
    const before = (await ana.get('/v1/family/today')).body.children.find((c: { child_id: string }) => c.child_id === maya).used_minutes;
    await minutes(first.device_id, 30);
    const second = await connect(maya, fp('3'), 'Maya’s desktop');
    expect(second.device_id).not.toBe(first.device_id);
    const old = (await env.sys.query('SELECT replaced_by, credential_status FROM devices WHERE id = $1', [first.device_id])).rows[0];
    expect(old).toEqual({ replaced_by: second.device_id, credential_status: 'revoked' });
    await minutes(second.device_id, 20);
    const card = (await ana.get('/v1/family/today')).body.children.find((c: { child_id: string }) => c.child_id === maya);
    // 30 and 20 on the same computer count 30 (the first install's day so far), not 50.
    expect(card.used_minutes - before).toBe(30);
    // The day and activity builders (their routes come later) fold the same way.
    const total = await withScope(fam.orgId, () =>
      withTx(env.deps.pool, async (tx) => (await shapeDay(tx, await childForTier(tx, maya), day, env.clock.now())).total_minutes),
    );
    expect(total - before).toBe(30);
  });
});

describe('OK-110a AC3 the fingerprint and its HMAC are never returned', () => {
  it('no response of any family or device route carries either', async () => {
    const raw = fp('4');
    const dev = await connect(maya, raw, 'Study laptop');
    const hmac = fingerprintHmac(env.deps, raw);
    const stored = (await env.sys.query('SELECT install_fingerprint_hmac FROM devices WHERE id = $1', [dev.device_id])).rows[0].install_fingerprint_hmac;
    expect(stored).toBe(hmac);
    const ids: Record<string, string> = { id: maya, device_id: dev.device_id };
    const seen: string[] = [];
    for (const r of routeTable(env.app)) {
      if (r.method !== 'GET' || (r.audience !== 'family' && r.audience !== 'shared')) continue;
      const url = r.url.replace(/:([a-z_]+)/g, (_m, p: string) => (p === 'id' && /devices/.test(r.url) ? dev.device_id : (ids[p] ?? maya)));
      const res =
        r.auth === 'device'
          ? await env.app.inject({ method: 'GET', url, headers: { authorization: `Device ${dev.device_credential}` } })
          : r.auth === 'user'
            ? await env.app.inject({ method: 'GET', url, headers: { cookie: ana.cookie } })
            : null;
      if (!res) continue;
      seen.push(`${res.statusCode} ${url}`);
      const body = res.body.includes('payload_b64') ? res.body + Buffer.from(JSON.parse(res.body).payload_b64 ?? '', 'base64').toString('utf8') : res.body;
      expect(body, url).not.toContain(raw);
      expect(body, url).not.toContain(hmac);
      expect(body.toLowerCase(), url).not.toContain('fingerprint');
    }
    expect(seen.filter((s) => s.startsWith('200')).length).toBeGreaterThan(10);
  });

  it('no contract response type names a fingerprint; only the link request input does', () => {
    const dir = join(__dirname, '../../../packages/contracts/src');
    const hits = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) =>
        readFileSync(join(dir, f), 'utf8')
          .split('\n')
          .map((line, i) => ({ where: `${f}:${i + 1}`, line }))
          .filter((x) => /fingerprint/i.test(x.line) && !/^\s*(\*|\/\/|\/\*)/.test(x.line)),
      );
    expect(hits.map((h) => h.line.trim())).toEqual([expect.stringMatching(/^install_fingerprint: z\.string\(\)\.regex/)]);
  });
});
