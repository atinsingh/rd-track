import type { OrgRole } from '@openkin/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ClientActor, DeviceActor, DirectoryActor, PlatformActor, UserActor } from './context';
import { errors } from './lib/errors';

export type AuthMode = 'user' | 'device' | 'platform' | 'directory' | 'client' | 'public';

/**
 * Who a route is for (ADR-0014, OK-102). An allow-list: a family credential reaches only
 * `family` and `shared` routes; any other gets 403 `not_available` before its handler runs.
 */
export const AUDIENCES = ['family', 'business', 'shared', 'platform', 'public'] as const;
export type Audience = (typeof AUDIENCES)[number];

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Every route must declare how it authenticates. */
    auth?: AuthMode;
    /** Reachable by a privileged user who has not completed MFA yet. */
    allowWithoutMfa?: boolean;
    /** Who the route is for; the API refuses to start if a route has none (OK-102). */
    audience?: Audience;
    /**
     * [VPC] (OK-108): for a family organization, refused with 403 `consent_required` unless the
     * consent state is `verified`. `'rule_delivery'` also serves a family whose consent was
     * verified and later revoked or rejected (CR2-4, ADR-0004). Checked after authentication,
     * before the handler.
     */
    vpc?: boolean | 'rule_delivery';
    /**
     * Device routes only (arch §6.6, OK-163a): also serves a device whose credential is no
     * longer active when its signed state is `ended`, `released` or `paused`, for 7 days, so it
     * can fetch and verify that state. `GET /v1/device/family-rules` only.
     */
    lifecycleDelivery?: boolean;
  }
  interface FastifyRequest {
    user?: UserActor;
    device?: DeviceActor;
    /** The device's public key (OK-111): its calls must be signed when set. */
    deviceKey?: string | null;
    /** SHA-256 (hex) of the raw request body, for `x-ok-sig` (device routes only). */
    bodySha256?: string;
    platform?: PlatformActor;
    directory?: DirectoryActor;
    /** A client contact in the client portal (F9). */
    client?: ClientActor;
    /** The API token's caller (F5), set as soon as the token is recognised, for the audit. */
    apiCaller?: UserActor;
  }
}

export const SESSION_COOKIE = 'rd_session';
export const PLATFORM_COOKIE = 'rd_platform';
export const CLIENT_COOKIE = 'rd_client';

export function userOf(req: FastifyRequest): UserActor {
  if (!req.user) throw errors.unauthenticated();
  return req.user;
}

export function deviceOf(req: FastifyRequest): DeviceActor {
  if (!req.device) throw errors.unauthenticated('Device credential required');
  return req.device;
}

export function platformOf(req: FastifyRequest): PlatformActor {
  if (!req.platform) throw errors.unauthenticated();
  return req.platform;
}

export function clientOf(req: FastifyRequest): ClientActor {
  if (!req.client) throw errors.unauthenticated();
  return req.client;
}

export function directoryOf(req: FastifyRequest): DirectoryActor {
  if (!req.directory) throw errors.unauthenticated();
  return req.directory;
}

export function requireRole(req: FastifyRequest, roles: readonly OrgRole[]): UserActor {
  const u = userOf(req);
  if (!roles.includes(u.orgRole)) throw errors.forbidden();
  return u;
}

export const ADMIN_ROLES: readonly OrgRole[] = ['org_admin', 'super_admin'];
export const AUDIT_ROLES: readonly OrgRole[] = ['org_admin', 'super_admin', 'auditor'];
/** Money (rates, budgets, invoices, payroll): admins and the finance role (slice 4, G21). */
export const MONEY_ROLES: readonly OrgRole[] = ['org_admin', 'super_admin', 'finance'];

/**
 * Session cookies: HttpOnly, Secure in production, SameSite=Lax (NFR-8, OK-102) so a link from
 * an email lands signed in; cross-site writes are still refused by the x-rd-csrf header check.
 */
export function setSessionCookie(reply: FastifyReply, name: string, token: string, secure: boolean, maxAgeSec: number) {
  reply.setCookie(name, token, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: maxAgeSec });
}

export function clearSessionCookie(reply: FastifyReply, name: string) {
  reply.clearCookie(name, { path: '/' });
}

/**
 * The audience of every route registered in this plugin that does not declare its own. Each
 * route module declares one; a route left without any stops the API from starting.
 */
export function defaultAudience(app: FastifyInstance, audience: Audience): void {
  app.addHook('onRoute', (r) => {
    if (!r.config?.audience) r.config = { ...(r.config ?? {}), audience } as typeof r.config;
  });
}
