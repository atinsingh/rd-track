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
});

const MAYA = () => a.children[0]!.id;
const ext = (state: 'enabled' | 'missing', browser: 'chrome' | 'edge' = 'chrome'): ExtensionStatesV1 => ({ [browser]: { state } }) as ExtensionStatesV1;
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
