import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import pg from 'pg';
import { deviceRequestCreated } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { metrics } from '../src/lib/metrics';
import { connectChildDevice, enrollDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, TEST_DB, type Client, type TestEnv } from './helpers';

/**
 * OK-122: `POST /v1/device/requests` (`device-request.v1`): ask for more time and ask to
 * unblock a site from the child's device (FR-34, FR-35, FR-28, FR-39, FR-77, FR-79; architecture
 * §5.3, §6.4). Bodies come from the shared fixture rd-agent-core reads.
 */
const FIXTURE = resolve(__dirname, '../../../agent/crates/rd-agent-core/tests/fixtures/device-request.v1.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  valid: { name: string; body: Record<string, unknown> }[];
  invalid: { name: string; code: string; path: string; body: Record<string, unknown> }[];
  protected: { name: string; body: Record<string, unknown> }[];
};
const moreTime = (minutes = 15, note?: string) => ({ schema: 'device-request.v1', kind: 'more_time', minutes, ...(note === undefined ? {} : { note }) });
const unblock = (target: string, note?: string) => ({ schema: 'device-request.v1', kind: 'unblock_site', target, ...(note === undefined ? {} : { note }) });

// 26 Oct 2026, 13:00Z = 09:00 in Toronto (EDT). Sam (born Jan 2013, CA) is a teen.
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
// Each test starts with no open request and a fresh day for every child.
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM time_requests`);
});

async function ask(d: EnrolledDevice, body: unknown, app = env.app) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/device/requests',
    payload: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...signedHeaders(env, d, 'POST', '/v1/device/requests', body) },
  });
  return { status: res.statusCode, raw: res.body, body: res.body ? JSON.parse(res.body) : null };
}
const rows = async (childId?: string) =>
  (
    await env.sys.query(
      `SELECT id, organization_id, child_id, device_id, kind, minutes, target, note, status, local_date::text AS local_date, created_at, expires_at
       FROM time_requests WHERE ($1::uuid IS NULL OR child_id = $1) ORDER BY created_at, id`,
      [childId ?? null],
    )
  ).rows;
const iso = (v: string | Date) => new Date(v).toISOString();

describe('OK-122 AC1 ask for more time', () => {
  it('answers 201; expires at the child’s local midnight; both parents get an in-app notification and an email job, in the same transaction', async () => {
    const jobs0 = (await env.sys.query(`SELECT count(*)::int AS n FROM jobs WHERE kind = 'notification.email' AND organization_id = $1`, [a.orgId])).rows[0].n;
    const res = await ask(maya, moreTime(15, 'Finishing my build'));
    expect(res.status, res.raw).toBe(201);
    const body = deviceRequestCreated.parse(res.body);
    expect(body).toMatchObject({ kind: 'more_time', status: 'open', minutes: 15, created_at: env.clock.iso(), expires_at: '2026-10-27T04:00:00.000Z' });
    expect(res.body).not.toHaveProperty('target');
    const [r] = await rows(a.children[0]!.id);
    expect(r).toMatchObject({ id: body.id, organization_id: a.orgId, device_id: maya.id, kind: 'more_time', minutes: 15, note: 'Finishing my build', status: 'open', local_date: '2026-10-26', target: null });
    expect(iso(r.expires_at)).toBe('2026-10-27T04:00:00.000Z');
    // Reference only: the template and the request id, never the note, the child or the minutes.
    const notes = await env.sys.query(
      `SELECT user_id, title, body, email_template, ref_type, ref_id, category FROM notifications WHERE organization_id = $1 AND ref_id = $2 ORDER BY user_id`,
      [a.orgId, body.id],
    );
    expect(notes.rows.map((n) => n.user_id).sort()).toEqual(a.parents.map((p) => p.id).sort());
    for (const n of notes.rows) {
      expect(n).toMatchObject({ title: 'notify.family.new_request.title', body: 'notify.family.new_request.body', email_template: 'new_request', ref_type: 'time_request', category: 'approvals' });
      expect(JSON.stringify(n)).not.toMatch(/Finishing|Maya|minutes/);
    }
    const jobs1 = (await env.sys.query(`SELECT count(*)::int AS n FROM jobs WHERE kind = 'notification.email' AND organization_id = $1`, [a.orgId])).rows[0].n;
    expect(jobs1 - jobs0).toBe(2);
  });

  it('expires 30 minutes after it was sent when that is later than local midnight', async () => {
    env.clock.t = Date.parse('2026-10-27T03:50:00Z'); // 23:50 in Toronto
    const res = await ask(maya, moreTime(30));
    expect(res.status, res.raw).toBe(201);
    expect(res.body.expires_at).toBe('2026-10-27T04:20:00.000Z');
    expect((await rows(a.children[0]!.id))[0]!.local_date).toBe('2026-10-26');
  });

  it('accepts every valid body of the shared fixture', async () => {
    for (const v of fixture.valid) {
      await env.sys.query(`UPDATE time_requests SET status = 'expired'`);
      const res = await ask(maya, v.body);
      expect(res.status, `${v.name}: ${res.raw}`).toBe(201);
    }
  });
});

describe('OK-122 AC2 one open request per child, ten a day', () => {
  it('a second request while one is open is 409 request_open, whatever its kind', async () => {
    expect((await ask(maya, moreTime(15))).status).toBe(201);
    const second = await ask(maya, moreTime(30));
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('request_open');
    expect((await ask(maya, unblock('scratch.mit.edu'))).status).toBe(409);
    expect(await rows(a.children[0]!.id)).toHaveLength(1);
    // Another child of the family has their own.
    expect((await ask(sam, moreTime(15))).status).toBe(201);
  });

  it('an expired one no longer counts as open, even before the expiry job runs', async () => {
    expect((await ask(maya, moreTime(15))).status).toBe(201);
    env.clock.advance(15 * 3_600_000); // past local midnight
    expect((await ask(maya, moreTime(15))).status).toBe(201);
  });

  it('the 11th request of the child’s local day is 429 rate_limited; the next local day starts again', async () => {
    for (let i = 0; i < 10; i++) {
      const r = await ask(maya, moreTime(15));
      expect(r.status, `#${i + 1} ${r.raw}`).toBe(201);
      await env.sys.query(`UPDATE time_requests SET status = 'not_now', answered_at = created_at WHERE status = 'open'`);
      env.clock.advance(60_000);
    }
    const eleventh = await ask(maya, moreTime(15));
    expect(eleventh.status).toBe(429);
    expect(eleventh.body.error.code).toBe('rate_limited');
    expect(await rows(a.children[0]!.id)).toHaveLength(10);
    env.clock.t = Date.parse('2026-10-27T04:30:00Z'); // 00:30 the next day in Toronto
    expect((await ask(maya, moreTime(15))).status).toBe(201);
  });
});

describe('OK-122 AC3/AC5 validation', () => {
  it('answers 400 for every invalid body of the shared fixture, with its code and path, and stores nothing', async () => {
    for (const v of fixture.invalid) {
      const res = await ask(maya, v.body);
      expect(res.status, `${v.name}: ${res.raw}`).toBe(400);
      expect(res.body.error.code, v.name).toBe(v.code);
      expect(res.body.error.details.map((x: { path: string }) => x.path), v.name).toContain(v.path);
      // Paths only, never what the child typed.
      for (const value of ['projects/123', 'q=games', 'aaaaaaaaaa', 'break']) {
        if (JSON.stringify(v.body).includes(value)) expect(res.raw, v.name).not.toContain(value);
      }
    }
    expect(await rows()).toHaveLength(0);
  });

  it('stores the target in its canonical form', async () => {
    const res = await ask(maya, unblock('Scratch.MIT.edu.', 'For school'));
    expect(res.status, res.raw).toBe(201);
    expect(res.body).toMatchObject({ kind: 'unblock_site', target: 'scratch.mit.edu', status: 'open' });
    expect(res.body).not.toHaveProperty('minutes');
    expect((await rows())[0]).toMatchObject({ kind: 'unblock_site', target: 'scratch.mit.edu', minutes: null, note: 'For school' });
  });

  it('a protected target is 422 protected_resource and stores nothing (FR-77, S1-14)', async () => {
    const before = (await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE organization_id = $1`, [a.orgId])).rows[0].n;
    for (const v of fixture.protected) {
      const res = await ask(maya, v.body);
      expect(res.status, v.name).toBe(422);
      expect(res.body.error.code).toBe('protected_resource');
      // The help-line message, never the entry it matched.
      expect(res.raw).not.toContain('kidshelpphone');
    }
    expect(await rows()).toHaveLength(0);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM notifications WHERE organization_id = $1`, [a.orgId])).rows[0].n).toBe(before);
  });

  it('the database refuses a protected target too (defence in depth)', async () => {
    await expect(
      env.sys.query(
        `INSERT INTO time_requests (organization_id, child_id, device_id, kind, target, status, local_date, expires_at)
         VALUES ($1, $2, $3, 'unblock_site', 'chat.kidshelpphone.ca', 'open', '2026-10-26', now())`,
        [a.orgId, a.children[0]!.id, maya.id],
      ),
    ).rejects.toThrow(/protected_resource/);
  });
});

describe('OK-122 AC4 asking is off for the child', () => {
  it('answers 403 requests_disabled and stores nothing; the family document’s setting applies unless the child’s overrides it', async () => {
    const child = a.children[0]!.id;
    const doc = (await ana.get(`/v1/family/children/${child}/rules`)).body;
    expect((await ana.put(`/v1/family/children/${child}/rules`, { rules: { allow_requests: false }, version: doc.version })).status).toBe(200);
    try {
      const res = await ask(maya, moreTime(15));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('requests_disabled');
      expect(res.body.error.details?.message_key).toBe('error.requests_disabled');
      expect((await ask(maya, unblock('scratch.mit.edu'))).status).toBe(403);
      expect(await rows()).toHaveLength(0);
      // Sam is not affected.
      expect((await ask(sam, moreTime(15))).status).toBe(201);
    } finally {
      const now = (await ana.get(`/v1/family/children/${child}/rules`)).body;
      await ana.put(`/v1/family/children/${child}/rules`, { rules: {}, version: now.version });
    }
  });
});

describe('OK-122 AC6 consent', () => {
  it('a family without verified consent is refused with 403 consent_required, and nothing is stored', async () => {
    const c = await makeFamily(env.deps, { consent: 'pending', children: [{ name: 'Kim', birthYear: 2015, birthMonth: 2 }] });
    const kim = await enrollDevice(env.deps, c.children[0]!);
    const res = await env.app.inject({ method: 'POST', url: '/v1/device/requests', headers: { authorization: `Device ${kim.credential}` }, payload: moreTime(15) });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('consent_required');
    expect(await rows()).toHaveLength(0);
  });
});

describe('OK-122 AC7 the parents’ notifications are written with the request', () => {
  it('emits request_to_notification_seconds', async () => {
    const c0 = metrics.histogram('request_to_notification_seconds').count;
    expect((await ask(maya, moreTime(15))).status).toBe(201);
    expect(metrics.histogram('request_to_notification_seconds').count).toBe(c0 + 1);
  });

  it('a failing notification write leaves no request behind (one transaction)', async () => {
    const owner = new pg.Client({ connectionString: TEST_DB });
    await owner.connect();
    try {
      await owner.query(`CREATE FUNCTION test_refuse_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by test'; END $$`);
      await owner.query(`CREATE TRIGGER test_refuse_notification BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION test_refuse_notification()`);
      const res = await ask(maya, moreTime(15));
      expect(res.status).toBe(500);
      expect(await rows()).toHaveLength(0);
    } finally {
      await owner.query(`DROP TRIGGER IF EXISTS test_refuse_notification ON notifications; DROP FUNCTION IF EXISTS test_refuse_notification()`);
      await owner.end();
    }
    expect((await ask(maya, moreTime(15))).status).toBe(201);
  });
});

describe('OK-122 AC8 teens and under-13s', () => {
  it('a teen may send both kinds; the note and the target are stored as asked (PRD §5.9)', async () => {
    expect((await ask(sam, moreTime(30, 'Finishing a game with Leo'))).status).toBe(201);
    await env.sys.query(`UPDATE time_requests SET status = 'not_now', answered_at = created_at`);
    env.clock.advance(60_000);
    const res = await ask(sam, unblock('reddit.com', 'For a school project'));
    expect(res.status, res.raw).toBe(201);
    const r = await rows(a.children[1]!.id);
    expect(r.map((x) => [x.kind, x.minutes, x.target, x.note])).toEqual([
      ['more_time', 30, null, 'Finishing a game with Leo'],
      ['unblock_site', null, 'reddit.com', 'For a school project'],
    ]);
  });
});

describe('OK-122 Today lists the open requests (OK-120 open_requests)', () => {
  // Updated for the OK-121 follow-up: an under-13's open request now carries its minutes and
  // note on Today; a teen's keeps id, kind and time (and minutes) only.
  it('names each open request on Today; a teen’s never with its note or target', async () => {
    const m = await ask(maya, moreTime(15, 'secret note'));
    const s = await ask(sam, unblock('reddit.com'));
    const today = await ana.get('/v1/family/today');
    expect(today.status).toBe(200);
    const card = (id: string) => today.body.children.find((c: { child_id: string }) => c.child_id === id);
    expect(card(a.children[0]!.id).open_requests).toEqual([{ id: m.body.id, kind: 'more_time', created_at: env.clock.iso(), minutes: 15, note: 'secret note' }]);
    expect(card(a.children[1]!.id).open_requests).toEqual([{ id: s.body.id, kind: 'unblock_site', created_at: env.clock.iso() }]);
    expect(JSON.stringify(card(a.children[1]!.id))).not.toMatch(/reddit/);
    // Past its expiry it is no longer open (the session would not last until midnight).
    await env.sys.query(`UPDATE time_requests SET expires_at = created_at + interval '1 minute'`);
    env.clock.advance(2 * 60_000);
    const later = await ana.get('/v1/family/today');
    expect(later.body.children.every((c: { open_requests: unknown[] }) => c.open_requests.length === 0)).toBe(true);
  });
});

describe('OK-122 two-family isolation', () => {
  it('a request from family A writes nothing in family B, and notifies only A’s parents', async () => {
    const digest = async (orgId: string) =>
      (
        await env.sys.query(
          `SELECT (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) FROM time_requests t WHERE t.organization_id = $1) AS requests,
                  (SELECT md5(coalesce(string_agg(n::text, '|' ORDER BY n::text), '')) FROM notifications n WHERE n.organization_id = $1) AS notes,
                  (SELECT md5(coalesce(string_agg(j::text, '|' ORDER BY j::text), '')) FROM jobs j WHERE j.organization_id = $1) AS jobs`,
          [orgId],
        )
      ).rows[0];
    expect((await ask(bo, moreTime(15))).status).toBe(201);
    const before = await digest(b.orgId);
    expect((await ask(maya, moreTime(15))).status).toBe(201);
    expect((await ask(sam, unblock('scratch.mit.edu'))).status).toBe(201);
    expect(await digest(b.orgId)).toEqual(before);
    // B's open request doesn't block A's children, and A's don't block B's (one open per child).
    expect((await rows(b.children[0]!.id))).toHaveLength(1);
  });

  it('a device can’t ask for another child: the body names no child, and the request is its own child’s', async () => {
    const res = await ask(maya, { ...moreTime(15), child_id: b.children[0]!.id });
    expect(res.status).toBe(400);
    expect((await ask(maya, moreTime(15))).status).toBe(201);
    expect((await rows())[0]).toMatchObject({ child_id: a.children[0]!.id, organization_id: a.orgId });
  });
});

describe('OK-122 no child data in logs', () => {
  it('never logs the note or the target, on success or refusal', async () => {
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
      expect((await ask(maya, unblock('zebra-quokka.example', 'My unicorn note'), app)).status).toBe(201);
      expect((await ask(maya, unblock('zebra-quokka.example', 'My unicorn note'), app)).status).toBe(409);
      expect((await ask(maya, { ...unblock('zebra-quokka.example/path'), note: 'My unicorn note' }, app)).status).toBe(400);
      expect((await ask(maya, unblock('kidshelpphone.ca', 'My unicorn note'), app)).status).toBe(422);
      const log = lines.join('');
      expect(log).toContain('/v1/device/requests');
      expect(log).not.toMatch(/unicorn|zebra-quokka|kidshelpphone/);
    } finally {
      await app.close();
    }
  });
});
