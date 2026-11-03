import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enrollDevice, makeFamily, type FamilyFixture } from './fixtures';
import { Client, TEST_DB, login, testEnv, type TestEnv } from './helpers';

/** As an operator would through /platform: the migration owner (the API's roles can't write flags). */
async function asOwner(text: string) {
  const c = new pg.Client({ connectionString: TEST_DB });
  await c.connect();
  try {
    await c.query(text);
  } finally {
    await c.end();
  }
}

/**
 * OK-145 (PRD FR-17, FR-18, FR-57; architecture §4.3 `config_flags`, §5 `GET /v1/family`): the
 * Connect devices screen's server side. Platform availability comes from `config_flags`, so
 * turning a flag on changes the label with no deploy; each device carries its last heartbeat and
 * whether it is online (a heartbeat within 10 minutes, twice the interval).
 */

let env: TestEnv;
let f: FamilyFixture;
let ana: Client;

afterAll(() => env.close());
beforeAll(async () => {
  env = await testEnv();
  f = await makeFamily(env.deps, {
    name: 'The Morenos',
    parents: ['Ana'],
    consent: 'verified',
    children: [
      { name: 'Maya', birthYear: 2014, birthMonth: 5 },
      { name: 'Leo', birthYear: 2017, birthMonth: 9 },
    ],
  });
  ana = await login(env.app, f.parents[0]!.email, f.parents[0]!.password);
});

describe('OK-145 AC1 platforms from config_flags', () => {
  it('GET /v1/family says which platforms can connect: computers now, phones soon, Chromebooks later', async () => {
    const r = await ana.get('/v1/family');
    expect(r.status).toBe(200);
    expect(r.body.platforms).toEqual({ computer: 'available', android: 'coming_soon', ios: 'coming_soon', chromebook: 'coming_later' });
  });

  it('turning a flag on changes the answer with no deploy, and back', async () => {
    await asOwner(`UPDATE config_flags SET value = '"available"' WHERE key = 'platform_availability' AND jurisdiction = 'ZZ' AND platform = 'android'`);
    try {
      expect((await ana.get('/v1/family')).body.platforms.android).toBe('available');
    } finally {
      await asOwner(`UPDATE config_flags SET value = '"coming_soon"' WHERE key = 'platform_availability' AND jurisdiction = 'ZZ' AND platform = 'android'`);
    }
    expect((await ana.get('/v1/family')).body.platforms.android).toBe('coming_soon');
  });

  it('is global configuration: the API reads it and can’t write it', async () => {
    expect((await env.deps.pool.query(`SELECT count(*)::int AS n FROM config_flags WHERE key = 'platform_availability'`)).rows[0].n).toBe(4);
    await expect(env.deps.pool.query(`UPDATE config_flags SET value = '"available"'`)).rejects.toThrow(/permission denied/);
    await expect(env.deps.pool.query(`INSERT INTO config_flags (key, jurisdiction, platform, value) VALUES ('x', 'ZZ', 'any', 'true')`)).rejects.toThrow(/permission denied/);
  });
});

describe('OK-145 AC3 devices online and last seen', () => {
  it('lists each device with its last heartbeat, online within 10 minutes', async () => {
    const mac = await enrollDevice(env.deps, f.children[0]!);
    const pc = await enrollDevice(env.deps, f.children[0]!);
    // Relative to the API's clock (the test clock, which the database's follows, CC-1).
    const now = env.deps.now().getTime();
    await env.sys.query(`UPDATE devices SET name = 'MacBook', last_seen_at = $2 WHERE id = $1`, [mac.id, new Date(now - 9 * 60_000)]);
    await env.sys.query(`UPDATE devices SET name = 'Windows laptop', last_seen_at = $2 WHERE id = $1`, [pc.id, new Date(now - 2 * 3600_000)]);
    const r = await ana.get('/v1/family/devices');
    expect(r.status).toBe(200);
    const byName: Record<string, { last_seen_at: string }> = Object.fromEntries((r.body.items as { name: string; last_seen_at: string }[]).map((d) => [d.name, d]));
    expect(byName.MacBook).toMatchObject({ child_id: f.children[0]!.id, online: true });
    expect(byName['Windows laptop']).toMatchObject({ online: false });
    expect(now - Date.parse(byName['Windows laptop']!.last_seen_at)).toBe(2 * 3600_000);
  });

  it('a device that has never sent a heartbeat is connected, not online, with no last seen', async () => {
    const d = await enrollDevice(env.deps, f.children[1]!);
    await env.sys.query(`UPDATE devices SET last_seen_at = NULL WHERE id = $1`, [d.id]);
    const item = (await ana.get('/v1/family/devices')).body.items.find((x: { id: string }) => x.id === d.id);
    expect(item).toMatchObject({ child_id: f.children[1]!.id, online: false, last_seen_at: null });
  });
});
