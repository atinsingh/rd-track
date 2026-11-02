import { z } from 'zod';
import { adultOn } from './family';
import type { LifecycleState } from './family-device';

/**
 * Removal protection (OK-163a; PRD FR-7, FR-7b, FR-87; ADR-0016; architecture §16.1).
 *
 * A child can't remove Openkin from a protected device without a parent: an approval in the
 * parent app (`removal_allowed_until` in the signed rules, this device only, 10 minutes) or a
 * one-time parent code (TOTP, RFC 6238, HMAC-SHA-256, 8 digits, 600-s step, current step only).
 * Protection lifts by itself only on what a child can't forge — the rows of `protectionState`.
 */

const iso = z.iso.datetime({ offset: true });

/** How long one approval (or one code) opens a removal window on one device. */
export const REMOVAL_WINDOW_MS = 10 * 60_000;
/** The parent code's TOTP step (RFC 6238 `X`), in seconds. */
export const REMOVAL_CODE_STEP_S = 600;
export const REMOVAL_CODE_DIGITS = 8;
/** With less than this left in a step, the parent app also shows the next step's code. */
export const REMOVAL_CODE_NEXT_WITHIN_S = 120;
/** A showing of a code or an approval needs a parent authentication at most this old (step-up). */
export const STEP_UP_MAX_AGE_MS = 5 * 60_000;
/** No server: protection lapses this long after the last verified document's `not_after` (row c). */
export const REMOVAL_LAPSE_MS = 7 * 86_400_000;

/** The first day of the month of the child's 18th birthday (row d), `YYYY-MM-DD`. */
export function protectionUntil(birthYear: number, birthMonth: number): string {
  return adultOn(birthYear, birthMonth);
}

// ───────────── routes ─────────────

/** `PUT /v1/family/devices/:id/removal-protection` (step-up, RC14-2). */
export const removalProtectionPut = z.strictObject({ state: z.enum(['on', 'off']) });

/** One code of `POST /v1/family/devices/:id/removal-code`. */
const removalCode = z.strictObject({ code: z.string().regex(/^\d{8}$/), counter: z.int().min(0), expires_at: iso });
/** The current step's code; `next` only with under 2 minutes left in the step. Never logged. */
export const removalCodeResponse = removalCode.extend({ next: removalCode.optional() });
export type RemovalCodeResponse = z.infer<typeof removalCodeResponse>;

/** `POST /v1/family/devices/:id/removal-approvals` (step-up). */
export interface RemovalApprovalResponse {
  device_id: string;
  approved_at: string;
  /** approved_at + 10 min: the signed rules of this device carry it as `removal_allowed_until`. */
  expires_at: string;
}

/** `PUT …/removal-protection`. */
export interface RemovalProtectionResponse {
  device_id: string;
  removal_protection: 'on' | 'off';
}

// ───────────── the parent's screens (OK-164) ─────────────

/**
 * `POST /v1/auth/step-up` (OK-164 AC3, RC14-2): "Confirm it's you". The password, and the
 * 6-digit code when the account has MFA; on success the session counts as freshly authenticated
 * for the next 5 minutes. A wrong password or code is 401 `step_up_failed` (never
 * `unauthenticated`: the session itself is still good); a missing code is 401 `mfa_code_required`.
 */
export const stepUpRequest = z.strictObject({ password: z.string().min(1).max(200), code: z.string().regex(/^\d{6}$/).optional() });
export type StepUpRequest = z.infer<typeof stepUpRequest>;
export interface StepUpResponse {
  ok: true;
  authenticated_at: string;
}

/**
 * A device's protection as the parent sees it: `protected` (on), `not_protected` (never turned
 * on, or locked off while consent is revoked), `turned_off` (a parent turned it off).
 */
export type DeviceProtection = 'protected' | 'not_protected' | 'turned_off';

/** One row of `GET /v1/family/devices`. Never what a child tried (OK-164 AC6). */
export interface FamilyDeviceDTO {
  id: string;
  child_id: string;
  child_name: string;
  name: string;
  os: string;
  /** The switch the device's signed rules carry (`off` while consent is revoked or rejected). */
  removal_protection: 'on' | 'off';
  protection: DeviceProtection;
  /** When a parent last turned it off, while it stays off. */
  turned_off_at: string | null;
  /** Whether "Show a one-time parent code" is offered (a removal secret, not iOS). */
  parent_code: boolean;
  /** An open parent approval's end, else null. */
  removal_allowed_until: string | null;
}

/** `GET /v1/family/devices`. `protection_locked: 'consent'` while consent is revoked or rejected. */
export interface FamilyDevicesResponse {
  items: FamilyDeviceDTO[];
  protection_locked: 'consent' | null;
}

/** "On for 2 of 3 devices" (the Rules row). */
export function removalProtectionSummary(devices: readonly Pick<FamilyDeviceDTO, 'protection'>[]): { on: number; total: number } {
  return { on: devices.filter((d) => d.protection === 'protected').length, total: devices.length };
}

/**
 * `POST /v1/device/removal-started` (RC14-7): the device starts an approved uninstall, either
 * through an open approval, or through a parent code it accepted: its TOTP step counter **and
 * the code itself** (v1.2 review CR2v-4), which the server checks against the device's secret,
 * in constant time, for a step a parent was shown. The code is single use and goes over TLS.
 * Either moves the device to `ended (removed_with_approval)`; anything else is 409.
 */
export const removalStartedRequest = z.discriminatedUnion('via', [
  z.strictObject({ via: z.literal('approval') }),
  z.strictObject({ via: z.literal('code'), counter: z.int().min(0).max(Number.MAX_SAFE_INTEGER), code: z.string().regex(/^\d{8}$/) }),
]);
export type RemovalStartedRequest = z.infer<typeof removalStartedRequest>;

export const REMOVAL_ATTEMPT_KINDS = ['uninstall', 'stop_service', 'extension', 'permission', 'vpn', 'device_admin', 'admin_uninstall'] as const;
export type RemovalAttemptKind = (typeof REMOVAL_ATTEMPT_KINDS)[number];

/** A blocked or detected removal attempt: its kind and time only (the PIA: no app, no setting). */
export const removalAttemptEvent = z.strictObject({ type: z.literal('removal_attempt'), kind: z.enum(REMOVAL_ATTEMPT_KINDS), at: iso });

/** `POST /v1/device/events`: device events other than usage (OK-163a: `removal_attempt`). */
export const deviceEventsRequest = z.strictObject({ events: z.array(z.discriminatedUnion('type', [removalAttemptEvent])).min(1).max(50) });
export type DeviceEventsRequest = z.infer<typeof deviceEventsRequest>;

// ───────────── the release table (device side; the shared vectors) ─────────────

/** The fields of a verified `family-rules.v1` document the release table reads. */
export interface ProtectionDoc {
  lifecycle: { state: LifecycleState | string };
  issued_at: string;
  not_after: string;
  removal_protection?: 'on' | 'off';
  removal_allowed_until?: string;
  /** The approval's own time (CR1v-5); absent from older documents (then `issued_at` bounds it). */
  removal_allowed_issued_at?: string;
  protection_until?: string;
}

export type ProtectionOffReason = 'ended' | 'released' | 'protection_off' | 'not_configured' | 'protection_until' | 'lapse' | 'removal_allowed';
export type ProtectionState = { state: 'on' } | { state: 'off'; reason: ProtectionOffReason };

/**
 * Whether removal protection holds on a device, from its last **verified** document and its
 * **trusted** time (RC14-5: the highest verified `issued_at` plus monotonic time since; never the
 * wall clock). A bare 401 or a network failure is not an input: it never releases. `paused`
 * (incident containment) never releases. The reference for every client's verifier (Rust here;
 * Kotlin and Swift later) — they all run `removal-protection.v1.json`.
 */
export function protectionState(doc: ProtectionDoc, trustedNow: Date): ProtectionState {
  const now = trustedNow.getTime();
  const off = (reason: ProtectionOffReason): ProtectionState => ({ state: 'off', reason });
  if (doc.lifecycle.state === 'ended') return off('ended');
  if (doc.lifecycle.state === 'released') return off('released');
  if (doc.removal_protection === undefined) return off('not_configured');
  if (doc.removal_protection !== 'on') return off('protection_off');
  if (doc.protection_until !== undefined && now >= Date.parse(`${doc.protection_until}T00:00:00Z`)) return off('protection_until');
  // At not_after + 7 days exactly (CR1v-14).
  if (now >= Date.parse(doc.not_after) + REMOVAL_LAPSE_MS) return off('lapse');
  if (doc.removal_allowed_until !== undefined) {
    const until = Date.parse(doc.removal_allowed_until);
    const issued = Date.parse(doc.issued_at);
    // Bounded by the approval's own time (CR1v-5), which can't postdate its document.
    const approved = doc.removal_allowed_issued_at !== undefined ? Date.parse(doc.removal_allowed_issued_at) : issued;
    if (approved <= issued && until <= approved + REMOVAL_WINDOW_MS && now < until) return off('removal_allowed');
  }
  return { state: 'on' };
}
