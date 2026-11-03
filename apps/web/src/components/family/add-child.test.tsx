import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AddChildForm } from './AddChildForm';

/**
 * OK-141 — the Add a child form as rendered (AC5, AC7, AC8; board AddChild.dc.html). The flows,
 * the live hints as they change, axe, FR and the phones run in tests/e2e/specs/add-child.spec.ts.
 */
const noop = async () => undefined;
const NOW = new Date('2026-11-03T15:00:00Z');
const html = (over: Partial<Parameters<typeof AddChildForm>[0]> = {}) =>
  renderToStaticMarkup(<AddChildForm childCount={3} defaultPlace="CA-QC" parentLocale="en-CA" now={NOW} onSaved={noop} {...over} />);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the form (AC8)', () => {
  const out = html();
  it('announces "Step 1 of 3" as the form’s description', () => {
    const id = /<form[^>]*aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toMatch(new RegExp(`id="${id}"[^>]*>Step 1 of 3<`));
  });
  it('the board’s intro line', () => {
    expect(text(out)).toContain('We ask for the birth month only, to know when their rules can grow up with them.');
  });
  it('colour swatches are radio buttons named by their colour', () => {
    const radios = [...out.matchAll(/<input[^>]*type="radio"[^>]*name="color"[^>]*>/g)];
    expect(radios.length).toBe(6);
    for (const name of ['Amber', 'Teal', 'Rose', 'Sky', 'Lime', 'Violet']) expect(out).toMatch(new RegExp(`<label[^>]*>(?:(?!</label>).)*${name}(?:(?!</label>).)*</label>`, 's'));
    expect(out).toMatch(/<fieldset[^>]*>\s*<legend[^>]*>Colour<\/legend>/);
  });
  it('the hints are in a polite live region', () => {
    expect(out).toMatch(/aria-live="polite"[^>]*>(?:(?!<\/div>).)*In Québec, teen settings start at 14\./s);
  });
  it('the language offers English and Français, the parent’s first (AC7)', () => {
    const select = /<select[^>]*>(.*?)<\/select>/gs;
    const lang = [...out.matchAll(select)].map((m) => m[1]!).find((s) => s.includes('Français'))!;
    expect([...lang.matchAll(/<option[^>]*value="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]])).toEqual([
      ['en-CA', 'English'],
      ['fr-CA', 'Français'],
    ]);
    expect(lang).toMatch(/<option[^>]*value="en-CA"[^>]*selected=""/);
    const fr = [...html({ parentLocale: 'fr-CA' }).matchAll(select)].map((m) => m[1]!).find((s) => s.includes('Français'))!;
    expect(fr).toMatch(/<option[^>]*value="fr-CA"[^>]*selected=""/);
  });
  it('Continue is the form’s submit button', () => {
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*>Continue<\/button>/);
  });
});

describe('a sixth child (AC5)', () => {
  const out = html({ childCount: 5 });
  it('says "You can add up to 5 children." and Continue is disabled', () => {
    expect(text(out)).toContain('You can add up to 5 children.');
    expect(out).toMatch(/<button(?=[^>]*type="submit")(?=[^>]*disabled="")[^>]*>Continue<\/button>/);
  });
});
