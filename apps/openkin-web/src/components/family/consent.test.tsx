import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { consentBlock } from '@/lib/connectDevices';
import { platformOptions } from '@/lib/connectDevices';
import { translate, type Translate } from '@/lib/i18n';
import { ConsentBlock, DeviceOptions } from './ConnectDevices';

/**
 * OK-146 — Connect devices: consent states (FR-79, NFR-17; ADR-0004). The block above the options
 * by `consent.status`; while it isn't verified, every option is disabled and says why in its name.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const methods = ['stripe_card', 'signed_form'];
const R1 = { computer: 'available', android: 'coming_soon', ios: 'coming_soon', chromebook: 'coming_later' } as const;
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the words per status (AC1–AC4)', () => {
  it('none: confirm you’re the parent, with the methods as beta placeholders', () => {
    expect(consentBlock(en, { status: 'none', methods }, 'Maya')).toEqual({
      heading: 'Confirm you’re Maya’s parent.',
      body: 'Clearkin needs to know a parent agrees before any of Maya’s devices can connect.',
      methods: [
        { key: 'stripe_card', label: 'Confirm with a credit card', note: 'Available in the beta' },
        { key: 'signed_form', label: 'Sign a consent form', note: 'Available in the beta' },
      ],
    });
  });
  it('pending: the form is being checked; no methods', () => {
    expect(consentBlock(en, { status: 'pending', methods }, 'Maya')).toEqual({ heading: 'We’re checking your consent form.', body: 'This usually takes 1 business day.', methods: [] });
  });
  it('rejected and revoked: we couldn’t confirm; the methods again', () => {
    for (const status of ['rejected', 'revoked'] as const) {
      const b = consentBlock(en, { status, methods }, 'Maya')!;
      expect(b.heading).toBe('We couldn’t confirm you’re Maya’s parent.');
      expect(b.body).toBe('No device can connect until we do.');
      expect(b.methods.map((m) => m.key)).toEqual(['stripe_card', 'signed_form']);
    }
  });
  it('verified: no block', () => {
    expect(consentBlock(en, { status: 'verified', methods }, 'Maya')).toBeNull();
  });
  it('an unknown method is left out; the seed’s development method is never offered', () => {
    expect(consentBlock(en, { status: 'none', methods: ['seeded', 'stripe_card', 'carrier_pigeon'] }, 'Maya')!.methods.map((m) => m.key)).toEqual(['stripe_card']);
  });
  it('in French', () => {
    const b = consentBlock(fr, { status: 'none', methods }, 'Maya')!;
    expect(b.heading).toBe('Confirmez que vous êtes le parent de Maya.');
    expect(b.methods[0]!.note).toBe('Offert dans la version bêta');
    expect(consentBlock(fr, { status: 'pending', methods }, 'Maya')!.body).toBe('Cela prend habituellement 1 jour ouvrable.');
  });
});

describe('as rendered (AC5)', () => {
  it('the block is a region named by its heading', () => {
    const out = renderToStaticMarkup(<ConsentBlock block={consentBlock(en, { status: 'none', methods }, 'Maya')!} />);
    const id = /<section[^>]*aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toMatch(new RegExp(`<h2[^>]*id="${id}"[^>]*>Confirm you’re Maya’s parent\\.</h2>`));
    expect(text(out)).toContain('Confirm with a credit card');
    expect(text(out)).toContain('Available in the beta');
  });
  it('while consent isn’t verified, every option is a disabled button whose name says why', () => {
    const out = renderToStaticMarkup(
      <DeviceOptions t={en} options={platformOptions(en, R1, [])} computerHref="/x" onSoon={() => undefined} blocked={en('fam.consent.why', { name: 'Maya' })} />,
    );
    expect(out).not.toMatch(/<a /);
    const buttons = [...out.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    expect(buttons.length).toBe(4);
    for (const b of buttons) expect(b).toMatch(/disabled=""/);
    expect(text(out)).toContain(', you can connect it once you confirm you’re Maya’s parent');
  });
});
