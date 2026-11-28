import { z } from 'zod';
import { alertList, familyAlertsQuery } from './alerts';
import { familyEnrollRequest, linkApprove, linkRequestCreate, linkTokenRequest } from './agent-api';
import { deviceRequestCreated, deviceRequestV1 } from './device-requests';
import { childCreate, childUpdate, familyRulesPut, familyRulesSchema, partialFamilyRulesSchema } from './family';
import { childRemove, familyPreferencesSchema } from './family-children';
import { lifecycleAckV1, lifecycleAckV1Response } from './family-lifecycle';
import { acknowledgementV1, acknowledgementV1Response, deviceLeavingV1, deviceLeavingV1Response, deviceSyncQuery, familyRulesLifecycleV1, familyRulesPayloadV1, usageV1 } from './family-device';
import { heartbeatV1, heartbeatV1Response } from './heartbeat';
import { requestAnswer, requestDTO, requestList } from './requests';
import { whoLookedList } from './who-looked';
import { childTransparencyV1 } from './transparency';
import { signedListPayloadV1, signedListQuery } from './signed-list';
import { activityDTO, activityQuery, childDayDTO, childDayQuery } from './child-activity';
import { deviceAlertsQuery } from './device-mirrors';
import { deviceEventsRequest, deviceEventsResponse } from './removal-protection';

/**
 * OK-118 AC1, AC4 (contract policy rules 2 and 5, architecture §5.1): the family wire
 * contracts exported as JSON Schema. CI writes them (`JSON_SCHEMA_OUT`), compares each with
 * its committed snapshot in `packages/contracts/json-schema/` and fails on a change that is
 * not additive within the major version, naming the offending path. An additive change passes
 * and is accepted into the snapshot with `UPDATE_JSON_SCHEMA=1`.
 */
export const FAMILY_WIRE_CONTRACTS: Record<string, z.ZodType> = {
  'heartbeat.v1': heartbeatV1,
  'heartbeat.v1.response': heartbeatV1Response,
  'device-request.v1': deviceRequestV1,
  'device-request.v1.response': deviceRequestCreated,
  'usage.v1': usageV1,
  // OK-123, OK-160: a parent's answer, and the request list the device and the parents read.
  'request-answer.v1': requestAnswer,
  'request-answer.v1.response': requestDTO,
  'device-request-list.v1': requestList,
  // OK-133, OK-132: the alerts list and who looked, read by the parents and the child's device (OK-139).
  'alert-list.v1': alertList,
  'family-alerts.query': familyAlertsQuery,
  // OK-139: the device's alerts take a cursor only (its child is the credential's).
  'device-alerts.query': deviceAlertsQuery,
  'who-looked.v1': whoLookedList,
  // OK-129: what the child's home screen shows; the parents' preview is the same document.
  'transparency.v1': childTransparencyV1,
  // OK-130: a child's day (the child's device reads the same with OK-139).
  'child-day.v1': childDayDTO,
  'child-day.query': childDayQuery,
  // OK-136: activity, today or 7 days.
  'activity.v1': activityDTO,
  'activity.query': activityQuery,
  'family-rules.v1': familyRulesPayloadV1,
  'family-rules.v1.lifecycle': familyRulesLifecycleV1,
  'sync.query': deviceSyncQuery,
  // OK-1001, OK-208: a signed site list (UT1 and Openkin's additions) and its query.
  'signed-list.v1': signedListPayloadV1,
  'signed-list.query': signedListQuery,
  'link-request.create': linkRequestCreate,
  'link-request.approve': linkApprove,
  'link-request.token': linkTokenRequest,
  'enroll.family': familyEnrollRequest,
  // The policy resolver's input and output (FR-1 no-stealth scope).
  'family-rules.put': familyRulesPut,
  'family-rules.resolver.input': partialFamilyRulesSchema,
  'family-rules.resolver.output': familyRulesSchema,
  // OK-140, OK-144a (Batch 2b): adding, editing and removing a child, the parents' privacy
  // defaults (NFR-18 (e)), and the device's acknowledgement of a signed `ended` (arch §6.6).
  'child.create': childCreate,
  'child.update': childUpdate,
  'child.remove': childRemove,
  'family-preferences': familyPreferencesSchema,
  'lifecycle-ack.v1': lifecycleAckV1,
  'lifecycle-ack.v1.response': lifecycleAckV1Response,
  // OK-142b: the teen's device acknowledges a downgrade notice.
  'acknowledgement.v1': acknowledgementV1,
  'acknowledgement.v1.response': acknowledgementV1Response,
  // Batch 2b gate (CCc-3): the computer's own proof that it leaves for another family's request.
  'device-leaving.v1': deviceLeavingV1,
  'device-leaving.v1.response': deviceLeavingV1Response,
  // OK-163a, OK-163b (CC-6): removal attempts, idempotent by event id, a result per event.
  'device-events.v1': deviceEventsRequest,
  'device-events.v1.response': deviceEventsResponse,
};

type Json = Record<string, unknown>;

/**
 * The JSON Schema of one contract: what a sender may write (`io: 'input'`: defaults are
 * optional), transforms and refinements dropped (`unrepresentable: 'any'`).
 */
export function toJsonSchema(schema: z.ZodType): Json {
  return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'draft-2020-12' }) as Json;
}

export interface SchemaChange {
  /** `days[].apps[].app_id`; `(root)` for the document itself. */
  path: string;
  /** What changed. */
  change: string;
}

const types = (s: Json): string[] => {
  const t = s.type;
  return t === undefined ? [] : Array.isArray(t) ? (t as string[]).slice().sort() : [t as string];
};
const at = (p: string, k: string) => (p ? `${p}.${k}` : k);

/**
 * The changes from `before` to `after` that are not additive (a client written against
 * `before` could break): a property removed or newly required, a type, `const` or `pattern`
 * changed, an enum value removed, a bound tightened, a union arm removed. Additions (a new
 * optional property, a new enum value, a looser bound) are not listed.
 */
export function breakingChanges(before: Json, after: Json, path = ''): SchemaChange[] {
  const out: SchemaChange[] = [];
  const here = path || '(root)';
  const tb = types(before);
  const ta = types(after);
  if (tb.length && ta.length && tb.some((t) => !ta.includes(t) && !(t === 'integer' && ta.includes('number')))) {
    out.push({ path: here, change: `type ${tb.join('|')} → ${ta.join('|')}` });
  }
  if ('const' in before && JSON.stringify(before.const) !== JSON.stringify(after.const)) {
    out.push({ path: here, change: `const ${JSON.stringify(before.const)} → ${JSON.stringify(after.const)}` });
  }
  if (Array.isArray(before.enum)) {
    const now = Array.isArray(after.enum) ? (after.enum as unknown[]) : null;
    const removed = now ? (before.enum as unknown[]).filter((v) => !now.includes(v)) : [];
    if (removed.length) out.push({ path: here, change: `enum value(s) removed: ${removed.join(', ')}` });
  }
  if (before.pattern !== undefined && before.pattern !== after.pattern) out.push({ path: here, change: `pattern changed` });
  for (const [k, tighter] of [
    ['maxLength', (a: number, b: number) => b < a],
    ['maxItems', (a: number, b: number) => b < a],
    ['maximum', (a: number, b: number) => b < a],
    ['minLength', (a: number, b: number) => b > a],
    ['minItems', (a: number, b: number) => b > a],
    ['minimum', (a: number, b: number) => b > a],
  ] as const) {
    const a = before[k] as number | undefined;
    const b = after[k] as number | undefined;
    if ((a === undefined && b !== undefined) || (a !== undefined && b !== undefined && tighter(a, b))) {
      out.push({ path: here, change: `${k} ${a ?? '∅'} → ${b}` });
    }
  }
  const pb = (before.properties ?? {}) as Record<string, Json>;
  const pa = (after.properties ?? {}) as Record<string, Json>;
  const rb = new Set((before.required ?? []) as string[]);
  const ra = new Set((after.required ?? []) as string[]);
  for (const k of Object.keys(pb)) {
    if (!(k in pa)) out.push({ path: at(path, k), change: 'property removed' });
    else out.push(...breakingChanges(pb[k]!, pa[k]!, at(path, k)));
  }
  for (const k of ra) if (!rb.has(k)) out.push({ path: at(path, k), change: k in pb ? 'now required' : 'new required property' });
  if (before.items && after.items) out.push(...breakingChanges(before.items as Json, after.items as Json, `${path}[]`));
  if (before.additionalProperties && typeof before.additionalProperties === 'object' && after.additionalProperties && typeof after.additionalProperties === 'object') {
    out.push(...breakingChanges(before.additionalProperties as Json, after.additionalProperties as Json, at(path, '*')));
  }
  for (const u of ['anyOf', 'oneOf'] as const) {
    const ub = before[u] as Json[] | undefined;
    const ua = after[u] as Json[] | undefined;
    if (!ub) continue;
    if (!ua || ua.length < ub.length) {
      out.push({ path: here, change: `${u} arm(s) removed` });
      continue;
    }
    ub.forEach((s, i) => out.push(...breakingChanges(s, ua[i]!, `${path}<${i}>`)));
  }
  return out;
}

/** Every property name in a JSON Schema, with its path (for the FR-1 no-stealth check). */
export function propertyNames(s: Json, path = ''): { name: string; path: string }[] {
  const out: { name: string; path: string }[] = [];
  const visit = (v: unknown, p: string) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x, i) => visit(x, `${p}<${i}>`));
    const o = v as Json;
    for (const [k, child] of Object.entries((o.properties ?? {}) as Record<string, unknown>)) {
      out.push({ name: k, path: at(p, k) });
      visit(child, at(p, k));
    }
    if (o.items) visit(o.items, `${p}[]`);
    for (const u of ['anyOf', 'oneOf', 'allOf'] as const) if (o[u]) visit(o[u], p);
    if (o.additionalProperties && typeof o.additionalProperties === 'object') visit(o.additionalProperties, at(p, '*'));
    for (const [k, d] of Object.entries((o.$defs ?? {}) as Record<string, unknown>)) visit(d, `$defs.${k}`);
  };
  visit(s, path);
  return out;
}
