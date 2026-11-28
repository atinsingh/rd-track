import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import pg from 'pg';
import { alreadyAnsweredDetails, familyRulesPayloadV1, requestDTO, requestList } from '@rd/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { handleJob, scheduleRecurring } from '../src/jobs/runner';
import { SYSTEM_JOBS } from '../src/jobs/system-jobs';
import { runRequestExpiry } from '../src/modules/requests';
import { connectChildDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, TEST_DB, type Client, type TestEnv } from './helpers';

/**
 * OK-123: a parent answers a child's request (FR-36, NFR-9, NFR-11, ADR-0008; architecture
 * §5.2, §6.4). The first answer wins (one conditional UPDATE), an approved `more_time` adds to
 * `daily_bonuses`, an approved unblock writes a `rule_grants` row (never the parent's
 * document), both reach the device in its signed `family-rules.v1` with a revision bump, and
 * the `requests.expire` system job expires what nobody answered. Bodies come from the shared
 * fixture `request-answer.v1.json`.
 */
const FIXTURE = resolve(__dirname, '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/request-answer.v1.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
  valid: { name: string; kind: string; body: Record<string, unknown> }[];
  invalid: { name: string; path: string; body: Record<string, unknown> }[];
  kind_mismatch: { name: string; kind: string; path: string; body: Record<string, unknown> }[];
};

// 26 Oct 2026, 13:00Z = 09:00 in Toronto (EDT). Sam (born Jan 2013, CA) is a teen.
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let marc: Client;
let bea: Client;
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
  marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
  bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  sam = await connectChildDevice(env, a, a.children[1]!.id, { name: 'Sam laptop' });
  bo = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM time_requests`);
  await env.sys.query(`DELETE FROM daily_bonuses`);
  await env.sys.query(`DELETE FROM rule_grants`);
  // Sessions last 12 hours: keep the parents signed in whatever the clock does.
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
const answer = (who: Client, id: string, body: unknown) => who.post(`/v1/family/requests/${id}/answer`, body);
const row = async (id: string) =>
  (await env.sys.query(`SELECT status, answer_minutes, answer_note, answered_by, answered_at FROM time_requests WHERE id = $1`, [id])).rows[0];
const bonus = async (childId: string, date = '2026-10-26') =>
  (await env.sys.query(`SELECT minutes FROM daily_bonuses WHERE child_id = $1 AND local_date = $2`, [childId, date])).rows[0]?.minutes ?? 0;
const revision = async (orgId = a.orgId) => (await env.sys.query(`SELECT policy_revision FROM organizations WHERE id = $1`, [orgId])).rows[0].policy_revision as number;
const audits = async (id: string) => (await env.sys.query(`SELECT actor_id, metadata FROM audit_logs WHERE action = 'request.answered' AND target_id = $1`, [id])).rows;

async function signedRules(d: EnrolledDevice) {
  const r = await env.app.inject({ method: 'GET', url: '/v1/device/family-rules', headers: signedHeaders(env, d, 'GET', '/v1/device/family-rules') });
  expect(r.statusCode, r.body).toBe(200);
  return familyRulesPayloadV1.parse(JSON.parse(Buffer.from(JSON.parse(r.body).payload_b64, 'base64').toString('utf8')));
}

/** Listens on both channels; `heard` collects `channel:payload`. */
async function listen() {
  const c = new pg.Client({ connectionString: TEST_DB });
  await c.connect();
  const heard: string[] = [];
  c.on('notification', (n) => heard.push(`${n.channel}:${n.payload ?? ''}`));
  await c.query('LISTEN child_inbox; LISTEN rules_changed');
  return {
    heard,
    settle: () => new Promise((r) => setTimeout(r, 150)),
    end: () => c.end(),
  };
}

describe('OK-123 AC1 approve more time', () => {
  it('marks it approved, adds 15 to today’s bonus, audits, bumps the revision and notifies the child’s inbox', async () => {
    const id = await ask(maya, moreTime(15, 'Finishing my build'));
    const rev0 = await revision();
    const l = await listen();
    try {
      env.clock.t = START + 120_000;
      const res = await answer(ana, id, { decision: 'approve', minutes: 15, note: 'Then dinner!' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(requestDTO.parse(res.body)).toMatchObject({
        id,
        child_id: MAYA(),
        kind: 'more_time',
        minutes: 15,
        note: 'Finishing my build',
        status: 'approved',
        answer: { decision: 'approve', minutes: 15 },
        note_from_parent: 'Then dinner!',
        answered_by_name: 'Ana',
        answered_at: env.clock.iso(),
      });
      expect(await row(id)).toMatchObject({ status: 'approved', answer_minutes: 15, answer_note: 'Then dinner!', answered_by: a.parents[0]!.id });
      expect(await bonus(MAYA())).toBe(15);
      const [au] = await audits(id);
      expect(au.actor_id).toBe(a.parents[0]!.id);
      expect(au.metadata).toMatchObject({ decision: 'approve', kind: 'more_time', minutes: 15 });
      // The audit row holds no note and no target (FR-39).
      expect(JSON.stringify(au)).not.toMatch(/dinner|build/i);
      expect(await revision()).toBe(rev0 + 1);
      await l.settle();
      expect(l.heard).toContain(`child_inbox:${MAYA()}`);
      expect(l.heard).toContain(`rules_changed:${a.orgId}:${rev0 + 1}`);
    } finally {
      await l.end();
    }
  });

  it('the bonus reaches the device in its signed family-rules.v1, and Today counts it', async () => {
    const before = await signedRules(maya);
    expect(before.bonus).toEqual({ local_date: '2026-10-26', minutes: 0 });
    const id = await ask(maya, moreTime(30));
    expect((await answer(ana, id, { decision: 'approve', minutes: 30 })).status).toBe(200);
    // A second approved request the same day adds up.
    const id2 = await ask(maya, moreTime(15));
    expect((await answer(marc, id2, { decision: 'approve', minutes: 60 })).status).toBe(200);
    expect(await bonus(MAYA())).toBe(90);
    const after = await signedRules(maya);
    expect(after.revision).toBe(before.revision + 2);
    expect(after.bonus).toEqual({ local_date: '2026-10-26', minutes: 90 });
    // Sam's document carries none of Maya's bonus.
    expect((await signedRules(sam)).bonus.minutes).toBe(0);
    const today = (await ana.get('/v1/family/today')).body;
    const card = today.children.find((c: { child_id: string }) => c.child_id === MAYA());
    expect(card.budget.bonus_minutes).toBe(90);
    if (card.budget.minutes !== null) expect(card.time_left).toBe(Math.max(0, card.budget.minutes + 90 - card.used_minutes));
    expect(card.open_requests).toEqual([]);
  });

  it('the bonus is for the child’s local date at the answer: asked at 23:50, answered at 00:05, it counts tomorrow', async () => {
    env.clock.t = Date.parse('2026-10-27T03:50:00Z'); // 23:50 in Toronto
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T04:05:00Z'); // 00:05 on the 27th
    expect((await answer(ana, id, { decision: 'approve', minutes: 15 })).status).toBe(200);
    expect(await bonus(MAYA(), '2026-10-26')).toBe(0);
    expect(await bonus(MAYA(), '2026-10-27')).toBe(15);
  });

  it('CR1b-4: the bonus is the child’s local date, not UTC’s: 20:30 in Toronto in winter is already tomorrow in UTC', async () => {
    // 10 Nov 2026 01:00Z = 9 Nov 20:00 in Toronto (EST, UTC−5). UTC's date is the 10th.
    env.clock.t = Date.parse('2026-11-10T01:00:00Z');
    const id = await ask(maya, moreTime(30));
    env.clock.t = Date.parse('2026-11-10T01:30:00Z'); // 20:30 on the 9th in Toronto
    expect((await answer(ana, id, { decision: 'approve', minutes: 30 })).status).toBe(200);
    expect(await bonus(MAYA(), '2026-11-09')).toBe(30);
    expect(await bonus(MAYA(), '2026-11-10')).toBe(0);
    // The signed document the device fetches says the same day.
    expect((await signedRules(maya)).bonus).toEqual({ local_date: '2026-11-09', minutes: 30 });
  });

  it('writes no email and no notification text about the child (FR-39)', async () => {
    const id = await ask(maya, moreTime(15, 'Finishing my build'));
    const jobs = async () => (await env.sys.query(`SELECT count(*)::int AS n FROM jobs WHERE organization_id = $1`, [a.orgId])).rows[0].n;
    const j0 = await jobs();
    const since = (await env.sys.query(`SELECT now() AS t`)).rows[0].t;
    expect((await answer(ana, id, { decision: 'approve', minutes: 15, note: 'Then dinner!' })).status).toBe(200);
    expect(await jobs()).toBe(j0);
    // OK-134 (CCb-4): the other parent's bell gets the outcome, as a reference and keys only.
    const added = (await env.sys.query(`SELECT user_id, title, body, ref_type, email_template FROM notifications WHERE organization_id = $1 AND created_at >= $2`, [a.orgId, since])).rows;
    expect(added).toEqual([{ user_id: a.parents[1]!.id, title: 'notify.family.needs_attention.title', body: 'notify.family.needs_attention.body', ref_type: 'family_alert', email_template: 'needs_attention' }]);
  });
});

describe('OK-123 AC2 the first answer wins', () => {
  it('Marc after Ana gets 409 already_answered naming Ana and her answer; nothing changes', async () => {
    const id = await ask(maya, moreTime(15));
    expect((await answer(ana, id, { decision: 'approve', minutes: 15 })).status).toBe(200);
    const rev = await revision();
    const before = await row(id);
    env.clock.t = START + 60_000;
    const late = await answer(marc, id, { decision: 'approve', minutes: 30, note: 'Sure' });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('already_answered');
    expect(alreadyAnsweredDetails.parse(late.body.error.details)).toEqual({
      answered_by_name: 'Ana',
      answer: '+15 min',
      decision: 'approve',
      minutes: 15,
      answered_at: new Date(START).toISOString(),
    });
    expect(await row(id)).toEqual(before);
    expect(await bonus(MAYA())).toBe(15);
    expect(await revision()).toBe(rev);
    expect(await audits(id)).toHaveLength(1);
  });

  it('a not-now answered first is named in the reader’s language', async () => {
    const id = await ask(maya, moreTime(15));
    expect((await answer(marc, id, { decision: 'not_now' })).status).toBe(200);
    await env.sys.query(`UPDATE users SET locale = 'fr-CA' WHERE id = $1`, [a.parents[0]!.id]);
    try {
      const late = await answer(ana, id, { decision: 'approve', minutes: 15 });
      expect(late.status).toBe(409);
      expect(late.body.error.details).toMatchObject({ answered_by_name: 'Marc', answer: 'Pas maintenant', decision: 'not_now' });
      expect(late.body.error.details).not.toHaveProperty('minutes');
    } finally {
      await env.sys.query(`UPDATE users SET locale = NULL WHERE id = $1`, [a.parents[0]!.id]);
    }
  });

  it('two parents answering at the same moment: exactly one wins, one bonus, one audit row', async () => {
    for (let round = 0; round < 5; round++) {
      await env.sys.query(`DELETE FROM time_requests`);
      await env.sys.query(`DELETE FROM daily_bonuses`);
      const id = await ask(maya, moreTime(15));
      const [x, y] = await Promise.all([answer(ana, id, { decision: 'approve', minutes: 15 }), answer(marc, id, { decision: 'approve', minutes: 60 })]);
      const statuses = [x.status, y.status].sort();
      expect(statuses, `round ${round}`).toEqual([200, 409]);
      const winner = x.status === 200 ? x : y;
      const loser = x.status === 200 ? y : x;
      expect(loser.body.error.code).toBe('already_answered');
      expect(loser.body.error.details.answered_by_name).toBe(winner.body.answered_by_name);
      expect(await bonus(MAYA())).toBe(winner.body.answer.minutes);
      expect(await audits(id)).toHaveLength(1);
    }
  });

  it('an approve racing a not-now: one wins, and a not-now winner leaves no bonus', async () => {
    const id = await ask(maya, moreTime(15));
    const [x, y] = await Promise.all([answer(ana, id, { decision: 'not_now' }), answer(marc, id, { decision: 'approve', minutes: 30 })]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const won = x.status === 200 ? x.body : y.body;
    expect(await bonus(MAYA())).toBe(won.status === 'approved' ? 30 : 0);
  });
});

describe('OK-123 AC3 approve an unblock: a grant, never the parent’s document', () => {
  it('writes a domain grant, leaves the rules document untouched, bumps the revision and wakes the devices', async () => {
    const id = await ask(maya, unblock('Scratch.MIT.edu', 'For my project'));
    const docBefore = (await ana.get(`/v1/family/children/${MAYA()}/rules`)).body;
    const famBefore = (await ana.get(`/v1/family/rules`)).body;
    const rev0 = await revision();
    const l = await listen();
    try {
      const res = await answer(ana, id, { decision: 'approve' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ status: 'approved', target: 'scratch.mit.edu', answer: { decision: 'approve' } });
      expect(res.body.answer).not.toHaveProperty('minutes');
      const grants = (await env.sys.query(`SELECT organization_id, child_id, kind, target, request_id, granted_by, revoked_at FROM rule_grants WHERE request_id = $1`, [id])).rows;
      expect(grants).toEqual([{ organization_id: a.orgId, child_id: MAYA(), kind: 'domain', target: 'scratch.mit.edu', request_id: id, granted_by: a.parents[0]!.id, revoked_at: null }]);
      const docAfter = (await ana.get(`/v1/family/children/${MAYA()}/rules`)).body;
      expect(docAfter.document).toEqual(docBefore.document);
      expect(docAfter.version).toBe(docBefore.version);
      expect((await ana.get(`/v1/family/rules`)).body.document).toEqual(famBefore.document);
      // Listed apart from the document ("Allowed after Maya asked"), and unioned into the resolved rules.
      expect(docAfter.grants).toMatchObject([{ kind: 'domain', target: 'scratch.mit.edu', request_id: id }]);
      expect(docAfter.resolved.web.allowed_domains).toContain('scratch.mit.edu');
      expect(await bonus(MAYA())).toBe(0);
      expect(await revision()).toBe(rev0 + 1);
      await l.settle();
      expect(l.heard).toContain(`rules_changed:${a.orgId}:${rev0 + 1}`);
      expect(l.heard).toContain(`child_inbox:${MAYA()}`);
      // The device gets it, signed.
      const signed = await signedRules(maya);
      expect(signed.revision).toBe(rev0 + 1);
      expect(signed.rules.web.allowed_domains).toContain('scratch.mit.edu');
      expect((await signedRules(sam)).rules.web.allowed_domains).not.toContain('scratch.mit.edu');
    } finally {
      await l.end();
    }
  });

  it('a domain already granted is not granted twice', async () => {
    const first = await ask(maya, unblock('scratch.mit.edu'));
    expect((await answer(ana, first, { decision: 'approve' })).status).toBe(200);
    const second = await ask(maya, unblock('scratch.mit.edu'));
    expect((await answer(ana, second, { decision: 'approve' })).status).toBe(200);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM rule_grants WHERE child_id = $1 AND revoked_at IS NULL`, [MAYA()])).rows[0].n).toBe(1);
  });
});

describe('OK-123 AC4 not now', () => {
  it('changes the status and the note only: no bonus, no grant, no revision bump; the child’s inbox is told', async () => {
    const id = await ask(maya, unblock('scratch.mit.edu'));
    const rev0 = await revision();
    const l = await listen();
    try {
      const res = await answer(ana, id, { decision: 'not_now', note: 'Homework first.' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'not_now', answer: { decision: 'not_now' }, note_from_parent: 'Homework first.' });
      expect(await row(id)).toMatchObject({ status: 'not_now', answer_minutes: null, answer_note: 'Homework first.' });
      expect((await env.sys.query(`SELECT count(*)::int AS n FROM rule_grants WHERE child_id = $1`, [MAYA()])).rows[0].n).toBe(0);
      expect(await bonus(MAYA())).toBe(0);
      expect(await revision()).toBe(rev0);
      await l.settle();
      expect(l.heard).toContain(`child_inbox:${MAYA()}`);
      expect(l.heard.filter((h) => h.startsWith('rules_changed:'))).toEqual([]);
    } finally {
      await l.end();
    }
  });
});

describe('OK-123 AC5 the requests.expire system job', () => {
  it('is a registered system job, scheduled every minute', async () => {
    expect(SYSTEM_JOBS).toHaveProperty('requests.expire');
    await env.sys.query(`DELETE FROM jobs WHERE kind = 'requests.expire'`);
    await scheduleRecurring(env.deps);
    const q = (await env.sys.query(`SELECT organization_id, run_at FROM jobs WHERE kind = 'requests.expire' AND status = 'queued'`)).rows;
    expect(q).toHaveLength(1);
    expect(q[0].organization_id).toBeNull();
    expect(new Date(q[0].run_at).getTime() - env.clock.t).toBe(60_000);
    await env.sys.query(`DELETE FROM jobs WHERE kind = 'requests.expire'`);
  });

  it('created at 23:50, the job at 23:55 leaves it open; at 00:20 it is expired, and the child’s inbox is told', async () => {
    env.clock.t = Date.parse('2026-10-27T03:50:00Z'); // 23:50 in Toronto
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T03:55:00Z');
    await runRequestExpiry(env.deps);
    expect((await row(id)).status).toBe('open');
    env.clock.t = Date.parse('2026-10-27T04:19:59Z');
    await runRequestExpiry(env.deps);
    expect((await row(id)).status).toBe('open');
    const l = await listen();
    try {
      env.clock.t = Date.parse('2026-10-27T04:20:00Z');
      expect(await runRequestExpiry(env.deps)).toBe(1);
      expect((await row(id)).status).toBe('expired');
      await l.settle();
      expect(l.heard).toContain(`child_inbox:${MAYA()}`);
    } finally {
      await l.end();
    }
  });

  it('runs through the worker without an organization, per family, and touches only what is due', async () => {
    const mine = await ask(maya, moreTime(15));
    const theirs = await ask(bo, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T03:00:00Z'); // 23:00 in Toronto: not due yet
    const later = await ask(sam, moreTime(15));
    await env.sys.query(`UPDATE time_requests SET expires_at = $2 WHERE id = $1`, [later, '2026-10-28T04:00:00Z']);
    env.clock.t = Date.parse('2026-10-27T04:00:00Z');
    await handleJob(env.deps, { id: 0, organization_id: null, kind: 'requests.expire', payload: {}, attempts: 1, max_attempts: 8 } as never);
    expect((await row(mine)).status).toBe('expired');
    expect((await row(theirs)).status).toBe('expired');
    expect((await row(later)).status).toBe('open');
  });

  it('never touches an answered request', async () => {
    const id = await ask(maya, moreTime(15));
    expect((await answer(ana, id, { decision: 'not_now' })).status).toBe(200);
    env.clock.t = Date.parse('2026-10-28T04:00:00Z');
    expect(await runRequestExpiry(env.deps)).toBe(0);
    expect((await row(id)).status).toBe('not_now');
  });
});

describe('OK-123 AC6 an expired request', () => {
  it('answers 410 request_expired once the job expired it; nothing changes', async () => {
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T04:00:00Z');
    await runRequestExpiry(env.deps);
    const rev = await revision();
    const res = await answer(ana, id, { decision: 'approve', minutes: 15 });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('request_expired');
    expect(res.body.error.message).toBe('This request expired before you answered.');
    expect(await row(id)).toMatchObject({ status: 'expired', answered_by: null });
    expect(await bonus(MAYA(), '2026-10-27')).toBe(0);
    expect(await revision()).toBe(rev);
  });

  it('answers 410 past expires_at even before the job runs', async () => {
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T04:00:00Z');
    const res = await answer(ana, id, { decision: 'not_now' });
    expect(res.status).toBe(410);
    expect((await row(id)).status).not.toBe('not_now');
  });
});

describe('OK-123 AC7 the device is woken in the answer’s transaction', () => {
  it('a held sync returns with inbox: true as soon as the answer commits', async () => {
    const id = await ask(maya, moreTime(15));
    const rev = await revision();
    const held = env.app.inject({ method: 'GET', url: `/v1/device/sync?revision=${rev}`, headers: signedHeaders(env, maya, 'GET', `/v1/device/sync?revision=${rev}`) });
    await new Promise((r) => setTimeout(r, 150));
    expect((await answer(ana, id, { decision: 'not_now' })).status).toBe(200);
    const r = await held;
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ inbox: true });
  });
});

describe('OK-123 validation', () => {
  it('answers 400 validation_failed at the fixture’s path for every invalid body, and changes nothing', async () => {
    const id = await ask(maya, moreTime(15));
    for (const v of fixture.invalid) {
      const res = await answer(ana, id, v.body);
      expect(res.status, v.name).toBe(400);
      expect(res.body.error.code, v.name).toBe('validation_failed');
      expect(JSON.stringify(res.body.error.details), v.name).toContain(v.path);
    }
    expect((await row(id)).status).toBe('open');
  });

  it('a body that does not fit the kind is 400 at `minutes`', async () => {
    for (const v of fixture.kind_mismatch) {
      await env.sys.query(`DELETE FROM time_requests`);
      const id = await ask(maya, v.kind === 'more_time' ? moreTime(15) : unblock('scratch.mit.edu'));
      const res = await answer(ana, id, v.body);
      expect(res.status, v.name).toBe(400);
      expect(res.body.error.code).toBe('validation_failed');
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: v.path })]);
      expect((await row(id)).status).toBe('open');
    }
  });

  it('accepts every valid body of the shared fixture for its kind', async () => {
    for (const v of fixture.valid) {
      await env.sys.query(`DELETE FROM time_requests`);
      const id = await ask(maya, v.kind === 'more_time' ? moreTime(15) : unblock('scratch.mit.edu'));
      const res = await answer(ana, id, v.body);
      expect(res.status, `${v.name}: ${JSON.stringify(res.body)}`).toBe(200);
    }
  });

  it('an unknown id, or not a uuid, is 404', async () => {
    expect((await answer(ana, '6f1c2c1e-0000-4000-8000-0000000000ff', { decision: 'not_now' })).status).toBe(404);
    expect((await answer(ana, 'maya', { decision: 'not_now' })).status).toBe(404);
  });
});

describe('OK-123 the parents’ list GET /v1/family/requests', () => {
  it('lists newest first with the same DTO as the answer; filters by status group and child', async () => {
    const first = await ask(maya, moreTime(15, 'Finishing my build'));
    expect((await answer(ana, first, { decision: 'approve', minutes: 30, note: 'Then dinner!' })).status).toBe(200);
    env.clock.t = START + 60_000;
    const open = await ask(maya, unblock('scratch.mit.edu', 'For my project'));
    env.clock.t = START + 120_000;
    const teen = await ask(sam, unblock('reddit.com', 'For school'));
    const all = await ana.get('/v1/family/requests');
    expect(all.status).toBe(200);
    const list = requestList.parse(all.body);
    expect(list.items.map((i) => i.id)).toEqual([teen, open, first]);
    expect(list.items[2]).toMatchObject({ status: 'approved', answer: { decision: 'approve', minutes: 30 }, note: 'Finishing my build', note_from_parent: 'Then dinner!', answered_by_name: 'Ana' });
    // A teen's request is shown as asked (PRD §5.9): the note and the site they chose to send.
    expect(list.items[0]).toMatchObject({ child_id: a.children[1]!.id, kind: 'unblock_site', target: 'reddit.com', note: 'For school', status: 'open' });
    expect(list.items[0]).not.toHaveProperty('answer');
    expect((await ana.get('/v1/family/requests?status=answered')).body.items.map((i: { id: string }) => i.id)).toEqual([first]);
    expect((await ana.get('/v1/family/requests?status=open')).body.items.map((i: { id: string }) => i.id)).toEqual([teen, open]);
    expect((await ana.get(`/v1/family/requests?child=${MAYA()}`)).body.items.map((i: { id: string }) => i.id)).toEqual([open, first]);
    expect((await ana.get('/v1/family/requests?status=talking')).status).toBe(400);
  });

  it('shows an open request past its expiry as expired, before the job runs', async () => {
    const id = await ask(maya, moreTime(15));
    env.clock.t = Date.parse('2026-10-27T04:00:00Z');
    const items = (await ana.get('/v1/family/requests')).body.items;
    expect(items).toMatchObject([{ id, status: 'expired' }]);
    expect((await ana.get('/v1/family/requests?status=expired')).body.items).toHaveLength(1);
    expect((await ana.get('/v1/family/requests?status=open')).body.items).toHaveLength(0);
  });

  it('a child id from another family lists nothing', async () => {
    await ask(bo, moreTime(15));
    expect((await ana.get(`/v1/family/requests?child=${b.children[0]!.id}`)).body.items).toEqual([]);
  });
});

describe('OK-123 two-family isolation', () => {
  it('Bea can neither answer nor see Alpha’s request; Beta’s bonuses and grants are untouched by Alpha’s answers', async () => {
    const id = await ask(maya, moreTime(15));
    const boId = await ask(bo, unblock('scratch.mit.edu'));
    const res = await answer(bea, id, { decision: 'approve', minutes: 60 });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    expect((await row(id)).status).toBe('open');
    expect((await bea.get('/v1/family/requests')).body.items.map((i: { id: string }) => i.id)).toEqual([boId]);
    const bRev = await revision(b.orgId);
    expect((await answer(ana, id, { decision: 'approve', minutes: 15 })).status).toBe(200);
    expect((await answer(ana, boId, { decision: 'approve' })).status).toBe(404);
    expect((await row(boId)).status).toBe('open');
    expect(await revision(b.orgId)).toBe(bRev);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM daily_bonuses WHERE organization_id = $1`, [b.orgId])).rows[0].n).toBe(0);
    expect((await env.sys.query(`SELECT count(*)::int AS n FROM rule_grants WHERE organization_id = $1`, [b.orgId])).rows[0].n).toBe(0);
  });
});

describe('OK-123 no child data in logs', () => {
  it('never logs the child’s note, the target or the parent’s note', async () => {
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
      const call = (body: unknown) =>
        app.inject({ method: 'POST', url: `/v1/family/requests/${id}/answer`, payload: body as object, headers: { cookie: ana.cookie, 'x-rd-csrf': '1' } });
      expect((await call({ decision: 'approve', minutes: 15, note: 'Penguin reply' })).statusCode).toBe(400);
      expect((await call({ decision: 'approve', note: 'Penguin reply' })).statusCode).toBe(200);
      expect((await call({ decision: 'not_now', note: 'Penguin reply' })).statusCode).toBe(409);
      expect((await app.inject({ method: 'GET', url: '/v1/family/requests', headers: { cookie: ana.cookie } })).statusCode).toBe(200);
      const log = lines.join('');
      expect(log).toContain('/answer');
      expect(log).not.toMatch(/unicorn|zebra-quokka|Penguin/);
    } finally {
      await app.close();
    }
  });
});
