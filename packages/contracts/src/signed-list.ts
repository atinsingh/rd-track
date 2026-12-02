import { z } from 'zod';
import { REGISTRABLE_DOMAIN } from './targets';
import { LIST_FACT_CATEGORIES } from './transparency';

/**
 * OK-1001, OK-208 (ADR-0005, ADR-0011; architecture §4.3 `signed_lists`, §5.2): a site list the
 * device holds, signed with the policy key. Served by `GET /v1/device/lists/:name?version=`;
 * the rules carry the version to hold (`signed_lists`), so a new version reaches the device at
 * its next rules fetch (at least daily).
 *
 * The lists are UT1's (Université Toulouse Capitole, CC BY-SA 4.0) plus Clearkin's own additions,
 * credited in the app. The device refuses a list under another name, a version older than the one
 * it holds, or one whose `sha256` doesn't match its domains.
 */
export const SIGNED_LISTS = LIST_FACT_CATEGORIES;
export type SignedListName = (typeof SIGNED_LISTS)[number];

/** The most domains one list may hold (UT1's gambling list has about 48,000). */
export const MAX_LIST_DOMAINS = 200_000;

export const LIST_SOURCE = {
  name: 'UT1 (Université Toulouse Capitole) and Clearkin',
  license: 'CC BY-SA 4.0',
  url: 'https://dsi.ut-capitole.fr/blacklists/',
} as const;

export const signedListPayloadV1 = z.strictObject({
  type: z.literal('signed-list'),
  schema: z.literal('signed-list.v1'),
  list: z.enum(SIGNED_LISTS),
  version: z.int().min(1),
  issued_at: z.iso.datetime({ offset: true }),
  /** Hex SHA-256 of the domains joined by `\n`, in the order given. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  source: z.strictObject({ name: z.literal(LIST_SOURCE.name), license: z.literal(LIST_SOURCE.license), url: z.literal(LIST_SOURCE.url) }),
  /** Sorted, unique, lowercase ASCII (punycode) domains; each also blocks its subdomains. */
  domains: z.array(z.string().regex(REGISTRABLE_DOMAIN)).min(1).max(MAX_LIST_DOMAINS),
});
export type SignedListPayloadV1 = z.infer<typeof signedListPayloadV1>;

export const signedListQuery = z.strictObject({ version: z.coerce.number().int().min(0).optional() });
