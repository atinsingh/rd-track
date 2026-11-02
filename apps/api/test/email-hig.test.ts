import { describe, expect, it } from 'vitest';
import { FAMILY_EMAIL_TEMPLATES, FAMILY_EMAIL_TEMPLATE_KEYS } from '@openkin/contracts';
import { lang } from '../src/i18n';
import { actionEmail, certificateEmail, familyEmail, notificationEmail } from '../src/email/templates';
import type { EmailMessage } from '../src/email/sender';

/**
 * OK-162 AC6 (ADR-0017): family emails use the HIG tokens of docs/design/design-system.md §1:
 * the grouped background, a white cell with a 10px radius, black and secondary labels, the tint
 * button with a 12px radius, the system font stack. No cream, no Figtree, no web fonts.
 */
const HIG = {
  grouped: '#F2F2F7',
  cell: '#FFFFFF',
  label: '#000000',
  secondary: '#6C6C70',
  tint: '#B4460C',
  font: `-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display',Inter,system-ui,sans-serif`,
};
const RETIRED = [/#fff7ec/i, /figtree/i, /inter tight/i, /jetbrains mono/i, /#0e1013/i, /#53595f/i, /#3f444b/i, /fonts\.(googleapis|gstatic)\.com/];
const flat = (html: string) => html.replace(/\s+/g, '').replace(/"/g, "'").toLowerCase();
const has = (html: string, css: string) => flat(html).includes(flat(css));

const webUrl = 'https://app.openkin.example';
const messages: [string, EmailMessage][] = [];
for (const locale of ['en-CA', 'fr-CA'] as const) {
  const l = lang(locale);
  for (const template of FAMILY_EMAIL_TEMPLATE_KEYS.filter((k) => FAMILY_EMAIL_TEMPLATES[k].sendable))
    messages.push([`familyEmail ${template} ${locale}`, familyEmail('ana@morenos.example', { template, l, webUrl, certificateId: template === 'deletion_certificate' ? 'cert_1' : undefined })]);
  messages.push([`notificationEmail ${locale}`, notificationEmail({ to: 'a@x.example', orgName: 'Openkin', title: 'A title', body: 'A body', link: '/family', category: 'security', webUrl, l })]);
  messages.push([`actionEmail ${locale}`, actionEmail({ to: 'a@x.example', orgName: 'Openkin', title: 'A title', body: 'A body', actionLabel: 'Open', url: `${webUrl}/reset`, expires: 'in 1 hour', ignore: 'Ignore it', l })]);
}
messages.push([
  'certificateEmail',
  certificateEmail('a@x.example', { id: 'cert_1', organization_name: 'Openkin', digest: 'abc' } as Parameters<typeof certificateEmail>[1], 'Certificate text'),
]);

describe('OK-162 AC6: family emails on the HIG tokens', () => {
  it.each(messages)('%s: grouped background, white cell, system font', (_, m) => {
    const html = m.html ?? '';
    expect(has(html, `background:${HIG.grouped}`)).toBe(true);
    expect(has(html, `background:${HIG.cell};border-radius:10px`)).toBe(true);
    expect(has(html, `font-family:${HIG.font}`)).toBe(true);
    expect(has(html, `color:${HIG.label}`)).toBe(true);
  });
  it.each(messages)('%s: nothing of the retired look', (_, m) => {
    for (const re of RETIRED) expect(m.html ?? '', String(re)).not.toMatch(re);
  });
  it.each(messages.filter(([name]) => !name.startsWith('certificateEmail')))('%s: secondary text and the filled tint button', (_, m) => {
    const html = m.html ?? '';
    expect(has(html, `color:${HIG.secondary}`)).toBe(true);
    expect(has(html, `background:${HIG.tint};color:${HIG.cell}`)).toBe(true);
    expect(has(html, 'border-radius:12px')).toBe(true);
  });
});

describe('CR2v-12 page() never trusts its callers to escape', () => {
  it('escapes the footer text itself, and refuses an inner that was not built as SafeHtml', async () => {
    const { page, html } = await import('../src/email/frame');
    const out = page({ width: 560, inner: html`<tr><td>${'<b>Leo & Maya</b>'}</td></tr>`, footer: '<script>alert(1)</script> & co' });
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; co');
    expect(out).not.toContain('<script>');
    // Values interpolated into the html template are escaped; the template's own markup is not.
    expect(out).toContain('<tr><td>&lt;b&gt;Leo &amp; Maya&lt;/b&gt;</td></tr>');
    // A raw string is refused at run time too (a caller that bypasses the type).
    expect(() => page({ width: 560, inner: '<tr><td>raw</td></tr>' as never })).toThrow(/SafeHtml/);
  });
});
