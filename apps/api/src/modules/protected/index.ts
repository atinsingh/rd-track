import { hostOf, normalizeAppId, type PartialFamilyRules } from '@openkin/contracts';
import { many, type Queryable } from '../../db/pool';
import { AppError } from '../../lib/errors';
import type { Lang } from '../../i18n';
import { jurisdictionRules } from '../family/jurisdiction';

/**
 * Protected resources (FR-77, ADR-0012, OK-106): crisis and health lines and sites that are
 * never blocked, never counted and never reported, for any child. The list is global and per
 * jurisdiction; this module answers which entries apply, refuses a rules document that blocks
 * one (one check, used by the rules PUT here and by requests in OK-122), and later drops them
 * at ingestion (OK-116b) and puts them in the signed rules (OK-113).
 */
export interface ProtectedResource {
  id: string;
  jurisdiction: string;
  domain: string | null;
  app_id: string | null;
  phone: string | null;
  name_en: string;
  name_fr: string;
  kind: 'crisis' | 'health' | 'sexual_health' | 'lgbtq_youth';
  reviewed_at: string;
}

/**
 * Every entry for the given jurisdictions, through each one's fallback chain (CA-QC → CA → ZZ).
 * With none (a family document before any child exists) every entry applies: the strictest.
 */
export async function protectedFor(q: Queryable, jurisdictions: readonly string[]): Promise<ProtectedResource[]> {
  const codes = new Set<string>();
  for (const j of jurisdictions) for (const c of (await jurisdictionRules(q, j)).chain) codes.add(c);
  if (codes.size === 0) {
    return many<ProtectedResource>(
      q,
      `SELECT id, jurisdiction, domain, app_id, phone, name_en, name_fr, kind, reviewed_at::text AS reviewed_at FROM protected_resources ORDER BY kind, name_en, domain NULLS LAST`,
    );
  }
  return many<ProtectedResource>(
    q,
    `SELECT id, jurisdiction, domain, app_id, phone, name_en, name_fr, kind, reviewed_at::text AS reviewed_at
     FROM protected_resources WHERE jurisdiction = ANY($1) ORDER BY kind, name_en, domain NULLS LAST`,
    [[...codes]],
  );
}

/**
 * A domain is protected if its host (normalised: case, trailing dot, port, path, IDN — the one
 * normaliser, CR1-1) is a protected domain or one of its subdomains. Input that has no host is
 * not a domain, so it can't be a protected one.
 */
export function isProtectedDomain(domain: string, list: readonly Pick<ProtectedResource, 'domain'>[]): boolean {
  const d = hostOf(domain);
  return d !== null && list.some((r) => r.domain && (d === r.domain || d.endsWith(`.${r.domain}`)));
}

/** An app is protected if its id, normalised (lower case, CR1-5), is a protected app id. */
export function isProtectedApp(appId: string, list: readonly Pick<ProtectedResource, 'app_id'>[]): boolean {
  const a = normalizeAppId(appId) ?? appId.trim().toLowerCase();
  return list.some((r) => r.app_id !== null && r.app_id.toLowerCase() === a);
}

/** 422 `protected_resource` with the help-line message in the reader's language. */
export function protectedRefusal(l?: Lang): AppError {
  const message = l ? l.t('error.protected_resource') : 'This is a help line. Openkin keeps help lines open for every child.';
  return new AppError(422, 'protected_resource', message, { message_key: 'error.protected_resource' });
}

/**
 * The one check (AC3): a rules document may not block a protected domain (or a subdomain of
 * one) or a protected app. Throws `protected_resource`; the error never names which entry.
 */
export function assertNotBlocked(doc: Pick<PartialFamilyRules, 'web' | 'blocked_apps'>, list: readonly ProtectedResource[], l?: Lang): void {
  for (const d of doc.web?.blocked_domains ?? []) if (isProtectedDomain(d, list)) throw protectedRefusal(l);
  for (const a of doc.blocked_apps ?? []) if (isProtectedApp(a, list)) throw protectedRefusal(l);
}
