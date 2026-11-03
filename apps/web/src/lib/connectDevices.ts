import { CONNECT_PLATFORMS, type ConnectPlatform, type FamilyHeaderDTO, type PlatformAvailability } from '@openkin/contracts';
import type { MessageKey, Translate } from './i18n';

// ───────── consent (OK-146; FR-79, NFR-17, ADR-0004) ─────────

/** The consent methods a parent is offered, in this order; anything else (`seeded`: development only) is left out. */
const CONSENT_METHODS: Record<string, MessageKey> = { stripe_card: 'fam.consent.card', signed_form: 'fam.consent.form' };

export interface ConsentBlockContent {
  heading: string;
  body: string;
  /** The ways to confirm (E3 flows; in E1 placeholders that say "Available in the beta"). */
  methods: { key: string; label: string; note: string }[];
}

/**
 * The state above the options (OK-146): none — confirm you're the parent, with the methods;
 * pending — the form is being checked; rejected or revoked — we couldn't confirm, the methods
 * again; verified — nothing (null). Until it is verified no device can connect.
 */
export function consentBlock(t: Translate, consent: FamilyHeaderDTO['consent'], childName: string): ConsentBlockContent | null {
  const methods = () =>
    consent.methods.filter((m) => m in CONSENT_METHODS).map((key) => ({ key, label: t(CONSENT_METHODS[key]!), note: t('fam.consent.beta') }));
  switch (consent.status) {
    case 'verified':
      return null;
    case 'pending':
      return { heading: t('fam.consent.pending'), body: t('fam.consent.pendingBody'), methods: [] };
    case 'rejected':
    case 'revoked':
      return { heading: t('fam.consent.failed', { name: childName }), body: t('fam.consent.failedBody'), methods: methods() };
    default:
      return { heading: t('fam.consent.none', { name: childName }), body: t('fam.consent.noneBody', { name: childName }), methods: methods() };
  }
}

/**
 * The Connect devices screen (OK-145; PRD FR-17, FR-18; board ConnectDevices.dc.html): the four
 * options with their status, and the devices line ("MacBook online · Windows laptop last seen
 * 2 h ago"). Pure, so the screen's words are unit-tested (connectDevices.test.ts).
 */

/** While the page is visible it asks again this often, so an approved device shows ≤ 5 s later (S2-14). */
export const POLL_MS = 5000;

/** A device as the screen needs it (from `GET /v1/family/devices`). */
export interface ConnectDevice {
  id: string;
  name: string;
  os: string;
  online: boolean;
  last_seen_at: string | null;
}

/** Which devices count for each option. */
const PLATFORM_OS: Record<ConnectPlatform, readonly string[]> = {
  computer: ['macos', 'windows', 'linux'],
  android: ['android'],
  ios: ['ios'],
  chromebook: ['chromeos'],
};

const MINUTE = 60_000;

/** "just now", "25 min ago", "2 h ago", "1 day ago", "3 days ago". */
export function agoLabel(t: Translate, iso: string, now: number = Date.now()): string {
  const ms = Math.max(0, now - Date.parse(iso));
  if (ms < MINUTE) return t('fam.connect.justNow');
  if (ms < 60 * MINUTE) return t('fam.connect.minAgo', { n: Math.floor(ms / MINUTE) });
  if (ms < 24 * 60 * MINUTE) return t('fam.connect.hAgo', { n: Math.floor(ms / (60 * MINUTE)) });
  const days = Math.floor(ms / (24 * 60 * MINUTE));
  return days === 1 ? t('fam.connect.dayAgo') : t('fam.connect.daysAgo', { n: days });
}

/** "MacBook online", "Windows laptop last seen 2 h ago", or not seen yet (online: a heartbeat within 10 min). */
export function deviceLine(t: Translate, d: ConnectDevice, now: number = Date.now()): string {
  if (d.online) return t('fam.connect.online', { device: d.name });
  if (!d.last_seen_at) return t('fam.connect.notSeen', { device: d.name });
  return t('fam.connect.lastSeen', { device: d.name, ago: agoLabel(t, d.last_seen_at, now) });
}

export function devicesLine(t: Translate, devices: readonly ConnectDevice[], now: number = Date.now()): string {
  return devices.map((d) => deviceLine(t, d, now)).join(' · ');
}

export interface PlatformOption {
  platform: ConnectPlatform;
  /** "Android phone or tablet" */
  label: string;
  /** "From Google Play", or the devices line once connected. */
  detail: string;
  /** "Connected", "Not connected", "Coming soon", "Coming later". */
  status: string;
  /** The accessible name: "Android phone or tablet, coming soon" (AC6). */
  name: string;
  /** It can be connected now (`config_flags`). */
  available: boolean;
  connected: boolean;
}

const LABEL: Record<ConnectPlatform, MessageKey> = {
  computer: 'fam.connect.computer',
  android: 'fam.connect.android',
  ios: 'fam.connect.ios',
  chromebook: 'fam.connect.chromebook',
};
const DETAIL: Record<ConnectPlatform, MessageKey> = {
  computer: 'fam.connect.computerDetail',
  android: 'fam.connect.androidDetail',
  ios: 'fam.connect.iosDetail',
  chromebook: 'fam.connect.chromebookDetail',
};

/** The four options in the board's order of the PRD (FR-17), from the flags and the child's devices. */
export function platformOptions(t: Translate, platforms: PlatformAvailability, devices: readonly ConnectDevice[], now: number = Date.now()): PlatformOption[] {
  return CONNECT_PLATFORMS.map((platform) => {
    const mine = devices.filter((d) => PLATFORM_OS[platform].includes(d.os));
    const connected = mine.length > 0;
    const state = platforms[platform];
    const status = t(
      connected ? 'fam.connect.statusConnected' : state === 'available' ? 'fam.connect.statusNotConnected' : state === 'coming_soon' ? 'fam.connect.statusComingSoon' : 'fam.connect.statusComingLater',
    );
    const label = t(LABEL[platform]);
    return {
      platform,
      label,
      detail: connected ? devicesLine(t, mine, now) : t(DETAIL[platform]),
      status,
      name: t('fam.connect.optionName', { label, status: status.toLowerCase() }),
      available: state === 'available',
      connected,
    };
  });
}
