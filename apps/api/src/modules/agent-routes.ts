import {
  MAX_BATCH_BYTES,
  devicePolicyQuery,
  deviceWorkLimitsQuery,
  enrollRequest,
  eventBatchSchema,
  heartbeatRequest,
  linkApprove,
  linkDeny,
  linkRequestCreate,
  linkViewQuery,
  linkTokenRequest,
  screenshotCompleteRequest,
  sessionCreateRequest,
  sessionStopRequest,
  uploadIntentRequest,
  type DeviceProjectsResponse,
  type DeviceScheduleTodayResponse,
  type DeviceWorkLimitsResponse,
} from '@rd/contracts';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../context';
import { one, withTx } from '../db/pool';
import { deviceOf, userOf, defaultAudience } from '../http';
import { AppError, errors } from '../lib/errors';
import { parse } from '../lib/validate';
import { assertLicensedForTracking } from './billing/service';
import { enroll, heartbeat } from './devices/service';
import { familyHeartbeat, parseHeartbeatV1 } from './devices/heartbeat';
import { approveLinkRequest, collectLinkToken, createLinkRequest, denyLinkRequest, viewLinkRequest } from './devices/links';
import { deviceUpdate } from './devices/updates';
import { extensionUninstalled } from './devices/uninstall';
import { projectsForUser } from './org/service';
import { deviceScheduleToday } from './scheduling/service';
import { deviceWorkLimits } from './timesheets/service';
import { ingestBatch } from './ingestion/service';
import { signedPolicyForDevice } from './policy/service';
import { completeUpload, createUploadIntent } from './screenshots/service';
import { changeSessionState, getSessionForDevice, startSession } from './sessions/service';

/** Agent-facing endpoints (system design §5.2). Request bodies are never logged. */
export async function agentRoutes(app: FastifyInstance, deps: Deps) {
  defaultAudience(app, 'business');
  const { pool } = deps;

  app.post(
    '/v1/devices/enroll',
    { config: { auth: 'public', audience: 'public', rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(enrollRequest, req.body);
      const res = await withTx(pool, (tx) => enroll(deps, tx, body, req.id));
      return reply.code(201).send(res);
    },
  );

  // Signing in to connect: the app opens a request, the person confirms it on the web, the
  // app collects a one-time enrollment code with its poll secret (see devices/links.ts).
  app.post(
    '/v1/devices/link-requests',
    { config: { auth: 'public', audience: 'public', rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(linkRequestCreate, req.body);
      return reply.code(201).send(await withTx(pool, (tx) => createLinkRequest(deps, tx, body, req.ip)));
    },
  );
  const linkId = z.object({ id: z.string().max(64) });
  app.get('/v1/devices/link-requests/:id', { config: { auth: 'user', audience: 'shared' } }, async (req) => {
    const { id } = parse(linkId, req.params);
    // A missing or malformed nonce is the same 404 as a wrong one (OK-109a AC2).
    const q = linkViewQuery.safeParse(req.query);
    return withTx(pool, (tx) => viewLinkRequest(deps, tx, userOf(req), id, q.success ? q.data.n : undefined, req.ip));
  });
  app.post('/v1/devices/link-requests/:id/approve', { config: { auth: 'user', audience: 'shared', vpc: true } }, async (req) => {
    const a = userOf(req);
    const { id } = parse(linkId, req.params);
    const body = parse(linkApprove, req.body ?? {});
    return withTx(pool, (tx) => approveLinkRequest(deps, tx, a, id, body, req.id, req.headers['accept-language'], req.ip));
  });
  app.post('/v1/devices/link-requests/:id/deny', { config: { auth: 'user', audience: 'shared' } }, async (req) => {
    const { id } = parse(linkId, req.params);
    const { nonce } = parse(linkDeny, req.body ?? {});
    return withTx(pool, (tx) => denyLinkRequest(deps, tx, userOf(req), id, nonce));
  });
  app.post(
    '/v1/devices/link-requests/:id/token',
    { config: { auth: 'public', audience: 'public', rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req) => {
      const { id } = parse(linkId, req.params);
      const body = parse(linkTokenRequest, req.body);
      return withTx(pool, (tx) => collectLinkToken(deps, tx, id, body.poll_secret));
    },
  );

  // The extension-uninstall signal (FR-38, arch §6.7): public, no cookies, the nonce is the secret.
  const nonceParam = z.object({ nonce: z.string().max(200) });
  app.post(
    '/v1/x/u/:nonce',
    { config: { auth: 'public', audience: 'public', rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      const { nonce } = parse(nonceParam, req.params);
      return withTx(pool, (tx) => extensionUninstalled(deps, tx, nonce));
    },
  );

  // A family device sends `heartbeat.v1` (OK-156); a business device keeps Track's shape.
  app.post('/v1/device/heartbeat', { config: { auth: 'device', audience: 'shared', vpc: 'rule_delivery' } }, async (req) => {
    const device = deviceOf(req);
    return withTx(pool, async (tx) => {
      const org = await one<{ kind: string }>(tx, 'SELECT kind FROM organizations WHERE id = $1', [device.organizationId]);
      if (org?.kind === 'family') return familyHeartbeat(deps, tx, device, parseHeartbeatV1(req.body));
      return heartbeat(deps, tx, device, parse(heartbeatRequest, req.body));
    });
  });

  // G10: the desktop app's updater asks here with its device credential.
  const updateQuery = z.object({ target: z.string().max(20), arch: z.string().max(20), current_version: z.string().max(40) });
  app.get('/v1/device/update', { config: { auth: 'device' } }, async (req, reply) => {
    const q = parse(updateQuery, req.query);
    const u = await deviceUpdate(deps.config.agentDownloads, pool, deviceOf(req), q, deps.now().getTime());
    return u ? u : reply.code(204).send();
  });

  app.get('/v1/device/projects', { config: { auth: 'device' } }, async (req): Promise<DeviceProjectsResponse> => {
    const d = deviceOf(req);
    const projects = await projectsForUser(pool, d.organizationId, d.userId);
    return { projects: projects.map((p) => ({ id: p.id, name: p.name, tasks: p.tasks })) };
  });

  app.get('/v1/device/policy', { config: { auth: 'device' } }, async (req) => {
    const { project_id } = parse(devicePolicyQuery, req.query);
    return signedPolicyForDevice(deps, pool, deviceOf(req), project_id ?? null);
  });

  // Stage 4 F4 / F3: what the tray needs for limit warnings and reminders. Reads only the device's own user.
  app.get('/v1/device/work-limits', { config: { auth: 'device' } }, async (req): Promise<DeviceWorkLimitsResponse> => {
    const { exclude_session_id } = parse(deviceWorkLimitsQuery, req.query);
    return deviceWorkLimits(deps, pool, deviceOf(req), exclude_session_id ?? null);
  });

  app.get('/v1/device/schedule-today', { config: { auth: 'device' } }, async (req): Promise<DeviceScheduleTodayResponse> =>
    deviceScheduleToday(deps, pool, deviceOf(req)),
  );

  app.post('/v1/ingestion/event-batches', { config: { auth: 'device' }, bodyLimit: MAX_BATCH_BYTES }, async (req) => {
    const batch = parse(eventBatchSchema, req.body);
    return ingestBatch(deps, deviceOf(req), batch, req.id, req.ip);
  });

  // REST equivalents of the lifecycle events, for online clients.
  app.post('/v1/sessions', { config: { auth: 'device' } }, async (req, reply) => {
    const body = parse(sessionCreateRequest, req.body);
    const device = deviceOf(req);
    const session = await withTx(pool, async (tx) => {
      await assertLicensedForTracking(tx, device.organizationId, device.userId, deps.now());
      const rev = await tx.query<{ policy_revision: number }>('SELECT policy_revision FROM organizations WHERE id = $1', [
        device.organizationId,
      ]);
      const r = await startSession(deps, tx, device, {
        sessionId: body.session_id,
        projectId: body.project_id,
        taskId: body.task_id,
        at: deps.now(),
        clientAt: body.client_started_at,
        policyRevision: rev.rows[0]!.policy_revision,
        ip: req.ip,
      });
      if (!r.ok) throw errors.conflict(r.reason, `Session could not be started: ${r.reason}`);
      return getSessionForDevice(tx, device, body.session_id);
    });
    return reply.code(201).send(session);
  });

  for (const [action, to] of [
    ['pause', 'paused'],
    ['resume', 'active'],
    ['stop', 'stopped'],
  ] as const) {
    app.post<{ Params: { id: string } }>(`/v1/sessions/:id/${action}`, { config: { auth: 'device' } }, async (req) => {
      const device = deviceOf(req);
      const reason = action === 'stop' ? parse(sessionStopRequest, req.body ?? {}).reason : action === 'pause' ? 'user' : 'resume';
      return withTx(pool, async (tx) => {
        const r = await changeSessionState(tx, device, req.params.id, to, deps.now(), reason);
        if (!r.ok) throw errors.notFound('Session');
        return getSessionForDevice(tx, device, req.params.id);
      });
    });
  }

  app.post('/v1/screenshots/upload-intents', { config: { auth: 'device' } }, async (req, reply) => {
    const body = parse(uploadIntentRequest, req.body);
    const res = await withTx(pool, (tx) => createUploadIntent(deps, tx, deviceOf(req), body));
    return reply.code(201).send(res);
  });

  app.post('/v1/screenshots/complete', { config: { auth: 'device' } }, async (req) => {
    const body = parse(screenshotCompleteRequest, req.body);
    const r = await withTx(pool, (tx) => completeUpload(deps, tx, deviceOf(req), body));
    // The discard is committed before the agent is told (SCR-02).
    if (r.status === 'discarded') {
      throw new AppError(403, 'session_not_active', 'The capture time is outside the active session; the image was discarded');
    }
    if (r.status === 'not_blurred') {
      throw new AppError(403, 'blur_required', 'The policy blurs screenshots and this one was not blurred; it was discarded. Update the app.');
    }
    return r;
  });
}
