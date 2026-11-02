import { describe, expect, it } from 'vitest';
import { FAMILY_RULE_DEFAULTS, familyRulesPut, partialFamilyRulesSchema, resolveFamilyRules } from '../src/family';

/** OK-112: the resolver works per sub-field (child → family → default), and grants are unioned. */
describe('OK-112 AC6 per-sub-field resolution', () => {
  it('takes Saturday from Maya and every other weekday from the family document', () => {
    const family = { daily_budget: { mon: 60, tue: 60, wed: 60, thu: 60, fri: 90, sat: 120, sun: 120 } };
    const maya = { daily_budget: { sat: 180 } };
    const r = resolveFamilyRules(family, maya);
    expect(r.rules.daily_budget).toEqual({ mon: 60, tue: 60, wed: 60, thu: 60, fri: 90, sat: 180, sun: 120 });
    expect(r.sources['daily_budget.sat']).toBe('child');
    expect(r.sources['daily_budget.mon']).toBe('family');
  });

  it('falls back to the default for a weekday neither document sets', () => {
    const r = resolveFamilyRules({ daily_budget: { mon: 30 } }, { daily_budget: { sat: 200 } });
    expect(r.rules.daily_budget.mon).toBe(30);
    expect(r.rules.daily_budget.sat).toBe(200);
    expect(r.rules.daily_budget.sun).toBe(FAMILY_RULE_DEFAULTS.daily_budget.sun);
    expect(r.sources['daily_budget.sun']).toBe('default');
  });

  it('resolves web.* one field at a time', () => {
    const r = resolveFamilyRules({ web: { safe_search: false } }, { web: { blocked_domains: ['roblox.com'] } });
    expect(r.rules.web).toEqual({ ...FAMILY_RULE_DEFAULTS.web, safe_search: false, blocked_domains: ['roblox.com'] });
    expect(r.sources['web.safe_search']).toBe('family');
    expect(r.sources['web.blocked_domains']).toBe('child');
    expect(r.sources['web.block_adult']).toBe('default');
  });

  it('has always-allowed apps, empty by default', () => {
    expect(FAMILY_RULE_DEFAULTS.always_allowed_apps).toEqual([]);
    expect(partialFamilyRulesSchema.safeParse({ always_allowed_apps: Array.from({ length: 201 }, (_, i) => `app${i}`) }).success).toBe(false);
  });
});

describe('OK-112 AC7 grants', () => {
  it('unions active grants into allowed_domains and always_allowed_apps without touching the documents', () => {
    const child = { web: { allowed_domains: ['school.ca'] } };
    const r = resolveFamilyRules(null, child, [
      { kind: 'domain', target: 'khanacademy.org' },
      { kind: 'app', target: 'org.khanacademy.app' },
      { kind: 'domain', target: 'school.ca' },
    ]);
    expect(r.rules.web.allowed_domains).toEqual(['school.ca', 'khanacademy.org']);
    expect(r.rules.always_allowed_apps).toEqual(['org.khanacademy.app']);
    expect(child).toEqual({ web: { allowed_domains: ['school.ca'] } });
  });
});

describe('OK-112 the PUT body', () => {
  it('needs the version the editor started from', () => {
    expect(familyRulesPut.safeParse({ rules: {} }).success).toBe(false);
    expect(familyRulesPut.safeParse({ rules: {}, version: 0 }).success).toBe(true);
    expect(familyRulesPut.safeParse({ rules: {}, version: 1.5 }).success).toBe(false);
  });
});
