import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectChildDevice, makeFamily, nextSeq, signedHeaders, type EnrolledDevice, type FamilyFixture } from './fixtures';
import { login, testEnv, type Client, type TestEnv } from './helpers';

/**
 * Batch 2b gate, code review 1 CR1c-3 (mutant X1 survived): a teen's `limit_reached` alert is
 * one per category, and its dedupe key holds the category, never an app id (FR-5, ADR-0006). The
 * writer keys it so, and the database refuses a category-tier limit alert whose key ends in
 * anything but a category (migration 125).
 */
const START = Date.parse('2026-10-26T13:00:00Z');
let env: TestEnv;
let a: FamilyFixture;
let ana: Client;
let sam: EnrolledDevice;

beforeAll(async () => {
  env = await testEnv();
  a = await makeFamily(env.deps, { name: 'The Alpha family', parents: ['Ana'], consent: 'verified', children: [{ name: 'Sam', birthYear: 2013, birthMonth: 1 }] });
  ana = await login(env.app, a.parents[0]!.email, a.parents[0]!.password);
  sam = await connectChildDevice(env, a, a.children[0]!.id, { name: 'Sam laptop' });
});
afterAll(() => env.close());
beforeEach(async () => {
  env.clock.t = START;
  await env.sys.query(`DELETE FROM family_alerts`);
});

const SAM = () => a.children[0]!.id;
async function upload(d: EnrolledDevice, body: unknown) {
  const url = '/v1/device/usage';
  const res = await env.app.inject({ method: 'POST', url, payload: JSON.stringify(body), headers: { 'content-type': 'application/json', ...signedHeaders(env, d, 'POST', url, body) } });
  return res.statusCode;
}
const usage = (events: object[]) => ({
  schema: 'usage.v1',
  seq: nextSeq(),
  sent_at: env.clock.iso(),
  days: [{ local_date: '2026-10-26', total_minutes: 95, categories: [{ category: 'games', minutes: 90 }], limit_events: events }],
});

describe('CR1c-3 a teen’s limit alert is keyed by category', () => {
  it('two limited Games apps reached the same day: one alert, its key `…:app_limit:games`, no app id anywhere in the row', async () => {
    const cur = await ana.get(`/v1/family/children/${SAM()}/rules`);
    const put = await ana.put(`/v1/family/children/${SAM()}/rules`, {
      rules: { ...cur.body.document, app_limits: [{ app: 'com.mojang.minecraft', minutes: 60 }, { app: 'com.roblox.client', minutes: 30 }] },
      version: cur.body.version,
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const rev = put.body.revision as number;
    expect(await upload(sam, usage([{ rule: 'app_limit', rule_index: 0, revision: rev, at: '2026-10-26T12:30:00Z' }]))).toBe(200);
    expect(await upload(sam, usage([{ rule: 'app_limit', rule_index: 1, revision: rev, at: '2026-10-26T12:40:00Z' }]))).toBe(200);
    const rows = (await env.sys.query(`SELECT dedupe_key, data, tier_at_write FROM family_alerts WHERE child_id = $1 AND kind = 'limit_reached'`, [SAM()])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupe_key).toBe(`limit_reached:${SAM()}:2026-10-26:app_limit:games`);
    expect(JSON.stringify(rows)).not.toMatch(/minecraft|roblox/);
  });

  it('the database refuses a category-tier limit alert whose key holds an app id (the backstop)', async () => {
    const bad = env.sys.query(
      `INSERT INTO family_alerts (organization_id, child_id, kind, data, tier_at_write, dedupe_key, created_at)
       VALUES ($1, $2, 'limit_reached', '{"rule_kind":"app_limit","category":"games"}', 'category', $3, now())`,
      [a.orgId, SAM(), `limit_reached:${SAM()}:2026-10-26:app_limit:com.mojang.minecraft`],
    );
    await expect(bad).rejects.toThrow(/family_alerts_category_key/);
    // A category key, and a daily budget, are fine.
    for (const key of [`limit_reached:${SAM()}:2026-10-27:app_limit:games`, `limit_reached:${SAM()}:2026-10-27:daily_budget`]) {
      await env.sys.query(
        `INSERT INTO family_alerts (organization_id, child_id, kind, data, tier_at_write, dedupe_key, created_at) VALUES ($1, $2, 'limit_reached', '{"rule_kind":"daily_budget"}', 'category', $3, now())`,
        [a.orgId, SAM(), key],
      );
    }
  });
});
