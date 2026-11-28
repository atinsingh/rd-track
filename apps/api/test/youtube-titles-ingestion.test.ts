import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, testEnv, type TestEnv } from './helpers';

/**
 * Wave B finding (OK-136 notes; LQ-2, NFR-18 (e), OK-140): ingestion keeps YouTube titles by the
 * **child's** stored flag (`child_profiles.youtube_titles`), the same rule every read uses: a
 * jurisdiction turning titles on later doesn't start storing them for a child created before.
 * Since the Batch 2b gate (CR2c-3) the jurisdiction's flag must be on too: it is the regional kill
 * switch (`youtube-titles-region.test.ts`).
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
let env: TestEnv;
let fam: FamilyFixture;
let maya: EnrolledDevice;
let leo: EnrolledDevice;
let seq = 1;
let owner: pg.Client;

async function upload(d: EnrolledDevice) {
  const body = {
    schema: 'usage.v1',
    seq: seq++,
    sent_at: env.clock.iso(),
    days: [
      {
        local_date: '2026-11-02',
        total_minutes: 30,
        categories: [{ category: 'video', minutes: 30 }],
        videos: [{ title: 'How to build a redstone door', category: 'video', minutes: 14, started_at: '2026-11-02T15:00:00Z' }],
      },
    ],
  };
  const res = await deviceInject(env, d, { method: 'POST', url: '/v1/device/usage', payload: body });
  expect(res.statusCode, res.body).toBe(200);
  return JSON.parse(res.body);
}
const titles = async (childId: string) => (await env.sys.query(`SELECT count(*)::int AS n FROM video_views WHERE child_id = $1`, [childId])).rows[0].n as number;

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  fam = await makeFamily(env.deps, {
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA' },
      { name: 'Leo', birthYear: 2017, birthMonth: 9, jurisdiction: 'CA' },
    ],
  });
  maya = await connectChildDevice(env, fam, fam.children[0]!.id, { name: 'MacBook' });
  leo = await connectChildDevice(env, fam, fam.children[1]!.id, { name: 'Leo laptop' });
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
});
afterAll(async () => {
  await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = NULL WHERE code = 'CA'`);
  await owner.end();
  await env.close();
});

describe('YouTube titles are stored by the child’s own flag', () => {
  it('the jurisdiction on, the child off (created before it turned on): no title is stored', async () => {
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = 'CA'`);
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = false WHERE user_id = $1`, [fam.children[1]!.id]);
    await upload(leo);
    expect(await titles(fam.children[1]!.id)).toBe(0);
  });

  it('the child on (and the jurisdiction on, CR2c-3): titles are stored (and shown)', async () => {
    await owner.query(`UPDATE jurisdiction_rules SET youtube_titles = true WHERE code = 'CA'`);
    await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [fam.children[0]!.id]);
    await upload(maya);
    expect(await titles(fam.children[0]!.id)).toBe(1);
  });
});
