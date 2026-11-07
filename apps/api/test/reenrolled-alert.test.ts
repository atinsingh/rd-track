import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/pool';
import { withScope } from '../src/db/tenant-scope';
import { alertsWriter } from '../src/modules/alerts';
import { deviceReenrolledJob } from '../src/modules/devices/rebound';
import { enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type TestEnv } from './helpers';

/**
 * Batch 2b gate, code counsel CCc-4: the family whose computer left (family A) learns it like a
 * tamper alert — in the bell and by the generic `needs_attention` email, which carries no child
 * data — and reads "<device> is no longer connected to your family", never "connected again".
 * The family it joined (B) gets its alert in-app only. Keyed on the `device_reenrolled` kind and
 * its writers (`deviceReenrolledJob` for A, the link's own alert for B), whatever event raises
 * them (lane 1 decides when A's device ends).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let b: FamilyFixture;
let avaLaptop: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana', 'Marc'], consent: 'verified', children: [{ name: 'Ava', birthYear: 2015, birthMonth: 4 }] });
  b = await makeFamily(env.deps, { name: 'The Beta family', parents: ['Ben'], consent: 'verified', children: [{ name: 'Bo', birthYear: 2015, birthMonth: 6 }] });
  avaLaptop = await enrollDevice(env.deps, a.children[0]!, undefined, { name: 'Ava’s laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = NOW;
  await env.sys.query(`DELETE FROM family_alerts`);
  await env.sys.query(`DELETE FROM notifications`);
  await env.sys.query(`DELETE FROM jobs WHERE kind = 'notification.email'`);
});

const notices = async (orgId: string) =>
  (await env.sys.query(`SELECT n.id, n.user_id, n.email_template, n.title, n.body FROM notifications n JOIN family_alerts f ON f.id = n.ref_id WHERE n.organization_id = $1 AND f.kind = 'device_reenrolled'`, [orgId])).rows;
const emailJobs = async (orgId: string) =>
  (await env.sys.query(`SELECT j.run_at FROM jobs j JOIN notifications n ON n.id = (j.payload->>'notification_id')::uuid WHERE j.kind = 'notification.email' AND n.organization_id = $1`, [orgId])).rows;

describe('CCc-4 family A: its device left, told like a tamper alert', () => {
  it('both of A’s parents get a bell notice and a needs_attention email 10 minutes later; the email names nothing', async () => {
    await withScope(a.orgId, () => deviceReenrolledJob(env.deps, a.orgId, avaLaptop.id));
    const n = await notices(a.orgId);
    expect(n).toHaveLength(2);
    for (const x of n) expect(x).toMatchObject({ email_template: 'needs_attention', title: 'notify.family.needs_attention.title' });
    const jobs = await emailJobs(a.orgId);
    expect(jobs).toHaveLength(2);
    for (const j of jobs) expect(new Date(j.run_at).getTime()).toBe(NOW + 10 * 60_000);
    await env.drain();
    const sent = env.email.sent.filter((m) => a.parents.some((p) => p.email === m.to));
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toMatch(/Ava|laptop|Beta|Ben|Bo\b/);
  });

  it('the bell and the list read it as the device leaving (`.left`), with A’s own device and nothing of B', async () => {
    await withScope(a.orgId, () => deviceReenrolledJob(env.deps, a.orgId, avaLaptop.id));
    const ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
    const bell = (await ana.get('/v1/me/notifications')).body.items.map((i: { shaped?: { message_key: string } }) => i.shaped?.message_key);
    expect(bell).toContain('notify.alert.device_reenrolled.left');
    const list = (await ana.get('/v1/family/alerts')).body;
    expect(list.items[0]).toMatchObject({ kind: 'device_reenrolled', device_id: avaLaptop.id, device_name: 'Ava’s laptop' });
    const json = JSON.stringify(list);
    for (const leak of [b.name, b.orgId, b.parents[0]!.displayName, b.children[0]!.id, b.children[0]!.displayName]) expect(json).not.toContain(leak);
  });
});

describe('CCc-4 family B: the computer joined, in-app only', () => {
  it('B’s alert (about the link, no device of its own) is in the bell as `.joined` and never emailed', async () => {
    await withScope(b.orgId, () =>
      withTx(env.deps.pool, (tx) =>
        alertsWriter.write(env.deps, tx, {
          organizationId: b.orgId,
          childId: b.children[0]!.id,
          kind: 'device_reenrolled',
          data: { device_name: 'Family PC' },
          dedupeKey: 'reenrolled:link:test',
          at: env.clock.now(),
        }),
      ),
    );
    expect(await notices(b.orgId)).toHaveLength(1);
    expect(await emailJobs(b.orgId)).toHaveLength(0);
    const ben = await login(env.app, b.parents[0]!.email, b.parents[0]!.password);
    const bell = (await ben.get('/v1/me/notifications')).body.items.map((i: { shaped?: { message_key: string } }) => i.shaped?.message_key);
    expect(bell).toContain('notify.alert.device_reenrolled.joined');
  });
});
