import { describe, expect, it } from 'vitest';
import { CHILD_DAY_PAST_DAYS, childDayDTO, childDayQuery } from '../src/index';

/** OK-130 (FR-32, FR-5): a child's day, a union on `tier`. */
const device = { device_id: '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d', name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-11-02T19:58:00.000Z' };
const base = {
  child_id: '6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  date: '2026-11-02',
  screen_time: 155,
  budget: { weekday: 'mon', minutes: 180, bonus_minutes: 0 },
  categories: [{ category: 'games', minutes: 70 }],
  devices: [device],
};
const detail = {
  ...base,
  tier: 'detail',
  apps: [
    { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70, rule_note: { kind: 'limit', minutes: 90 } },
    { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 40, rule_note: { kind: 'always_allowed' } },
    { app_id: 'com.apple.notes', name: 'Notes', category: 'other', minutes: 5, rule_note: null },
  ],
};
const category = { ...base, tier: 'category', rules: { limits: [{ rule_kind: 'app_limit', category: 'games' }], blocked_count: 1, always_allowed_count: 1 } };

describe('OK-130 AC1 ChildDayDTO', () => {
  it('detail: screen time, budget, apps with their rule note and minutes, devices', () => {
    expect(childDayDTO.safeParse(detail).success).toBe(true);
  });

  it('category: screen time, budget, categories, the rules without apps or per-app minutes, devices', () => {
    expect(childDayDTO.safeParse(category).success).toBe(true);
    expect(childDayDTO.safeParse({ ...category, apps: detail.apps }).success).toBe(false);
    expect(childDayDTO.safeParse({ ...category, rules: { ...category.rules, limits: [{ rule_kind: 'app_limit', category: 'games', app: 'com.discord' }] } }).success).toBe(false);
    expect(childDayDTO.safeParse({ ...category, rules: { ...category.rules, limits: [{ rule_kind: 'app_limit', category: 'games', minutes: 60 }] } }).success).toBe(false);
  });
});

describe('OK-130 AC6 the date', () => {
  it('is a calendar date or nothing; the API refuses later than today or older than 30 days', () => {
    expect(childDayQuery.safeParse({}).success).toBe(true);
    expect(childDayQuery.safeParse({ date: '2026-11-02' }).success).toBe(true);
    for (const date of ['2026-13-01', '2026-11-31', 'yesterday', '2026-11-2']) expect(childDayQuery.safeParse({ date }).success, date).toBe(false);
    expect(childDayQuery.safeParse({ date: '2026-11-02', tz: 'UTC' }).success).toBe(false);
    expect(CHILD_DAY_PAST_DAYS).toBe(30);
  });
});
