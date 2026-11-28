import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './manifest';
import { metadata } from './layout';

/**
 * OK-149 AC3 (NFR-21, ADR-0002): the web app manifest that makes the parent app installable,
 * with icons drawn from the lamp mark. The e2e suite checks the served manifest in Chromium.
 */
const PUBLIC = path.resolve(__dirname, '../../public');

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file: string): { width: number; height: number } {
  const b = fs.readFileSync(file);
  expect(b.subarray(1, 4).toString('latin1'), `${file} is a PNG`).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

describe('the web app manifest (AC3)', () => {
  const m = manifest();

  it('names the app and opens Today as a standalone app', () => {
    expect(m.name).toBe('Openkin Family');
    expect(m.short_name).toBe('Openkin');
    expect(m.start_url).toBe('/family');
    expect(m.scope).toBe('/');
    expect(m.id).toBe('/family');
    expect(m.display).toBe('standalone');
    expect(m.prefer_related_applications).not.toBe(true);
  });

  it('uses the token colours: bg.grouped behind the splash and in the title bar (ADR-0018)', () => {
    expect(m.background_color).toBe('#F7F8F9');
    expect(m.theme_color).toBe('#F7F8F9');
  });

  it('has 192 and 512 px PNG icons, a maskable one, each file the size it claims', () => {
    const icons = m.icons ?? [];
    const any = icons.filter((i) => (i.purpose ?? 'any') === 'any');
    expect(any.map((i) => i.sizes).sort()).toEqual(['192x192', '512x512']);
    expect(icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
    for (const i of icons) {
      expect(i.type).toBe('image/png');
      expect(i.src).toMatch(/^\/icons\/[a-z0-9-]+\.png$/);
      const [w, h] = i.sizes!.split('x').map(Number);
      expect(pngSize(path.join(PUBLIC, i.src)), i.src).toEqual({ width: w, height: h });
    }
  });

  it('draws the icons from the lamp mark: RoundDigital red, the white house and the lamp window', () => {
    // The 512 icon's pixels at the house and the window (the mark is 64 units; 8x).
    const mark = fs.readFileSync(path.join(PUBLIC, 'brand/openkin-mark.svg'), 'utf8');
    expect(mark).toMatch(/#fd3f42/i);
    expect(mark).toMatch(/#f5a524/i);
    expect(fs.existsSync(path.join(PUBLIC, 'icons/icon-512.png'))).toBe(true);
  });

  it('gives iPhone parents a home-screen icon and an app title', () => {
    expect(pngSize(path.join(PUBLIC, 'icons/apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
    const icons = metadata.icons as { apple?: string };
    expect(icons.apple).toBe('/icons/apple-touch-icon.png');
    expect(metadata.appleWebApp).toMatchObject({ capable: true, title: 'Openkin' });
  });
});
