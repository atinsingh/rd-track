import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translate, type MessageKey } from '@/lib/i18n';
import { en } from '@/lib/messages/en';
import { fr } from '@/lib/messages/fr';

/**
 * OK-150a AC2 (NFR-16; shared DoD 4): 100 % EN/FR parity, in the web app's catalogues and in the
 * server's (notifications, emails and the device's rule facts), and a warning the harness can see
 * whenever a key is missing and English would show instead.
 */
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('web catalogues', () => {
  const enKeys = Object.keys(en).sort();
  const frKeys = Object.keys(fr).sort();
  it('have exactly the same keys', () => {
    expect(frKeys.filter((k) => !(k in en))).toEqual([]);
    expect(enKeys.filter((k) => !(k in fr))).toEqual([]);
  });
  it('have no empty text', () => {
    for (const [k, v] of [...Object.entries(en), ...Object.entries(fr)]) expect(String(v).trim(), k).not.toBe('');
  });
  it('fill the same placeholders in both languages', () => {
    const differ = enKeys.filter((k) => placeholders(en[k as MessageKey]).join() !== placeholders(fr[k as MessageKey]).join());
    expect(differ).toEqual([]);
  });
});

/** The server's catalogue keys, read from its source (the web app doesn't import server code). */
function serverKeys(lang: 'en' | 'fr'): Map<string, string> {
  const file = path.resolve(__dirname, `../../../api/src/i18n/messages/${lang}.ts`);
  const src = fs.readFileSync(file, 'utf8');
  return new Map([...src.matchAll(/^\s*'([\w.-]+)':\s*(['"`])((?:\\.|(?!\2).)*)\2/gm)].map((m) => [m[1]!, m[3]!]));
}

describe('server catalogues (emails, notifications, rule facts)', () => {
  const sEn = serverKeys('en');
  const sFr = serverKeys('fr');
  it('are read', () => {
    expect(sEn.size).toBeGreaterThan(100);
  });
  it('have exactly the same keys', () => {
    expect([...sFr.keys()].filter((k) => !sEn.has(k))).toEqual([]);
    expect([...sEn.keys()].filter((k) => !sFr.has(k))).toEqual([]);
  });
  it('fill the same placeholders in both languages', () => {
    const differ = [...sEn.keys()].filter((k) => placeholders(sEn.get(k)!).join() !== placeholders(sFr.get(k) ?? '').join());
    expect(differ).toEqual([]);
  });
});

describe('a missing key warns (the harness fails on it)', () => {
  afterEach(() => vi.restoreAllMocks());
  it('logs "[i18n] missing" once per language and key, and falls back to English', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const key = 'fam.rules.save' as MessageKey;
    const original = fr[key];
    try {
      delete (fr as Record<string, string>)[key];
      expect(translate('fr', key)).toBe(en[key]);
      translate('fr', key);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toMatch(/^\[i18n\] missing fr key fam\.rules\.save/);
    } finally {
      (fr as Record<string, string>)[key] = original;
    }
  });
  it('a present key is silent', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    translate('fr', 'fam.rules.save');
    expect(warn).not.toHaveBeenCalled();
  });
});
