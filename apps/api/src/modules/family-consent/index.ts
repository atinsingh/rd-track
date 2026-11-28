import type { Actor } from '../../context';
import type { Config } from '../../config';
import type { Deps } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { SERVER_DEFAULT_LOCALE, lang } from '../../i18n';
import { AppError } from '../../lib/errors';
import { metrics } from '../../lib/metrics';
import { audit } from '../audit/service';
import { jurisdictionRules } from '../family/jurisdiction';
import { bumpRevision } from '../family/revision';
import { matchLocale } from '@rd/contracts';

/**
 * Verifiable parental consent (FR-79, NFR-17, ADR-0004, OK-108). A family's devices may connect
 * and send data only while its consent state (the latest decision) is `verified`; every route marked
 * `config.vpc` is gated in `app.ts` by `assertConsent`. The methods themselves (Stripe card,
 * signed form) are E3; `seeded` is for development, staging, the seed and fixtures only.
 */

export const CONSENT_METHODS = ['stripe_card', 'signed_form', 'seeded'] as const;
export type ConsentMethod = (typeof CONSENT_METHODS)[number];
export const CONSENT_STATUSES = ['pending', 'verified', 'rejected', 'revoked'] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

/** `seeded` consent exists only outside production, unless counsel's flag turns it on. */
export function assertConsentMethodAllowed(method: ConsentMethod, config: Pick<Config, 'env' | 'seededConsentAllowed'>): void {
  if (method === 'seeded' && config.env === 'production' && !config.seededConsentAllowed) {
    throw new Error('seeded consent is refused in production');
  }
}

type ConsentActor = Actor | { kind: 'system' };

export async function recordConsent(
  deps: Pick<Deps, 'config' | 'now'>,
  q: Queryable,
  r: { organizationId: string; parentId: string; method: ConsentMethod; status: ConsentStatus; actor: ConsentActor; requestId?: string },
): Promise<string> {
  assertConsentMethodAllowed(r.method, deps.config);
  const now = deps.now().toISOString();
  const row = await one<{ id: string }>(
    q,
    `INSERT INTO family_consent_records (organization_id, parent_id, method, status, verified_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'verified' THEN $5::timestamptz END, $5, $5) RETURNING id`,
    [r.organizationId, r.parentId, r.method, r.status, now],
  );
  // Actor, method and status only (S1-15): no card, form or reviewer detail.
  await audit(q, { organizationId: r.organizationId, actor: r.actor, action: 'consent.recorded', targetType: 'consent_record', targetId: row!.id, requestId: r.requestId, metadata: { method: r.method, status: r.status } });
  await consentChanged(q, r.organizationId);
  return row!.id;
}

export async function setConsentStatus(
  deps: Pick<Deps, 'now'>,
  q: Queryable,
  r: { organizationId: string; id: string; status: ConsentStatus; actor: ConsentActor; requestId?: string },
): Promise<void> {
  const now = deps.now().toISOString();
  const row = await one<{ method: ConsentMethod }>(
    q,
    `UPDATE family_consent_records SET status = $3, updated_at = $4, verified_at = CASE WHEN $3 = 'verified' THEN $4::timestamptz ELSE verified_at END
     WHERE organization_id = $1 AND id = $2 RETURNING method`,
    [r.organizationId, r.id, r.status, now],
  );
  if (!row) throw new AppError(404, 'not_found', 'Consent record not found');
  await audit(q, { organizationId: r.organizationId, actor: r.actor, action: 'consent.status_changed', targetType: 'consent_record', targetId: r.id, requestId: r.requestId, metadata: { method: row.method, status: r.status } });
  await consentChanged(q, r.organizationId);
}

/**
 * A consent decision changes what the family's devices are signed (RC14-1: `removal_protection`
 * is `off` while consent is revoked or rejected, and back to the parent's switch when it is
 * verified again), so it bumps the family's rules revision, which wakes their held syncs at
 * commit (DEF-UAT-2G-01; the operator's revoke route, OK-307, goes through here). A family
 * organization only: a business organization's revision is its device policy's.
 */
async function consentChanged(q: Queryable, organizationId: string): Promise<void> {
  const org = await one<{ kind: string }>(q, 'SELECT kind FROM organizations WHERE id = $1', [organizationId]);
  if (org?.kind === 'family') await bumpRevision(q, organizationId, 'consent');
}

/**
 * The family's consent now (CR2-3, ADR-0004 v1.2): the latest decisive record (verified,
 * rejected or revoked; by the time of its last transition) wins; with none, `pending` if a
 * record is pending, else `none`. `everVerified` says whether any record was ever verified.
 */
export async function consentState(q: Queryable, organizationId: string): Promise<{ status: ConsentStatus | 'none'; everVerified: boolean }> {
  const r = await one<{ status: ConsentStatus; ever: boolean }>(
    q,
    `SELECT status, EXISTS (SELECT 1 FROM family_consent_records v WHERE v.organization_id = $1 AND v.verified_at IS NOT NULL) AS ever
     FROM family_consent_records WHERE organization_id = $1 ORDER BY (status <> 'pending') DESC, updated_at DESC, created_at DESC, id DESC LIMIT 1`,
    [organizationId],
  );
  return { status: r?.status ?? 'none', everVerified: r?.ever ?? false };
}

export async function consentStatus(q: Queryable, organizationId: string): Promise<ConsentStatus | 'none'> {
  return (await consentState(q, organizationId)).status;
}

/** The methods a parent may use: those of the family's children's jurisdictions (ZZ when none). */
export async function consentMethods(q: Queryable, organizationId: string): Promise<string[]> {
  const rows = await many<{ jurisdiction: string }>(q, `SELECT DISTINCT jurisdiction FROM child_profiles WHERE organization_id = $1 ORDER BY jurisdiction`, [organizationId]);
  const methods: string[] = [];
  for (const code of rows.length ? rows.map((r) => r.jurisdiction) : ['ZZ']) {
    for (const m of (await jurisdictionRules(q, code)).vpc_methods) if (!methods.includes(m)) methods.push(m);
  }
  return methods;
}

/** 403 `consent_required`, worded in the caller's language (the web renders the key, OK-146). */
export function consentRefusal(locale: string | null | undefined, acceptLanguage: string | undefined): AppError {
  const preferred = [locale, ...(acceptLanguage ?? '').split(',').map((p) => p.split(';')[0]!.trim())].filter((x): x is string => Boolean(x));
  const l = lang(matchLocale(preferred) ?? SERVER_DEFAULT_LOCALE);
  return new AppError(403, 'consent_required', l.t('error.consent_required'), { message_key: 'error.consent_required' });
}

/**
 * How a route is gated (architecture §5.1, §6.6; ADR-0004, CR2-4):
 * - `gate`: only with verified consent (usage, requests, link approval, …);
 * - `rule_delivery`: also after consent was verified and later revoked or rejected, so a
 *   connected device keeps receiving signed rules (and a signed `ended`) and a chargeback
 *   never frees a child. A family that was never verified has no connected device and is
 *   refused here too.
 */
export type ConsentGate = 'gate' | 'rule_delivery';

/** The routes that deliver rules to connected devices (CR2-4): `rule_delivery`, not `gate`. */
// OK-144a: `lifecycle-ack` too (arch §5.2): a device ended after consent was revoked still acknowledges.
// OK-1001: the signed site lists, kept like the rules.
export const RULE_DELIVERY_ROUTES = ['GET /v1/device/family-rules', 'GET /v1/device/sync', 'POST /v1/device/heartbeat', 'POST /v1/device/lifecycle-ack', 'GET /v1/device/lists/:name'] as const;

/**
 * The gate: a family organization without the consent the route needs is refused before the
 * handler runs, so nothing is read or stored. Counted in `consent_gate_refusals_total`.
 */
export async function assertConsent(q: Queryable, organizationId: string, locale: string | null | undefined, acceptLanguage: string | undefined, gate: ConsentGate = 'gate'): Promise<void> {
  const { status, everVerified } = await consentState(q, organizationId);
  if (status === 'verified') return;
  if (gate === 'rule_delivery' && everVerified && (status === 'revoked' || status === 'rejected')) return;
  metrics.inc('consent_gate_refusals_total');
  throw consentRefusal(locale, acceptLanguage);
}
