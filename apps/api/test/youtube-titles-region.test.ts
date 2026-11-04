import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, deviceInject, makeFamily, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { TEST_DB, login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate, code review 2 CR2c-3 (LQ-2, FR-43b, NFR-18 (e)): the regional YouTube-titles
 * flag is again a kill switch. Titles are stored and shown only when BOTH the child's own flag
 * (set at creation, OK-140; wave C's ingestion fix keeps it) AND the child's jurisdiction's flag
 * now are on. Turning the region off stops new storage and hides what is stored, with no code
 * change ("Flag off → tab absent and ingestion drops titles").
 */
const NOW = Date.parse('2026-11-02T20:00:00Z');
let env: TestEnv;
let fam: FamilyFixture;
let ana: Client;
let maya: EnrolledDevice;
let seq = 1;
let owner: pg.Client;

const MAYA = () => fam.children[0]!.id;
async function upload(title: string, date = '2026-11-02') {
  const body = {
    schema: 'usage.v1',
    seq: seq++,
    sent_at: env.clock.iso(),
    days: [{ local_date: date, total_minutes: 30, categories: [{ category: 'video', minutes: 30 }], videos: [{ title, category: 'video', minutes: 14, started_at: `${date}T15:00:00Z` }] }],
  };
  const res = await deviceInject(env, maya, { method: 'POST', url: '/v1/device/usage', payload: body });
  expect(res.statusCode, res.body).toBe(200);
}
const stored = async () => (await env.sys.query(`SELECT title FROM video_views WHERE child_id = $1 ORDER BY title`, [MAYA()])).rows.map((r: { title: string }) => r.title);
const region = (on: boolean | null) => owner.query(`UPDATE jurisdiction_rules SET youtube_titles = $1 WHERE code = 'CA'`, [on]);

beforeAll(async () => {
  env = await testEnv();
  env.clock.t = NOW;
  owner = new pg.Client({ connectionString: TEST_DB });
  await owner.connect();
  fam = await makeFamily(env.deps, { parents: ['Ana'], consent: 'verified', children: [{ name: 'Maya', birthYear: 2016, birthMonth: 5, jurisdiction: 'CA' }] });
  maya = await connectChildDevice(env, fam, MAYA(), { name: 'MacBook' });
  ana = await login(env.app, fam.parents[0]!.email, fam.parents[0]!.password);
  await env.sys.query(`UPDATE child_profiles SET youtube_titles = true WHERE user_id = $1`, [MAYA()]);
});
afterAll(async () => {
  await region(null);
  await owner.end();
  await env.close();
});
beforeEach(async () => {
  await owner.query(`DELETE FROM video_views`);
});

describe('CR2c-3 the region’s flag AND the child’s flag', () => {
  it('the child on, the region off: ingestion drops the titles', async () => {
    await region(false);
    await upload('Redstone door');
    expect(await stored()).toEqual([]);
  });

  it('both on: stored and shown; the region turned off: nothing new stored, what is stored hidden, the transparency drops it', async () => {
    await region(true);
    await upload('Redstone door');
    expect(await stored()).toEqual(['Redstone door']);
    const on = await ana.get(`/v1/family/children/${MAYA()}/activity?range=today`);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.videos).toEqual([{ title: 'Redstone door', category: 'video', minutes: 14 }]);
    const seesOn = (await ana.get(`/v1/family/children/${MAYA()}/transparency`)).body;
    expect(seesOn.parent_sees).toContain('youtube_titles');

    // Counsel answers B for the region: the flag goes off, with no code change.
    await region(false);
    await upload('Piston tutorial', '2026-11-01');
    expect(await stored()).toEqual(['Redstone door']);
    const off = await ana.get(`/v1/family/children/${MAYA()}/activity?range=today`);
    expect(off.body).not.toHaveProperty('videos');
    expect(JSON.stringify(off.body)).not.toContain('Redstone');
    const mirror = await deviceInject(env, maya, { method: 'GET', url: '/v1/device/activity?range=today' });
    expect(mirror.body).not.toContain('Redstone');
    const seesOff = (await ana.get(`/v1/family/children/${MAYA()}/transparency`)).body;
    expect(seesOff.parent_sees).not.toContain('youtube_titles');
  });
});
