import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@/lib/contrast';

/**
 * OK-162 AC1 and AC4 (NFR-22, ADR-0017): the web tokens are the Apple HIG tokens of
 * docs/design/design-system.md §1, light and dark, and secondary text keeps ≥ 4.5:1.
 */
const WEB = path.resolve(__dirname, '../..');
const SPEC_FILE = path.resolve(WEB, '../../docs/design/design-system.md');
const TOKENS_FILE = path.join(WEB, 'src/styles/tokens.css');

/** design-system.md §1, "Colour (light)". */
const SPEC_LIGHT: Record<string, string> = {
  'bg.grouped': '#F2F2F7',
  'bg.cell': '#FFFFFF',
  'bg.bar': 'rgba(249,249,249,0.94)',
  label: '#000000',
  'label.secondary': '#6C6C70',
  'label.tertiary': '#8E8E93',
  separator: '#C6C6C8',
  fill: '#E5E5EA',
  tint: '#B4460C',
  'tint.pressed': '#8A3409',
  'tint.soft': '#FBEADF',
  lamp: '#F5A524',
  destructive: '#D70015',
  success: '#1F7A35',
  ink: '#0B0C0F',
};
/** design-system.md §1, "Colour (dark)". */
const SPEC_DARK: Record<string, string> = {
  'bg.grouped': '#000000',
  'bg.cell': '#1C1C1E',
  'bg.bar': 'rgba(30,30,30,0.94)',
  label: '#FFFFFF',
  'label.secondary': '#AEAEB2',
  separator: '#38383A',
  fill: '#2C2C2E',
  tint: '#FF8A4C',
  'tint.soft': '#3A2015',
  destructive: '#FF6961',
};
const SPEC_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", Inter, system-ui, sans-serif';

const norm = (v: string) => v.replace(/\s+/g, '').replace(/'/g, '"').toLowerCase();
/** `bg.grouped` is `--bg-grouped` in CSS. */
const cssName = (token: string) => `--${token.replace(/\./g, '-')}`;

/** Custom properties of the top-level `:root` blocks, and of `:root` under prefers-color-scheme: dark. */
function readTokens(css: string): { light: Map<string, string>; dark: Map<string, string> } {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  const decls = (body: string, into: Map<string, string>) => {
    for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) into.set(m[1]!, m[2]!.trim());
  };
  // Walk the file by braces so blocks inside @media are told apart from top-level ones.
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const selector = src.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    const body = src.slice(open + 1, j - 1);
    if (selector === ':root') decls(body, light);
    else if (/^@media\s*\(\s*prefers-color-scheme:\s*dark\s*\)$/.test(selector)) {
      for (const inner of body.matchAll(/:root\s*\{([^}]*)\}/g)) decls(inner[1]!, dark);
    }
    i = j;
  }
  return { light, dark };
}

const tokens = readTokens(fs.readFileSync(TOKENS_FILE, 'utf8'));
const light = (t: string) => tokens.light.get(cssName(t));
const dark = (t: string) => tokens.dark.get(cssName(t)) ?? light(t);

describe('OK-162 AC1: the spec table', () => {
  // The constants above are copied from the spec; this keeps them honest while the doc is revised.
  const spec = fs.readFileSync(SPEC_FILE, 'utf8').split('\n');
  for (const [table, values] of [['light', SPEC_LIGHT], ['dark', SPEC_DARK]] as const) {
    it(`design-system.md §1 lists every ${table} value this test checks`, () => {
      for (const [token, value] of Object.entries(values)) {
        const row = spec.find((l) => l.includes(`\`${token}\``) && norm(l).includes(norm(value)));
        expect(row, `${token} ${value} in design-system.md (${table})`).toBeDefined();
      }
    });
  }
  it('design-system.md §1 gives the system font stack', () => {
    expect(spec.some((l) => norm(l).includes(norm(SPEC_FONT)))).toBe(true);
  });
});

describe('OK-162 AC1: tokens.css matches design-system.md §1', () => {
  it.each(Object.entries(SPEC_LIGHT))('light %s = %s', (token, value) => {
    expect(light(token), cssName(token)).toBeDefined();
    expect(norm(light(token)!)).toBe(norm(value));
  });
  it.each(Object.entries(SPEC_DARK))('dark %s = %s (prefers-color-scheme: dark)', (token, value) => {
    expect(tokens.dark.get(cssName(token)), cssName(token)).toBeDefined();
    expect(norm(tokens.dark.get(cssName(token))!)).toBe(norm(value));
  });
  it('the bar material blurs 20px', () => {
    expect(norm(light('bg.bar.blur') ?? '')).toBe('blur(20px)');
  });
  it('the UI font is the system stack, Inter only as an installed fallback (no web font variable)', () => {
    expect(norm(tokens.light.get('--font-ui') ?? '')).toBe(norm(SPEC_FONT));
    for (const [name, value] of tokens.light) expect(value, name).not.toMatch(/var\(--font-(inter|jetbrains)/);
  });
  it('the layout tokens: 16px margins, 44px targets, 10px cells, the 260px sidebar', () => {
    expect(tokens.light.get('--margin')).toBe('16px');
    expect(tokens.light.get('--target')).toBe('44px');
    expect(tokens.light.get('--radius-cell')).toBe('10px');
    expect(tokens.light.get('--radius-button')).toBe('12px');
    expect(tokens.light.get('--sidebar-width')).toBe('260px');
    expect(tokens.light.get('--tab-bar-height')).toBe('49px');
  });
});

describe('OK-162 AC4: text contrast over the tokens (WCAG 2.x, ≥ 4.5:1)', () => {
  const pairs: [string, string][] = [
    ['label.secondary', 'bg.grouped'],
    ['label.secondary', 'bg.cell'],
    ['label', 'bg.grouped'],
    ['label', 'bg.cell'],
    ['tint', 'bg.cell'],
    ['tint', 'bg.grouped'],
    ['destructive', 'bg.cell'],
    ['destructive', 'bg.grouped'],
  ];
  it.each(pairs)('light: %s on %s', (fg, bg) => {
    expect(contrastRatio(light(fg)!, light(bg)!)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(pairs)('dark: %s on %s', (fg, bg) => {
    expect(contrastRatio(dark(fg)!, dark(bg)!)).toBeGreaterThanOrEqual(4.5);
  });
  it('light: success text on cells and the grouped background', () => {
    expect(contrastRatio(light('success')!, light('bg.cell')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light('success')!, light('bg.grouped')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('dark: success text on cells and the grouped background', () => {
    expect(contrastRatio(dark('success')!, dark('bg.cell')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark('success')!, dark('bg.grouped')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('white on a filled tint button, light', () => {
    expect(contrastRatio('#FFFFFF', light('tint')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('tint text on the tinted button background (tint.soft)', () => {
    expect(contrastRatio(light('tint')!, light('tint.soft')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark('tint')!, dark('tint.soft')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('the tint is 5.49:1 on white (rev 1 note)', () => {
    expect(contrastRatio(light('tint')!, '#FFFFFF')).toBeCloseTo(5.49, 2);
  });
});
