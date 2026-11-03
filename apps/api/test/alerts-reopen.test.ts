import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ExtensionStatesV1 } from '@openkin/contracts';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { alertsWriter } from '../src/modules/alerts';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';

/**
 * Batch 2b gate: an alert that reopens within 24 h (FR-38 (a)–(c), `once24h`).
 * - CCc-7: repeats within 24 h are suppressed (FR-38): a flapping extension (off → on → off …)
 *   notifies each parent once, not on every flap; a bell item already read is marked unread
 *   again instead. The delayed email is skipped when the alert closed before it was due.
 */
// 20 Oct 2026, 13:00Z (in the past of the database's own clock, so the delayed email jobs are due when drained).
const START = Date.parse('2026-10-20T13:00:00Z');
const MIN = 60_000;
let env: TestEnv;
let a: FamilyFixture;
let maya: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2014, birthMonth: 5 }] });
  maya = await enrollDevice(env.deps, a.children[0]!, undefined, { name: 'Maya’s MacBook' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  env.email.sent.length = 0;
  await env.sys.query(`DELETE FROM family_alerts`);
  await env.sys.query(`DELETE FROM notifications`);
  await env.sys.query(`DELETE FROM jobs WHERE kind = 'notification.email'`);
  await env.sys.query(`DELETE FROM device_removal_approvals`);
});

const MAYA = () => a.children[0]!.id;
type State = 'installed_enabled' | 'installed_disabled' | 'missing';
const ext = (state: 'enabled' | 'missing'): ExtensionStatesV1 => ({ chrome: { state: state === 'enabled' ? 'installed_enabled' : state, alive: true } });
const both = (chrome: State, edge: State): ExtensionStatesV1 => ({ chrome: { state: chrome, alive: true }, edge: { state: edge, alive: true } });
let last: ExtensionStatesV1 | null = null;
async function report(after: ExtensionStatesV1) {
  const before = last;
  last = after;
  await withScope(a.orgId, () =>
    withTx(env.deps.pool, (tx) => alertsWriter.extensionStateChanged(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, before, after, at: env.clock.now() })),
  );
}
const alertNotices = async () =>
  (await env.sys.query(`SELECT n.id, n.user_id, n.read_at FROM notifications n JOIN family_alerts f ON f.id = n.ref_id WHERE f.device_id = $1 ORDER BY n.user_id`, [maya.id])).rows;
const sentToAlpha = () => env.email.sent.filter((m) => a.parents.some((p) => p.email === m.to));

describe('CCc-7 a flapping extension notifies once per 24 h (FR-38 "suppressed")', () => {
  it('off, on, off, on, off within 24 h: one alert, one notice per parent, one email per parent', async () => {
    last = ext('enabled');
    for (const [i, state] of (['missing', 'enabled', 'missing', 'enabled', 'missing'] as const).entries()) {
      env.clock.t = START + i * 30 * MIN;
      await report(ext(state));
    }
    const alerts = (await env.sys.query(`SELECT id, closed_at FROM family_alerts WHERE device_id = $1`, [maya.id])).rows;
    expect(alerts).toHaveLength(1);
    expect(alerts[0].closed_at).toBeNull();
    expect(await alertNotices()).toHaveLength(2);
    const jobs = (await env.sys.query(`SELECT count(*)::int AS n FROM jobs WHERE kind = 'notification.email'`)).rows[0].n;
    expect(jobs).toBe(2);
  });

  it('a reopen marks an already read bell item unread again, and writes no new one', async () => {
    last = ext('enabled');
    await report(ext('missing'));
    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    const [mine] = (await alertNotices()).filter((n: { user_id: string }) => n.user_id === a.parents[0]!.id);
    expect((await ana.post(`/v1/me/notifications/${mine.id}/read`)).status).toBeLessThan(300);
    env.clock.t = START + 5 * MIN;
    await report(ext('enabled'));
    env.clock.t = START + 40 * MIN;
    await report(ext('missing'));
    const after = await alertNotices();
    expect(after).toHaveLength(2);
    expect(after.find((n: { user_id: string }) => n.user_id === a.parents[0]!.id).read_at).toBeNull();
  });

  it('off, then on again after 2 minutes: the delayed email is not sent (the alert closed before it was due)', async () => {
    last = ext('enabled');
    await report(ext('missing'));
    env.clock.t = START + 2 * MIN;
    await report(ext('enabled'));
    await env.drain();
    expect(sentToAlpha()).toHaveLength(0);
  });

  it('off and still off when the email is due: both parents are emailed (the generic template)', async () => {
    last = ext('enabled');
    await report(ext('missing'));
    await env.drain();
    expect(sentToAlpha()).toHaveLength(2);
    expect(JSON.stringify(sentToAlpha())).not.toMatch(/Maya|Chrome|MacBook/);
  });
});

/**
 * CR1c-1 (code review 1, reproduced): a reopened alert takes the NEW event's data, validated in
 * the child's tier form now: a silence after a removal approval reads `after` and is
 * informational (no needs-attention email); an extension turned off in another browser names
 * that browser.
 */
describe('CR1c-1 a reopened alert takes the new event’s data', () => {
  const silent = () =>
    withScope(a.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.deviceSilent(env.deps, tx, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, at: env.clock.now() })));
  const seen = () => withScope(a.orgId, () => withTx(env.deps.pool, (tx) => alertsWriter.deviceSeen(tx, { organizationId: a.orgId, childId: MAYA(), deviceId: maya.id, at: env.clock.now() })));
  // The alert's emails (an approval also emails the co-parent `removal_approved`).
  const emailJobs = async () =>
    (await env.sys.query(`SELECT count(*)::int AS n FROM jobs j JOIN notifications n ON n.id = (j.payload->>'notification_id')::uuid WHERE j.kind = 'notification.email' AND n.ref_type = 'family_alert'`)).rows[0].n;

  it('silent, back, a removal approval, silent again within 24 h: `after: removal_approval`, informational, no more email', async () => {
    await silent();
    expect(await emailJobs()).toBe(2);
    env.clock.t = START + 30 * MIN;
    await seen();
    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    env.clock.t = START + 35 * MIN;
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`)).status).toBe(201);
    env.clock.t = START + 70 * MIN;
    expect(await silent()).toBe(true);
    const rows = (await env.sys.query(`SELECT data, closed_at FROM family_alerts WHERE device_id = $1 AND kind = 'device_silent'`, [maya.id])).rows;
    expect(rows).toEqual([{ data: { after: 'removal_approval' }, closed_at: null }]);
    const item = (await ana.get(`/v1/family/alerts?child=${MAYA()}`)).body.items.find((i: { kind: string }) => i.kind === 'device_silent');
    expect(item).toMatchObject({ after: 'removal_approval', informational: true });
    const bell = (await ana.get('/v1/me/notifications')).body.items.map((i: { shaped?: { message_key: string } }) => i.shaped?.message_key);
    expect(bell).toContain('notify.alert.device_silent.after_removal_approval');
    // Only the first silence's emails (due long before); none for the informational reopen.
    expect(await emailJobs()).toBe(2);
  });

  it('an informational silence that reopens as a plain one (the approval no longer counts) is emailed then', async () => {
    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    expect((await ana.post(`/v1/family/devices/${maya.id}/removal-approvals`)).status).toBe(201);
    env.clock.t = START + 31 * MIN;
    await silent();
    expect(await emailJobs()).toBe(0);
    env.clock.t = START + 60 * MIN;
    await seen();
    // More than 24 h after the approval, less than 24 h after the alert.
    env.clock.t = START + 24 * 60 * MIN + 5 * MIN;
    expect(await silent()).toBe(true);
    expect((await env.sys.query(`SELECT data FROM family_alerts WHERE device_id = $1 AND kind = 'device_silent'`, [maya.id])).rows).toEqual([{ data: {} }]);
    expect(await emailJobs()).toBe(2);
  });

  it('the extension off in Chrome, back, then off in Edge: the reopened alert names Edge', async () => {
    last = both('installed_enabled', 'installed_enabled');
    await report(both('missing', 'installed_enabled'));
    env.clock.t = START + 10 * MIN;
    await report(both('installed_enabled', 'installed_enabled'));
    env.clock.t = START + 20 * MIN;
    await report(both('installed_enabled', 'installed_disabled'));
    const rows = (await env.sys.query(`SELECT data, closed_at FROM family_alerts WHERE device_id = $1 AND kind = 'extension_off'`, [maya.id])).rows;
    expect(rows).toEqual([{ data: { browser: 'edge', state: 'installed_disabled' }, closed_at: null }]);
  });
});
