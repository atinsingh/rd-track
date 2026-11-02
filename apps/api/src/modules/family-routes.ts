import { USAGE_LIMITS, childCreate, childUpdate, deviceSyncQuery, familyRulesPut } from '@openkin/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../context';
import { withTx } from '../db/pool';
import { deviceOf, userOf, defaultAudience } from '../http';
import { parse } from '../lib/validate';
import * as f from './family/service';
import { closeChangeBus, deviceSync } from './family/sync';
import { ingestUsage, parseUsage } from './usage';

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
  app.patch<{ Params: { id: string } }>('/v1/family/children/:id', user, async (req) => {
    const body = parse(childUpdate, req.body);
    return withTx(pool, (tx) => f.updateChild(deps, tx, userOf(req), id(req), body, req.id));
  });
  app.delete<{ Params: { id: string } }>('/v1/family/children/:id', user, async (req) =>
    withTx(pool, (tx) => f.removeChild(deps, tx, userOf(req), id(req), req.id)),
  );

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
  app.get('/v1/family/protected-resources', user, async (req) => f.protectedResources(pool, userOf(req), req.headers['accept-language']));
  // OK-120: one call for every child; `/v1/family/children/:id/today` is gone (no alias).
  app.get('/v1/family/today', user, async (req) => withTx(pool, (tx) => f.familyToday(deps, tx, userOf(req))));
  app.get<{ Params: { id: string } }>('/v1/family/children/:id/transparency', user, async (req) =>
    f.transparency(deps, pool, userOf(req), id(req), req.headers['accept-language']),
  );

  // The child's computer: its rules, signed like its policy. 404 for anyone but a child.
  app.get('/v1/device/family-rules', { config: { auth: 'device', vpc: 'rule_delivery' } }, async (req) => f.signedRulesForDevice(deps, deviceOf(req)));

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
    return withTx(pool, (tx) => ingestUsage(deps, tx, deviceOf(req), parsed));
  });
}
