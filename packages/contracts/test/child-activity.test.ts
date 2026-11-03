import { describe, expect, it } from 'vitest';
import { ACTIVITY_FOOTER_FACTS, activityCategoryDTO, activityDTO, activityQuery } from '../src/index';

/** OK-136 (FR-43, FR-44, FR-46, FR-5): activity, a union on `tier`. */
const base = { child_id: '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b', range: 'today', from: '2026-11-02', to: '2026-11-02', footer_facts: ['messages_never_shown'] };
const detail = {
  ...base,
  tier: 'detail',
  total: 155,
  sites: [
    { domain: 'youtube.com', category: 'video', minutes: 30, visits: 4, blocked: false, attempts: 0 },
    { domain: 'roblox.com', category: 'games', minutes: null, visits: 0, blocked: true, attempts: 2 },
  ],
  apps: [{ app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70 }],
  devices: [{ device_id: '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d', name: 'MacBook', os: 'macos', online: false, last_seen_at: null }],
};
const category = {
  ...base,
  tier: 'category',
  badge: { age: 15 },
  teen_age: 13,
  total: 95,
  budget: { minutes: 120, bonus_minutes: 15 },
  categories: [
    { category: 'games', minutes: 60, pct: 63 },
    { category: 'communication', minutes: 35, pct: 37 },
  ],
  blocked_count: 2,
};

describe('OK-136 AC1 the detail variant', () => {
  it('sites with category, minutes, blocked and attempts; apps; videos only when the flag is on; devices; footer facts', () => {
    expect(activityDTO.safeParse(detail).success).toBe(true);
    expect(activityDTO.safeParse({ ...detail, videos: [{ title: 'How to build a redstone door', category: 'video', minutes: 14 }] }).success).toBe(true);
    expect([...ACTIVITY_FOOTER_FACTS]).toEqual(['messages_never_shown', 'ios_totals_only', 'android_sites_without_minutes']);
  });
});

describe('OK-136 AC2 the category variant has no app, site, video or blocked target key', () => {
  it('accepts the teen shape and refuses each forbidden key', () => {
    expect(activityDTO.safeParse(category).success).toBe(true);
    for (const extra of [{ sites: detail.sites }, { apps: detail.apps }, { videos: [] }, { blocked: [{ kind: 'site', target: 'reddit.com', count: 1 }] }]) {
      expect(activityCategoryDTO.safeParse({ ...category, ...extra }).success, Object.keys(extra)[0]).toBe(false);
    }
    expect(activityCategoryDTO.safeParse({ ...category, categories: [{ category: 'games', minutes: 60, pct: 63, app: 'com.discord' }] }).success).toBe(false);
  });
});

describe('OK-136 AC6 the range', () => {
  it('is today or 7d', () => {
    expect(activityQuery.parse({})).toEqual({ range: 'today' });
    expect(activityQuery.safeParse({ range: '7d' }).success).toBe(true);
    for (const range of ['week', '30d', '']) expect(activityQuery.safeParse({ range }).success, range).toBe(false);
  });
});
