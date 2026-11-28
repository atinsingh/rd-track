import { createHash, randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { assertDeviceSignature } from './modules/devices/signature';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { metrics } from './lib/metrics';
import { declareE1Metrics, type DeviceAuthRefusal } from './lib/ops-metrics';
import type { Deps } from './context';
import { NO_SCOPE, tenantScope } from './db/tenant-scope';
import { AUDIENCES, CLIENT_COOKIE, PLATFORM_COOKIE, SESSION_COOKIE, defaultAudience, type Audience } from './http';
import { AppError, DeviceSignatureError } from './lib/errors';
import { adminRoutes } from './modules/admin-routes';
import { agentRoutes } from './modules/agent-routes';
import { commerceRoutes } from './modules/commerce-routes';
import { insightsRoutes } from './modules/insights-routes';
import { approvalsRoutes } from './modules/approvals-routes';
import { workspacesRoutes } from './modules/workspaces-routes';
import { lifecycleRoutes } from './modules/lifecycle-routes';
import { authenticateDirectory } from './modules/scim/service';
import { authenticateToken } from './modules/api-tokens/service';
import { apiEndpoint } from './modules/api-tokens/surface';
import { developerRoutes } from './modules/developer-routes';
import { familyRoutes } from './modules/family-routes';
import { brandingRoutes } from './modules/branding-routes';
import { CONSENT_GATED_ROUTES, consentRoutes } from './modules/consent-routes';
import { assertConsented } from './modules/consent/service';
import { authenticateClient } from './modules/client-portal/service';
import { clientPortalRoutes } from './modules/client-portal-routes';
import { expensesRoutes } from './modules/expenses-routes';
import { audit } from './modules/audit/service';
import { assertConsent, type ConsentGate } from './modules/family-consent';
import { withScope } from './db/tenant-scope';
import { scimRoutes } from './modules/scim-routes';
import { ssoRoutes } from './modules/sso-routes';
import { moneyRoutes } from './modules/money-routes';
import { authRoutes } from './modules/auth/routes';
import { authenticateDevice, authenticateUser, type CallerOrg } from './modules/auth/service';
import { DEVICE_SIGNATURE_HEADER, matchLocale } from '@rd/contracts';
import { SERVER_DEFAULT_LOCALE, lang } from './i18n';
import { peopleRoutes } from './modules/people-routes';
import { schedulingRoutes } from './modules/scheduling/routes';
import { authenticatePlatform, platformRoutes } from './modules/platform/routes';
import { timesheetRoutes } from './modules/timesheets-routes';
import { localStorageRoutes } from './storage/local-routes';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS ?? 1);

export interface RouteEntry {
  method: string;
  url: string;
  auth: string | undefined;
  audience: Audience | undefined;
  /** A [VPC] route: gated on verified parental consent for families (OK-108). */
  vpc: boolean;
  /** How: `gate`, or `rule_delivery` (still served after a revocation, CR2-4). */
  vpcMode: ConsentGate | null;
}
interface Registered {
  method: string;
  url: string;
  opts: { config?: { auth?: string; audience?: Audience; vpc?: boolean | 'rule_delivery' } };
}
const routeTables = new WeakMap<FastifyInstance, Registered[]>();

/** Every route the app registered, one entry per method (isolation and audience tests). */
export function routeTable(app: FastifyInstance): RouteEntry[] {
  return (routeTables.get(app) ?? []).map((r) => ({ method: r.method, url: r.url, auth: r.opts.config?.auth, audience: r.opts.config?.audience, vpc: Boolean(r.opts.config?.vpc), vpcMode: vpcMode(r.opts.config?.vpc) }));
}

function vpcMode(v: boolean | 'rule_delivery' | undefined): ConsentGate | null {
  return v === 'rule_delivery' ? 'rule_delivery' : v ? 'gate' : null;
}

/** The refusal a family credential gets on a route outside its audience (OK-102 AC6). */
function notAvailable(locale: string | null | undefined, acceptLanguage: string | undefined): AppError {
  const preferred = [locale, ...(acceptLanguage ?? '').split(',').map((p) => p.split(';')[0]!.trim())].filter((x): x is string => Boolean(x));
  const l = lang(matchLocale(preferred) ?? SERVER_DEFAULT_LOCALE);
  return new AppError(403, 'not_available', l.t('error.not_available'), { message_key: 'error.not_available' });
}

/**
 * The route-audience gate (ADR-0014, OK-102): a family organization reaches only `family` and
 * `shared` routes; a business organization never reaches a `family` route.
 */
function assertAudience(audience: Audience | undefined, caller: CallerOrg, acceptLanguage: string | undefined): void {
  if (caller.orgKind === 'family' && audience !== 'family' && audience !== 'shared') throw notAvailable(caller.locale, acceptLanguage);
  if (caller.orgKind !== 'family' && audience === 'family') throw new AppError(403, 'not_family', 'This is only for families.', { message_key: 'error.not_family' });
}

/**
 * A refused device call (CCb-11, OK-151): `device_auth_refused_total{code}` (a 401 storm after a
 * bad deploy or a restore shows here) and one structured line with the code and the device's
 * internal id when known — never the body, the credential or the signature.
 */
function deviceRefused(req: FastifyRequest, code: DeviceAuthRefusal, deviceId?: string): void {
  metrics.inc('device_auth_refused_total', { code });
  req.log.warn({ code, device_id: deviceId ?? null, request_id: req.id }, 'device call refused');
}

/** From here on, row-level security limits this request to one organization. */
function narrowScope(organizationId: string) {
  const store = tenantScope.getStore();
  if (!store) throw new AppError(500, 'internal_error', 'Request has no tenant scope');
  store.org = organizationId;
}

export async function buildApp(deps: Deps, opts: { logger?: boolean; logStream?: NodeJS.WritableStream } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger
      ? {
          level: process.env.LOG_LEVEL ?? 'info',
          // Never log credentials, cookies or bodies (security §9, SCR-11): no request or
          // response body is logged, so a removal code or secret (OK-163a) never is either.
          // OK-151 (NFR-23): and should one ever be (a `body`, a `payload`, a query), it is
          // redacted — notes, sites, titles and names travel in /v1/device/* and /v1/family/*
          // bodies.
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-ok-sig"]',
              'res.headers["set-cookie"]',
              'body',
              'payload',
              'query',
              'req.body',
              'req.query',
              'request.body',
              'res.body',
              'err.body',
            ],
            censor: '[redacted]',
          },
          // The request line without its query string (a filter or a child id is no one's
          // business in a log, OK-151); the path names the route.
          serializers: {
            req: (req: { method?: string; url?: string; hostname?: string; ip?: string; socket?: { remotePort?: number } }) => ({
              method: req.method,
              url: (req.url ?? '').split('?')[0],
              ...(req.url?.includes('?') ? { query: '[redacted]' } : {}),
              hostname: req.hostname,
              remoteAddress: req.ip,
              remotePort: req.socket?.remotePort,
            }),
          },
          ...(opts.logStream ? { stream: opts.logStream } : {}),
        }
      : false,
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return typeof given === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(given) ? given : randomUUID();
    },
    bodyLimit: 256 * 1024,
    // Only the load balancer in front of us is trusted, so X-Forwarded-For can't be spoofed
    // to dodge per-IP rate limits (TRUST_PROXY_HOPS=0 when exposed directly).
    trustProxy: (_address: string, hop: number) => hop < TRUST_PROXY_HOPS,
  });

  // OK-151: the E1 counters exist (as 0) from the start, so their alarms see data.
  declareE1Metrics();
  const table: Registered[] = [];
  routeTables.set(app, table);
  // Kept by reference: a plugin's defaultAudience hook fills `config.audience` after this runs.
  app.addHook('onRoute', (r) => {
    for (const method of Array.isArray(r.method) ? r.method : [r.method]) table.push({ method, url: r.url, opts: r as Registered['opts'] });
  });
  // Every route declares who it is for; one without an audience stops the API from starting.
  app.addHook('onReady', async () => {
    const missing = routeTable(app).filter((r) => !r.audience || !AUDIENCES.includes(r.audience));
    if (missing.length) throw new Error(missing.map((r) => `${r.method} ${r.url} has no audience (config.audience)`).join('; '));
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  // Every request runs in its own tenant scope: NO_SCOPE, which sees no family's rows, until
  // `user` or `device` authentication narrows it (fail-closed, ADR-0014).
  app.addHook('onRequest', (_req, _reply, done) => {
    tenantScope.run({ org: NO_SCOPE }, done);
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    reply.header('cache-control', 'no-store');
    // D1 (CR2b-1): the standard Date header, from the clock that checks device signatures, so a
    // device can learn its offset from any response, a refusal included.
    reply.header('date', deps.now().toUTCString());
  });

  // Authentication per route (`config.auth`); every route must declare one.
  app.addHook('onRequest', async (req) => {
    const cfg = req.routeOptions.config;
    const mode = cfg.auth;
    if (!req.routeOptions.url) return; // 404s fall through to the not-found handler
    if (mode === undefined) throw new AppError(500, 'internal_error', 'Route has no auth mode');
    if (mode === 'public') return;

    if (mode === 'device') {
      const h = req.headers.authorization ?? '';
      const m = /^Device\s+([A-Za-z0-9_-]{20,200})$/.exec(h);
      if (!m) {
        deviceRefused(req, 'missing');
        throw new AppError(401, 'unauthenticated', 'Device credential required');
      }
      const d = await authenticateDevice(deps.pool, m[1]!, { lifecycleDelivery: cfg.lifecycleDelivery === true, now: deps.now() });
      if (d === 'revoked') {
        deviceRefused(req, 'revoked');
        throw new AppError(401, 'device_revoked', 'This device has been revoked');
      }
      if (!d) {
        deviceRefused(req, 'unknown_token');
        throw new AppError(401, 'unauthenticated', 'Unknown device credential');
      }
      // CR2b-3: a family's device signs every call, so it must have a key; only a business
      // (Track) device is served unsigned. A row without one (a restored Batch 1 row, a data fix)
      // never brings back bearer-only auth for a child.
      if (d.orgKind === 'family' && !d.publicKey) {
        deviceRefused(req, 'key_required', d.deviceId);
        throw new DeviceSignatureError(401, 'device_key_required', 'This device must be connected again.');
      }
      assertAudience(cfg.audience, d, req.headers['accept-language']);
      const { orgKind: _k, locale: _l, publicKey, ...device } = d;
      req.device = device;
      req.deviceKey = publicKey;
      narrowScope(d.organizationId);
      if (cfg.vpc && d.orgKind === 'family') await assertConsent(deps.pool, d.organizationId, d.locale, req.headers['accept-language'], vpcMode(cfg.vpc)!);
      // Track: nothing is tracked without the person's acceptance of the current agreement (403 consent_required).
      // A family device never meets this gate; Openkin has its own consent check above (ADR-0019).
      if (d.orgKind !== 'family' && CONSENT_GATED_ROUTES.has(`${req.method} ${req.routeOptions.url}`)) await assertConsented(deps, deps.pool, req.device);
      return;
    }

    if (mode === 'directory') {
      const m = /^Bearer\s+(\S{20,300})$/i.exec(req.headers.authorization ?? '');
      const d = m ? await authenticateDirectory(deps, deps.pool, m[1]!, narrowScope) : null;
      if (d === 'not_entitled') throw new AppError(403, 'forbidden', 'Directory sync is part of the Pro plan');
      if (!d) throw new AppError(401, 'unauthenticated', 'A valid directory token is required');
      req.directory = d;
      narrowScope(d.organizationId);
      return;
    }

    if (mode === 'platform') {
      const token = req.cookies[PLATFORM_COOKIE];
      const p = token ? await authenticatePlatform(deps, deps.platformPool ?? deps.pool, token) : null;
      if (!p) throw new AppError(401, 'unauthenticated', 'Sign in required');
      if (!SAFE_METHODS.has(req.method) && req.headers['x-rd-csrf'] !== '1') {
        throw new AppError(403, 'csrf_failed', 'Missing x-rd-csrf header');
      }
      req.platform = p;
      return;
    }

    if (mode === 'client') {
      const token = req.cookies[CLIENT_COOKIE];
      const c = token ? await authenticateClient(deps, deps.pool, token, narrowScope) : null;
      if (c === 'not_entitled') throw new AppError(403, 'portal_unavailable', 'The client portal is not available for this organization');
      if (!c) throw new AppError(401, 'unauthenticated', 'Sign in required');
      if (!SAFE_METHODS.has(req.method) && req.headers['x-rd-csrf'] !== '1') {
        throw new AppError(403, 'csrf_failed', 'Missing x-rd-csrf header');
      }
      req.client = c;
      narrowScope(c.organizationId);
      return;
    }

    // API tokens (F5): `Authorization: Bearer rdt_…`, only on the routes in the API reference.
    const bearer = /^Bearer\s+(rdt_(?:org|pat)_[A-Za-z0-9_-]{20,200})$/.exec(req.headers.authorization ?? '');
    if (bearer) {
      const t = await authenticateToken(deps, deps.pool, bearer[1]!, narrowScope);
      if (t === 'not_entitled') throw new AppError(403, 'plan_upgrade_required', 'The API is part of the Pro plan');
      if (!t) throw new AppError(401, 'invalid_token', 'This API token is unknown, revoked or expired');
      req.apiCaller = t;
      const endpoint = apiEndpoint(req.method, req.routeOptions.url);
      if (!endpoint) throw new AppError(403, 'not_in_api', 'API tokens can only call the endpoints in the API reference (/v1/docs)');
      if (t.token!.kind === 'personal' && !endpoint.personal) throw new AppError(403, 'insufficient_scope', 'Personal tokens read only your own data');
      const missing = endpoint.scopes.filter((sc) => !t.token!.scopes.includes(sc));
      if (missing.length) throw new AppError(403, 'insufficient_scope', `This token needs the ${missing.join(' and ')} scope`);
      req.user = t;
      narrowScope(t.organizationId);
      return;
    }

    const token = req.cookies[SESSION_COOKIE];
    const u = token ? await authenticateUser(deps, deps.pool, token) : null;
    if (!u) throw new AppError(401, 'unauthenticated', 'Sign in required');
    // Before CSRF and MFA: a family session never gets past the gate of a route not for families.
    assertAudience(cfg.audience, u, req.headers['accept-language']);
    // A custom header can't be sent by a cross-site form; SameSite=Strict covers the rest.
    if (!SAFE_METHODS.has(req.method) && req.headers['x-rd-csrf'] !== '1') {
      throw new AppError(403, 'csrf_failed', 'Missing x-rd-csrf header');
    }
    if (!u.mfaVerified && !cfg.allowWithoutMfa) throw new AppError(403, 'mfa_required', 'Multi-factor authentication is required');
    const { orgKind: _k, locale: _l, ...user } = u;
    req.user = user;
    narrowScope(u.organizationId);
    if (cfg.vpc && u.orgKind === 'family') await assertConsent(deps.pool, u.organizationId, u.locale, req.headers['accept-language'], vpcMode(cfg.vpc)!);
  });

  // Device request signatures (OK-111 AC2, NFR-7): the raw body of a device route is hashed as
  // it streams to the parser (the parsed JSON can't be re-serialised byte for byte), then a device
  // with a key must have signed method, path, body hash and time (`x-ok-sig`). Devices without a
  // key are business (Track) agents only (CR2b-3). Nothing is buffered here, and the route's body
  // limit holds while streaming (CR2b-2): a chunked body has no content-length to check first.
  app.addHook('preParsing', async (req, _reply, payload) => {
    if (req.routeOptions.config.auth !== 'device') return payload;
    const limit = req.routeOptions.bodyLimit ?? app.initialConfig.bodyLimit ?? 256 * 1024;
    const hash = createHash('sha256');
    let seen = 0;
    const hashed = new Transform({
      transform(chunk: Buffer, _enc, done) {
        seen += chunk.length;
        if (seen > limit) return done(Object.assign(new Error('Request body too large'), { statusCode: 413, code: 'FST_ERR_CTP_BODY_TOO_LARGE' }));
        hash.update(chunk);
        done(null, chunk);
      },
      flush(done) {
        req.bodySha256 = hash.digest('hex');
        done();
      },
    });
    // A client gone mid-body ends the hashed stream too. Over the cap, the pipe stops pulling and
    // Fastify answers 413 from the error. The no-op listener: when Fastify refused on
    // content-length and never reads this stream, its error is still handled.
    payload.on('error', (e) => hashed.destroy(e));
    hashed.on('error', () => undefined);
    return payload.pipe(hashed);
  });
  app.addHook('preValidation', async (req) => {
    if (!req.device || !req.deviceKey) return;
    const h = req.headers[DEVICE_SIGNATURE_HEADER];
    try {
      assertDeviceSignature(deps.now(), req.deviceKey, { method: req.method, url: req.url, header: Array.isArray(h) ? h[0] : h, bodySha256: req.bodySha256 });
    } catch (e) {
      if (e instanceof DeviceSignatureError) deviceRefused(req, e.reason === 'time_skew' ? 'time_skew' : 'bad_signature', req.device.deviceId);
      throw e;
    }
  });

  // Every call made with an API token is in the audit log under the token, allowed or not.
  app.addHook('onResponse', async (req, reply) => {
    const caller = req.apiCaller;
    if (!caller) return;
    const status = reply.statusCode;
    await withScope(caller.organizationId, () =>
      audit(deps.pool, {
        organizationId: caller.organizationId,
        actor: caller,
        action: 'api.request',
        targetType: 'api_token',
        targetId: caller.token!.id,
        result: status < 400 ? 'success' : status === 401 || status === 403 ? 'denied' : 'error',
        requestId: req.id,
        metadata: { method: req.method, route: req.routeOptions.url ?? null, status },
      }),
    ).catch((e) => req.log.error({ err: { message: (e as Error).message } }, 'api audit failed'));
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof DeviceSignatureError) {
      return reply.code(err.status).send({ error: err.code, code: err.code, message: err.message, request_id: req.id, server_time: deps.now().toISOString() });
    }
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, request_id: req.id, details: err.details } });
    }
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send({ error: { code: 'payload_too_large', message: 'Request body too large', request_id: req.id } });
    }
    if (e.statusCode === 429) {
      return reply.code(429).send({ error: { code: 'rate_limited', message: 'Too many requests', request_id: req.id } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: { code: 'bad_request', message: 'Malformed request', request_id: req.id } });
    }
    req.log.error({ err: { message: e.message, code: e.code } }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal_error', message: 'Something went wrong', request_id: req.id } });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'Route not found', request_id: req.id } }),
  );

  app.get('/healthz', { config: { auth: 'public', audience: 'public' } }, async () => {
    await deps.pool.query('SELECT 1');
    return { ok: true };
  });

  // ADR-0019: one API for two products, each route group in one of them (or shared).
  // `PRODUCTS=openkin` registers exactly what Openkin's own API had; `PRODUCTS=track`, all but the family routes.
  const track = deps.config.products.has('track');
  const openkin = deps.config.products.has('openkin');
  await app.register(async (s) => authRoutes(s, deps));
  await app.register(async (s) => platformRoutes(s, deps));
  await app.register(async (s) => localStorageRoutes(s, deps));
  // Workforce groups Openkin's API also kept (billing, devices, people); `business` audience throughout.
  await app.register(async (s) => agentRoutes(s, deps));
  await app.register(async (s) => peopleRoutes(s, deps));
  await app.register(async (s) => adminRoutes(s, deps));
  await app.register(async (s) => commerceRoutes(s, deps));
  await app.register(async (s) => insightsRoutes(s, deps));
  await app.register(async (s) => workspacesRoutes(s, deps));
  await app.register(async (s) => lifecycleRoutes(s, deps));
  await app.register(async (s) => brandingRoutes(s, deps));
  if (track) {
    await app.register(async (s) => approvalsRoutes(s, deps));
    await app.register(async (s) => ssoRoutes(s, deps));
    await app.register(async (s) => scimRoutes(s, deps));
    await app.register(async (s) => developerRoutes(s, deps));
    await app.register(async (s) => expensesRoutes(s, deps));
    await app.register(async (s) => timesheetRoutes(s, deps));
    await app.register(async (s) => schedulingRoutes(s, deps));
    await app.register(async (s) => moneyRoutes(s, deps));
    await app.register(async (s) => clientPortalRoutes(s, deps));
    await app.register(async (s) => consentRoutes(s, deps));
  }
  if (openkin) await app.register(async (s) => familyRoutes(s, deps));
  return app;
}
