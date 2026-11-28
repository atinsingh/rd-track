/**
 * The one normaliser for the domains and app ids Openkin stores or compares (CR1-1, CR2-1,
 * counsel F3). Used by the contracts (`usage.v1` sites and blocked targets, rules lists), the
 * protected-list check and, in SQL form, the database guard.
 *
 * Canonical domain: a registrable host only — trimmed, lower case, one trailing dot removed,
 * IDN as A-labels (punycode). Never a scheme, port, path, query, fragment or user info: such
 * input is URL-shaped and refused (`normalizeDomain` → null; `usage.v1` answers
 * `forbidden_field`, because a URL is never collected, FR-6). `hostOf` is the lenient form for
 * matching only: it reduces URL-shaped input to its host so a near-miss can't dodge the
 * protected list. A confusable look-alike (`kidshelpphоne.ca` with a Cyrillic "о", or
 * `kidshe1pphone.ca`) is a different domain and is not protected: that is correct.
 *
 * Canonical app id: trimmed, lower case, letters, digits and `. _ - +` (and inner spaces for
 * Windows executables), at most 200 characters; never `/`, `:` or `@`.
 */

/** A registrable domain in canonical form (lower-case ASCII, A-labels). */
export const REGISTRABLE_DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
/** An app id in canonical form. */
export const APP_ID = /^[a-z0-9](?:[a-z0-9._+ -]{0,198}[a-z0-9._+-])?$/;

// The WHATWG URL parser (Node and browsers) does the IDNA (UTS #46) mapping to A-labels.
const URLCtor = (globalThis as unknown as { URL: new (s: string) => { hostname: string } }).URL;

/** Anything a bare host never has: a scheme, `/ ? # @ :`, or white space inside. */
export function isUrlShaped(input: string): boolean {
  return /[/?#@:\\\s]/.test(input.trim());
}

function toAscii(host: string): string | null {
  try {
    return new URLCtor(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

/** The canonical form of a bare host, or null (URL-shaped, or not a registrable domain). */
export function normalizeDomain(input: string): string | null {
  const s = input.trim();
  if (!s || isUrlShaped(s)) return null;
  const ascii = toAscii(s.replace(/\.$/, ''));
  if (!ascii || !REGISTRABLE_DOMAIN.test(ascii)) return null;
  return ascii;
}

/** The canonical host of a bare host or a URL (`https://X.ca:443/a?b` → `x.ca`), or null. For matching only. */
export function hostOf(input: string): string | null {
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '');
  s = s.split(/[/?#\\]/, 1)[0] ?? '';
  s = s.slice(s.lastIndexOf('@') + 1);
  s = s.replace(/:\d*$/, '');
  return normalizeDomain(s);
}

/** The canonical form of an app id, or null. */
export function normalizeAppId(input: string): string | null {
  const s = input.trim().toLowerCase();
  return APP_ID.test(s) ? s : null;
}
