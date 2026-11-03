import type { NotificationDTO, NotificationShapedDTO } from '@openkin/contracts';
import { t, type MessageKey, type Translate } from './i18n';
import { durationText } from './rules';
import { dateInTz, formatDayMonth } from './time';
import { appName } from './webRules';

/** "just now", "12 min ago", "3 h ago", "yesterday", or the date. */
export function ago(iso: string, nowMs: number, tz: string): string {
  const s = Math.max(0, (nowMs - Date.parse(iso)) / 1000);
  if (s < 60) return t('time.justNow');
  if (s < 3600) return t('time.minutesAgo', { n: Math.floor(s / 60) });
  if (s < 24 * 3600) return t('time.hoursAgo', { n: Math.floor(s / 3600) });
  if (s < 48 * 3600) return t('time.yesterday');
  return formatDayMonth(dateInTz(Date.parse(iso), tz));
}

/** Unread first ("New"), then the rest ("Earlier"), each newest first; empty groups dropped. */
export function groupNotifications(items: NotificationDTO[]): { label: string; items: NotificationDTO[] }[] {
  const newest = (a: NotificationDTO, b: NotificationDTO) => Date.parse(b.created_at) - Date.parse(a.created_at);
  return [
    { label: t('notifications.new'), items: items.filter((n) => !n.read_at).sort(newest) },
    { label: t('notifications.earlier'), items: items.filter((n) => n.read_at).sort(newest) },
  ].filter((g) => g.items.length > 0);
}

/** The bell's label for screen readers and the badge text ("9+" past nine). */
export function bellLabel(unread: number, tr: Translate = t): { label: string; badge: string | null } {
  if (unread <= 0) return { label: tr('notifications.title'), badge: null };
  // The name says what the badge shows ("9+"), so it contains the visible text (WCAG 2.5.3,
  // axe label-content-name-mismatch); the exact count is in the panel's description.
  const badge = unread > 9 ? '9+' : String(unread);
  return { label: tr('notifications.unreadLabel', { n: badge }), badge };
}

// ───────── the family bell (OK-134) ─────────
// Every key the contracts list (`ALERT_MESSAGE_KEYS`, `REQUEST_MESSAGE_KEYS`) is worded here
// (code counsel CCc-5; `alert-keys.test.ts`).

const REQUEST_KEYS: Record<string, MessageKey> = {
  'notify.request.more_time': 'bell.request.moreTime',
  'notify.request.unblock_site': 'bell.request.unblockSite',
  'notify.request.unblock_app': 'bell.request.unblockApp',
  'notify.request.removal': 'bell.request.removal',
  'notify.request.rule_change': 'bell.request.ruleChange',
};
const ALERT_KEYS: Record<string, MessageKey> = {
  'notify.alert.limit_reached.daily_budget': 'bell.alert.limitBudget',
  'notify.alert.device_silent': 'bell.alert.deviceSilent',
  'notify.alert.device_back': 'bell.alert.deviceBack',
  'notify.alert.extension_off': 'bell.alert.extensionOff',
  'notify.alert.unsupported_browser': 'bell.alert.unsupportedBrowser',
  'notify.alert.admin_account': 'bell.alert.adminAccount',
  'notify.alert.clock_changed': 'bell.alert.clockChanged',
  'notify.alert.age_notice': 'bell.alert.ageNotice',
  'notify.alert.device_reenrolled.left': 'bell.alert.deviceReenrolledLeft',
  'notify.alert.device_reenrolled.joined': 'bell.alert.deviceReenrolledJoined',
  'notify.alert.removal_attempt': 'bell.alert.removalAttempt',
  'notify.alert.removal_attempt.admin_uninstall': 'bell.alert.adminRemoval',
  'notify.alert.device_silent.after_removal_approval': 'bell.alert.silentAfterApproval',
  'notify.alert.device_silent.after_removal_code': 'bell.alert.silentAfterCode',
  'notify.alert.request_outcome.not_now': 'bell.alert.outcomeNotNow',
  'notify.alert.request_outcome.expired': 'bell.alert.outcomeExpired',
};

/** The title of a shaped item, or null for a key this client doesn't know. */
function shapedTitle(tr: Translate, s: NotificationShapedDTO): string | null {
  const name = s.vars.child_name ?? '';
  const minutes = 'minutes' in s.vars ? s.vars.minutes : undefined;
  const app = 'app' in s.vars ? s.vars.app : undefined;
  const category = 'category' in s.vars ? s.vars.category : undefined;
  if (s.message_key === 'notify.request.more_time' && minutes) return tr('bell.request.moreTimeMinutes', { name, minutes });
  const request = REQUEST_KEYS[s.message_key];
  if (request) return tr(request, { name });
  if (s.message_key === 'notify.alert.limit_reached.app_limit') {
    if (app) return minutes ? tr('bell.alert.limitApp', { name, app: appName(app), time: durationText(tr, minutes) }) : tr('bell.alert.limitAppNoTime', { name, app: appName(app) });
    if (category) return tr('bell.alert.limitCategory', { name, category: tr(`fam.category.${category}`) });
    return tr('bell.alert.limitAny', { name });
  }
  if (s.message_key === 'notify.alert.request_outcome.approve') return minutes ? tr('bell.alert.outcomeMinutes', { name, minutes }) : tr('bell.alert.outcomeAllowed', { name });
  const alert = ALERT_KEYS[s.message_key];
  return alert ? tr(alert, { name }) : null;
}

/**
 * A bell item's words (OK-134). A family item about a request or an alert is worded from its
 * shape (built by the server at read with the child's tier now): the child's name; an app or
 * minutes only when the detail-tier shape carries them; a teen's category at most. Anything else
 * (or a key this client doesn't know yet) keeps the server's own text.
 */
export function bellText(tr: Translate, n: NotificationDTO): { title: string; body: string } {
  const title = n.shaped ? shapedTitle(tr, n.shaped) : null;
  if (!n.shaped || title === null) return { title: n.title, body: n.body };
  return { title, body: tr(n.shaped.message_key.startsWith('notify.request.') ? 'bell.request.body' : 'bell.alert.body') };
}
