import type { AlertDTO, RequestDTO } from '@openkin/contracts';
import type { Translate } from './i18n';
import { parentName } from './requests';
import { clockLabel } from './routines';
import { durationText } from './rules';
import { addDays, dateInTz, formatDayMonth } from './time';
import { appName } from './webRules';

/**
 * The alerts list of Requests and alerts (OK-135; PRD FR-37, FR-5; board Requests.dc.html,
 * "Earlier today"): each alert's title and body from its kind and its read-time shape (OK-133,
 * `shapeAlert`): an under-13's names the app, the minutes or the browser; a teen's is in category
 * form ("Sam reached a Games limit") and names neither. Pure, so the copy is unit-tested.
 */

const field = <K extends string>(a: AlertDTO, k: K): unknown => (a as unknown as Record<string, unknown>)[k];
const str = (a: AlertDTO, k: string) => (typeof field(a, k) === 'string' ? (field(a, k) as string) : undefined);
const num = (a: AlertDTO, k: string) => (typeof field(a, k) === 'number' ? (field(a, k) as number) : undefined);

/** "4:58 pm" (English, as the board writes it) or "16 h 58" (fr-CA), in the parent's zone. */
export function alertTime(iso: string | Pick<AlertDTO, 'created_at'>, tz: string, locale: string): string {
  const ms = Date.parse(typeof iso === 'string' ? iso : iso.created_at);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return clockLabel(`${p.hour}:${p.minute}`, locale);
}

const BROWSERS: Record<string, string> = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', brave: 'Brave', opera: 'Opera' };
const browserName = (b: string) => BROWSERS[b] ?? appName(b);

/** An alert's title and body (AC3), for `childName`, with times in `tz` as `locale` writes them. */
export function alertText(t: Translate, a: AlertDTO, childName: string, tz: string, locale: string): { title: string; body: string } {
  const name = childName;
  const device = a.device_name ?? t('fam.alerts.childDevice', { name });
  const deviceIn = a.device_name ?? t('fam.alerts.childDeviceIn', { name });
  const minutes = num(a, 'minutes');
  switch (a.kind) {
    case 'device_silent': {
      // OK-163b AC3 (CC-8): after an approval or a shown code it is expected, not a tamper.
      if (a.after === 'removal_approval' || a.after === 'removal_code') {
        return { title: t(a.after === 'removal_approval' ? 'fam.alerts.silentAfterApproval' : 'fam.alerts.silentAfterCode', { device }), body: t('fam.alerts.silentAfterBody') };
      }
      const body = t('fam.alerts.silentBody');
      return { title: t('fam.alerts.silent', { device }), body: a.closed_at ? `${body} ${t('fam.alerts.backAt', { time: alertTime(a.closed_at, tz, locale) })}` : body };
    }
    case 'device_back':
      return { title: t('fam.alerts.back', { device }), body: '' };
    case 'limit_reached': {
      const app = str(a, 'app');
      if (a.rule_kind === 'daily_budget') return { title: t('bell.alert.limitBudget', { name }), body: '' };
      if (app) return { title: minutes ? t('bell.alert.limitApp', { name, app: appName(app), time: durationText(t, minutes) }) : t('bell.alert.limitAppNoTime', { name, app: appName(app) }), body: '' };
      if (a.category) return { title: t('bell.alert.limitCategory', { name, category: t(`fam.category.${a.category}`) }), body: '' };
      return { title: t('bell.alert.limitAny', { name }), body: '' };
    }
    case 'extension_off': {
      const browser = str(a, 'browser');
      const title = browser ? t('fam.alerts.extensionIn', { browser: browserName(browser), device: deviceIn }) : t('fam.alerts.extension', { device: deviceIn });
      return { title, body: a.closed_at ? t('fam.alerts.extensionBack') : t('fam.alerts.extensionBody') };
    }
    case 'unsupported_browser': {
      const browser = str(a, 'browser');
      return { title: browser ? t('fam.alerts.unsupported', { name, browser: browserName(browser) }) : t('bell.alert.unsupportedBrowser', { name }), body: '' };
    }
    case 'admin_account':
      return { title: t('fam.alerts.admin', { device }), body: t('fam.alerts.adminBody') };
    case 'clock_changed':
      return { title: t('fam.alerts.clock', { device: deviceIn }), body: '' };
    case 'age_notice':
      return { title: t('bell.alert.ageNotice', { name }), body: '' };
    case 'device_reenrolled':
      // CCc-4: the family whose device left reads it as such (its alert is about its own device).
      return a.device_id
        ? { title: t('fam.alerts.reenrolledLeft', { device }), body: t('fam.alerts.reenrolledLeftBody') }
        : { title: t('fam.alerts.reenrolledJoined', { device }), body: t('fam.alerts.reenrolledJoinedBody') };
    case 'removal_attempt': {
      // FR-38 (d): the same words for a teen; neither names the app or the setting tried.
      const count = a.count ?? 1;
      const more = count > 1 ? t('fam.alerts.removalAttempts', { count, time: alertTime(a.last_at ?? a.created_at, tz, locale) }) : null;
      if (a.admin_removal) return { title: t('fam.alerts.adminRemoval', { device }), body: more ?? t('fam.alerts.adminRemovalBody') };
      return { title: t('fam.alerts.removalAttempt', { name, device }), body: more ?? t('fam.alerts.removalAttemptBody') };
    }
    case 'request_outcome': {
      const by = a.by_name ? parentName(a.by_name) : t('fam.alerts.aParent');
      if (a.decision === 'expired') return { title: t('bell.alert.outcomeExpired', { name }), body: '' };
      if (a.decision === 'not_now') return { title: t('fam.alerts.saidNotNow', { by, name }), body: '' };
      if (minutes) return { title: t('fam.alerts.gave', { by, name, minutes }), body: '' };
      if (a.request_kind === 'removal') return { title: t('fam.alerts.allowedRemoval', { by, name }), body: t('fam.alerts.allowedRemovalBody') };
      const unblock = a.request_kind === 'unblock_site' || a.request_kind === 'unblock_app';
      return { title: t('fam.alerts.allowed', { by, name }), body: unblock ? t('fam.alerts.allowedBody') : '' };
    }
    default:
      return { title: t('fam.alerts.other', { name }), body: '' };
  }
}

/** Newest first, by time then id (as the API pages them). */
const newest = (a: AlertDTO, b: AlertDTO) => Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : -1);

/** "Earlier today", "Yesterday", then the date, each newest first (AC3). */
export function groupAlerts(t: Translate, items: readonly AlertDTO[], tz: string, now: number = Date.now()): { key: string; label: string; items: AlertDTO[] }[] {
  const today = dateInTz(now, tz);
  const yesterday = addDays(today, -1);
  const groups = new Map<string, AlertDTO[]>();
  for (const a of [...items].sort(newest)) {
    const d = dateInTz(Date.parse(a.created_at), tz);
    groups.set(d, [...(groups.get(d) ?? []), a]);
  }
  return [...groups.entries()].map(([d, list]) => ({
    key: d,
    label: d === today ? t('fam.alerts.today') : d === yesterday ? t('fam.alerts.yesterday') : formatDayMonth(d),
    items: list,
  }));
}

/** An outcome whose request is in the requests list is shown there (OK-124's "Earlier"), not twice. */
export function listedAlerts(items: readonly AlertDTO[], requests: readonly Pick<RequestDTO, 'id'>[]): AlertDTO[] {
  const shown = new Set(requests.map((r) => r.id));
  return items.filter((a) => !(a.kind === 'request_outcome' && a.request_id && shown.has(a.request_id)));
}
