import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChildDTO, ChildTransparencyDTO } from '@openkin/contracts';
import { FamilyChildrenSection, PendingChangeBanner, PreviewView, WhoLookedSection } from './ChildSettings';

/**
 * OK-158 — the Family tab and child settings as rendered (server markup; the edit, the dialog's
 * focus, axe and FR run in the e2e suite).
 */
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
const TZ = 'America/Toronto';
const NOW = Date.parse('2026-11-03T22:00:00.000Z');

const child = (over: Partial<ChildDTO>): ChildDTO =>
  ({ id: 'maya', display_name: 'Maya', age: 12, teen: false, devices: 1, color: 'amber', birth_year: 2014, birth_month: 5, region: 'CA', jurisdiction: 'CA-QC', language: 'fr-CA', timezone: TZ, timezone_from: null, ...over }) as ChildDTO;

describe('the Family tab (AC1)', () => {
  it('lists each child with initial, colour, name, age and device count, and Add a child', () => {
    const out = html(<FamilyChildrenSection kids={[child({}), child({ id: 'sam', display_name: 'Sam', age: 15, teen: true, devices: 2, color: 'sky' })]} />);
    const words = text(out);
    expect(out).toMatch(/<section[^>]*aria-labelledby/);
    expect(words).toMatch(/M Maya 12 years old · 1 device/);
    expect(words).toMatch(/S Sam 15 years old · Teen · 2 devices/);
    expect(out).toContain('href="/family/children/maya/settings"');
    expect(out).toContain('href="/family/children/new"');
    expect(words).toContain('Add a child');
  });
});

describe('the downgrade banner (AC3)', () => {
  it('reads the sentence and the wait, with Cancel the change', () => {
    const out = html(
      <PendingChangeBanner name="Sam" pending={{ id: 'p1', fields: ['birth_year'], requested_at: '2026-11-03T21:00:00.000Z', effective_at: null }} tz={TZ} busy={false} onCancel={() => undefined} />,
    );
    const words = text(out);
    expect(words).toContain('This change makes Sam’s settings less private. Sam will be told, and it takes effect 7 days after Sam’s device shows it.');
    expect(words).toContain('Waiting for Sam’s device to show this change.');
    expect(out).toMatch(/<button[^>]*>Cancel the change<\/button>/);
  });

  it('CCc-2: a tombstone hold reads what is true and has no Cancel button', () => {
    const out = html(
      <PendingChangeBanner
        name="Una"
        pending={{ id: 'p2', fields: ['birth_year'], requested_at: '2026-11-03T21:00:00.000Z', effective_at: null, reason: 'tombstone' }}
        tz={TZ}
        busy={false}
        onCancel={() => undefined}
      />,
    );
    const words = text(out);
    expect(words).toContain('This computer was recently used for an older child, so Una’s settings stay more private for now. They change 7 days after Una’s device shows this. This can’t be cancelled.');
    expect(words).not.toContain('This change makes');
    expect(out).not.toMatch(/<button/);
  });
});

describe('who looked (AC4, AC7)', () => {
  it('a section with a heading; each line has a time element', () => {
    const out = html(
      <WhoLookedSection
        name="Maya"
        items={[
          { kind: 'view', viewer_name: 'Ana', surface: 'day', at: '2026-11-03T21:07:00.000Z' },
          { kind: 'change', field_names: ['birth_year'], at: '2026-11-02T15:00:00.000Z' },
        ]}
        tz={TZ}
        now={NOW}
      />,
    );
    expect(out).toMatch(/<h2[^>]*>Who looked<\/h2>/);
    expect(out.match(/<time dateTime="[^"]+"/g)).toHaveLength(2);
    expect(text(out)).toContain('Ana looked at Maya’s day at 16:07');
    expect(text(out)).toContain('Birth year changed on 2 Nov');
  });
  it('no one yet', () => {
    expect(text(html(<WhoLookedSection name="Maya" items={[]} tz={TZ} now={NOW} />))).toContain('No one has looked at Maya’s day or activity in the last 90 days.');
  });
});

describe('the preview (AC5, OK-129 AC8)', () => {
  const doc = {
    child_id: 'maya',
    tier: 'detail',
    teen: false,
    adults: [{ name: 'Ana Moreno' }, { name: 'Marc Moreno' }],
    title: 'x',
    parent_sees: ['time_by_app', 'sites'],
    never_seen: ['messages'],
    can_see: [],
    never_sees: [],
    facts: { admin_account: false, groups: [{ group: 'asking', allowed: true }, { group: 'protected', always_open: true }] },
    summary: [],
    devices: [],
    rules: {},
  } as unknown as ChildTransparencyDTO;
  it('renders in the child’s language, with the rule facts as a definition list under group headings', () => {
    const out = html(<PreviewView name="Maya" language="fr-CA" doc={doc} />);
    expect(out).toMatch(/lang="fr-CA"/);
    expect(text(out)).toContain('Ce qu’Ana et Marc Moreno peuvent voir');
    expect(out).toMatch(/<dl[^>]*>.*<dt[^>]*>Demander plus de temps<\/dt><dd[^>]*>Tu peux demander plus de temps\.<\/dd>/s);
    expect(text(out)).toContain('Les applications que tu utilises et combien de temps chaque jour.');
  });
});
