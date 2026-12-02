import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translate, type Translate } from '@/lib/i18n';
import { platformOptions } from '@/lib/connectDevices';
import { ConnectLines, DeviceOptions, SetupFooter } from './ConnectDevices';

/**
 * OK-145 (PRD FR-17, NFR-15, NFR-16, NFR-22; board ConnectDevices.dc.html): the options and the
 * lines as rendered. The journeys, polling, axe and French run in tests/e2e/specs/connect-devices.spec.ts.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const R1 = { computer: 'available', android: 'coming_soon', ios: 'coming_soon', chromebook: 'coming_later' } as const;

describe('the options (AC1, AC6)', () => {
  const html = renderToStaticMarkup(<DeviceOptions t={en} options={platformOptions(en, R1, [])} computerHref="/family/connect?child=c1&show=computer" onSoon={noop} />);

  it('the computer is a link; the others are buttons that open their detail', () => {
    expect(html).toMatch(/<a[^>]*href="\/family\/connect\?child=c1&amp;show=computer"/);
    expect((html.match(/<button/g) ?? []).length).toBe(3);
  });

  it('names each option with its status, from its content (no aria-label)', () => {
    expect(html).not.toContain('aria-label=');
    // What a screen reader names it: the content without the aria-hidden detail (its description).
    const named = html.replace(/<span[^>]*aria-hidden="true"[^>]*>[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '');
    expect(named).toContain('Android phone or tablet, Coming soon');
    expect(html).toMatch(/Android phone or tablet<span class="[^"]+">, <\/span>/);
  });

  it('shows each option’s detail as its description', () => {
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toMatch(new RegExp(`id="${id}"[^>]*>Download it, then sign in with your browser<`));
  });
});

describe('the lines (AC2)', () => {
  it('names the child, says one device belongs to one child, and that school devices can’t connect', () => {
    const s = text(renderToStaticMarkup(<ConnectLines t={en} childName="Maya" />));
    expect(s).toContain('Clearkin shows Maya a notice on every device, and they can always open it to see what you see.');
    expect(s).toContain('One device belongs to one child.');
    expect(s).toContain('School-managed computers and tablets can’t be connected.');
  });

  it('is in French', () => {
    const s = text(renderToStaticMarkup(<ConnectLines t={fr} childName="Maya" />));
    expect(s).toContain('Clearkin montre à Maya un avis sur chaque appareil');
    expect(s).not.toMatch(/One device|School-managed/);
  });
});

describe('setup (AC5, board "Step 2 of 3")', () => {
  it('Continue and I’ll do this later both go to the child’s rules, step 3 of 3', () => {
    const html = renderToStaticMarkup(<SetupFooter t={en} rulesHref="/family/rules?child=c1&setup=1" />);
    expect(text(html)).toContain('Continue');
    expect(text(html)).toContain('I’ll do this later');
    expect((html.match(/href="\/family\/rules\?child=c1&amp;setup=1"/g) ?? []).length).toBe(2);
  });
});
