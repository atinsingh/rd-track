import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@/lib/contrast';

/**
 * OK-162 AC1 and AC4 (NFR-22, ADR-0017, ADR-0018): the web tokens are those of
 * docs/design/design-system.md §1 (RoundDigital's colours on the HIG structure), light and dark,
 * and every text colour keeps ≥ 4.5:1.
 */
const WEB = path.resolve(__dirname, '../..');
const SPEC_FILE = path.resolve(WEB, '../../docs/design/design-system.md');
const TOKENS_FILE = path.join(WEB, 'src/styles/tokens.css');

/** design-system.md §1, "Colour (light)". */
const SPEC_LIGHT: Record<string, string> = {
  'bg.grouped': '#F7F8F9',
  'bg.cell': '#FFFFFF',
  'bg.bar': 'rgba(249,249,249,0.94)',
  label: '#0B0F14',
  'label.secondary': '#47515C',
  'label.tertiary': '#8A95A1',
  separator: '#DDE1E6',
  fill: '#EDEFF2',
  tint: '#C81E22',
  'tint.pressed': '#A3171B',
  'tint.soft': '#FDE8E8',
  lamp: '#F5A524',
  destructive: '#9F1239',
  success: '#1F7A35',
  ink: '#0B0F14',
};
/** design-system.md §1, "Colour (dark)". */
const SPEC_DARK: Record<string, string> = {
  'bg.grouped': '#0B0F14',
  'bg.cell': '#131A21',
  'bg.bar': 'rgba(19,26,33,0.94)',
  label: '#FFFFFF',
  'label.secondary': '#B9C2CC',
  separator: '#333F4A',
  fill: '#1C242D',
  tint: '#FF7175',
  'tint.soft': '#3B1418',
  destructive: '#FDA4AF',
  success: '#30D158',
  'tint.pressed': '#FF9598',
  'on-tint': '#0B0F14',
  lamp: '#F5A524',
  'label.tertiary': '#8A95A1',
};
const SPEC_FONT = '"Nunito Variable", Nunito, -apple-system, BlinkMacSystemFont, system-ui, sans-serif';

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
  it('the dark table has no row this test does not check (CR1v-13)', () => {
    const start = spec.findIndex((l) => l.startsWith('### Colour (dark)'));
    const end = spec.findIndex((l, i) => i > start && l.startsWith('### '));
    const rows = spec.slice(start, end).filter((l) => /^\| `[a-z.-]+` \|/.test(l));
    expect(rows.map((l) => /`([a-z.-]+)`/.exec(l)![1]).sort()).toEqual(Object.keys(SPEC_DARK).sort());
  });
  it('design-system.md §1 gives the UI font stack', () => {
    expect(spec.some((l) => norm(l).includes(norm(SPEC_FONT)))).toBe(true);
  });
});

describe('OK-162 AC1: tokens.css matches design-system.md §1', () => {
  it.each(Object.entries(SPEC_LIGHT))('light %s = %s', (token, value) => {
    expect(light(token), cssName(token)).toBeDefined();
    expect(norm(light(token)!)).toBe(norm(value));
  });
  it.each(Object.entries(SPEC_DARK))('dark %s = %s (prefers-color-scheme: dark, or unchanged from light)', (token, value) => {
    expect(dark(token), cssName(token)).toBeDefined();
    expect(norm(dark(token)!)).toBe(norm(value));
  });
  it('the bar material blurs 20px', () => {
    expect(norm(light('bg.bar.blur') ?? '')).toBe('blur(20px)');
  });
  it('the UI font is Nunito, bundled with the app, then the system stack (no web font variable)', () => {
    expect(norm(tokens.light.get('--font-ui') ?? '')).toBe(norm(SPEC_FONT));
    expect(norm(tokens.light.get('--font-display') ?? '')).toMatch(/^"bricolagegrotesquevariable"/);
    for (const [name, value] of tokens.light) expect(value, name).not.toMatch(/var\(--font-(inter|jetbrains)/);
  });
  it('the layout tokens: 16px margins, 44px targets, 16px cells, 28px large cards, pill buttons, the 260px sidebar', () => {
    expect(tokens.light.get('--margin')).toBe('16px');
    expect(tokens.light.get('--target')).toBe('44px');
    expect(tokens.light.get('--radius-cell')).toBe('16px');
    expect(tokens.light.get('--radius-card-lg')).toBe('28px');
    expect(tokens.light.get('--radius-button')).toBe('999px');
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
  it('OK-162 AC8: text on a filled tint button (on-tint) is white in light, ink in dark, never white', () => {
    expect(norm(light('on-tint')!)).toBe(norm('#FFFFFF'));
    expect(norm(dark('on-tint')!)).toBe(norm(light('ink')!));
    expect(contrastRatio(light('on-tint')!, light('tint')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark('on-tint')!, dark('tint')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', dark('tint')!)).toBeLessThan(3);
  });
  it('tint text on the tinted button background (tint.soft)', () => {
    expect(contrastRatio(light('tint')!, light('tint.soft')!)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark('tint')!, dark('tint.soft')!)).toBeGreaterThanOrEqual(4.5);
  });
  it('the tint is 5.73:1 on white (ADR-0018)', () => {
    expect(contrastRatio(light('tint')!, '#FFFFFF')).toBeCloseTo(5.73, 2);
  });
  it('ADR-0018: destructive is not the brand red, in either mode', () => {
    expect(norm(light('destructive')!)).not.toBe(norm(light('tint')!));
    expect(norm(dark('destructive')!)).not.toBe(norm(dark('tint')!));
  });
});

/** Every stylesheet of the app, comments dropped. */
function stylesheets(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.css')) out.push([path.relative(WEB, p), fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]);
    }
  };
  walk(path.join(WEB, 'src'));
  return out;
}

describe('OK-162 AC8: no white text on the tint (CR1v-8)', () => {
  it('no rule sets white text on a tint background; filled tint buttons use var(--on-tint)', () => {
    const tintBg = /background(-color)?\s*:\s*[^;]*(var\(--(tint|action-red|action-red-hover|brand-red|tint-pressed)\)|#b4460c|#ff8a4c|#c81e22|#ff7175|#fd3f42)/i;
    const whiteText = /(^|[;{\s])color\s*:\s*(#fff\b|#ffffff\b|white\b)/i;
    const bad: string[] = [];
    for (const [file, css] of stylesheets()) {
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (tintBg.test(m[2]!) && whiteText.test(m[2]!)) bad.push(`${file}: ${m[1]!.trim()}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('OK-162 AC7: the selected sidebar row (CR1v-9)', () => {
  it('is tint.soft with the tint glyph and label, not a filled tint', () => {
    const css = fs.readFileSync(path.join(WEB, 'src/components/shell/shell.module.css'), 'utf8');
    const rule = /\.link\[aria-current='page'\][^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/background\s*:\s*var\(--tint-soft\)/);
    expect(rule).toMatch(/(^|[;\s])color\s*:\s*var\(--tint\)/);
  });
});

describe('CR1v-22: the hatch patterns have dark values', () => {
  it.each(['--hatch-paused', '--hatch-offline', '--hatch-permission', '--hatch-other'])('%s has no light stripe in dark mode', (name) => {
    const v = tokens.dark.get(name);
    expect(v, name).toBeDefined();
    expect(v!.toLowerCase()).not.toMatch(/#f2f2f7|#e5e5ea|#ffffff/);
  });
});
