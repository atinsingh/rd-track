import { languageOf, SSO_ERRORS, type AppLanguage, type AppLocale, type SsoErrorCode } from '@openkin/contracts';
import { en, type MessageKey } from './messages/en';
import { fr } from './messages/fr';
import { currentLanguage, currentLocale, useLocale } from './locale';

/**
 * Translations (G27). English is the source; every other language must have every key
 * (the compiler checks). `{name}` placeholders are filled from `vars`. Text not yet moved
 * into the catalogue stays in English.
 */

const CATALOGUES: Record<AppLanguage, Record<MessageKey, string>> = { en, fr };

export type Vars = Record<string, string | number>;
export type Translate = (key: MessageKey, vars?: Vars) => string;

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

const warned = new Set<string>();

/**
 * A key missing from a catalogue falls back to English and logs "[i18n] missing <lang> key
 * <key>" once (OK-150a AC2): the Playwright harness fails a page on that warning.
 */
function missing(lang: AppLanguage, key: string) {
  const id = `${lang}:${key}`;
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[i18n] missing ${lang} key ${key}`);
}

export function translate(lang: AppLanguage, key: MessageKey, vars?: Vars): string {
  const own = CATALOGUES[lang][key];
  if (own !== undefined) return fill(own, vars);
  missing(lang, key);
  return fill(en[key] ?? key, vars);
}

/** In the current language; for helpers outside components (nav labels, formatting). */
export const t: Translate = (key, vars) => translate(currentLanguage(), key, vars);

/** In a given locale's language, for documents written in someone else's (an agency's invoice). */
export const tFor = (locale: AppLocale): Translate => (key, vars) => translate(languageOf(locale), key, vars);

/** For components; re-renders when the language changes, and hydrates safely. */
export function useT(): Translate {
  const lang = languageOf(useLocale());
  return (key, vars) => translate(lang, key, vars);
}

export type { MessageKey };

/** Why a sign-in through the identity provider failed, in the reader's language. */
export const ssoErrorText = (tr: Translate, code: SsoErrorCode): string => (code in SSO_ERRORS ? tr(`sso.error.${code}` as MessageKey) : '');

/** The `one` or `other` form for `n`, by the language's own rule (French counts 0 as one). */
export function tPlural(n: number, one: MessageKey, other: MessageKey, vars?: Vars): string {
  const form = new Intl.PluralRules(currentLocale()).select(n);
  return t(form === 'one' ? one : other, { n, ...vars });
}
