import { describe, expect, it } from 'vitest';
import {
  CHILD_PARENT_SEES,
  RULE_FACT_GROUPS,
  WEB_COVERAGE,
  WEB_COVERAGE_BROWSERS,
  childTransparencyV1,
  ruleFactsDTO,
} from '../src/index';
// The shared fixture rd-agent-core's serde types also read (`GET /v1/device/transparency`, OK-129).
import doc from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/transparency.v1.json';

const paths = (issues: { path: PropertyKey[]; keys?: string[] }[]) =>
  issues.flatMap((i) => [i.path.join('.'), ...(i.keys ?? []).map((k) => [...i.path, k].join('.'))]);

/** OK-129 (FR-2, FR-30, FR-82, FR-77): the rule facts and the child's transparency document. */
describe('OK-129 AC1 RuleFactsDTO', () => {
  it('has one group each for screen time, bedtime, school, apps, apps always allowed, websites, asking and protected resources', () => {
    expect([...RULE_FACT_GROUPS]).toEqual(['daily_budget', 'bedtime', 'school', 'apps', 'apps_always', 'websites', 'asking', 'protected']);
  });

  it('names where each web category is enforced: the resolver, and Openkin’s lists for gambling and social media', () => {
    expect(WEB_COVERAGE).toEqual({ adult: 'resolver', malware: 'resolver', phishing: 'resolver', gambling: 'openkin_list', social: 'openkin_list' });
    expect([...WEB_COVERAGE_BROWSERS]).toEqual(['chrome', 'edge']);
  });

  it('refuses a group that is not a rule group, and a coverage that names the wrong source', () => {
    const facts = doc.valid[0]!.body.facts;
    expect(ruleFactsDTO.safeParse(facts).success).toBe(true);
    expect(ruleFactsDTO.safeParse({ ...facts, groups: [...facts.groups, { group: 'location', shared: true }] }).success).toBe(false);
    const web = facts.groups.find((g) => g.group === 'websites')!;
    const wrong = { ...facts, groups: facts.groups.map((g) => (g === web ? { ...web, coverage: { ...WEB_COVERAGE, adult: 'openkin_list' } } : g)) };
    expect(ruleFactsDTO.safeParse(wrong).success).toBe(false);
  });
});

describe('OK-129 AC6, AC7 what the parent sees, by tier', () => {
  it('lists time by category for a teen, never apps, sites or videos', () => {
    expect(CHILD_PARENT_SEES.category).toContain('time_by_category');
    for (const k of ['time_by_app', 'sites', 'youtube_titles', 'blocked_targets']) expect(CHILD_PARENT_SEES.category).not.toContain(k);
    for (const k of ['time_by_app', 'sites', 'youtube_titles']) expect(CHILD_PARENT_SEES.detail).toContain(k);
  });
});

describe('OK-129 the transparency.v1 fixture', () => {
  it('accepts every valid document', () => {
    for (const v of doc.valid) {
      const r = childTransparencyV1.safeParse(v.body);
      expect(r.success, `${v.name}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it('refuses every invalid document, at the path the fixture names', () => {
    for (const v of doc.invalid) {
      const r = childTransparencyV1.safeParse(v.body);
      expect(r.success, v.name).toBe(false);
      expect(paths(r.error!.issues), v.name).toContain(v.path);
    }
  });
});
