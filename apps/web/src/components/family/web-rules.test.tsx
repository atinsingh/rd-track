import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FAMILY_RULE_DEFAULTS, type FamilyRules, type RuleGrantDTO } from '@openkin/contracts';
import { translate, type Translate } from '@/lib/i18n';
import { ListEditor } from './ListEditor';
import { AppsRule, GrantsList, WebsitesRule } from './WebRules';

/**
 * OK-128 (PRD FR-25, FR-26, FR-77; board Rules.dc.html "Websites", "Apps"; AC7 accessibility):
 * the rows and their editors as rendered. The journeys, axe and French run in
 * tests/e2e/specs/rules-web.spec.ts.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const base: FamilyRules = { ...FAMILY_RULE_DEFAULTS, web: { ...FAMILY_RULE_DEFAULTS.web, allowed_domains: ['khanacademy.org'] } };

describe('ListEditor (AC7: announces add and remove; errors linked)', () => {
  const out = (props: Partial<Parameters<typeof ListEditor>[0]> = {}) =>
    renderToStaticMarkup(
      <ListEditor t={en} label="Sites always allowed" items={['khanacademy.org', 'code.org']} onAdd={() => null} onRemove={noop} {...props} />,
    );

  it('is a list named by its label, each item with its own Remove', () => {
    const html = out();
    expect(html).toMatch(/<ul[^>]*aria-label="Sites always allowed"/);
    expect(html).toContain('aria-label="Remove khanacademy.org"');
    expect(html).toContain('aria-label="Remove code.org"');
  });

  it('has a polite live region for "Added …" and "Removed …"', () => {
    expect(out()).toMatch(/role="status"[^>]*aria-live="polite"|aria-live="polite"[^>]*role="status"/);
  });

  it('links an error to the field with aria-describedby', () => {
    const html = out({ error: 'Use a domain such as example.com.' });
    const id = /<input[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id!.split(' ').at(-1)}"`);
    expect(html).toMatch(/aria-invalid="true"/);
    expect(text(html)).toContain('Use a domain such as example.com.');
  });

  it('says when the list is empty', () => {
    expect(text(out({ items: [], empty: 'No sites yet.' }))).toContain('No sites yet.');
  });
});

describe('Websites row (AC1; "Adult sites blocked · SafeSearch on" once the filter is in force, OK-1001)', () => {
  it('reads the board’s summary and opens its editor with Edit', () => {
    const html = renderToStaticMarkup(<WebsitesRule t={en} doc={{}} base={base} mode="family" open={false} onToggle={noop} onChange={noop} protectedDomains={[]} />);
    expect(text(html)).toContain('Websites');
    expect(text(html)).toContain('Adult sites: not blocked yet · SafeSearch on · 1 site always allowed');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Edit<\/button>|aria-label="Edit websites"/);
  });

  it('when open: five categories with their source, SafeSearch, and the two site lists', () => {
    const html = renderToStaticMarkup(<WebsitesRule t={en} doc={{}} base={base} mode="family" open onToggle={noop} onChange={noop} protectedDomains={[]} />);
    const s = text(html);
    for (const label of ['Adult sites', 'Malware', 'Phishing', 'Gambling sites', 'Social media', 'Turn on SafeSearch', 'Sites that aren’t allowed', 'Sites always allowed']) expect(s).toContain(label);
    // OK-1001: neither source is in force on the child's computers yet, and the hints say so.
    expect(s).toContain('Family filter, not in use yet');
    expect(s).toContain('Openkin’s list, not in use yet');
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(6);
    // CC BY-SA 4.0: UT1 credited where its lists are used, with a link.
    expect(s).toContain('UT1, Université Toulouse Capitole (CC BY-SA 4.0)');
    expect(html).toContain('href="https://dsi.ut-capitole.fr/blacklists/"');
  });

  it('on a child’s tab: "Maya differs" and Reset to family when she has her own web settings', () => {
    const html = renderToStaticMarkup(
      <WebsitesRule t={en} doc={{ web: { block_gambling: false } }} base={base} mode="child" childName="Maya" open={false} onToggle={noop} onChange={noop} protectedDomains={[]} />,
    );
    expect(text(html)).toContain('Maya differs');
    expect(text(html)).toContain('Reset to family');
    const same = renderToStaticMarkup(<WebsitesRule t={en} doc={{}} base={base} mode="child" childName="Maya" open={false} onToggle={noop} onChange={noop} protectedDomains={[]} />);
    expect(text(same)).not.toContain('differs');
  });

  it('is in French', () => {
    const html = renderToStaticMarkup(<WebsitesRule t={fr} doc={{}} base={base} mode="family" open onToggle={noop} onChange={noop} protectedDomains={[]} />);
    expect(text(html)).toContain('Sites Web');
    expect(text(html)).not.toMatch(/Adult sites|Gambling|Social media|SafeSearch on/);
  });
});

describe('Apps row (AC5)', () => {
  it('lists Khan Academy as always allowed', () => {
    const html = renderToStaticMarkup(
      <AppsRule t={en} doc={{ always_allowed_apps: ['org.khanacademy.app'] }} base={base} mode="family" open onToggle={noop} onChange={noop} />,
    );
    expect(text(html)).toContain('Khan Academy always allowed');
    expect(html).toMatch(/<ul[^>]*aria-label="Always allowed apps"/);
    expect(html).toContain('aria-label="Remove Khan Academy"');
  });
});

describe('Grants (AC6: "Allowed after Maya asked")', () => {
  const grants: RuleGrantDTO[] = [{ id: 'g1', kind: 'domain', target: 'scratch.mit.edu', request_id: 'r1', created_at: '2026-11-01T15:00:00Z' }];
  it('lists each grant with a Remove action', () => {
    const html = renderToStaticMarkup(<GrantsList t={en} childName="Maya" grants={grants} onRemove={noop} />);
    expect(text(html)).toContain('Allowed after Maya asked');
    expect(text(html)).toContain('scratch.mit.edu');
    expect(html).toContain('aria-label="Remove scratch.mit.edu"');
  });
  it('renders nothing without grants', () => {
    expect(renderToStaticMarkup(<GrantsList t={en} childName="Maya" grants={[]} onRemove={noop} />)).toBe('');
  });
});
