import { describe, expect, it } from 'vitest';
import type { ChildDTO } from '@openkin/contracts';
import { translate, type Translate } from './i18n';
import { childRowDetail, changedFields, pendingChangeText, removeNameMatches, timezoneNote, whoLookedLine } from './childSettings';

/**
 * OK-158 — the Family tab and child settings, the pure part (FR-14, FR-47, FR-4; review S1-3):
 * each child's row, the edit as only the fields that changed, the downgrade banner (OK-142a), the
 * time zone note (CCb-7), and the who-looked lines (OK-132).
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-03T22:00:00.000Z'); // 17:00 in Toronto

const maya = {
  id: 'maya',
  display_name: 'Maya',
  birth_year: 2014,
  birth_month: 5,
  region: 'CA',
  jurisdiction: 'CA-QC',
  color: 'amber',
  age: 12,
  teen: false,
  devices: 1,
  language: 'fr-CA',
  timezone: 'America/Toronto',
  timezone_from: null,
} as unknown as ChildDTO;

describe('the Family tab rows (AC1)', () => {
  it('age, the teen badge and the device count', () => {
    expect(childRowDetail(en, maya)).toBe('12 years old · 1 device');
    expect(childRowDetail(en, { ...maya, age: 15, teen: true, devices: 2 })).toBe('15 years old · Teen · 2 devices');
    expect(childRowDetail(en, { ...maya, devices: 0 })).toBe('12 years old · No devices');
    expect(childRowDetail(fr, maya)).toBe('12 ans · 1 appareil');
  });
});

describe('the edit (AC2)', () => {
  it('sends only the fields that changed', () => {
    const base = { display_name: 'Maya', color: 'amber', language: 'fr-CA', timezone: 'America/Toronto', birth_year: 2014, birth_month: 5, jurisdiction: 'CA-QC' } as const;
    expect(changedFields(maya, { ...base })).toEqual({});
    expect(changedFields(maya, { ...base, color: 'teal', display_name: ' Maya ' })).toEqual({ color: 'teal' });
    expect(changedFields(maya, { ...base, timezone: 'Europe/Paris', birth_year: 2013 })).toEqual({ timezone: 'Europe/Paris', birth_year: 2013 });
  });
});

describe('a downgrade waiting to apply (AC3, OK-142a, OK-143)', () => {
  it('the banner sentence, then what it is waiting for', () => {
    const waiting = pendingChangeText(en, 'Sam', { id: 'p1', fields: ['birth_year'], requested_at: '2026-11-03T21:00:00.000Z', effective_at: null }, TZ);
    expect(waiting.title).toBe('This change makes Sam’s settings less private. Sam will be told, and it takes effect 7 days after Sam’s device shows it.');
    expect(waiting.status).toBe('Waiting for Sam’s device to show this change.');
    const dated = pendingChangeText(en, 'Sam', { id: 'p1', fields: ['birth_year'], requested_at: '2026-11-03T21:00:00.000Z', effective_at: '2026-11-11T05:00:00.000Z' }, TZ);
    expect(dated.status).toBe('It takes effect on 11 Nov.');
    expect(pendingChangeText(fr, 'Sam', { id: 'p1', fields: ['birth_year'], requested_at: '2026-11-03T21:00:00.000Z', effective_at: null }, TZ).status).toBe(
      'En attente que l’appareil de Sam affiche ce changement.',
    );
  });

  it('CCc-2: a tombstone hold is not the parent’s edit (EN, FR)', () => {
    const p = { id: 'p2', fields: ['birth_year'], requested_at: '2026-11-03T21:00:00.000Z', effective_at: null, reason: 'tombstone' } as const;
    expect(pendingChangeText(en, 'Una', { ...p, fields: [...p.fields] }, TZ).title).toBe(
      'This computer was recently used for an older child, so Una’s settings stay more private for now. They change 7 days after Una’s device shows this. This can’t be cancelled.',
    );
    const fr1 = pendingChangeText(fr, 'Una', { ...p, fields: [...p.fields] }, TZ).title;
    expect(fr1).not.toBe('fam.set.pendingTombstone');
    expect(fr1).toContain('Una');
    expect(fr1).not.toContain('Ce changement rend');
  });
});

describe('a time zone edit (CCb-7)', () => {
  it('says the day follows the new zone from tomorrow', () => {
    expect(timezoneNote(en, 'Maya', { tz: 'Europe/Paris', effective_at: '2026-11-04T05:00:00.000Z' })).toBe('Maya’s day will follow Paris time from tomorrow.');
    expect(timezoneNote(en, 'Maya', { tz: 'America/Los_Angeles', effective_at: '2026-11-04T05:00:00.000Z' })).toBe('Maya’s day will follow Los Angeles time from tomorrow.');
    expect(timezoneNote(en, 'Maya', null)).toBeNull();
  });
});

describe('who looked (AC4, OK-132)', () => {
  it('a view: who, which page, when', () => {
    expect(whoLookedLine(en, 'Maya', { kind: 'view', viewer_name: 'Ana', surface: 'day', at: '2026-11-03T21:07:00.000Z' }, TZ, NOW)).toBe('Ana looked at Maya’s day at 16:07');
    expect(whoLookedLine(en, 'Maya', { kind: 'view', viewer_name: 'Marc', surface: 'activity', at: '2026-11-02T21:07:00.000Z' }, TZ, NOW)).toBe(
      'Marc looked at Maya’s activity on 2 Nov at 16:07',
    );
    expect(whoLookedLine(fr, 'Maya', { kind: 'view', viewer_name: 'Ana', surface: 'day', at: '2026-11-03T21:07:00.000Z' }, TZ, NOW)).toBe('Ana a regardé la journée de Maya à 16:07');
  });
  it('a parent by their first name, as the board writes it', () => {
    expect(whoLookedLine(en, 'Maya', { kind: 'view', viewer_name: 'Ana Moreno', surface: 'day', at: '2026-11-03T21:07:00.000Z' }, TZ, NOW)).toBe('Ana looked at Maya’s day at 16:07');
  });
  it('a change: which fields, never their values', () => {
    expect(whoLookedLine(en, 'Maya', { kind: 'change', field_names: ['birth_year'], at: '2026-11-02T15:00:00.000Z' }, TZ, NOW)).toBe('Birth year changed on 2 Nov');
    expect(whoLookedLine(en, 'Maya', { kind: 'change', field_names: ['display_name', 'color'], at: '2026-11-02T15:00:00.000Z' }, TZ, NOW)).toBe('Name and colour changed on 2 Nov');
    expect(whoLookedLine(fr, 'Maya', { kind: 'change', field_names: ['birth_year'], at: '2026-11-02T15:00:00.000Z' }, TZ, NOW)).toBe('Changement le 2 Nov : Année de naissance');
  });
});

describe('the Remove dialog’s typed name (OK-144b AC2)', () => {
  it('enables Remove only for the child’s name as written (spaces around it ignored)', () => {
    expect(removeNameMatches('Maya', 'Maya')).toBe(true);
    expect(removeNameMatches('  Maya ', 'Maya')).toBe(true);
    expect(removeNameMatches('maya', 'Maya')).toBe(false);
    expect(removeNameMatches('Mayа', 'Maya')).toBe(false); // a Cyrillic a
    expect(removeNameMatches('Noah', 'Noa')).toBe(false);
    expect(removeNameMatches('', 'Maya')).toBe(false);
    // The same name typed composed or decomposed (a French keyboard, a pasted name).
    expect(removeNameMatches('Léa', 'Léa')).toBe(true);
  });
});
