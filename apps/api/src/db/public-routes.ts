/**
 * Every `public`-audience route (no session, no device credential), classified (OK-155 AC5,
 * ADR-0014 "Public writes", RC-1). CI compares this with the registered routes and fails when
 * a route is missing, when a tenant writer names a function that is not on the definer
 * allow-list, or when it has no two-family test titled `public-write: <route>`.
 *
 * - `none`: writes nothing (or only operator/platform tables).
 * - `pre_auth`: writes only a pre-authentication table that belongs to no organization yet.
 * - `tenant`: writes tenant rows, only after one of `verifiers` (allow-listed SECURITY DEFINER
 *   functions) has verified `secret` and named exactly one organization; the writes then run
 *   in that organization's scope (`enterScope`), in the same transaction.
 * - `legacy`: a Track path that enters a registered system-scope reason instead, until its
 *   owner story removes it.
 */
export type PublicRoute =
  | { writes: 'none'; note: string }
  | { writes: 'pre_auth'; tables: readonly string[]; note: string }
  | { writes: 'tenant'; verifiers: readonly string[]; secret: string }
  | { writes: 'legacy'; reason: string; owner: string };

export const PUBLIC_ROUTES: Readonly<Record<string, PublicRoute>> = {
  'GET /healthz': { writes: 'none', note: 'liveness' },
  'POST /platform/v1/auth/login': { writes: 'none', note: 'operator realm (platform_sessions), no tenant rows' },
  'GET /v1/invites/:token': { writes: 'none', note: 'reads through rd_auth_token' },

  // ── Pre-authentication tables (no organization yet) ──
  'POST /v1/signup': { writes: 'pre_auth', tables: ['signup_requests'], note: 'the emailed request; the organization is created at verify' },
  'POST /v1/devices/link-requests': { writes: 'pre_auth', tables: ['device_link_requests'], note: 'the app opens a request (OK-109a)' },

  // ── Tenant writers: a verified secret → exactly one organization ──
  'POST /v1/devices/enroll': { writes: 'tenant', verifiers: ['rd_enrollment_code'], secret: 'enrollment code hash' },
  'POST /v1/devices/link-requests/:id/token': { writes: 'tenant', verifiers: ['rd_link_request'], secret: 'poll secret hash of an approved request' },
  'POST /v1/x/u/:nonce': { writes: 'tenant', verifiers: ['rd_uninstall_nonce'], secret: 'uninstall nonce hash' },
  'POST /v1/webhooks/billing/stripe': { writes: 'tenant', verifiers: ['rd_stripe_org'], secret: 'Stripe signature (HMAC over the raw body)' },
  'POST /v1/signup/verify': { writes: 'tenant', verifiers: ['rd_signup_create_org'], secret: 'signup verification token hash' },
  'POST /v1/auth/login': { writes: 'tenant', verifiers: ['rd_login_lookup'], secret: 'password (scrypt) of the one account' },
  'POST /v1/auth/password-reset': { writes: 'tenant', verifiers: ['rd_login_lookup'], secret: 'none: the address names one account; writes only its reset token' },
  'POST /v1/auth/password-reset/confirm': { writes: 'tenant', verifiers: ['rd_auth_token'], secret: 'password-reset token hash' },
  'POST /v1/auth/email-change/confirm': { writes: 'tenant', verifiers: ['rd_auth_token'], secret: 'email-change token hash' },
  'POST /v1/invites/accept': { writes: 'tenant', verifiers: ['rd_auth_token'], secret: 'invite token hash' },

  // ── Legacy Track paths on a registered system-scope reason ──
  'POST /v1/devices/enrollment-requests': { writes: 'legacy', reason: 'legacy.deployment_key', owner: 'Track MDM, removed by OK-404' },

  // ── Development only (local object storage; not registered in production) ──
  'OPTIONS /v1/_storage/*': { writes: 'none', note: 'dev storage CORS' },
  'PUT /v1/_storage/*': { writes: 'none', note: 'dev object storage, no database' },
  'GET /v1/_storage/*': { writes: 'none', note: 'dev object storage, no database' },
};
