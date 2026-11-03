import { whoLookedList } from '@openkin/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { recordView } from '../src/modules/who-looked';
import { connectChildDevice, makeFamily, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * OK-132: who looked (FR-47, NFR-9, NFR-3; architecture §4.3 `view_log`, §5.2, §5.3, §6.5).
 * A parent's view of a child's day, activity or alerts is logged once per viewer, surface and
 * 10 minutes (and audited); the parents (child settings, OK-158) and the child's device read
 * the same list, newest first, the last 90 days, with the changes made to the child's profile.
 */
const START = Date.parse('2026-10-26T20:07:00Z'); // 16:07 in Toronto
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let ana: Client;
let marc: Client;
let bea: Client;
let maya: EnrolledDevice;
let leo: EnrolledDevice;
let bo: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, {
    name: 'The Moreno family',
    parents: ['Ana', 'Marc'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5, jurisdiction: 'CA-QC' },
      { name: 'Leo', birthYear: 2017, birthMonth: 9 },
    ],
  });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Bea'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2016, birthMonth: 2 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  marc = await login(env.app, a.parents[1]!.email, a.parents[1]!.password);
  bea = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
  maya = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Maya laptop' });
  leo = await connectChildDevice(env, a, a.children[1]!.id, { name: 'Leo laptop' });
  bo = await connectChildDevice(env, b, b.children[0]!.id, { name: 'Bo laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM view_log`);
  await env.sys.query(`UPDATE user_sessions SET expires_at = '2030-01-01T00:00:00Z'`);
});

const MAYA = () => a.children[0]!.id;
const LEO = () => a.children[1]!.id;
const ANA = () => a.parents[0]!;

/** As OK-129's day and OK-136's activity routes will call it: the parent, the child, the surface. */
const view = (who: { id: string }, childId: string, surface: 'day' | 'activity' | 'alerts', org = a.orgId) =>
  withScope(org, () => withTx(env.deps.pool, (tx) => recordView(env.deps, tx, { organizationId: org, viewerId: who.id, childId, surface })));
const logRows = async (childId = MAYA()) =>
  (await env.sys.query(`SELECT viewer_id, surface, first_at FROM view_log WHERE child_id = $1 ORDER BY first_at, surface`, [childId])).rows;

async function deviceViews(d: EnrolledDevice) {
  const res = await env.app.inject({ method: 'GET', url: '/v1/device/views', headers: signedHeaders(env, d, 'GET', '/v1/device/views') });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

describe('OK-132 AC1 one row per viewer, surface and 10 minutes', () => {
  it('three views of Maya’s day within 10 minutes are one row; one 11 minutes after the first adds a second', async () => {
    expect(await view(ANA(), MAYA(), 'day')).toBe(true);
    env.clock.advance(4 * 60_000);
    expect(await view(ANA(), MAYA(), 'day')).toBe(false);
    env.clock.advance(5 * 60_000);
    expect(await view(ANA(), MAYA(), 'day')).toBe(false);
    expect(await logRows()).toHaveLength(1);
    env.clock.t = START + 11 * 60_000;
    expect(await view(ANA(), MAYA(), 'day')).toBe(true);
    expect((await logRows()).map((r) => new Date(r.first_at).toISOString())).toEqual(['2026-10-26T20:07:00.000Z', '2026-10-26T20:18:00.000Z']);
  });

  it('each logged view is audited with the viewer and the surface (NFR-9), nothing else', async () => {
    await env.sys.query(`DELETE FROM view_log`);
    const before = (await env.sys.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'family.child_viewed' AND target_id = $1`, [LEO()])).rows[0].n;
    await view(ANA(), LEO(), 'day');
    await view(ANA(), LEO(), 'day');
    const audits = (await env.sys.query(`SELECT actor_id, metadata FROM audit_logs WHERE action = 'family.child_viewed' AND target_id = $1 ORDER BY created_at`, [LEO()])).rows;
    expect(audits.length - before).toBe(1);
    expect(audits.at(-1)).toMatchObject({ actor_id: ANA().id, metadata: { surface: 'day' } });
  });
});

describe('OK-132 AC2 the activity is its own row', () => {
  it('opening Maya’s activity after her day writes a separate `activity` row; Marc’s view is his own', async () => {
    await view(ANA(), MAYA(), 'day');
    await view(ANA(), MAYA(), 'activity');
    await view(a.parents[1]!, MAYA(), 'day');
    expect((await logRows()).map((r) => [r.viewer_id, r.surface])).toEqual([
      [ANA().id, 'activity'],
      [ANA().id, 'day'],
      [a.parents[1]!.id, 'day'],
    ]);
  });
});

describe('OK-132 AC3 the parents’ list: views and profile changes, newest first, 90 days', () => {
  it('returns {viewer_name, surface, at} and {kind: change, field_names, at}', async () => {
    env.clock.t = START - 100 * 86_400_000;
    await view(ANA(), MAYA(), 'day'); // older than 90 days: not listed
    env.clock.t = START - 3_600_000;
    await view(a.parents[1]!, MAYA(), 'activity');
    // A profile edit: the names of the fields, never their values.
    const edit = await ana.req('PATCH', `/v1/family/children/${MAYA()}`, { display_name: 'Maya M.', color: 'teal' });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    // The audit row carries the database's time (audit_logs.created_at), not the test clock.
    const changedAt = new Date(
      (await env.sys.query(`SELECT max(created_at) AS at FROM audit_logs WHERE action = 'family.child_updated' AND target_user_id = $1`, [MAYA()])).rows[0].at,
    ).toISOString();
    env.clock.t = START;
    await view(ANA(), MAYA(), 'day');
    // Leo's views are not Maya's.
    await view(ANA(), LEO(), 'activity');

    const r = await marc.get(`/v1/family/children/${MAYA()}/views`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const list = whoLookedList.parse(r.body);
    expect(list.child_id).toBe(MAYA());
    const expected = [
      { kind: 'view', viewer_name: 'Ana', surface: 'day', at: '2026-10-26T20:07:00.000Z' },
      { kind: 'change', field_names: ['color', 'display_name'], at: changedAt },
      { kind: 'view', viewer_name: 'Marc', surface: 'activity', at: '2026-10-26T19:07:00.000Z' },
    ].sort((x, y) => y.at.localeCompare(x.at));
    expect(list.items).toEqual(expected);
    expect(JSON.stringify(list)).not.toMatch(/Maya M\.|teal/);
    // Reading the log is not itself a view.
    expect(await logRows(MAYA())).toHaveLength(3);
  });

  it('another family’s child is 404, and nothing of theirs is listed (two-family isolation)', async () => {
    await view(b.parents[0]!, b.children[0]!.id, 'day', b.orgId);
    expect((await ana.get(`/v1/family/children/${b.children[0]!.id}/views`)).status).toBe(404);
    expect((await ana.get(`/v1/family/children/not-a-uuid/views`)).status).toBe(404);
    const bo2 = await bea.get(`/v1/family/children/${b.children[0]!.id}/views`);
    expect(bo2.body.items).toEqual([{ kind: 'view', viewer_name: 'Bea', surface: 'day', at: '2026-10-26T20:07:00.000Z' }]);
    // A write in the wrong scope can't reach the other family's child (RLS + composite FK).
    await expect(view(ANA(), b.children[0]!.id, 'day')).rejects.toThrow();
  });
});

describe('OK-132 AC4 the child’s device reads the same list (FR-45 parity)', () => {
  it('GET /v1/device/views equals the parents’ list for that child, and only that child', async () => {
    await view(ANA(), MAYA(), 'day');
    await view(ANA(), LEO(), 'activity');
    const parent = await ana.get(`/v1/family/children/${MAYA()}/views`);
    const dev = await deviceViews(maya);
    expect(dev.status, JSON.stringify(dev.body)).toBe(200);
    expect(whoLookedList.parse(dev.body)).toEqual(parent.body);
    expect((await deviceViews(leo)).body.items).toEqual([{ kind: 'view', viewer_name: 'Ana', surface: 'activity', at: '2026-10-26T20:07:00.000Z' }]);
    expect((await deviceViews(bo)).body.items).toEqual([]);
  });

  it('a parent session cannot call the device route', async () => {
    expect((await ana.get('/v1/device/views')).status).toBe(401);
  });
});
