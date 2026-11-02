import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import { requestDTO, requestList } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { metrics } from '../src/lib/metrics';
import { runRequestExpiry } from '../src/modules/requests';
import { connectChildDevice, enrollDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-160: the device's read of its own requests, `GET /v1/device/requests` (FR-34, FR-36,
 * FR-45, NFR-11; architecture §5.3). Today's requests of the device's child — open, or answered
 * or expired during the child's local today — newest first, built by the parents' builder
 * (`visibility.shapeRequest`), with an ETag for the tray's poll after a sync wake. Also the
 * `answer_to_device_seconds` metric of OK-123 AC7.
 */
const FIXTURE = resolve(__dirname, '../../../agent/crates/rd-agent-core/tests/fixtures/device-request-list.v1.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { valid: { name: string; body: unknown }[] };

// 26 Oct 2026, 13:00Z = 09:00 in Toronto (EDT).
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let maya: EnrolledDevice;
let sam: EnrolledDevice;
let bo: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, {
    name: 'The Alpha family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Sam', birthYear: 2013, birthMonth: 1 },
    ],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2013, birthMonth: 2 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  sam = await connectChildDevice(env, a, a.children[1]!.id, { name: 'Sam laptop' });
  bo = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM time_requests`);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
});

const MAYA = () => a.children[0]!.id;
const moreTime = (minutes = 15, note?: string) => ({ schema: 'device-request.v1', kind: 'more_time', minutes, ...(note === undefined ? {} : { note }) });
const unblock = (target: string, note?: string) => ({ schema: 'device-request.v1', kind: 'unblock_site', target, ...(note === undefined ? {} : { note }) });

async function ask(d: EnrolledDevice, body: unknown): Promise<string> {
  const res = await env.app.inject({
    method: 'POST',
    url: '/v1/device/requests',
    payload: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...signedHeaders(env, d, 'POST', '/v1/device/requests', body) },
  });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body).id;
}
const answer = (id: string, body: unknown) => ana.post(`/v1/family/requests/${id}/answer`, body);

async function read(d: EnrolledDevice, url = '/v1/device/requests', headers: Record<string, string> = {}, app = env.app) {
  const res = await app.inject({ method: 'GET', url, headers: { ...signedHeaders(env, d, 'GET', url), ...headers } });
  return { status: res.statusCode, etag: res.headers.etag as string | undefined, raw: res.body, body: res.body ? JSON.parse(res.body) : null };
}
const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((i) => i.id);

describe('OK-160 AC1 today’s requests of the device’s child, newest first', () => {
  it('lists open requests and those answered or expired during the child’s local today; not yesterday’s, not another child’s', async () => {
    // Yesterday (25 Oct, 15:00 in Toronto): asked and answered yesterday.
    env.clock.t = Date.parse('2026-10-25T19:00:00Z');
    const yesterday = await ask(maya, moreTime(15));
    expect((await answer(yesterday, { decision: 'not_now' })).status).toBe(200);
    // Yesterday 23:50: it expires today at 00:20.
    env.clock.t = Date.parse('2026-10-26T03:50:00Z');
    const expiredToday = await ask(maya, unblock('scratch.mit.edu'));
    // Today 00:30 and later.
    env.clock.t = Date.parse('2026-10-26T04:30:00Z');
    await runRequestExpiry(env.deps);
    const answeredToday = await ask(maya, moreTime(30, 'Finishing my build'));
    env.clock.t = Date.parse('2026-10-26T12:00:00Z');
    expect((await answer(answeredToday, { decision: 'approve', minutes: 15, note: 'Then dinner!' })).status).toBe(200);
    env.clock.t = START;
    const open = await ask(maya, moreTime(60));
    await ask(sam, moreTime(15));

    const r = await read(maya);
    expect(r.status, r.raw).toBe(200);
    const list = requestList.parse(r.body);
    expect(ids(r)).toEqual([open, answeredToday, expiredToday]);
    expect(list.items[0]).toMatchObject({ id: open, kind: 'more_time', minutes: 60, status: 'open' });
    expect(list.items[1]).toEqual({
      id: answeredToday,
      child_id: MAYA(),
      kind: 'more_time',
      minutes: 30,
      note: 'Finishing my build',
      status: 'approved',
      created_at: '2026-10-26T04:30:00.000Z',
      expires_at: '2026-10-27T04:00:00.000Z',
      answer: { decision: 'approve', minutes: 15 },
      note_from_parent: 'Then dinner!',
      answered_by_name: 'Ana',
      answered_at: '2026-10-26T12:00:00.000Z',
    });
    expect(list.items[2]).toMatchObject({ id: expiredToday, kind: 'unblock_site', target: 'scratch.mit.edu', status: 'expired' });
    expect(list.items[2]).not.toHaveProperty('answer');
  });

  it('an answer given just after midnight to a request from yesterday is today’s', async () => {
    env.clock.t = Date.parse('2026-10-26T03:50:00Z'); // 23:50 on the 25th
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-26T04:05:00Z'); // 00:05 on the 26th
    expect((await answer(id, { decision: 'approve', minutes: 15 })).status).toBe(200);
    expect(ids(await read(maya))).toEqual([id]);
    env.clock.t = Date.parse('2026-10-27T04:05:00Z'); // the next day: gone
    expect(ids(await read(maya))).toEqual([]);
  });

  it('shows an open request past its expiry as expired, before the job runs', async () => {
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T04:00:00Z'); // local midnight: it expired at the start of the 27th
    expect((await read(maya)).body.items).toMatchObject([{ id, status: 'expired' }]);
  });

  it('is built by the parents’ builder: each item deep-equals the parents’ list item (FR-45)', async () => {
    const first = await ask(maya, moreTime(15, 'Finishing my build'));
    expect((await answer(first, { decision: 'approve', minutes: 30, note: 'Then dinner!' })).status).toBe(200);
    env.clock.advance(60_000);
    await ask(maya, unblock('scratch.mit.edu', 'For my project'));
    const device = (await read(maya)).body.items;
    const parent = (await ana.get(`/v1/family/requests?child=${MAYA()}`)).body.items;
    expect(device).toHaveLength(2);
    expect(device).toEqual(parent);
  });

  it('a teen’s device reads its note and target as asked (PRD §5.9)', async () => {
    const id = await ask(sam, unblock('reddit.com', 'For school'));
    expect((await read(sam)).body.items).toEqual([expect.objectContaining({ id, target: 'reddit.com', note: 'For school', status: 'open' })]);
  });

  it('every valid body of the shared fixture is a RequestList, and a response matches it field for field', async () => {
    for (const v of fixture.valid) expect(requestList.safeParse(v.body).success, v.name).toBe(true);
    const id = await ask(maya, moreTime(15, 'Finishing my build'));
    expect((await answer(id, { decision: 'approve', minutes: 15, note: 'Then dinner!' })).status).toBe(200);
    const item = (await read(maya)).body.items[0];
    // The same keys as the answered example the fixtures show (request-answer.v1.json `response`).
    const answered = JSON.parse(readFileSync(resolve(FIXTURE, '../request-answer.v1.json'), 'utf8')).response;
    expect(Object.keys(item).sort()).toEqual(Object.keys(answered).sort());
  });
});

describe('OK-160 AC2 another child’s request is not addressable', () => {
  it('GET /v1/device/requests/:id reads the device’s own child’s request, and 404s for any other', async () => {
    const mine = await ask(maya, moreTime(15));
    const samsId = await ask(sam, moreTime(15));
    const bosId = await ask(bo, moreTime(15));
    const own = await read(maya, `/v1/device/requests/${mine}`);
    expect(own.status).toBe(200);
    expect(requestDTO.parse(own.body)).toEqual((await read(maya)).body.items[0]);
    for (const other of [samsId, bosId, '6f1c2c1e-0000-4000-8000-0000000000ff', 'not-a-uuid']) {
      const r = await read(maya, `/v1/device/requests/${other}`);
      expect(r.status, other).toBe(404);
      expect(r.body.error.code).toBe('not_found');
    }
    expect(ids(await read(maya))).toEqual([mine]);
  });
});

describe('OK-160 AC3 refusals', () => {
  it('no consent is 403 consent_required; a revoked credential is 401 device_revoked', async () => {
    const noConsent = await makeFamily(env.deps, { children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const kim = await enrollDevice(env.deps, noConsent.children[0]!);
    const r = await env.app.inject({ method: 'GET', url: '/v1/device/requests', headers: { authorization: `Device ${kim.credential}` } });
    expect(r.statusCode).toBe(403);
    expect(JSON.parse(r.body).error.code).toBe('consent_required');
    const gone = await connectChildDevice(env, a, MAYA(), { name: 'Old laptop' });
    await env.sys.query(`UPDATE devices SET credential_status = 'revoked', revoked_at = $2 WHERE id = $1`, [gone.id, env.clock.iso()]);
    const revoked = await read(gone);
    expect(revoked.status).toBe(401);
    expect(revoked.body.error.code).toBe('device_revoked');
  });
});

describe('OK-160 AC4 the ETag', () => {
  it('If-None-Match with the last ETag is 304 while nothing changed, and 200 with a new ETag after an answer', async () => {
    const id = await ask(maya, moreTime(15));
    const first = await read(maya);
    expect(first.status).toBe(200);
    expect(first.etag).toMatch(/^"[A-Za-z0-9_-]{16,}"$/);
    const again = await read(maya, '/v1/device/requests', { 'if-none-match': first.etag! });
    expect(again.status).toBe(304);
    expect(again.raw).toBe('');
    expect(again.etag).toBe(first.etag);
    expect((await read(maya, '/v1/device/requests', { 'if-none-match': '"something-else"' })).status).toBe(200);
    expect((await answer(id, { decision: 'not_now' })).status).toBe(200);
    const changed = await read(maya, '/v1/device/requests', { 'if-none-match': first.etag! });
    expect(changed.status).toBe(200);
    expect(changed.etag).not.toBe(first.etag);
    expect(changed.body.items[0].status).toBe('not_now');
  });

  it('an empty list has an ETag too', async () => {
    const r = await read(maya);
    expect(r.body).toEqual({ items: [] });
    expect((await read(maya, '/v1/device/requests', { 'if-none-match': r.etag! })).status).toBe(304);
  });
});

describe('OK-123 AC7 answer_to_device_seconds', () => {
  it('is observed when the device first reads the answer, once', async () => {
    const id = await ask(maya, moreTime(15));
    expect((await answer(id, { decision: 'approve', minutes: 15 })).status).toBe(200);
    const h = () => metrics.histogram('answer_to_device_seconds');
    const c0 = h().count;
    env.clock.advance(7_000);
    expect((await read(maya)).status).toBe(200);
    expect(h().count).toBe(c0 + 1);
    expect(h().last).toBe(7);
    env.clock.advance(5_000);
    await read(maya);
    await read(maya, `/v1/device/requests/${id}`);
    expect(h().count).toBe(c0 + 1);
  });

  it('is not observed for an open request', async () => {
    await ask(maya, moreTime(15));
    const c0 = metrics.histogram('answer_to_device_seconds').count;
    await read(maya);
    expect(metrics.histogram('answer_to_device_seconds').count).toBe(c0);
  });
});

describe('OK-160 two-family isolation', () => {
  it('Bo’s device reads only Bo’s requests; Alpha’s reads change nothing in Beta', async () => {
    const boId = await ask(bo, moreTime(15));
    await ask(maya, moreTime(15));
    expect(ids(await read(bo))).toEqual([boId]);
    const before = (await env.sys.query(`SELECT * FROM time_requests WHERE organization_id = $1`, [b.orgId])).rows;
    await read(maya);
    expect((await env.sys.query(`SELECT * FROM time_requests WHERE organization_id = $1`, [b.orgId])).rows).toEqual(before);
  });
});

describe('OK-160 no child data in logs', () => {
  it('never logs the notes or the target', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const prev = process.env.LOG_LEVEL;
    process.env.LOG_LEVEL = 'trace';
    const app = await buildApp(env.deps, { logger: true, logStream: sink });
    if (prev === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = prev;
    try {
      const id = await ask(maya, unblock('zebra-quokka.example', 'My unicorn note'));
      expect((await answer(id, { decision: 'not_now', note: 'Penguin reply' })).status).toBe(200);
      expect((await read(maya, '/v1/device/requests', {}, app)).status).toBe(200);
      expect((await read(maya, `/v1/device/requests/${id}`, {}, app)).status).toBe(200);
      const log = lines.join('');
      expect(log).toContain('/v1/device/requests');
      expect(log).not.toMatch(/unicorn|zebra-quokka|Penguin/);
    } finally {
      await app.close();
    }
  });
});
