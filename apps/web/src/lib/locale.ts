import { languageOf, matchLocale, type AppLanguage, type AppLocale } from '@openkin/contracts';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * Language and formats (G27). One locale for the whole page: the person's choice, else
 * their organization's, else the browser's. Formatting helpers and `t()` read it, so it is
 * set before the signed-in app renders (MeProvider) and changing it reloads the page.
 */

/** What the server renders with, and the fallback when the browser offers nothing we have. */
export const DEFAULT_LOCALE: AppLocale = 'en-US';

let current: AppLocale = typeof navigator === 'undefined' ? DEFAULT_LOCALE : browserLocale();
const listeners = new Set<() => void>();

export function browserLocale(): AppLocale {
  try {
    return matchLocale(navigator.languages?.length ? navigator.languages : [navigator.language]) ?? DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export const currentLocale = (): AppLocale => current;
export const currentLanguage = (): AppLanguage => languageOf(current);

/**
 * Switches the page's locale. During a render, pass `announce: false` (so components
 * elsewhere aren't updated mid-render) and call announceLocale() from an effect.
 */
export function setLocale(l: AppLocale, announce = true) {
  if (l === current) return;
  current = l;
  if (announce) announceLocale();
}

/**
 * The page's declared language (WCAG 3.1.1) for a locale: the locale itself ("fr-CA",
 * "en-US"), which assistive tech reads as French or English.
 */
export const htmlLang = (l: AppLocale): string => l;

/** Writes the declared language on <html>, when it differs. */
export function applyDocumentLang(l: AppLocale, doc: Pick<Document, 'documentElement'> | undefined = typeof document === 'undefined' ? undefined : document) {
  if (!doc) return;
  const lang = htmlLang(l);
  if (doc.documentElement.lang !== lang) doc.documentElement.lang = lang;
}

/** Tells components that read the locale with useLocale()/useT() to render again. */
export function announceLocale() {
  for (const f of listeners) f();
}

/** The locale for someone signed in: theirs, their organization's, or the browser's. */
export const resolveLocale = (own: AppLocale | null | undefined, org: AppLocale | null | undefined): AppLocale => own ?? org ?? browserLocale();

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

/** The current locale, safe to use on pages the server renders first (they hydrate in the default, then switch). */
export function useLocale(): AppLocale {
  return useSyncExternalStore(subscribe, currentLocale, () => DEFAULT_LOCALE);
}

/**
 * Keeps `<html lang>` on the locale the page renders in (BUG-2). The server renders "en"; this
 * runs after hydration (an effect, like useLocale's switch), so the markup still matches and
 * the attribute follows the browser's locale on every page and the person's once MeProvider
 * resolves it.
 */
export function useDocumentLang(): void {
  const locale = useLocale();
  useEffect(() => applyDocumentLang(locale), [locale]);
}
