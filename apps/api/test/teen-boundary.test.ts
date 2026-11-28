import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withScope } from '../src/db/tenant-scope';
import { childForTier, tierAt } from '../src/modules/visibility';
import { deviceInject, enrollDevice, makeFamily, type EnrolledDevice, type FamilyFixture, nextSeq } from './fixtures';
import { Client, login, testEnv, type TestEnv } from './helpers';

/**
 * Counsel F2 / CR2-9: the teen boundary is monotonic per child. Once a child has reached the
 * category tier, no edit of the birth date or the jurisdiction moves them back to the detail
 * tier (a downgrade is OK-142a's explicit pending change, not an edit). A boundary not yet
 * reached may move either way; any boundary may move earlier.
 */

let env: TestEnv;
let f: FamilyFixture;
let ana: Client;
let sam: string;
let leo: string;
let samDevice: EnrolledDevice;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  // 3 Nov 2026 in Toronto. Sam (Nov 2013, CA) has been a teen since 1 Nov 2026.
  env.clock.t = new Date('2026-11-03T14:00:00Z').getTime();
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Sam', birthYear: 2013, birthMonth: 11, jurisdiction: 'CA' },
      { name: 'Leo', birthYear: 2017, birthMonth: 9, jurisdiction: 'CA' },
    ],
  });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
  sam = f.children[0]!.id;
  leo = f.children[1]!.id;
  samDevice = await enrollDevice(env.deps, f.children[0]!, undefined, { name: 'Sam’s laptop', os: 'windows' });
});

const boundary = async (id: string) => (await env.sys.query('SELECT category_tier_from::text AS d FROM child_profiles WHERE user_id = $1', [id])).rows[0].d as string;
const tier = async (id: string) => tierAt(await withScope(f.orgId, () => childForTier(env.deps.pool, id)), env.clock.now());

describe('counsel F2 a teen stays a teen whatever the edit', () => {
  // OK-142a: a downgrading edit is now held as a pending change (202), the profile unchanged.
  it('moving Sam to CA-QC (teen age 14) keeps the boundary he has reached', async () => {
    expect(await tier(sam)).toBe('category');
    const r = await ana.req('PATCH', `/v1/family/children/${sam}`, { region: 'CA-QC' });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.child.teen).toBe(true);
    expect(await boundary(sam)).toBe('2026-11-01');
    expect(await tier(sam)).toBe('category');
  });

  it('“correcting” the birth year by +1 keeps it too', async () => {
    expect((await ana.req('PATCH', `/v1/family/children/${sam}`, { birth_year: 2014 })).status).toBe(202);
    expect(await boundary(sam)).toBe('2026-11-01');
    expect(await tier(sam)).toBe('category');
  });

  it('the next upload stores no detail, and the database guard still refuses Sam’s detail', async () => {
    const r = await deviceInject(env, samDevice, {
      method: 'POST',
      url: '/v1/device/usage',
      payload: { schema: 'usage.v1', seq: nextSeq(), sent_at: env.clock.iso(), days: [{ local_date: '2026-11-02', total_minutes: 30, categories: [], apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', minutes: 30 }] }] },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(JSON.parse(r.body).stored.apps).toBe(0);
    await expect(
      withScope(f.orgId, () =>
        env.deps.pool.query(
          `INSERT INTO usage_app_days (organization_id, child_id, device_id, local_date, app_id, app_name, category, minutes) VALUES ($1, $2, $3, '2026-11-02', 'com.mojang.minecraft', 'Minecraft', 'games', 30)`,
          [f.orgId, sam, samDevice.id],
        ),
      ),
    ).rejects.toThrow('teen_detail_forbidden');
  });

  it('a raw UPDATE cannot move a reached boundary later either (the trigger is the rule)', async () => {
    await env.sys.query(`UPDATE child_profiles SET jurisdiction = 'CA-QC', birth_year = 2015 WHERE user_id = $1`, [sam]);
    expect(await boundary(sam)).toBe('2026-11-01');
  });
});

describe('counsel F2 a boundary not yet reached may still move', () => {
  it('Leo’s boundary moves earlier and later while he is under it', async () => {
    expect(await boundary(leo)).toBe('2030-09-01');
    expect((await ana.req('PATCH', `/v1/family/children/${leo}`, { region: 'CA-QC' })).status).toBe(200);
    expect(await boundary(leo)).toBe('2031-09-01');
    expect((await ana.req('PATCH', `/v1/family/children/${leo}`, { region: 'CA' })).status).toBe(200);
    expect(await boundary(leo)).toBe('2030-09-01');
  });
});
