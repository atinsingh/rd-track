import {
  USAGE_LIMITS,
  childCreate,
  childRemove,
  childUpdate,
  deviceEventsRequest,
  lifecycleAckV1,
  deviceSyncQuery,
  familyRulesPut,
  removalApprovalRequest,
  removalProtectionPut,
  removalStartedRequest,
  SIGNED_LISTS,
  signedListQuery,
} from '@openkin/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../context';
import { withTx } from '../db/pool';
import { deviceOf, userOf, defaultAudience } from '../http';
import { parse } from '../lib/validate';
import * as f from './family/service';
import * as removal from './family/removal';
import { closeChangeBus, deviceSync } from './family/sync';
import { ingestUsage, parseUsage } from './usage';
import { answerRequest, createDeviceRequest, deviceRequest, deviceRequests, etagOf, listFamilyRequests, parseDeviceRequest } from './requests';
import { spendDeviceRead, spendDeviceToken } from './devices/limits';
import { deviceAlerts, listFamilyAlerts } from './alerts';
import { deviceViews, familyChildViews } from './who-looked';
import { acknowledgeLifecycle } from './family/lifecycle-ack';
import { acknowledgeNotice } from './family/downgrade';
import { recordLeaving } from './devices/rebound';
import { signedList } from './lists';
import { one } from '../db/pool';
import { metrics } from '../lib/metrics';
import { errors } from '../lib/errors';
import { deviceRequestResult } from '../lib/ops-metrics';

/**
 * Family (docs/design/08-family-plan.md, phase 1): parents manage children, rules and see today.
 * Every route is for a family's parents (org_admin): others get 403 `not_family` or forbidden.
 */
export async function familyRoutes(app: FastifyInstance, deps: Deps) {
  defaultAudience(app, 'family');
  const { pool } = deps;
  const user = { config: { auth: 'user' as const } };
  const id = (req: FastifyRequest<{ Params: { id: string } }>) => parse(z.object({ id: z.string().max(64) }), req.params).id;

  app.get('/v1/family', user, async (req) => f.familyHeader(pool, userOf(req)));
  app.get('/v1/family/children', user, async (req) => ({ items: await f.listChildren(deps, pool, userOf(req)) }));
  app.post('/v1/family/children', user, async (req, reply) => {
    const body = parse(childCreate, req.body);
    return reply.code(201).send(await withTx(pool, (tx) => f.createChild(deps, tx, userOf(req), body, req.id)));
  });
  app.get<{ Params: { id: string } }>('/v1/family/children/:id', user, async (req) => f.getChild(deps, pool, userOf(req), id(req)));
  // OK-142a: an edit that would make a teen detail tier is held (202 `{pending_change}`).
  app.patch<{ Params: { id: string } }>('/v1/family/children/:id', user, async (req, reply) => {
    const body = parse(childUpdate, req.body);
    const r = await withTx(pool, (tx) => f.updateChild(deps, tx, userOf(req), id(req), body, req.id, req.headers['accept-language']));
    return 'pending_change' in r && r.pending_change && 'message_key' in r ? reply.code(202).send(r) : r;
  });
  app.delete<{ Params: { id: string } }>('/v1/family/children/:id/pending-change', user, async (req, reply) => {
    await withTx(pool, (tx) => f.cancelPendingChange(deps, tx, userOf(req), id(req), req.id));
    return reply.code(204).send();
  });
  // OK-144a: removal needs the child's name typed (`child.remove`); 204, the erasure done.
  app.delete<{ Params: { id: string } }>('/v1/family/children/:id', user, async (req, reply) => {
    const { confirm_name } = parse(childRemove, req.body ?? {});
    await withTx(pool, (tx) => f.removeChild(deps, tx, userOf(req), id(req), confirm_name, req.id));
    return reply.code(204).send();
  });

  app.get('/v1/family/rules', user, async (req) => f.getRules(pool, userOf(req), null, req.headers['accept-language']));
  app.put('/v1/family/rules', user, async (req) => {
    const { rules, version } = parse(familyRulesPut, req.body);
    return withTx(pool, (tx) => f.putRules(deps, tx, userOf(req), null, rules, version, req.id, req.headers['accept-language']));
  });
  app.get<{ Params: { id: string } }>('/v1/family/children/:id/rules', user, async (req) =>
    f.getRules(pool, userOf(req), id(req), req.headers['accept-language']),
  );
  app.put<{ Params: { id: string } }>('/v1/family/children/:id/rules', user, async (req) => {
    const { rules, version } = parse(familyRulesPut, req.body);
    return withTx(pool, (tx) => f.putRules(deps, tx, userOf(req), id(req), rules, version, req.id, req.headers['accept-language']));
  });
  // OK-128 AC6: remove a grant from an approved request ("Allowed after Maya asked" › Remove).
  app.delete<{ Params: { id: string; grantId: string } }>('/v1/family/children/:id/grants/:grantId', user, async (req, reply) => {
    const grantId = parse(z.object({ grantId: z.string().max(64) }), req.params).grantId;
    await withTx(pool, (tx) => f.removeGrant(deps, tx, userOf(req), id(req), grantId, req.id));
    return reply.code(204).send();
  });
  app.get('/v1/family/protected-resources', user, async (req) => f.protectedResources(pool, userOf(req), req.headers['accept-language']));
  // OK-120: one call for every child; `/v1/family/children/:id/today` is gone (no alias).
  app.get('/v1/family/today', user, async (req) => withTx(pool, (tx) => f.familyToday(deps, tx, userOf(req))));
  // A child's day (OK-130): shaped by tier now; each read is a `day` view (OK-132).
  app.get<{ Params: { id: string } }>('/v1/family/children/:id/day', user, async (req) =>
    withTx(pool, (tx) => f.childDay(deps, tx, userOf(req), id(req), req.query, req.id)),
  );
  // Activity (OK-136): today or 7 days, shaped by tier now; each read is an `activity` view.
  app.get<{ Params: { id: string } }>('/v1/family/children/:id/activity', user, async (req) =>
    withTx(pool, (tx) => f.childActivity(deps, tx, userOf(req), id(req), req.query, req.id)),
  );
  app.get<{ Params: { id: string } }>('/v1/family/children/:id/transparency', user, async (req) =>
    f.transparency(deps, pool, userOf(req), id(req), req.headers['accept-language']),
  );

  // Requests (OK-123): the parents' list and the answer (first answer wins). The notes and the
  // target are never logged (no route logs a body or a query value of its own).
  app.get('/v1/family/requests', user, async (req) => withTx(pool, (tx) => listFamilyRequests(deps, tx, userOf(req), req.query)));
  app.post<{ Params: { id: string } }>('/v1/family/requests/:id/answer', user, async (req) =>
    withTx(pool, (tx) => answerRequest(deps, tx, userOf(req), id(req), req.body, req.id, req.headers['accept-language'])),
  );

  // Alerts (OK-133): each item shaped by tier now; reading a child's alerts is a view (OK-132).
  app.get('/v1/family/alerts', user, async (req) => withTx(pool, (tx) => listFamilyAlerts(deps, tx, userOf(req), req.query)));
  // Who looked (OK-132): the parents' list for a child (child settings, OK-158).
  app.get<{ Params: { id: string } }>('/v1/family/children/:id/views', user, async (req) =>
    withTx(pool, (tx) => familyChildViews(deps, tx, userOf(req), id(req))),
  );

  // The Removal protection screen and the Rules row (OK-164): read only, no step-up.
  app.get('/v1/family/devices', user, async (req) => withTx(pool, (tx) => removal.listFamilyDevices(deps, tx, userOf(req))));
  // Removal protection (OK-163a, ADR-0016, arch §16.1): a parent, with step-up (≤ 5 min).
  // CC-9 (OK-163b): an optional `{request_id}` answers the child's `removal` request atomically.
  app.post<{ Params: { id: string } }>('/v1/family/devices/:id/removal-approvals', user, async (req, reply) => {
    const body = parse(removalApprovalRequest, req.body ?? {});
    return reply.code(201).send(await withTx(pool, (tx) => removal.approveRemoval(deps, tx, userOf(req), id(req), req.id, body)));
  });
  // The code is never logged: no route logs a body (app.ts), and the audit row holds no code.
  app.post<{ Params: { id: string } }>(
    '/v1/family/devices/:id/removal-code',
    {
      config: {
        auth: 'user',
        // Per session (the auth hook runs first); a rate-limited view writes nothing.
        rateLimit: { max: deps.config.removalCodeRateLimitPerMinute, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => req.user?.sessionId ?? req.ip },
      },
    },
    async (req) => {
      const body = parse(removalApprovalRequest, req.body ?? {});
      return withTx(pool, (tx) => removal.showRemovalCode(deps, tx, userOf(req), id(req), req.id, body));
    },
  );
  app.put<{ Params: { id: string } }>('/v1/family/devices/:id/removal-protection', user, async (req) => {
    const { state } = parse(removalProtectionPut, req.body);
    return withTx(pool, (tx) => removal.setRemovalProtection(deps, tx, userOf(req), id(req), state, req.id, req.headers['accept-language']));
  });

  // The child's computer: its rules, signed like its policy. 404 for anyone but a child.
  // `lifecycleDelivery`: a device that was ended, released or paused still fetches that signed
  // state (arch §6.6), and nothing else.
  app.get('/v1/device/family-rules', { config: { auth: 'device', vpc: 'rule_delivery', lifecycleDelivery: true } }, async (req) =>
    f.signedRulesForDevice(deps, deviceOf(req)),
  );

  // OK-1001, OK-208 (ADR-0005, arch §5.2): a signed site list (gambling, social media). 304 when
  // the device holds the current version (`?version=`), 404 for an unknown list, one with no
  // version yet, or anyone but an active child's device. Rule delivery: a device keeps its lists
  // as it keeps its rules after consent is revoked (CR2-4).
  app.get<{ Params: { name: string } }>('/v1/device/lists/:name', { config: { auth: 'device', vpc: 'rule_delivery' } }, async (req, reply) => {
    const { version } = parse(signedListQuery, req.query);
    const list = SIGNED_LISTS.find((l) => l === req.params.name);
    const device = deviceOf(req);
    const r = await withTx(pool, async (q) => {
      // An active child's device only: never a paused, ending or ended one (as the rules route).
      const child = await one(
        q,
        `SELECT 1 FROM users u JOIN devices d ON d.user_id = u.id WHERE u.id = $1 AND u.org_role = 'child' AND u.status = 'active' AND d.id = $2 AND d.lifecycle_state = 'active'`,
        [device.userId, device.deviceId],
      );
      return list && child ? signedList(deps, q, list, version) : null;
    });
    if (!r) throw errors.notFound('List');
    return r === 'current' ? reply.code(304).send() : r;
  });

  // OK-144a AC3 (arch §6.6): the device confirms the signed `ended`/`released` it verified; then
  // its credential is revoked for good. Reached only through lifecycle delivery (≤ 7 days).
  app.post('/v1/device/lifecycle-ack', { config: { auth: 'device', vpc: 'rule_delivery', lifecycleDelivery: true } }, async (req) => {
    const body = parse(lifecycleAckV1, req.body);
    return withTx(pool, (tx) => acknowledgeLifecycle(deps, tx, deviceOf(req), body, req.id));
  });

  // OK-142b: the teen read the downgrade notice the signed rules carried (`version`). Kept (OK-161).
  app.post('/v1/device/acknowledgements', { config: { auth: 'device', vpc: true } }, async (req) =>
    withTx(pool, (tx) => acknowledgeNotice(deps, tx, deviceOf(req), req.body)),
  );

  // CCc-3: this family device, signed with its key, says its computer is leaving for another
  // family's link request on the same computer (the only proof that ends it there).
  app.post('/v1/device/leaving', { config: { auth: 'device', vpc: true } }, async (req) => withTx(pool, (tx) => recordLeaving(deps, tx, deviceOf(req), req.body)));

  // The device starts an approved uninstall (RC14-7): an open approval or a shown code's step.
  app.post('/v1/device/removal-started', { config: { auth: 'device', vpc: true } }, async (req) => {
    const body = parse(removalStartedRequest, req.body);
    return withTx(pool, (tx) => removal.removalStarted(deps, tx, deviceOf(req), body, req.id));
  });
  // Device events other than usage: `removal_attempt` (kind and time only), alerted inline (OK-163b).
  // Limited per device (CR2v-9): a looping or stolen credential can't grow the table unbounded.
  app.post(
    '/v1/device/events',
    {
      config: {
        auth: 'device',
        vpc: true,
        rateLimit: { max: deps.config.deviceEventsRateLimitPerMinute, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => req.device?.deviceId ?? req.ip },
      },
    },
    async (req) => {
      const body = parse(deviceEventsRequest, req.body);
      return withTx(pool, (tx) => removal.recordDeviceEvents(deps, tx, deviceOf(req), body));
    },
  );

  // A child's request from their device (OK-122): more time, or unblock a site. The note and
  // the target are never logged (no route logs a body) and never reach a notification.
  // CR2b-5: 10 asks a minute per device, refused ones included (the token is spent first).
  const limits = deps.config.deviceRateLimits;
  // CCb-11 (OK-151): every refused ask is counted by its result (`created`/`replayed` inside).
  app.post('/v1/device/requests', { config: { auth: 'device', vpc: true } }, async (req, reply) => {
    const device = deviceOf(req);
    try {
      await spendDeviceToken(deps, device, 'requests', limits.requestsPerMinute);
      const body = parseDeviceRequest(req.body);
      return reply.code(201).send(await withTx(pool, (tx) => createDeviceRequest(deps, tx, device, body)));
    } catch (e) {
      metrics.inc('device_requests_total', { result: deviceRequestResult((e as { code?: string }).code) });
      throw e;
    }
  });
  // The device's read of its own child's requests (OK-160): the parents' builder (FR-45), with
  // an ETag so the tray's poll after a sync wake is a 304 when nothing changed.
  // Reads: 30 a minute per device across the list and one request (OK-139, CR2b-5).
  app.get('/v1/device/requests', { config: { auth: 'device', vpc: true } }, async (req, reply) => {
    await spendDeviceRead(deps, deviceOf(req));
    const list = await withTx(pool, (tx) => deviceRequests(deps, tx, deviceOf(req)));
    const etag = etagOf(list);
    reply.header('etag', etag).header('cache-control', 'private, no-cache');
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return list;
  });
  app.get<{ Params: { id: string } }>('/v1/device/requests/:id', { config: { auth: 'device', vpc: true } }, async (req) => {
    await spendDeviceRead(deps, deviceOf(req));
    return withTx(pool, (tx) => deviceRequest(deps, tx, deviceOf(req), id(req)));
  });

  // Who looked, on the child's device (OK-132 AC4; FR-45): the parents' list for its own child.
  // The read budget is every mirror's (30 a minute per device, OK-139).
  app.get('/v1/device/views', { config: { auth: 'device', vpc: true } }, async (req) => {
    await spendDeviceRead(deps, deviceOf(req));
    return withTx(pool, (tx) => deviceViews(deps, tx, deviceOf(req)));
  });

  // "What my parent can see" (OK-129, FR-2): the parents' preview's builder, in the child's
  // language, for the credential's own child. Reads share the 30-a-minute budget (OK-139).
  app.get('/v1/device/transparency', { config: { auth: 'device', vpc: true } }, async (req) => {
    await spendDeviceRead(deps, deviceOf(req));
    return withTx(pool, (tx) => f.deviceTransparency(deps, tx, deviceOf(req)));
  });

  // The child's mirrors of the parents' activity, day and alerts (OK-139, FR-45): the parents'
  // builders for the credential's own child (no child id is addressable), no view logged. Reads
  // share the 30-a-minute budget; sustained reads are recorded in `data_access_log` (S2-14).
  app.get('/v1/device/activity', { config: { auth: 'device', vpc: true } }, async (req) => {
    await spendDeviceRead(deps, deviceOf(req));
    return withTx(pool, (tx) => f.deviceActivity(deps, tx, deviceOf(req), req.query));
  });
  app.get('/v1/device/day', { config: { auth: 'device', vpc: true } }, async (req) => {
    await spendDeviceRead(deps, deviceOf(req));
    return withTx(pool, (tx) => f.deviceDay(deps, tx, deviceOf(req), req.query));
  });
  app.get('/v1/device/alerts', { config: { auth: 'device', vpc: true } }, async (req) => {
    await spendDeviceRead(deps, deviceOf(req));
    return withTx(pool, (tx) => deviceAlerts(deps, tx, deviceOf(req), req.query));
  });

  // The long-poll (OK-113): 200 {policy_revision, inbox} on a change, 304 when the hold ends.
  app.get('/v1/device/sync', { config: { auth: 'device', vpc: 'rule_delivery' } }, async (req, reply) => {
    const { revision } = parse(deviceSyncQuery, req.query);
    // CR1-6: a dropped connection ends the hold and frees the device's slot.
    const ac = new AbortController();
    // The response's 'close' before it ended means the client went away (a request's own
    // 'close' fires as soon as its body is read, which for a GET is at once).
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) ac.abort();
    });
    const r = await deviceSync(deps, pool, deviceOf(req), revision, ac.signal);
    return r ? r : reply.code(304).send();
  });
  app.addHook('onClose', async () => closeChangeBus(deps));

  // Usage from the child's device (OK-116a): `usage.v1`, a snapshot of whole local days.
  // CR2-8: its own body limit (the largest legal day fits; see USAGE_LIMITS).
  app.post('/v1/device/usage', { bodyLimit: USAGE_LIMITS.body_bytes, config: { auth: 'device', vpc: true } }, async (req) => {
    const parsed = parseUsage(req.body);
    const device = deviceOf(req);
    // 1 upload per minute per credential, in the bucket every API task shares (OK-156 AC6),
    // spent before ingestion: an upload refused late still counts (CR2b-5).
    await spendDeviceToken(deps, device, 'usage', limits.usagePerMinute);
    return withTx(pool, (tx) => ingestUsage(deps, tx, device, parsed));
  });
}
