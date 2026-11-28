import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * OK-162 AC2 and AC5 (ADR-0017, NFR-5): a grep over apps/web. The retired look (Figtree, cream)
 * is gone, no web font is fetched from Google (the system stack names Inter only as an
 * installed font), and the web build draws no fake status bar or home indicator.
 */
const WEB = path.resolve(__dirname, '../..');
const ROOTS = ['src', 'public', 'next.config.ts'].map((p) => path.join(WEB, p));
const SELF = path.normalize(__filename);
const TEXT = /\.(tsx?|css|svg|json|html|webmanifest|txt|mjs|js)$/;

function files(p: string): string[] {
  if (!fs.existsSync(p)) return [];
  if (fs.statSync(p).isFile()) return TEXT.test(p) ? [p] : [];
  return fs.readdirSync(p).flatMap((name) => files(path.join(p, name)));
}
const sources = ROOTS.flatMap(files).filter((f) => path.normalize(f) !== SELF);

/** Every file (relative to apps/web) whose text matches `re`. */
const hits = (re: RegExp) => sources.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(WEB, f));

describe('OK-162 AC2: the retired brand look is gone from apps/web', () => {
  it('scans the app (sanity: the scan sees the source)', () => {
    expect(sources.some((f) => f.endsWith(path.join('styles', 'tokens.css')))).toBe(true);
    expect(sources.length).toBeGreaterThan(50);
  });
  it('no Figtree', () => {
    expect(hits(/figtree/i)).toEqual([]);
  });
  it('no cream #FFF7EC', () => {
    expect(hits(/#fff7ec\b/i)).toEqual([]);
  });
  it('no Google Fonts: neither next/font/google nor a fonts.googleapis.com / fonts.gstatic.com URL (NFR-5)', () => {
    expect(hits(/next\/font\/google/)).toEqual([]);
    expect(hits(/fonts\.(googleapis|gstatic)\.com/)).toEqual([]);
  });
});

describe('OK-162 AC5: no fake device chrome in the web build', () => {
  it('no status bar (the canvas "9:41") and no home indicator', () => {
    expect(hits(/['">]\s*9:41\s*['"<]/)).toEqual([]);
    expect(hits(/status-?bar|home-?indicator/i)).toEqual([]);
  });
});
