import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import type { BillingInterval } from '@rd/contracts';
import type { Queryable } from './db/pool';

/** The web app an organization's links open (ADR-0019): Openkin's for a family, Track's otherwise. */
export function webUrlFor(config: Pick<Config, 'webUrl' | 'openkinWebUrl'>, kind: string | null | undefined): string {
  return kind === 'family' ? config.openkinWebUrl : config.webUrl;
}

/** `webUrlFor` for an organization by id, read in the caller's scope. */
export async function orgWebUrl(config: Pick<Config, 'webUrl' | 'openkinWebUrl'>, q: Queryable, orgId: string): Promise<string> {
  const r = await q.query<{ kind: string }>('SELECT kind FROM organizations WHERE id = $1', [orgId]);
  return webUrlFor(config, r.rows[0]?.kind);
}

export const PRODUCTS = ['track', 'openkin'] as const;
export type Product = (typeof PRODUCTS)[number];

/** `PRODUCTS`: a comma-separated list of products; unset means both. An unknown name stops the API. */
export function parseProducts(raw: string | undefined): ReadonlySet<Product> {
  const names = (raw ?? PRODUCTS.join(',')).split(',').map((p) => p.trim()).filter(Boolean);
  const bad = names.filter((p) => !(PRODUCTS as readonly string[]).includes(p));
  if (bad.length || !names.length) throw new Error(`PRODUCTS must name track and/or openkin, got "${raw}"`);
  return new Set(names as Product[]);
}

export interface Config {
  env: 'development' | 'test' | 'production';
  port: number;
  host: string;
  /** The API's role (`rd_app`); the worker's DATABASE_URL is its `rd_system` role. */
  databaseUrl: string;
  /**
   * The `rd_system` role, reached only through withSystemScope with a registered reason
   * (ADR-0014, OK-101b). Dev and test default to DATABASE_URL.
   */
  systemDatabaseUrl: string;
  /**
   * The `rd_platform` connection for the operator realm (`audience: 'platform'`, CR2-7,
   * ADR-0014 §8.1). Required in production; dev and test default to DATABASE_URL.
   */
  platformDatabaseUrl: string;
  /** 32-byte key (base64) for encrypting TOTP secrets at rest. */
  appEncryptionKey: Buffer;
  /**
   * The server pepper for device fingerprints and link nonces (OK-109a, OK-110a; architecture
   * §5.3): HMAC key, 32+ bytes, from Secrets Manager (`DEVICE_PEPPER`, base64). Required in
   * production. Never returned, never logged.
   */
  devicePepper: Buffer;
  /** Ed25519 key that signs policies delivered to agents. */
  policySigningKey: { keyId: string; privateKey: KeyObject; publicKeyB64: string };
  /**
   * The next signing key (OK-111 AC1, REC-4): devices pin `current` and `next` at enrolment, so a
   * rotation (E4 signer service) never needs a reinstall. Required in production.
   */
  policySigningKeyNext: { keyId: string; privateKey: KeyObject; publicKeyB64: string };
  mfaRequiredForAdmins: boolean;
  /**
   * Counsel's flag (OK-108 AC5): `seeded` consent records may be created in production only
   * when this is on. Development, test and staging (the seed, fixtures) may always.
   */
  seededConsentAllowed: boolean;
  /** How long `GET /v1/device/sync` holds a long-poll with no change (≤ 25 s, ALB idle ≥ 30 s). */
  syncHoldMs: number;
  sessionTtlHours: number;
  cookieSecure: boolean;
  /** Login / MFA attempts per IP per minute. */
  authRateLimitPerMinute: number;
  /**
   * `removal_protection` of a newly enrolled family device (OK-163a, RC14-9;
   * `REMOVAL_PROTECTION_DEFAULT`, default `on` by owner decision 2026-11-02; LQ-10 is a
   * non-blocking advisory). Enrolment always writes this value; the column default `off`
   * is only a safe fallback.
   */
  removalProtectionDefault: 'on' | 'off';
  /** Parent removal-code views per session per minute (OK-163a). */
  removalCodeRateLimitPerMinute: number;
  /** `POST /v1/device/events` requests per device per minute (v1.2 review CR2v-9). */
  deviceEventsRateLimitPerMinute: number;
  /**
   * Per-credential limits of the family device routes, in the shared Postgres bucket
   * (architecture §5.3; OK-156 AC6): interval heartbeats, out-of-cycle (state-change)
   * heartbeats and usage uploads per minute. Sync is one concurrent call (a lease).
   */
  /**
   * Per-device token buckets in Postgres (architecture §5.3): heartbeats (the server picks the
   * bucket, D4), usage uploads, asks (`POST /v1/device/requests`) and the device's reads of its
   * requests (CR2b-5, OK-139).
   */
  deviceRateLimits: { heartbeatPerMinute: number; stateChangeHeartbeatsPerMinute: number; usagePerMinute: number; requestsPerMinute: number; requestReadsPerMinute: number };
  /**
   * The oldest family client each platform still supports (§5.1 rule 3), returned in the
   * heartbeat: an older one shows "Update Openkin" and keeps enforcing.
   * `FAMILY_MIN_CLIENT_VERSIONS="windows=0.4.0,macos=0.4.0"`; unset platforms: `0.0.0`.
   */
  familyMinClientVersions: Record<string, string>;
  /**
   * Code counsel Batch 2, CCb-1: per desktop platform, the first family agent version whose
   * platform guard really holds removal protection (the Windows service, OK-220; the macOS
   * daemon, OK-221). A heartbeat reporting protection `on` from a `windows`, `macos` or `linux`
   * agent below it — or on a platform with no entry, which is every desktop until then — is
   * stored as `unsupported` with reason `agent_version`, so an old or forged agent can't show
   * the parent "Protected". `FAMILY_PROTECTION_MIN_VERSIONS="windows=0.9.0,macos=0.9.0"`; unset:
   * none yet.
   */
  familyProtectionMinVersions: Partial<Record<'windows' | 'macos' | 'linux', string>>;
  /** Public URL of the web app, used in emails and billing redirects. */
  webUrl: string;
  /** Public URL of Openkin's parent web app (ADR-0019): family emails link here. */
  openkinWebUrl: string;
  /**
   * Which products this API serves (ADR-0019): `PRODUCTS=track,openkin` (the default) loads both;
   * one name runs that product alone. The seam for splitting the two again later.
   */
  products: ReadonlySet<Product>;
  email: { provider: 'console' | 'ses' | 'memory'; from: string; region: string };
  /**
   * Where the desktop agent's installers are published (G10): a base URL and the current
   * version, e.g. a GitHub release (…/releases/download/agent-v0.2.0) or a CDN folder.
   * Unset: the download page says installers aren't published yet.
   */
  agentDownloads: { baseUrl: string | null; version: string | null };
  /** DB-IP "IP to City Lite" .mmdb for work location (`location.capture`). Unset or missing: IPs are stored without a city. */
  geoipDbPath: string | null;
  /** Store listings of the Track browser extension (website domains, Pro), where published. */
  browserExtensions: { chrome: string | null; edge: string | null; firefox: string | null };
  billing: {
    provider: 'manual' | 'stripe';
    stripe: { secretKey: string; webhookSecret: string; apiBase: string; prices: Record<'standard' | 'pro', Record<BillingInterval, string>> };
  };
  storage: {
    bucket: string;
    region: string;
    endpoint?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle: boolean;
    /** Public base URL for presigned URLs when the API reaches storage on a private hostname. */
    publicEndpoint?: string;
  };
}

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}

function signingKey(env: Config['env'], which: 'current' | 'next' = 'current'): Config['policySigningKey'] {
  const prefix = which === 'current' ? 'POLICY_SIGNING_KEY' : 'POLICY_SIGNING_KEY_NEXT';
  const pem = process.env[`${prefix}_PEM`];
  let privateKey: KeyObject;
  if (pem) {
    privateKey = createPrivateKey(pem.replace(/\\n/g, '\n'));
  } else if (env === 'production') {
    throw new Error(`${prefix}_PEM is required in production`);
  } else {
    // Development/test: an ephemeral key. Agents pin the key returned at enrollment.
    privateKey = generateKeyPairSync('ed25519').privateKey;
  }
  const raw = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  // The last 32 bytes of an Ed25519 SPKI DER are the raw public key.
  const publicKeyB64 = Buffer.from(raw.subarray(raw.length - 32)).toString('base64');
  return { keyId: process.env[`${prefix}_ID`] ?? (which === 'current' ? 'dev-1' : 'dev-2'), privateKey, publicKeyB64 };
}

function devicePepper(env: Config['env']): Buffer {
  const b64 = process.env.DEVICE_PEPPER ?? (env === 'production' ? undefined : Buffer.alloc(32, 9).toString('base64'));
  if (!b64) throw new Error('DEVICE_PEPPER is required in production');
  const key = Buffer.from(b64, 'base64');
  if (key.length < 32) throw new Error('DEVICE_PEPPER must be at least 32 bytes, base64-encoded');
  return key;
}

function onOff(name: string, fallback: 'on' | 'off'): 'on' | 'off' {
  const v = process.env[name] ?? fallback;
  if (v !== 'on' && v !== 'off') throw new Error(`${name} must be 'on' or 'off'`);
  return v;
}

/**
 * Parents and admins must use TOTP. Off by default only on a developer machine (NODE_ENV unset or
 * `development`), so local sign-in skips the code; every deploy sets NODE_ENV=production, where
 * turning it off is refused.
 */
export function mfaRequired(env: Config['env'], value: string | undefined): boolean {
  if (value === undefined || value === '') return env !== 'development';
  if (value !== 'true' && value !== 'false') throw new Error('MFA_REQUIRED_FOR_ADMINS must be true or false');
  if (value === 'false' && env === 'production') throw new Error('MFA_REQUIRED_FOR_ADMINS=false is refused in production');
  return value === 'true';
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const env = (process.env.NODE_ENV as Config['env']) ?? 'development';
  const keyB64 =
    process.env.APP_ENCRYPTION_KEY ?? (env === 'production' ? undefined : Buffer.alloc(32, 7).toString('base64'));
  if (!keyB64) throw new Error('APP_ENCRYPTION_KEY is required in production');
  const appEncryptionKey = Buffer.from(keyB64, 'base64');
  if (appEncryptionKey.length !== 32) throw new Error('APP_ENCRYPTION_KEY must be 32 bytes, base64-encoded');

  return {
    env,
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl: required('DATABASE_URL', env === 'production' ? undefined : 'postgres://rd:rd@localhost:5432/rd_track'),
    // CR2-6: no silent fallback to DATABASE_URL (rd_app) in production.
    systemDatabaseUrl: env === 'production' ? required('SYSTEM_DATABASE_URL') : (process.env.SYSTEM_DATABASE_URL ?? required('DATABASE_URL', 'postgres://rd:rd@localhost:5432/rd_track')),
    platformDatabaseUrl: env === 'production' ? required('PLATFORM_DATABASE_URL') : (process.env.PLATFORM_DATABASE_URL ?? required('DATABASE_URL', 'postgres://rd:rd@localhost:5432/rd_track')),
    appEncryptionKey,
    devicePepper: devicePepper(env),
    policySigningKey: signingKey(env),
    policySigningKeyNext: signingKey(env, 'next'),
    mfaRequiredForAdmins: mfaRequired(env, process.env.MFA_REQUIRED_FOR_ADMINS),
    seededConsentAllowed: process.env.SEEDED_CONSENT_ALLOWED === 'true',
    syncHoldMs: Math.min(Number(process.env.SYNC_HOLD_MS ?? 25_000), 25_000),
    sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
    cookieSecure: env === 'production',
    authRateLimitPerMinute: Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE ?? 10),
    removalProtectionDefault: onOff('REMOVAL_PROTECTION_DEFAULT', 'on'),
    removalCodeRateLimitPerMinute: Number(process.env.REMOVAL_CODE_RATE_LIMIT_PER_MINUTE ?? 10),
    deviceEventsRateLimitPerMinute: Number(process.env.DEVICE_EVENTS_RATE_LIMIT_PER_MINUTE ?? 30),
    deviceRateLimits: {
      heartbeatPerMinute: Number(process.env.DEVICE_HEARTBEAT_PER_MINUTE ?? 2),
      stateChangeHeartbeatsPerMinute: Number(process.env.DEVICE_STATE_CHANGE_HEARTBEATS_PER_MINUTE ?? 10),
      usagePerMinute: Number(process.env.DEVICE_USAGE_PER_MINUTE ?? 1),
      requestsPerMinute: Number(process.env.DEVICE_REQUESTS_PER_MINUTE ?? 10),
      requestReadsPerMinute: Number(process.env.DEVICE_REQUEST_READS_PER_MINUTE ?? 30),
    },
    familyMinClientVersions: minClientVersions(process.env.FAMILY_MIN_CLIENT_VERSIONS),
    familyProtectionMinVersions: protectionMinVersions(process.env.FAMILY_PROTECTION_MIN_VERSIONS),
    webUrl: (process.env.PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    openkinWebUrl: (process.env.OPENKIN_WEB_URL ?? 'http://localhost:3100').replace(/\/$/, ''),
    products: parseProducts(process.env.PRODUCTS),
    geoipDbPath: process.env.GEOIP_DB_PATH || null,
    agentDownloads: {
      baseUrl: process.env.AGENT_DOWNLOAD_BASE_URL?.replace(/\/$/, '') || null,
      version: process.env.AGENT_VERSION || null,
    },
    browserExtensions: {
      chrome: process.env.BROWSER_EXTENSION_CHROME_URL || null,
      edge: process.env.BROWSER_EXTENSION_EDGE_URL || null,
      firefox: process.env.BROWSER_EXTENSION_FIREFOX_URL || null,
    },
    email: {
      provider: (process.env.EMAIL_PROVIDER as Config['email']['provider']) ?? (env === 'production' ? 'ses' : 'console'),
      from: process.env.EMAIL_FROM ?? 'RoundDigital Track <no-reply@track.example>',
      region: process.env.SES_REGION ?? process.env.AWS_REGION ?? 'ca-central-1',
    },
    billing: {
      provider: (process.env.BILLING_PROVIDER as Config['billing']['provider']) ?? 'manual',
      stripe: {
        secretKey: process.env.STRIPE_SECRET_KEY ?? '',
        webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
        apiBase: process.env.STRIPE_API_BASE ?? 'https://api.stripe.com',
        // One Stripe price per plan and term. The *_MONTHLY names fall back to the older single-price names.
        prices: {
          standard: {
            month: process.env.STRIPE_PRICE_STANDARD_MONTHLY ?? process.env.STRIPE_PRICE_STANDARD ?? '',
            year: process.env.STRIPE_PRICE_STANDARD_ANNUAL ?? '',
          },
          pro: {
            month: process.env.STRIPE_PRICE_PRO_MONTHLY ?? process.env.STRIPE_PRICE_PRO ?? '',
            year: process.env.STRIPE_PRICE_PRO_ANNUAL ?? '',
          },
        },
      },
    },
    storage: {
      bucket: process.env.S3_BUCKET ?? 'rd-track-dev',
      region: process.env.S3_REGION ?? 'us-east-1',
      endpoint: process.env.S3_ENDPOINT,
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? (process.env.S3_ENDPOINT ? 'true' : 'false')) === 'true',
      publicEndpoint: process.env.S3_PUBLIC_ENDPOINT,
    },
    ...overrides,
  };
}

/** `windows=0.4.0,macos=0.4.0` → a map; a malformed entry refuses to start. */
function minClientVersions(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (raw ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(windows|macos|linux|android|ios)=(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(part);
    if (!m) throw new Error(`FAMILY_MIN_CLIENT_VERSIONS: "${part}" is not <platform>=<MAJOR.MINOR.PATCH>`);
    out[m[1]!] = m[2]!;
  }
  return out;
}

/** `windows=0.9.0,macos=0.9.0` → a map of the desktop platforms; a malformed entry refuses to start (CCb-1). */
function protectionMinVersions(raw: string | undefined): Config['familyProtectionMinVersions'] {
  const out: Config['familyProtectionMinVersions'] = {};
  for (const part of (raw ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(windows|macos|linux)=(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(part);
    if (!m) throw new Error(`FAMILY_PROTECTION_MIN_VERSIONS: "${part}" is not <windows|macos|linux>=<MAJOR.MINOR.PATCH>`);
    out[m[1] as 'windows' | 'macos' | 'linux'] = m[2]!;
  }
  return out;
}
