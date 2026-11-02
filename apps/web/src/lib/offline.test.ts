import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChildCardDTO, TodayDTO } from '@openkin/contracts';
import { ApiError } from './api';
import {
  OFFLINE_CONTEXT_KEY,
  SHELL_CACHE,
  TODAY_CACHE,
  TODAY_PATH,
  asChildToday,
  clearOfflineData,
  isOfflineError,
  offlineAsOf,
  readCachedToday,
  readOfflineContext,
  rememberOfflineContext,
  shellUrls,
} from './offline';

/** OK-149 AC4, AC5: what the page reads back from the service worker's cache, and how it forgets it. */

class MemoryStorage {
  readonly m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

function cacheStorage(entries: Record<string, Record<string, Response>>) {
  const stores = new Map(Object.entries(entries).map(([n, e]) => [n, new Map(Object.entries(e))]));
  return {
    stores,
    async keys() {
      return [...stores.keys()];
    },
    async delete(n: string) {
      return stores.delete(n);
    },
    async match(r: string, opts?: { cacheName?: string }) {
      const names = opts?.cacheName ? [opts.cacheName] : [...stores.keys()];
      for (const n of names) {
        const hit = stores.get(n)?.get(r);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
}

const maya: ChildCardDTO = {
  tier: 'detail',
  child_id: 'c1',
  date: '2026-11-02',
  used_minutes: 70,
  top_apps: [{ app_id: 'a', name: 'Minecraft', category: 'games', minutes: 40 }],
  display_name: 'Maya',
  color: 'amber',
  budget: { weekday: 'mon', minutes: 120, bonus_minutes: 15 },
  time_left: 65,
  state: 'normal',
  routine: null,
  paused_until: null,
  devices_line: [{ device_id: 'd1', name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-11-02T20:00:00Z' }],
  open_requests: [],
};
const sam: ChildCardDTO = {
  tier: 'category',
  child_id: 'c2',
  date: '2026-11-02',
  used_minutes: 30,
  categories: [{ category: 'social', minutes: 30 }],
  display_name: 'Sam',
  color: 'violet',
  budget: { weekday: 'mon', minutes: null, bonus_minutes: 0 },
  time_left: null,
  state: 'routine',
  routine: { name: 'Homework', until: '2026-11-02T22:00:00Z' },
  paused_until: null,
  devices_line: [],
  open_requests: [],
};
const TODAY: TodayDTO = { date: '2026-11-02', family_name: 'The Morenos', children: [maya, sam] };

describe('offline Today (OK-149)', () => {
  it('uses the same cache names and path as public/sw.js', () => {
    const sw = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8');
    expect(sw).toContain(`'${TODAY_CACHE}'`);
    expect(sw).toContain(`'${SHELL_CACHE}'`);
    expect(sw).toContain(`'${TODAY_PATH}'`);
    expect(TODAY_PATH).toBe('/v1/family/today');
  });

  it('reads the cached Today and when it was saved', async () => {
    const store = cacheStorage({
      [TODAY_CACHE]: { [TODAY_PATH]: new Response(JSON.stringify(TODAY), { headers: { 'x-openkin-saved-at': '2026-11-02T21:05:00.000Z' } }) },
    });
    expect(await readCachedToday(store)).toEqual({ today: TODAY, savedAt: '2026-11-02T21:05:00.000Z' });
  });

  it('reads nothing when there is no cache, no entry, no time or a broken entry', async () => {
    expect(await readCachedToday(undefined)).toBeNull();
    expect(await readCachedToday(cacheStorage({}))).toBeNull();
    expect(await readCachedToday(cacheStorage({ [TODAY_CACHE]: { [TODAY_PATH]: new Response(JSON.stringify(TODAY)) } }))).toBeNull();
    expect(
      await readCachedToday(cacheStorage({ [TODAY_CACHE]: { [TODAY_PATH]: new Response('{not json', { headers: { 'x-openkin-saved-at': '2026-11-02T21:05:00Z' } }) } })),
    ).toBeNull();
    expect(
      await readCachedToday(cacheStorage({ [TODAY_CACHE]: { [TODAY_PATH]: new Response('{"children":3}', { headers: { 'x-openkin-saved-at': '2026-11-02T21:05:00Z' } }) } })),
    ).toBeNull();
  });

  it('says the time Today was saved in the parent’s time zone: "16:05"', () => {
    expect(offlineAsOf('2026-11-02T21:05:00.000Z', 'America/Toronto')).toBe('16:05');
    expect(offlineAsOf('2026-11-02T21:05:00.000Z', 'Europe/Paris')).toBe('22:05');
  });

  it('turns a Today card into what the card renders; a teen’s card has no apps (FR-5)', () => {
    expect(asChildToday(maya)).toEqual({
      child_id: 'c1',
      date: '2026-11-02',
      used_minutes: 70,
      budget_minutes: 135,
      apps: [{ name: 'Minecraft', minutes: 40 }],
      routine_now: null,
      paused_until: null,
      devices: [{ id: 'd1', name: 'MacBook', os: 'macos', last_seen_at: '2026-11-02T20:00:00Z', online: true }],
    });
    const teen = asChildToday(sam);
    expect(teen.apps).toEqual([]);
    expect(teen.budget_minutes).toBeNull();
    expect(teen.routine_now).toEqual({ name: 'Homework', until: '2026-11-02T22:00:00Z' });
  });

  it('knows a dropped network from a server answer', () => {
    expect(isOfflineError(new ApiError(0, 'network_error', 'Failed to fetch', null))).toBe(true);
    expect(isOfflineError(new ApiError(401, 'unauthenticated', 'x', null))).toBe(false);
    expect(isOfflineError(new ApiError(500, 'http_500', 'x', null))).toBe(false);
    expect(isOfflineError(undefined)).toBe(false);
  });

  it('remembers the parent’s language and time zone for the offline page, and nothing else', () => {
    const storage = new MemoryStorage();
    rememberOfflineContext({ locale: 'fr-CA', timezone: 'America/Montreal' }, storage);
    expect(JSON.parse(storage.getItem(OFFLINE_CONTEXT_KEY)!)).toEqual({ locale: 'fr-CA', timezone: 'America/Montreal' });
    expect(readOfflineContext(storage)).toEqual({ locale: 'fr-CA', timezone: 'America/Montreal' });
    storage.setItem(OFFLINE_CONTEXT_KEY, '{"locale":"xx-YY","timezone":"Not/AZone"}');
    expect(readOfflineContext(storage)).toEqual({ locale: null, timezone: null });
    storage.setItem(OFFLINE_CONTEXT_KEY, 'garbage');
    expect(readOfflineContext(storage)).toEqual({ locale: null, timezone: null });
    expect(readOfflineContext(undefined)).toEqual({ locale: null, timezone: null });
  });

  it('forgets everything at sign-out: asks the worker, deletes every Openkin cache and the remembered language', async () => {
    const store = cacheStorage({
      [TODAY_CACHE]: { [TODAY_PATH]: new Response('{}') },
      [SHELL_CACHE]: { '/family': new Response('<html>') },
      'openkin-shell-v0': {},
      'someone-else': { '/x': new Response('x') },
    });
    const storage = new MemoryStorage();
    rememberOfflineContext({ locale: 'en-CA', timezone: 'America/Toronto' }, storage);
    const asked: unknown[] = [];
    await clearOfflineData({ caches: store, storage, worker: { postMessage: (m: unknown, ports?: MessagePort[]) => (asked.push(m), ports?.[0]?.postMessage({ cleared: true })) } });
    expect(asked).toEqual([{ type: 'clear' }]);
    expect(await store.keys()).toEqual(['someone-else']);
    expect(storage.getItem(OFFLINE_CONTEXT_KEY)).toBeNull();
  });

  it('still clears the caches when there is no worker, or it never answers', async () => {
    const store = cacheStorage({ [TODAY_CACHE]: { [TODAY_PATH]: new Response('{}') } });
    await clearOfflineData({ caches: store, storage: new MemoryStorage(), worker: { postMessage: () => undefined }, timeoutMs: 20 });
    expect(await store.keys()).toEqual([]);
    await expect(clearOfflineData({ caches: undefined, storage: undefined, worker: null })).resolves.toBeUndefined();
  });

  it('lists the page’s own static files for the shell: never the API, never another origin', () => {
    const origin = 'http://127.0.0.1:3000';
    expect(
      shellUrls(
        [
          `${origin}/_next/static/chunks/main.js`,
          `${origin}/_next/static/css/app.css`,
          `${origin}/brand/openkin-logo-color.svg`,
          `${origin}/icons/icon-192.png`,
          `${origin}/v1/family/today`,
          `${origin}/v1/me`,
          `${origin}/_next/image?url=x`,
          'https://example.com/_next/static/chunks/evil.js',
          `${origin}/_next/static/chunks/main.js`,
        ],
        origin,
      ),
    ).toEqual(['/family', '/manifest.webmanifest', '/_next/static/chunks/main.js', '/_next/static/css/app.css', '/brand/openkin-logo-color.svg', '/icons/icon-192.png']);
  });
});
