import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InsetGroupedRow, InsetGroupedSection } from './InsetGrouped';
import { LargeTitleHeader } from './LargeTitle';
import { TabBar } from './TabBar';

/**
 * OK-162 AC3: the shared HIG components (design-system.md §2). Render tests on the server
 * markup; the axe pass runs on the pages that use them (tests/e2e/specs/a11y.spec.ts).
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('InsetGroupedSection and InsetGroupedRow', () => {
  const out = html(
    <InsetGroupedSection title="Daily time" footer="Weekends follow the family rules.">
      <InsetGroupedRow label="Weekdays" detail="3 h" href="/family/rules" />
      <InsetGroupedRow label="Email" detail="ana@example.com" />
    </InsetGroupedSection>,
  );

  it('is a section named by its header, which is a level-2 heading', () => {
    const id = /<section[^>]*aria-labelledby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toMatch(new RegExp(`<h2[^>]*id="${id}"[^>]*>Daily time</h2>`));
  });
  it('holds its rows in a list, one item per row', () => {
    expect(out).toMatch(/<ul[^>]*>/);
    expect(count(out, /<li\b/g)).toBe(2);
  });
  it('a row with a link is one link with its label and detail, and a decorative chevron', () => {
    expect(out).toMatch(/<a[^>]*href="\/family\/rules"[^>]*>.*Weekdays.*3 h.*<\/a>/s);
    expect(out).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
  it('a row without a link is plain text with no chevron', () => {
    const plain = html(<InsetGroupedRow label="Email" detail="ana@example.com" />);
    expect(plain).toContain('Email');
    expect(plain).toContain('ana@example.com');
    expect(plain).not.toContain('<a');
    expect(plain).not.toContain('<svg');
  });
  it('the footer follows the cells', () => {
    expect(out.indexOf('Weekends follow the family rules.')).toBeGreaterThan(out.lastIndexOf('</ul>'));
  });
  it('a section without a title is named by `label` instead', () => {
    const unnamed = html(
      <InsetGroupedSection label="Account">
        <InsetGroupedRow label="Role" detail="Parent" />
      </InsetGroupedSection>,
    );
    expect(unnamed).toMatch(/<section[^>]*aria-label="Account"/);
    expect(unnamed).not.toContain('<h2');
  });
  it('a row can hold its own control instead of a detail', () => {
    const custom = html(
      <InsetGroupedRow label="Bedtime">
        <button type="button">Edit</button>
      </InsetGroupedRow>,
    );
    expect(custom).toContain('<button type="button">Edit</button>');
  });
});

describe('LargeTitleHeader', () => {
  it('renders the one h1, with the eyebrow, the description and the actions around it', () => {
    const out = html(<LargeTitleHeader title="The Morenos" eyebrow="Wed 28 Oct" description="Screen time and rules." actions={<a href="/x">Add a child</a>} />);
    expect(count(out, /<h1\b/g)).toBe(1);
    expect(out).toMatch(/<h1[^>]*>The Morenos<\/h1>/);
    expect(out.indexOf('Wed 28 Oct')).toBeLessThan(out.indexOf('<h1'));
    expect(out).toContain('Screen time and rules.');
    expect(out).toContain('Add a child');
    expect(out).toMatch(/^<header\b/);
  });
  it('needs no eyebrow, description or actions', () => {
    expect(html(<LargeTitleHeader title="Rules" />)).toMatch(/^<header[^>]*><div[^>]*><h1[^>]*>Rules<\/h1><\/div><\/header>$/);
  });
});

describe('TabBar', () => {
  const items = [
    { href: '/family', label: 'Today', icon: 'today' as const, current: true },
    { href: '/family/rules', label: 'Rules', icon: 'rules' as const },
    { href: '/family/connect', label: 'Connect', icon: 'connect' as const },
    { href: '/me/settings', label: 'Account', icon: 'account' as const },
  ];

  it('is a navigation landmark with a name, holding one link per tab', () => {
    const out = html(<TabBar label="Tabs" items={items} />);
    expect(out).toMatch(/^<nav[^>]*aria-label="Tabs"/);
    expect(count(out, /<a\b/g)).toBe(4);
    for (const i of items) expect(out).toMatch(new RegExp(`<a[^>]*href="${i.href}"[^>]*>.*${i.label}</span></a>`, 's'));
  });
  it('marks only the current tab with aria-current="page"', () => {
    const out = html(<TabBar label="Tabs" items={items} />);
    expect(count(out, /aria-current="page"/g)).toBe(1);
    expect(out).toMatch(/<a[^>]*href="\/family"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/family"/);
  });
  it('the glyphs are decorative: the visible label names the link', () => {
    const out = html(<TabBar label="Tabs" items={items} />);
    expect(count(out, /<svg[^>]*aria-hidden="true"/g)).toBe(4);
    expect(out).not.toMatch(/<a[^>]*aria-label=/);
  });
  it('the selected glyph is the filled variant, the others outline', () => {
    const out = html(<TabBar label="Tabs" items={items} />);
    expect(count(out, /data-glyph="filled"/g)).toBe(1);
    expect(count(out, /data-glyph="outline"/g)).toBe(3);
  });
  it('inside another navigation it renders without a second landmark', () => {
    const out = html(<TabBar as="div" items={items} />);
    expect(out).not.toContain('<nav');
    expect(out).toMatch(/^<div\b/);
  });
  it('draws no home indicator (AC5: device chrome is for the design canvas only)', () => {
    const out = html(<TabBar label="Tabs" items={items} />);
    expect(out).not.toMatch(/home|indicator/i);
  });
  it('can be hidden, e.g. while the menu sheet covers it', () => {
    expect(html(<TabBar as="div" items={items} hidden />)).toMatch(/^<div[^>]*hidden=""/);
  });
});
