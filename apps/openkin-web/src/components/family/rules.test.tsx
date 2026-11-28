import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translate, type Translate } from '@/lib/i18n';
import type { BudgetDay } from '@/lib/rules';
import { DailyBudget, type DayLabel } from './DailyBudget';
import { RulesTabs } from './RulesTabs';
import { SaveProblem } from './RulesForm';

/**
 * OK-114 (PRD FR-21, FR-22, NFR-15, NFR-16, NFR-21, NFR-22; board Rules.dc.html): the Rules
 * screen's tabs and daily screen time, rendered on the server. The journeys, keyboard and axe run
 * in tests/e2e/specs/rules.spec.ts.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

const LABELS: DayLabel[] = [
  ['mon', 'Mon', 'Monday'],
  ['tue', 'Tue', 'Tuesday'],
  ['wed', 'Wed', 'Wednesday'],
  ['thu', 'Thu', 'Thursday'],
  ['fri', 'Fri', 'Friday'],
  ['sat', 'Sat', 'Saturday'],
  ['sun', 'Sun', 'Sunday'],
];
const days = (over: Partial<Record<string, Partial<BudgetDay>>> = {}): BudgetDay[] =>
  (['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map((day) => ({
    day,
    minutes: day === 'sat' || day === 'sun' ? 180 : 90,
    familyMinutes: day === 'sat' || day === 'sun' ? 180 : 90,
    differs: false,
    ...over[day],
  }));
const budget = (props: Partial<Parameters<typeof DailyBudget>[0]> = {}) =>
  renderToStaticMarkup(<DailyBudget t={en} labels={LABELS} days={days()} mode="family" editing={false} onEdit={noop} onSet={noop} onReset={noop} {...props} />);

describe('RulesTabs (AC1, AC7)', () => {
  const out = renderToStaticMarkup(
    <RulesTabs
      t={en}
      tabs={[
        { id: 'everyone', label: 'Everyone' },
        { id: 'c-maya', label: 'Maya' },
        { id: 'c-leo', label: 'Leo' },
        { id: 'c-sam', label: 'Sam' },
      ]}
      selected="c-maya"
      onSelect={noop}
      panelId={(id) => `panel-${id}`}
    />,
  );
  it('is a tablist named "Whose rules", with Everyone then one tab per child', () => {
    expect(out).toMatch(/role="tablist"[^>]*aria-label="Whose rules"/);
    expect(count(out, /role="tab"/g)).toBe(4);
    expect(text(out).trim()).toBe('Everyone Maya Leo Sam');
  });
  it('marks the selected tab, and only it is in the Tab order (arrows move between tabs)', () => {
    expect(out).toMatch(/aria-selected="true"[^>]*tabindex="0"[^>]*>Maya</);
    expect(count(out, /tabindex="-1"/g)).toBe(3);
    expect(out).toContain('aria-controls="panel-c-maya"');
  });
});

describe('DailyBudget: the bars (AC1, AC7; board "Daily screen time Edit")', () => {
  const out = budget({ days: days({ sun: { minutes: null } }) });
  it('is a section headed "Daily screen time" with an Edit button', () => {
    expect(out).toMatch(/<h2[^>]*>Daily screen time<\/h2>/);
    expect(out).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Edit<\/button>/);
  });
  it('shows Mon–Sun, each bar with its value as text (catalogue format)', () => {
    expect(count(out, /data-day=/g)).toBe(7);
    expect(text(out)).toMatch(/Mon 1 h 30 .*Fri 1 h 30 .*Sat 3 h .*Sun No limit/);
  });
  it('the bars themselves are decorative', () => {
    expect(count(out, /<span aria-hidden="true" data-track/g)).toBe(7);
  });
});

describe('DailyBudget for a child (AC2, AC7)', () => {
  const child = budget({ mode: 'child', childName: 'Maya', days: days({ sat: { minutes: 240, differs: true } }) });
  it('marks the day that differs, announced in full', () => {
    expect(text(child)).toContain('Maya differs');
    expect(child).toMatch(/class="visually-hidden">Maya differs from the family rule</);
  });
  it('offers Reset to family for that day only, described by the day', () => {
    expect(count(child, />Reset to family</g)).toBe(1);
    const row = /<li[^>]*>(?:(?!<\/li>).)*Reset to family(?:(?!<\/li>).)*<\/li>/s.exec(child)?.[0] ?? '';
    expect(row).toContain('Saturday');
    expect(row).toContain('4 h');
    expect(row).toMatch(/aria-describedby="[^"]+"/);
  });
  it('nothing differs: no badge, no reset', () => {
    const same = budget({ mode: 'child', childName: 'Maya' });
    expect(same).not.toContain('differs');
    expect(same).not.toContain('Reset to family');
  });
});

describe('DailyBudget while editing (AC2, AC3, AC8)', () => {
  const out = budget({ editing: true, mode: 'child', childName: 'Sam', days: days({ sat: { minutes: 240, differs: true } }) });
  it('has one select per weekday, labelled with the day’s full name', () => {
    expect(count(out, /<select/g)).toBe(7);
    expect(out).toMatch(/<label[^>]*for="([^"]+)"[^>]*>Saturday<\/label>/);
    expect(out).toMatch(/<button[^>]*aria-expanded="true"[^>]*>Done<\/button>/);
  });
  it('offers No limit and durations in the catalogue format', () => {
    expect(out).toContain('>No limit</option>');
    expect(out).toContain('>4 h</option>');
    expect(out).toContain('>1 h 30</option>');
  });
  it('a teen’s editor is the same, with the badge and reset (AC8)', () => {
    expect(text(out)).toContain('Sam differs');
    expect(count(out, />Reset to family</g)).toBe(1);
  });
});

describe('French (AC6)', () => {
  it('headings, values and the badge come from the FR catalogue', () => {
    const out = renderToStaticMarkup(
      <DailyBudget
        t={fr}
        labels={LABELS.map(([d], i) => [d, ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'][i]!, d] as DayLabel)}
        days={days({ sat: { minutes: 240, differs: true }, sun: { minutes: null } })}
        mode="child"
        childName="Maya"
        editing={false}
        onEdit={noop}
        onSet={noop}
        onReset={noop}
      />,
    );
    expect(out).toMatch(/<h2[^>]*>Temps d’écran par jour<\/h2>/);
    expect(text(out)).toMatch(/sam\. 4 h/);
    expect(text(out)).toContain('Aucune limite');
    expect(text(out)).toContain('Maya diffère');
    expect(text(out)).toContain('Revenir à la règle de la famille');
    expect(text(out)).not.toMatch(/Daily screen time|No limit|differs|Reset to family/);
  });
});

describe('SaveProblem (AC4, AC5; shared DoD 8)', () => {
  it('stale: the reload prompt with a Reload button', () => {
    const out = renderToStaticMarkup(<SaveProblem t={en} problem="stale" onReload={noop} />);
    expect(out).toMatch(/role="alert"/);
    expect(text(out)).toContain('These rules changed since you opened them. Reload to see the latest.');
    expect(out).toMatch(/<button[^>]*>Reload<\/button>/);
  });
  it('stale, saved by Marc: "…Reload to see Marc’s changes." (AC4 as worded; CR1b-9), in French too', () => {
    const out = renderToStaticMarkup(<SaveProblem t={en} problem="stale" by="Marc" onReload={noop} />);
    expect(text(out)).toContain('These rules changed since you opened them. Reload to see Marc’s changes.');
    const outFr = renderToStaticMarkup(<SaveProblem t={fr} problem="stale" by="Marc" onReload={noop} />);
    expect(text(outFr)).toContain('Rechargez pour voir les changements de Marc.');
  });
  it('failed: nothing changed, try again', () => {
    expect(text(renderToStaticMarkup(<SaveProblem t={en} problem="failed" onReload={noop} />))).toContain('That didn’t work. Nothing changed. Try again in a moment.');
  });
});
