import { afterEach, describe, expect, it } from 'vitest';
import { matchLocale } from '@openkin/contracts';
import { formatMoney, formatNumber, formatPercent, formatPrice } from './format';
import { t, translate } from './i18n';
import { applyDocumentLang, setLocale } from './locale';
import { en } from './messages/en';
import { fr } from './messages/fr';
import { centsToInput, parseHoursInput, parseMoneyInput, parsePercentBp } from './money';
import { formatDayLabel, formatHour, formatRelative, formatTime, weekdayShort } from './time';

afterEach(() => setLocale('en-GB'));

const at = Date.parse('2026-10-28T13:05:00Z');
/** French puts (narrow) non-breaking spaces in numbers and before % and $; compare them as spaces. */
const sp = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

describe('locales', () => {
  it('picks the closest supported locale from the browser', () => {
    expect(matchLocale(['fr-CA', 'en'])).toBe('fr-CA');
    expect(matchLocale(['fr-BE'])).toBe('fr-CA');
    expect(matchLocale(['en-NZ'])).toBe('en-US');
    expect(matchLocale(['de-DE', 'en-GB'])).toBe('en-GB');
    expect(matchLocale(['de-DE'])).toBeNull();
  });

  it('writes dates, times, numbers and money the way the locale does', () => {
    setLocale('fr-CA');
    expect(sp(formatDayLabel('2026-10-28'))).toBe('mer. 28 oct. 2026');
    expect(sp(formatTime(at, 'America/Toronto'))).toBe('09 h 05');
    expect(sp(formatMoney(123450, 'CAD'))).toBe('1 234,50 $');
    expect(formatNumber(7.25)).toBe('7,25');
    expect(sp(formatPercent(42))).toBe('42 %');
    expect(weekdayShort(1)).toBe('lun.');
    setLocale('en-US');
    expect(formatDayLabel('2026-10-28')).toBe('Wed, Oct 28, 2026');
    expect(formatTime(at, 'America/Toronto')).toBe('9:05 AM');
    expect(formatHour(at, 'America/Toronto')).toBe('9 AM');
    expect(formatPrice(500, 'USD')).toBe('$5');
    expect(formatMoney(123450)).toBe('$1,234.50');
    setLocale('en-GB');
    expect(formatHour(at, 'America/Toronto')).toBe('09');
  });

  it('reads amounts typed the local way, and never mistakes a decimal comma for thousands', () => {
    setLocale('fr-CA');
    expect(parseMoneyInput('1 234,50')).toBe(123_450);
    expect(parseMoneyInput('12,5')).toBe(1250);
    expect(parseMoneyInput('12.5')).toBe(1250);
    expect(parseHoursInput('1,5')).toBe(1.5);
    expect(parsePercentBp('8,25 %')).toBe(825);
    expect(centsToInput(123450)).toBe('1234,50');
    setLocale('en-US');
    expect(parseMoneyInput('1,234.50')).toBe(123_450);
    expect(parseHoursInput('1,5')).toBeNull();
    expect(centsToInput(123450)).toBe('1234.50');
  });

  it('says relative times in the language', () => {
    setLocale('fr-CA');
    const now = Date.parse('2026-10-28T15:00:00Z');
    expect(formatRelative('2026-10-28T14:59:30Z', 'UTC', now)).toBe('à l’instant');
    expect(sp(formatRelative('2026-10-28T09:00:00Z', 'UTC', now))).toBe('Aujourd’hui 09 h 00');
  });
});

describe('translations', () => {
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it('French has every key, filled in, with the same placeholders', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(fr[key], key).toBeTruthy();
      expect(placeholders(fr[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('fills placeholders and follows the current language', () => {
    expect(translate('fr', 'notifications.unread', { n: 3 })).toBe('3 non lues');
    setLocale('fr-FR');
    expect(t('nav.myDay')).toBe('Ma journée');
    setLocale('en-CA');
    expect(t('nav.myDay')).toBe('My day');
  });

});

describe('declared language (WCAG 3.1.1, BUG-2)', () => {
  it('writes the locale on <html lang>', () => {
    const doc = { documentElement: { lang: 'en' } } as unknown as Document;
    applyDocumentLang('fr-CA', doc);
    expect(doc.documentElement.lang).toBe('fr-CA');
    applyDocumentLang('en-US', doc);
    expect(doc.documentElement.lang).toBe('en-US');
    expect(() => applyDocumentLang('fr-CA', undefined)).not.toThrow();
  });
});

describe('accessible names contain the visible label (WCAG 2.5.3, BUG-3)', () => {
  it('the brand link and the Jump to button, in both languages', () => {
    for (const cat of [en, fr]) {
      expect(cat['shell.jumpLabel'].startsWith(cat['shell.jump']), cat['shell.jumpLabel']).toBe(true);
      // The brand shows "FAMILY" next to the logo.
      expect(cat['shell.home'].toLowerCase()).toContain('family');
    }
  });
});
