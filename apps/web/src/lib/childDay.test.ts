import { describe, expect, it } from 'vitest';
import type { ChildDayCategoryDTO, ChildDayDetailDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { dayDevicesLine, dayMeter, dayTitle, nothingUsed, ruleNoteText, screenTimeText, teenRuleLines } from './childDay';

/**
 * OK-131 — a child's day, the pure part (FR-32, FR-5, NFR-15, NFR-16; board ChildDay.dc.html):
 * "Maya's day", "Screen time 2 h 35 of 3 h" and its meter's text value, each app's rule note,
 * the devices line, a teen's rules without per-app minutes, and the empty day.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-02T21:00:00.000Z'); // 16:00 in Toronto

const base = {
  child_id: '00000000-0000-4000-8000-000000000001',
  date: '2026-11-02',
  screen_time: 155,
  budget: { weekday: 'mon' as const, minutes: 180, bonus_minutes: 0 },
  categories: [
    { category: 'games' as const, minutes: 70 },
    { category: 'video' as const, minutes: 45 },
  ],
  devices: [
    { device_id: '00000000-0000-4000-8000-0000000000d1', name: 'MacBook', os: 'macos', online: true, last_seen_at: '2026-11-02T20:59:00.000Z' },
    { device_id: '00000000-0000-4000-8000-0000000000d2', name: 'iPhone', os: 'ios', online: false, last_seen_at: '2026-11-02T20:56:00.000Z' },
  ],
};
const maya: ChildDayDetailDTO = {
  tier: 'detail',
  ...base,
  apps: [
    { app_id: 'com.mojang.minecraft', name: 'Minecraft', category: 'games', minutes: 70, rule_note: { kind: 'limit', minutes: 90 } },
    { app_id: 'org.khanacademy.app', name: 'Khan Academy', category: 'school', minutes: 40, rule_note: { kind: 'always_allowed' } },
    { app_id: 'com.roblox.client', name: 'Roblox', category: 'games', minutes: 0, rule_note: { kind: 'blocked' } },
    { app_id: 'com.google.chrome', name: 'Chrome', category: 'browsing', minutes: 12, rule_note: null },
  ],
};
const sam: ChildDayCategoryDTO = {
  tier: 'category',
  ...base,
  budget: { weekday: 'mon', minutes: 240, bonus_minutes: 15 },
  rules: { limits: [{ rule_kind: 'app_limit', category: 'games' }], blocked_count: 2, always_allowed_count: 1 },
};

describe('a child’s day (OK-131)', () => {
  it('names the day after the child', () => {
    expect(dayTitle(en, 'Maya')).toBe('Maya’s day');
    expect(dayTitle(fr, 'Maya')).toBe('La journée de Maya');
  });

  it('AC1: screen time against the day’s budget, with the bonus, and the meter’s text value', () => {
    expect(screenTimeText(en, maya)).toBe('2 h 35 of 3 h');
    expect(screenTimeText(fr, maya)).toBe('2 h 35 sur 3 h');
    expect(screenTimeText(en, sam)).toBe('2 h 35 of 4 h 15');
    expect(screenTimeText(en, { ...maya, budget: { weekday: 'mon', minutes: null, bonus_minutes: 0 } })).toBe('2 h 35 · No limit today');
    const m = dayMeter(en, maya)!;
    expect(m).toMatchObject({ max: 180, now: 155 });
    expect(m.valueText).toBe('2 hours 35 minutes used of 3 hours');
    expect(dayMeter(en, { ...maya, screen_time: 200 })!.now).toBe(180);
    expect(dayMeter(en, { ...maya, budget: { weekday: 'mon', minutes: null, bonus_minutes: 0 } })).toBeNull();
  });

  it('AC1: each app’s rule note, as the board writes it', () => {
    expect(ruleNoteText(en, { kind: 'limit', minutes: 90 })).toBe('Limit 1 h 30 a day');
    expect(ruleNoteText(en, { kind: 'always_allowed' })).toBe('Always allowed');
    expect(ruleNoteText(en, { kind: 'blocked' })).toBe('Not allowed');
    expect(ruleNoteText(en, null)).toBeNull();
    expect(ruleNoteText(fr, { kind: 'limit', minutes: 90 })).toBe('Limite de 1 h 30 par jour');
    expect(ruleNoteText(fr, { kind: 'always_allowed' })).toBe('Toujours permis');
  });

  it('AC1: the devices line: online, or when each was last seen', () => {
    expect(dayDevicesLine(en, maya.devices, TZ, NOW)).toBe('MacBook online · iPhone last seen 4 min ago');
    const earlier = [{ ...maya.devices[1]!, last_seen_at: '2026-11-02T14:05:00.000Z' }];
    expect(dayDevicesLine(en, earlier, TZ, NOW)).toMatch(/^iPhone last seen at 0?9:05/);
    expect(dayDevicesLine(en, [{ ...maya.devices[1]!, last_seen_at: null }], TZ, NOW)).toBe('iPhone not seen yet');
    expect(dayDevicesLine(en, [], TZ, NOW)).toBe('');
    expect(dayDevicesLine(fr, maya.devices, TZ, NOW)).toBe('MacBook en ligne · iPhone vu il y a 4 min');
  });

  it('AC2: a teen’s rules read by category and count, never an app or its minutes', () => {
    const lines = teenRuleLines(en, sam.rules);
    expect(lines).toEqual(['Games has a time limit', '2 apps not allowed', '1 app always allowed']);
    expect(teenRuleLines(en, { limits: [], blocked_count: 0, always_allowed_count: 0 })).toEqual([]);
    expect(teenRuleLines(fr, sam.rules)).toEqual(['Jeux : une limite de temps', '2 applications non permises', '1 application toujours permise']);
  });

  it('AC3: a day with no use is empty', () => {
    expect(nothingUsed(maya)).toBe(false);
    expect(nothingUsed({ ...maya, screen_time: 0, apps: [], categories: [] })).toBe(true);
    expect(nothingUsed({ ...sam, screen_time: 0, categories: [] })).toBe(true);
  });
});
