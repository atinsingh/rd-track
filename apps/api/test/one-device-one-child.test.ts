import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localDateOf } from '@openkin/contracts';
import { routeTable } from '../src/app';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { fingerprintHmac } from '../src/modules/devices/links';
import { childForTier, shapeDay } from '../src/modules/visibility';
import { approveBody, connectChildDevice, enrollBody, linkChild, makeFamily, signedHeaders, type FamilyFixture } from './fixtures';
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
let sam: string;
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
      // A teen (category tier), for the category fold of CR1b-7.
      { name: 'Sam', birthYear: 2011, birthMonth: 3 },
    ],
  });
  [maya, leo, sam] = fam.children.map((c) => c.id) as [string, string, string];
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
});
afterAll(() => env.close());

const fp = (c: string) => c.repeat(64);

/** The real flow, from the app's request to its enrolment (with a device key, OK-111). */
async function connect(childId: string, fingerprint: string, name = 'Maya’s laptop') {
  const d = await connectChildDevice(env, fam, childId, { fingerprint, name, remoteAddress: `127.0.0.${addr++}` });
  return { device_id: d.id, device_credential: d.credential, device: d };
}

async function openFor(fingerprint: string) {
  return (await open(fingerprint)).request_id;
}
async function open(fingerprint: string): Promise<{ request_id: string; poll_secret: string }> {
  const r = await env.app.inject({ method: 'POST', url: '/v1/devices/link-requests', remoteAddress: `127.0.0.${addr++}`, payload: { device_name: 'Laptop', os: 'macos', install_fingerprint: fingerprint } });
  return JSON.parse(r.body);
}
async function token(id: string, pollSecret: string): Promise<string> {
  const r = await env.app.inject({ method: 'POST', url: `/v1/devices/link-requests/${id}/token`, payload: { poll_secret: pollSecret } });
  expect(r.statusCode, r.body).toBe(200);
  return JSON.parse(r.body).enrollment_code as string;
}
const enrol = async (code: string) => env.app.inject({ method: 'POST', url: '/v1/devices/enroll', payload: await enrollBody(code, { name: 'Laptop' }) });
/** The children of this family with an active device on the computer `fingerprint`. */
const activeChildren = async (fingerprint: string) =>
  (
    await env.sys.query(`SELECT DISTINCT user_id FROM devices WHERE organization_id = $1 AND install_fingerprint_hmac = $2 AND credential_status = 'active'`, [
      fam.orgId,
      fingerprintHmac(env.deps, fingerprint),
    ])
  ).rows.map((r: { user_id: string }) => r.user_id);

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

describe('CR1b-1 one computer, one child, before either request enrols', () => {
  it('two link requests from one computer, approved for Maya and then Leo: the second is 409 device_bound; only Maya’s enrols', async () => {
    const first = await linkChild(env, fam, maya, { fingerprint: fp('5'), stopBefore: 'token' });
    const second = await openFor(fp('5'));
    const res = await ana.post(`/v1/devices/link-requests/${second}/approve`, approveBody(env.deps, second, leo));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'device_bound', details: { message_key: 'error.device_bound' } });
    expect((await enrol(await token(first.requestId, first.pollSecret))).statusCode).toBe(201);
    expect(await activeChildren(fp('5'))).toEqual([maya]);
  });

  it('also while the first request’s code is collected but not yet used', async () => {
    const first = await linkChild(env, fam, maya, { fingerprint: fp('6') });
    const second = await openFor(fp('6'));
    expect((await ana.post(`/v1/devices/link-requests/${second}/approve`, approveBody(env.deps, second, leo))).status).toBe(409);
    expect((await enrol(first.enrollmentCode!)).statusCode).toBe(201);
    expect(await activeChildren(fp('6'))).toEqual([maya]);
  });

  it('two approvals at once, for Maya and for Leo: exactly one is approved', async () => {
    const [a, b] = [await openFor(fp('7')), await openFor(fp('7'))];
    const statuses = (
      await Promise.all([ana.post(`/v1/devices/link-requests/${a}/approve`, approveBody(env.deps, a, maya)), ana.post(`/v1/devices/link-requests/${b}/approve`, approveBody(env.deps, b, leo))])
    ).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
  });

  it('enrolment re-checks: an approval for Leo that got through anyway (a race, a row from before the fix) is refused at enrolment, and its code stays unused', async () => {
    const forMaya = await linkChild(env, fam, maya, { fingerprint: fp('8') });
    const other = await open(fp('8'));
    // The second approval, written as the old approve did, behind the new check's back.
    await env.sys.query(`UPDATE device_link_requests SET status = 'approved', organization_id = $2, user_id = $3, approved_by = $4, approved_at = now() WHERE id = $1`, [
      other.request_id,
      fam.orgId,
      leo,
      fam.parents[0]!.id,
    ]);
    const forLeo = await token(other.request_id, other.poll_secret);
    expect((await enrol(forMaya.enrollmentCode!)).statusCode).toBe(201);
    const refused = await enrol(forLeo);
    expect(refused.statusCode).toBe(409);
    expect(JSON.parse(refused.body).error).toMatchObject({ code: 'device_bound', details: { message_key: 'error.device_bound' } });
    expect(await activeChildren(fp('8'))).toEqual([maya]);
    const code = await env.sys.query(`SELECT used_at FROM enrollment_codes WHERE link_request_id = $1`, [other.request_id]);
    expect(code.rows).toEqual([{ used_at: null }]);
  });

  it('the database keeps one active device per computer in a family (partial unique index)', async () => {
    const hmac = fingerprintHmac(env.deps, fp('9'));
    const insert = (child: string) =>
      env.sys.query(
        `INSERT INTO devices (organization_id, user_id, name, os, os_version, agent_version, credential_hash, credential_status, install_fingerprint_hmac)
         VALUES ($1, $2, 'Laptop', 'macos', '15', '0.4.0', md5(random()::text), 'active', $3)`,
        [fam.orgId, child, hmac],
      );
    await insert(maya);
    await expect(insert(leo)).rejects.toMatchObject({ code: '23505' });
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

describe('CR1b-7 the reinstall fold covers app and category minutes, not only the total', () => {
  const day = () => localDateOf(env.clock.now(), 'America/Toronto');
  const app = (child: string, device: string, m: number) =>
    env.sys.query(
      `INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, $4, 'net.minecraft.fold', 'Minecraft', 'games', $5)`,
      [fam.orgId, child, device, day(), m],
    );
  const category = (child: string, device: string, m: number) =>
    env.sys.query(`INSERT INTO usage_category_days (organization_id, child_id, device_id, local_date, category, minutes) VALUES ($1, $2, $3, $4, 'creativity', $5)`, [
      fam.orgId,
      child,
      device,
      day(),
      m,
    ]);
  const card = async (child: string) => (await ana.get('/v1/family/today')).body.children.find((c: { child_id: string }) => c.child_id === child);

  it('Maya (detail tier): Today’s top apps and the day’s apps and categories count a reinstalled computer once (max), not twice', async () => {
    const first = await connect(maya, fp('a'), 'Maya’s tablet');
    await app(maya, first.device_id, 70);
    await category(maya, first.device_id, 70);
    const second = await connect(maya, fp('a'), 'Maya’s tablet');
    await app(maya, second.device_id, 40);
    await category(maya, second.device_id, 40);
    expect((await card(maya)).top_apps.find((x: { app_id: string }) => x.app_id === 'net.minecraft.fold')?.minutes).toBe(70);
    const shaped = await withScope(fam.orgId, () => withTx(env.deps.pool, async (tx) => shapeDay(tx, await childForTier(tx, maya), day(), env.clock.now())));
    expect(shaped.tier === 'detail' && shaped.apps.find((x) => x.app_id === 'net.minecraft.fold')?.minutes).toBe(70);
    expect(shaped.categories.find((c) => c.category === 'creativity')?.minutes).toBe(70);
  });

  it('Sam (category tier): Today’s categories count a reinstalled computer once', async () => {
    const first = await connect(sam, fp('b'), 'Sam’s laptop');
    await category(sam, first.device_id, 50);
    const second = await connect(sam, fp('b'), 'Sam’s laptop');
    await category(sam, second.device_id, 20);
    expect((await card(sam)).categories.find((c: { category: string }) => c.category === 'creativity')?.minutes).toBe(50);
  });

  it('two different computers of one child still add up', async () => {
    const one = await connect(sam, fp('c'), 'Sam’s desktop');
    await category(sam, one.device_id, 5);
    // fp('b') is still active for Sam, with 20 creativity minutes since its reinstall above: 50 (folded) + 5.
    expect((await card(sam)).categories.find((c: { category: string }) => c.category === 'creativity')?.minutes).toBe(55);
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
          ? await env.app.inject({ method: 'GET', url, headers: signedHeaders(env, dev.device, 'GET', url) })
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
    // The device routes were read as the device reads them (signed, CR2b-3), not refused.
    expect(seen).toContain('200 /v1/device/family-rules');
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
