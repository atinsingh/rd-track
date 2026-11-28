/**
 * WCAG 2.x contrast (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio), for the token checks
 * (OK-162 AC4). Takes `#RGB`, `#RRGGBB` or `rgb[a](r, g, b[, a])`; an alpha below 1 is
 * composited over `over` (default white) first, as the browser would paint it.
 */
type RGB = [number, number, number];

function parse(color: string): { rgb: RGB; alpha: number } {
  const c = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((x) => x + x).join('') : hex[1]!;
    return { rgb: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB, alpha: 1 };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(c);
  if (fn) {
    const parts = fn[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) return { rgb: [parts[0]!, parts[1]!, parts[2]!], alpha: parts[3] ?? 1 };
  }
  throw new Error(`not a colour: ${color}`);
}

function solid(color: string, over = '#ffffff'): RGB {
  const { rgb, alpha } = parse(color);
  if (alpha >= 1) return rgb;
  const base = solid(over);
  return rgb.map((v, i) => v * alpha + base[i]! * (1 - alpha)) as RGB;
}

export function relativeLuminance(color: string, over?: string): number {
  const [r, g, b] = solid(color, over).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as RGB;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of `fg` on `bg`, from 1 to 21. */
export function contrastRatio(fg: string, bg: string): number {
  const back = solid(bg);
  const backHex = `rgb(${back.join(',')})`;
  const a = relativeLuminance(fg, backHex);
  const b = relativeLuminance(backHex);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
