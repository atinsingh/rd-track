import type { FamilyDeviceDTO, RemovalCodeResponse } from '@openkin/contracts';
import { removalProtectionSummary } from '@openkin/contracts';
import { isApiError, type ApiError } from './api';
import type { Translate } from './i18n';
import { formatRelative, formatTime } from './time';

/**
 * Removal protection screens (OK-164; PRD FR-7, FR-7b, FR-87; boards Protection and
 * AllowRemoval). What each device's line says, which code is on screen, and the Rules row.
 * Nothing here ever names what a child tried (AC6): the DTO holds no attempt.
 */

/**
 * The device's line on the Protection screen, per platform and state (FR-7b says what each can't
 * do). "Protected" only for the **effective** state `on` (code counsel v1.2 CC-2): the parent's
 * switch is on and the device has said it holds; `waiting` and `unsupported` say so instead.
 */
export function deviceDetail(t: Translate, d: FamilyDeviceDTO, tz: string, now: number = Date.now()): string {
  const name = d.child_name;
  let line: string;
  if (d.protection === 'protected' && d.effective === 'waiting') {
    // CC-2: on, but the device hasn't confirmed it holds: never "Protected" yet.
    line = t('rp.detail.waiting', { device: d.name, name });
  } else if (d.protection === 'protected' && d.effective === 'unsupported') {
    // CCb-1: a computer reports `unsupported` until its platform guard holds (OK-220, OK-221).
    line = isComputer(d.os) ? t('rp.detail.unsupportedComputer', { name }) : t('rp.detail.unsupported', { name });
  } else if (d.protection === 'protected') {
    line =
      d.os === 'ios'
        ? t('rp.detail.ios')
        : d.os === 'android'
          ? t('rp.detail.android')
          : t(d.os === 'macos' ? 'rp.detail.mac' : d.os === 'windows' ? 'rp.detail.windows' : 'rp.detail.computer', { name });
  } else if (d.protection === 'turned_off') {
    line = t('rp.detail.turnedOff', { name, when: formatRelative(d.turned_off_at, tz, now).toLowerCase() });
  } else {
    line = t('rp.detail.notProtected', { name });
  }
  const until = d.removal_allowed_until ? Date.parse(d.removal_allowed_until) : NaN;
  if (until > now) line += ` ${t('rp.detail.allowedUntil', { time: formatTime(until, tz) })}`;
  return line;
}

const isComputer = (os: string) => os !== 'ios' && os !== 'android';

/**
 * The row's status for a device whose switch is on (CCb-1): a checked "On" only when the
 * device can hold it; "Not supported yet" when it says it can't.
 */
export const protectionBadge = (d: FamilyDeviceDTO): 'on' | 'unsupported' => (d.effective === 'unsupported' ? 'unsupported' : 'on');

/** "Show a one-time parent code" is for a protected device with a removal secret; never iOS (AC4). */
export const canShowCode = (d: FamilyDeviceDTO): boolean => d.protection === 'protected' && d.parent_code && d.os !== 'ios';

/** "1234 5678": two groups of four, easier to read out and type. */
export const formatParentCode = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`;

export interface ShownCode {
  code: string;
  expires_at: string;
}

/**
 * The code on screen at `now`: the current step's until it ends, then the next step's when the
 * API gave one (the last 2 minutes of a step). After that, none: the parent shows a new one.
 */
export function visibleCodes(r: RemovalCodeResponse, now: number): { current: ShownCode | null; next: ShownCode | null } {
  const steps = [{ code: r.code, expires_at: r.expires_at }, ...(r.next ? [{ code: r.next.code, expires_at: r.next.expires_at }] : [])];
  const live = steps.filter((s) => Date.parse(s.expires_at) > now);
  return { current: live[0] ?? null, next: live[1] ?? null };
}

/** The Rules row: "On", "Off", "On for 2 of 3 devices" or "No devices yet". */
export function protectionSummaryLabel(t: Translate, devices: readonly Pick<FamilyDeviceDTO, 'protection'>[]): string {
  const { on, total } = removalProtectionSummary(devices);
  if (total === 0) return t('rp.summary.none');
  if (on === 0) return t('rp.summary.off');
  if (on === total) return t('rp.summary.on');
  return t('rp.summary.some', { on, total });
}

/** Devices by child, keeping the API's order (children, then devices). */
export function groupByChild(devices: readonly FamilyDeviceDTO[]): { childId: string; childName: string; devices: FamilyDeviceDTO[] }[] {
  const out: { childId: string; childName: string; devices: FamilyDeviceDTO[] }[] = [];
  for (const d of devices) {
    let g = out.find((x) => x.childId === d.child_id);
    if (!g) out.push((g = { childId: d.child_id, childName: d.child_name, devices: [] }));
    g.devices.push(d);
  }
  return out;
}

/**
 * `PUT …/removal-protection {state:'on'}` while consent is revoked or rejected: 403
 * `consent_required` (arch §6.6, §16.1; v1.2 review CR1v-2). The page then says why (`rp.locked`)
 * and reloads, so the switch shows locked; it never happens from the page's own controls.
 */
export const isConsentLocked = (e: unknown): e is ApiError => isApiError(e) && e.status === 403 && e.code === 'consent_required';

/**
 * "Review" on a removal request (CCc-6, CC-9): Protection with the Allow sheet open on the
 * request's device, so the approval (or the code view) answers the request (`request_id`).
 */
export function reviewHref(r: { id: string; device_id?: string | null }): string {
  return r.device_id ? `/family/protection?device=${encodeURIComponent(r.device_id)}&request=${encodeURIComponent(r.id)}` : '/family/protection';
}

/** What Protection was opened for (`?device=&request=`), or null. */
export function removalReview(params: URLSearchParams): { deviceId: string; requestId?: string } | null {
  const deviceId = params.get('device');
  if (!deviceId) return null;
  const requestId = params.get('request');
  return { deviceId, ...(requestId ? { requestId } : {}) };
}
