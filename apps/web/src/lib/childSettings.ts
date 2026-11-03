import type { ChildDTO, PendingChangeDTO, TimezoneFromDTO, WhoLookedItem } from '@openkin/contracts';
import { en as EN } from './messages/en';
import type { MessageKey, Translate } from './i18n';
import { currentLocale } from './locale';
import { joinWords } from './preview';
import { dateInTz, formatDayMonth, formatTime } from './time';

/**
 * The Family tab and a child's settings (OK-158; FR-14, FR-47, FR-4; review S1-3). Pure, so the
 * words are unit-tested: each child's row, the edit as the fields that changed, the downgrade
 * banner (OK-142a, OK-143), the time zone note (CCb-7), and the who-looked lines (OK-132).
 */

const one = (n: number) => new Intl.PluralRules(currentLocale()).select(n) === 'one';

/** "12 years old · 1 device", "15 years old · Teen · No devices". */
export function childRowDetail(t: Translate, c: Pick<ChildDTO, 'age' | 'teen' | 'devices'>): string {
  const devices = c.devices === 0 ? t('fam.set.devices.none') : t(one(c.devices) ? 'fam.set.devices.one' : 'fam.set.devices.other', { n: c.devices });
  return [t('fam.child.age', { age: String(c.age) }), c.teen ? t('fam.child.teen') : null, devices].filter(Boolean).join(' · ');
}

/** What the settings form edits (FR-14). */
export interface ChildEdit {
  display_name: string;
  color: ChildDTO['color'];
  language: string;
  timezone: string;
  birth_year: number;
  birth_month: number;
  jurisdiction: string;
}

export const editOf = (c: ChildDTO): ChildEdit => ({
  display_name: c.display_name,
  color: c.color,
  language: c.language,
  timezone: c.timezone,
  birth_year: c.birth_year,
  birth_month: c.birth_month,
  jurisdiction: c.jurisdiction,
});

/** The PATCH body: only the fields that differ from the child as stored (the name trimmed). */
export function changedFields(c: ChildDTO, draft: ChildEdit): Partial<ChildEdit> {
  const next = { ...draft, display_name: draft.display_name.trim() };
  const now = editOf(c);
  const out: Partial<ChildEdit> = {};
  for (const k of Object.keys(next) as (keyof ChildEdit)[]) if (next[k] !== now[k]) (out as Record<string, unknown>)[k] = next[k];
  return out;
}

/**
 * The banner for a downgrade waiting to apply: the sentence, then what it waits for. CCc-2: a
 * tombstone hold (a removed teen's computer bound again) is not the parent's edit and can't be
 * cancelled, and says so.
 */
export function pendingChangeText(t: Translate, name: string, p: PendingChangeDTO, tz: string): { title: string; status: string } {
  return {
    title: t(p.reason === 'tombstone' ? 'fam.set.pendingTombstone' : 'fam.set.pending', { name }),
    status: p.effective_at ? t('fam.set.pendingOn', { date: formatDayMonth(dateInTz(Date.parse(p.effective_at), tz)) }) : t('fam.set.pendingWaiting', { name }),
  };
}

/** "Maya’s day will follow Paris time from tomorrow." for a time zone edit waiting for midnight; null without one. */
export function timezoneNote(t: Translate, name: string, from: TimezoneFromDTO | null): string | null {
  if (!from) return null;
  const city = (from.tz.split('/').at(-1) ?? from.tz).replace(/_/g, ' ');
  return t('fam.set.timezoneNote', { name, city });
}

/**
 * OK-144b AC2: the name typed in the Remove dialog is the child's, as written (case and letters
 * exact; spaces around it and composed or decomposed accents don't count), as the API compares it.
 */
export const removeNameMatches = (typed: string, name: string): boolean => {
  const same = (s: string) => s.normalize('NFC').trim();
  return same(typed) !== '' && same(typed) === same(name);
};

const fieldLabel = (t: Translate, f: string): string => {
  const key = `fam.set.field.${f}`;
  return key in EN ? t(key as MessageKey) : t('fam.set.field.other');
};

/**
 * "Ana looked at Maya’s day at 16:07" (today), "… on 2 Nov at 16:07" (before); a profile change
 * "Birth year changed on 2 Nov" — the fields' names, never their values.
 */
export function whoLookedLine(t: Translate, name: string, item: WhoLookedItem, tz: string, now: number = Date.now()): string {
  const ms = Date.parse(item.at);
  const date = formatDayMonth(dateInTz(ms, tz));
  if (item.kind === 'change') {
    const labels = [...new Set(item.field_names.map((f) => fieldLabel(t, f)))];
    const list = joinWords(t, labels);
    const fields = labels.length > 1 ? list.charAt(0) + list.slice(1).toLowerCase() : list;
    return t('fam.set.changed', { fields, date });
  }
  // The parent's first name, as the board and the child's side write it ("Ana looked at…").
  const viewer = item.viewer_name.trim().split(/\s+/)[0] || item.viewer_name;
  const what = t(`fam.set.view.${item.surface}` as MessageKey, { viewer, name });
  const time = formatTime(ms, tz);
  return dateInTz(ms, tz) === dateInTz(now, tz) ? t('fam.set.at', { what, time }) : t('fam.set.onAt', { what, date, time });
}
