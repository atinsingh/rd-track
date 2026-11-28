import { describe, expect, it } from 'vitest';
import { FAMILY_RULES_V1_MINOR } from '../src/family-device';
import { FAMILY_RULE_DEFAULTS, RULE_SOURCE_KEYS, WEB_CATEGORIES, familyRulesSchema, partialFamilyRulesSchema, resolveFamilyRules } from '../src/family';
import { WEB_COVERAGE, WEB_FACT_CATEGORIES, ruleFactsDTO } from '../src/transparency';
import transparencyDoc from '../../../openkin-agent/crates/rd-agent-core/tests/fixtures/transparency.v1.json';

/**
 * OK-128 AC1 (PRD FR-26, ADR-0005 R1-13): the web categories one by one. Adult, malware and
 * phishing come from the family resolver; gambling from Openkin's signed list. The fields are
 * additive within `family-rules.v1` (minor 1): an older document without them reads as "blocked".
 */
describe('OK-128 AC1 web categories', () => {
  it('blocks every category by default', () => {
    expect(FAMILY_RULE_DEFAULTS.web).toMatchObject({ block_adult: true, block_malware: true, block_phishing: true, block_gambling: true, safe_search: true });
  });

  it('reads a document written before the categories (minor 0) as every category blocked', () => {
    const old = { ...FAMILY_RULE_DEFAULTS, web: { block_adult: true, safe_search: true, blocked_domains: [], allowed_domains: [] } };
    expect(familyRulesSchema.parse(old).web).toMatchObject({ block_malware: true, block_phishing: true, block_gambling: true });
  });

  it('lets a document set one category alone, without filling in the others', () => {
    const doc = partialFamilyRulesSchema.parse({ web: { block_gambling: false } });
    expect(doc).toEqual({ web: { block_gambling: false } });
  });

  it('resolves each category on its own (child, then family, then default)', () => {
    const r = resolveFamilyRules({ web: { block_malware: false } }, { web: { block_gambling: false } });
    expect(r.rules.web).toMatchObject({ block_adult: true, block_malware: false, block_phishing: true, block_gambling: false });
    expect(r.sources['web.block_gambling']).toBe('child');
    expect(r.sources['web.block_malware']).toBe('family');
    expect(r.sources['web.block_phishing']).toBe('default');
    expect(RULE_SOURCE_KEYS).toEqual(expect.arrayContaining(['web.block_adult', 'web.block_malware', 'web.block_phishing', 'web.block_gambling']));
  });

  it('refuses a category that is not a boolean', () => {
    expect(partialFamilyRulesSchema.safeParse({ web: { block_gambling: 'yes' } }).success).toBe(false);
  });

  it('signs family-rules.v1 at minor 2 (the categories are its additive fields; social is minor 2)', () => {
    expect(FAMILY_RULES_V1_MINOR).toBe(2);
  });
});

/**
 * OK-1001 (research G-social, FR-26): social media is a category of Openkin's signed lists, like
 * gambling. It is the first category off by default: a document written before minor 2 must not
 * start blocking a child's social apps overnight.
 */
describe('OK-1001 social media category', () => {
  it('is off by default and for a document written before it', () => {
    expect(FAMILY_RULE_DEFAULTS.web.block_social).toBe(false);
    const old = { ...FAMILY_RULE_DEFAULTS, web: { block_adult: true, safe_search: true, blocked_domains: [], allowed_domains: [] } };
    expect(familyRulesSchema.parse(old).web.block_social).toBe(false);
  });

  it('is a parent toggle enforced from Openkin\'s list', () => {
    expect(WEB_CATEGORIES).toContainEqual({ key: 'block_social', source: 'openkin_list' });
    expect(WEB_COVERAGE.social).toBe('openkin_list');
    expect(WEB_FACT_CATEGORIES).toContain('social');
  });

  it('is in the rule facts coverage, and a fact document written before it is still valid', () => {
    const facts = transparencyDoc.valid[0]!.body.facts;
    expect(ruleFactsDTO.safeParse(facts).success).toBe(true);
    const withSocial = { ...facts, groups: facts.groups.map((g) => (g.group === 'websites' ? { ...g, coverage: { ...WEB_COVERAGE }, blocked_categories: ['social'] } : g)) };
    expect(ruleFactsDTO.safeParse(withSocial).success).toBe(true);
  });

  it('resolves on its own, child over family', () => {
    const r = resolveFamilyRules({ web: { block_social: true } }, { web: { block_social: false } });
    expect(r.rules.web.block_social).toBe(false);
    expect(r.sources['web.block_social']).toBe('child');
    expect(resolveFamilyRules({ web: { block_social: true } }, null).sources['web.block_social']).toBe('family');
  });
});

describe('OK-128 AC1, AC4 domain lists', () => {
  it('holds up to 500 blocked and 500 always-allowed sites', () => {
    const sites = (n: number) => Array.from({ length: n }, (_, i) => `site${i}.example`);
    expect(partialFamilyRulesSchema.safeParse({ web: { blocked_domains: sites(500), allowed_domains: sites(500) } }).success).toBe(true);
    expect(partialFamilyRulesSchema.safeParse({ web: { blocked_domains: sites(501) } }).success).toBe(false);
    expect(partialFamilyRulesSchema.safeParse({ web: { allowed_domains: sites(501) } }).success).toBe(false);
  });

  it('refuses words that are not a domain ("khan academy")', () => {
    expect(partialFamilyRulesSchema.safeParse({ web: { allowed_domains: ['khan academy'] } }).success).toBe(false);
  });
});

describe('OK-1001 rollback: a stored document from a later minor', () => {
  // A build reads stored documents raw (no schema parse) and resolves only the web keys it knows,
  // so a key a later minor wrote (as `block_social` is to a minor-1 build) is ignored, not refused.
  it('resolves a stored web key this build doesn’t know by ignoring it', () => {
    const later = { web: { block_adult: false, block_from_a_later_minor: true } } as unknown as Parameters<typeof resolveFamilyRules>[0];
    const { rules } = resolveFamilyRules(later, null);
    expect(rules.web.block_adult).toBe(false);
    expect(rules.web).not.toHaveProperty('block_from_a_later_minor');
    expect(familyRulesSchema.safeParse(rules).success).toBe(true);
  });

  it('still refuses an unknown web key in a parent’s save (PUT stays strict)', () => {
    expect(partialFamilyRulesSchema.safeParse({ web: { block_from_a_later_minor: true } }).success).toBe(false);
  });
});
