import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { LIST_SOURCE, MAX_LIST_DOMAINS, normalizeDomain, type FamilyRulesResponse, type SignedListName, type SignedListPayloadV1 } from '@openkin/contracts';
import type { Deps } from '../../context';
import { many, one, type Queryable } from '../../db/pool';
import { signEd25519 } from '../../lib/crypto';

/**
 * OK-1001, OK-208 (ADR-0005, ADR-0011): the signed site lists (gambling, social media). A list
 * version is imported by an operator (`src/cli/import-list.ts`, rd_platform), served signed to
 * devices (`GET /v1/device/lists/:name`), and its current version travels in the signed rules.
 */

/** The last versions kept per list (architecture §4.3). */
export const KEEP_VERSIONS = 3;

/**
 * The fewest domains a list's first version may have without `force`: a truncated first download
 * must not become version 1. UT1 has about 47,500 gambling domains and 715 social ones (2026-11).
 */
export const MIN_FIRST_IMPORT: Record<SignedListName, number> = { gambling: 10_000, social: 200 };

/**
 * Openkin's own additions, kept apart from UT1's data for CC BY-SA 4.0: sites UT1's list misses.
 * Published with the list under the same licence.
 */
export const OPENKIN_ADDITIONS: Record<SignedListName, readonly string[]> = {
  gambling: [],
  social: ['bsky.app', 'mastodon.social', 'threads.com', 'threads.net', 'tumblr.com'],
};

/** A UT1 `domains` file as canonical domains: sorted, unique; comments, IPs and junk dropped. */
export function parseDomains(text: string): { domains: string[]; rejected: number } {
  const out = new Set<string>();
  let rejected = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim().toLowerCase().replace(/^\.+/, '');
    if (!line) continue;
    const d = normalizeDomain(line);
    if (d) out.add(d);
    else rejected++;
  }
  return { domains: [...out].sort(), rejected };
}

/** True when blocking `entry` (and its subdomains) would touch `p`, or `p` covers `entry`. */
function overlaps(entry: string, p: string): boolean {
  return entry === p || p.endsWith(`.${entry}`) || entry.endsWith(`.${p}`);
}

async function protectedDomains(q: Queryable): Promise<string[]> {
  return (await many<{ domain: string }>(q, `SELECT DISTINCT domain FROM protected_resources WHERE domain IS NOT NULL ORDER BY domain`)).map((r) => r.domain);
}

/** `domains` without anything that would block a protected resource (ADR-0012). */
function withoutProtected(domains: readonly string[], protectedList: readonly string[]): { kept: string[]; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const d of domains) (protectedList.some((p) => overlaps(d, p)) ? dropped : kept).push(d);
  return { kept, dropped };
}

export interface ImportResult {
  version: number;
  count: number;
  /** Entries dropped because they would block a protected resource (a help line). */
  droppedProtected: string[];
  /** What was imported: the source's domains and Openkin's additions, less the dropped ones. */
  domains: string[];
}

/**
 * Imports a new version of `list`: UT1's domains plus Openkin's additions, minus anything that
 * would block a protected resource (ADR-0012: a help line is never blocked). Refuses a list that
 * shrank by more than half unless `force`: a truncated download must not unblock sites. Keeps
 * the last {@link KEEP_VERSIONS} versions. `q` must be in a transaction, as rd_platform.
 */
export async function importList(q: Queryable, list: SignedListName, domains: readonly string[], source: string, opts: { force?: boolean } = {}): Promise<ImportResult> {
  const { kept, dropped: droppedProtected } = withoutProtected([...new Set([...domains, ...OPENKIN_ADDITIONS[list]])].sort(), await protectedDomains(q));
  if (kept.length === 0) throw new Error(`${list}: no domains to import`);
  if (kept.length > MAX_LIST_DOMAINS) throw new Error(`${list}: ${kept.length} domains, more than ${MAX_LIST_DOMAINS}`);
  const prev = await one<{ version: number; entry_count: number }>(q, `SELECT version, entry_count FROM signed_lists WHERE list = $1 ORDER BY version DESC LIMIT 1 FOR UPDATE`, [list]);
  if (!prev && !opts.force && kept.length < MIN_FIRST_IMPORT[list]) {
    throw new Error(`${list}: ${kept.length} domains, fewer than ${MIN_FIRST_IMPORT[list]} for a first version; check the download, or pass --force`);
  }
  if (prev && !opts.force && kept.length < prev.entry_count / 2) {
    throw new Error(`${list}: ${kept.length} domains, less than half of version ${prev.version} (${prev.entry_count}); check the download, or pass --force`);
  }
  const text = kept.join('\n');
  const version = (prev?.version ?? 0) + 1;
  await q.query(`INSERT INTO signed_lists (list, version, entries, entry_count, sha256, source) VALUES ($1, $2, $3, $4, $5, $6)`, [
    list,
    version,
    gzipSync(text),
    kept.length,
    sha256(text),
    source,
  ]);
  await q.query(`DELETE FROM signed_lists WHERE list = $1 AND version <= $2`, [list, version - KEEP_VERSIONS]);
  return { version, count: kept.length, droppedProtected, domains: kept };
}

/** The current version of each list that has one: the rules' `signed_lists`. */
export async function currentListVersions(q: Queryable): Promise<Record<string, number>> {
  const rows = await many<{ list: string; version: number }>(q, `SELECT list, max(version)::int AS version FROM signed_lists GROUP BY list ORDER BY list`);
  return Object.fromEntries(rows.map((r) => [r.list, r.version]));
}

/**
 * Signed responses, one per (list, version, stored digest, protected domains): signing a list
 * means gunzipping and serializing megabytes, so it happens once per version, not per request.
 * `issued_at` is the import time, so the same inputs always sign the same bytes.
 */
const signedCache = new Map<string, FamilyRulesResponse>();
const SIGNED_CACHE_MAX = 8;

/**
 * The current version of `list`, signed with the policy key. `'current'` when the device holds
 * it already (`held`), `null` when the list has no version yet. Filtered against the protected
 * resources again when served (ADR-0012): a help line protected after the import is never sent
 * blocked; a device holding the version already lets the rules' protected domains win (OK-208).
 * Refuses (throws) when the stored entries don't match their digest: it never signs a bad row.
 */
export async function signedList(deps: Deps, q: Queryable, list: SignedListName, held: number | undefined): Promise<FamilyRulesResponse | 'current' | null> {
  const head = await one<{ version: number; sha256: string }>(q, `SELECT version, sha256 FROM signed_lists WHERE list = $1 ORDER BY version DESC LIMIT 1`, [list]);
  if (!head) return null;
  if (held === head.version) return 'current';
  const protectedList = await protectedDomains(q);
  const key = [list, head.version, head.sha256, sha256(protectedList.join('\n'))].join(':');
  const cached = signedCache.get(key);
  if (cached) return cached;

  const row = (await one<{ entries: Buffer; imported_at: Date }>(q, `SELECT entries, imported_at FROM signed_lists WHERE list = $1 AND version = $2`, [list, head.version]))!;
  const text = gunzipSync(row.entries).toString('utf8');
  if (sha256(text) !== head.sha256) {
    // A 500, logged with the request by the error handler: a corrupt or hand-edited row.
    throw new Error(`signed list ${list} v${head.version}: stored entries do not match their digest; not signed`);
  }
  const domains = withoutProtected(text.split('\n'), protectedList).kept;
  const payload: SignedListPayloadV1 = {
    type: 'signed-list',
    schema: 'signed-list.v1',
    list,
    version: head.version,
    issued_at: new Date(row.imported_at).toISOString(),
    sha256: sha256(domains.join('\n')),
    source: { ...LIST_SOURCE },
    domains,
  };
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signing = deps.config.policySigningKey;
  const signed = { payload_b64: bytes.toString('base64'), signature_b64: signEd25519(signing.privateKey, bytes).toString('base64'), key_id: signing.keyId };
  if (signedCache.size >= SIGNED_CACHE_MAX) signedCache.clear();
  signedCache.set(key, signed);
  return signed;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
