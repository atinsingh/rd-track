import { z } from 'zod';
import { adultOn } from './family';
import type { LifecycleState } from './family-device';

/**
 * Removal protection (OK-163a; PRD FR-7, FR-7b, FR-87; ADR-0016; architecture §16.1).
 *
 * A child can't remove Openkin from a protected device without a parent: an approval in the
 * parent app (`removal_allowed_until` in the signed rules, this device only, 10 minutes) or a
 * one-time parent code (TOTP, RFC 6238, HMAC-SHA-256, 8 digits, 600-s step; the current step,
 * and the neighbouring step at the 120-s edges, CC-4).
 * Protection lifts by itself only on what a child can't forge — the rows of `protectionState`.
 */

const iso = z.iso.datetime({ offset: true });

/** How long one approval (or one code) opens a removal window on one device. */
export const REMOVAL_WINDOW_MS = 10 * 60_000;
/** The parent code's TOTP step (RFC 6238 `X`), in seconds. */
export const REMOVAL_CODE_STEP_S = 600;
export const REMOVAL_CODE_DIGITS = 8;
/**
 * The edge of a step (code counsel v1.2 CC-4): with this much or less left in a step the parent
 * app also shows the next step's code, and the device accepts it; during this much of a new
 * step the device still accepts the previous step's code.
 */
export const REMOVAL_CODE_EDGE_S = 120;
/** With this much or less left in a step, the parent app also shows the next step's code. */
export const REMOVAL_CODE_NEXT_WITHIN_S = REMOVAL_CODE_EDGE_S;

/** The TOTP step counter of `at` (600-s steps since the Unix epoch). */
export function removalCodeCounter(at: Date | number): number {
  return Math.floor((typeof at === 'number' ? at : at.getTime()) / (REMOVAL_CODE_STEP_S * 1000));
}

/**
 * The steps whose code a device accepts at `at` (CC-4; ADR-0016, arch §16.1 v1.2.5): the
 * current step N, plus N − 1 during the first 120 s of N and N + 1 during the last 120 s of N.
 * The device's `at` is `max(trusted, wall)`; a code is still accepted once (above the highest
 * accepted counter) and the lockout is unchanged. Shared vectors: `removal-code.v1.json`
 * `acceptance`.
 */
export function acceptedCodeCounters(at: Date | number): number[] {
  const ms = typeof at === 'number' ? at : at.getTime();
  const n = removalCodeCounter(ms);
  const into = ms - n * REMOVAL_CODE_STEP_S * 1000;
  const edge = REMOVAL_CODE_EDGE_S * 1000;
  return [...(into < edge && n > 0 ? [n - 1] : []), n, ...(into >= REMOVAL_CODE_STEP_S * 1000 - edge ? [n + 1] : [])];
}

/** Whether the parent app shows the next step's code at `at` (the same edge the device accepts). */
export function showsNextCode(at: Date | number): boolean {
  return acceptedCodeCounters(at).includes(removalCodeCounter(at) + 1);
}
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

/** What a device last said in its heartbeat (`protection.state`, RC14-3; `devices.protection_state`). */
export const DEVICE_PROTECTION_REPORTS = ['on', 'off', 'unsupported'] as const;
export type DeviceProtectionReport = (typeof DEVICE_PROTECTION_REPORTS)[number];

/**
 * The **effective** protection (code counsel v1.2 CC-2; ADR-0016 "What the child is told"):
 * - `on`: the parent wants it on (the signed `removal_protection`) and the device says it holds;
 * - `waiting`: the parent wants it on, but the device hasn't confirmed (no report yet, an agent
 *   from before OK-163, or a report of `off`);
 * - `unsupported`: the device says it can't hold protection (e.g. the Play fallback, RK-19);
 * - `off`: the signed switch is off (the parent's toggle, or consent revoked or rejected).
 * "Protected" lines, for the parent and for the child, appear only for `on`.
 */
export type EffectiveProtection = 'on' | 'waiting' | 'off' | 'unsupported';

export function effectiveProtection(signed: 'on' | 'off', reported: DeviceProtectionReport | null | undefined): EffectiveProtection {
  if (reported === 'unsupported') return 'unsupported';
  if (signed !== 'on') return 'off';
  return reported === 'on' ? 'on' : 'waiting';
}

/** The `protection {state, reason}` a device reports in its heartbeat (RC14-3, CC-2). */
export const deviceProtectionReport = z.strictObject({ state: z.enum(DEVICE_PROTECTION_REPORTS), reason: z.string().regex(/^[a-z0-9_]{1,40}$/).optional() });

/**
 * The child's line about removal (FR-7; ADR-0016 rev 3–4, "What the child is told"; CC-2): from
 * the **effective** state, never from the platform and account type alone. Returns the line's
 * catalogue key; `admin` adds the admin-escape line on a computer's OS admin account.
 */
export type ChildProtectionLine = 'child.protection.computer' | 'child.protection.android' | 'child.protection.ios' | 'child.protection.told';
export function childProtectionLine(effective: EffectiveProtection, os: string, accountType: 'standard' | 'admin' | null = null): { line: ChildProtectionLine; admin: boolean } {
  const computer = os !== 'android' && os !== 'ios';
  const admin = computer && accountType === 'admin';
  if (effective !== 'on' || admin) return { line: 'child.protection.told', admin };
  return { line: os === 'android' ? 'child.protection.android' : os === 'ios' ? 'child.protection.ios' : 'child.protection.computer', admin: false };
}

/** The EN text of each child line (the native apps carry their own catalogues; tests and docs read these). */
export const CHILD_PROTECTION_LINES_EN: Record<ChildProtectionLine | 'child.protection.admin', string> = {
  'child.protection.computer': 'Only a parent can remove Clearkin from your account. An adult with this computer’s admin password can also remove it.',
  'child.protection.android': 'Only a parent can remove Clearkin.',
  'child.protection.ios': 'Removing Clearkin needs your parent’s approval in Family Sharing.',
  'child.protection.told': 'Your parent is told if Clearkin is removed.',
  'child.protection.admin': 'An adult with this computer’s admin password can remove Clearkin.',
};

/** One row of `GET /v1/family/devices`. Never what a child tried (OK-164 AC6). */
export interface FamilyDeviceDTO {
  id: string;
  child_id: string;
  child_name: string;
  name: string;
  os: string;
  /** The switch the device's signed rules carry (`off` while consent is revoked or rejected). */
  removal_protection: 'on' | 'off';
  /** The parent's view of the switch (what they asked for). */
  protection: DeviceProtection;
  /** What actually holds (CC-2): the signed switch and the device's own heartbeat report. */
  effective: EffectiveProtection;
  /** When a parent last turned it off, while it stays off. */
  turned_off_at: string | null;
  /** Whether "Show a one-time parent code" is offered (a removal secret, not iOS). */
  parent_code: boolean;
  /** An open parent approval's end, else null. */
  removal_allowed_until: string | null;
  /** The last heartbeat (OK-145 AC3, FR-57); null before the first. */
  last_seen_at: string | null;
  /** A heartbeat within 10 minutes, twice the interval (FR-17, R1-28). */
  online: boolean;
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

/** The kinds the server stores (OK-163b, code counsel v1.2 CC-6): a kind it doesn't know is `other`. */
export const STORED_REMOVAL_ATTEMPT_KINDS = [...REMOVAL_ATTEMPT_KINDS, 'other'] as const;
export type StoredRemovalAttemptKind = (typeof STORED_REMOVAL_ATTEMPT_KINDS)[number];

/** A reported kind as stored: one of §16.1's, or `other` (a newer client's kind never loses the batch). */
export function storedAttemptKind(kind: string): StoredRemovalAttemptKind {
  return (REMOVAL_ATTEMPT_KINDS as readonly string[]).includes(kind) ? (kind as RemovalAttemptKind) : 'other';
}

/**
 * A blocked or detected removal attempt: its kind and time only (the PIA: no app, no setting).
 * CC-6 (OK-163b): `kind` is any short code, so a kind a newer client adds is accepted and stored as
 * `other` instead of refusing the batch (and losing every case (d) alert in it); `event_id` is a
 * UUID the device makes once per event and keeps on every retry, so a resend is a `duplicate`.
 */
export const removalAttemptEvent = z.strictObject({
  type: z.literal('removal_attempt'),
  kind: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  at: iso,
  event_id: z.uuid().optional(),
});

/** `POST /v1/device/events`: device events other than usage (OK-163a: `removal_attempt`). */
export const deviceEventsRequest = z.strictObject({ events: z.array(z.discriminatedUnion('type', [removalAttemptEvent])).min(1).max(50) });
export type DeviceEventsRequest = z.infer<typeof deviceEventsRequest>;

/** What became of each event (CC-6): stored (and alerted), or a resend of one already stored. */
export const DEVICE_EVENT_RESULTS = ['accepted', 'duplicate'] as const;
export type DeviceEventResult = (typeof DEVICE_EVENT_RESULTS)[number];

/** The answer: how many were stored, and a result per event, in the order sent. */
export const deviceEventsResponse = z.strictObject({
  accepted: z.int().min(0),
  results: z.array(z.strictObject({ result: z.enum(DEVICE_EVENT_RESULTS), event_id: z.uuid().optional() })),
});
export type DeviceEventsResponse = z.infer<typeof deviceEventsResponse>;

/**
 * The body of `POST …/removal-approvals` and `POST …/removal-code` (code counsel v1.2 CC-9; OK-163b
 * AC2): optionally the child's open `removal` request from this device, closed (approved) in the
 * same transaction. Both routes still work with no body.
 */
export const removalApprovalRequest = z.strictObject({ request_id: z.uuid().optional() });
export type RemovalApprovalRequest = z.infer<typeof removalApprovalRequest>;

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
