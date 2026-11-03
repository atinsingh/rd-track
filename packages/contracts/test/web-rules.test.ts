import { describe, expect, it } from 'vitest';
import { FAMILY_RULES_V1_MINOR } from '../src/family-device';
import { FAMILY_RULE_DEFAULTS, RULE_SOURCE_KEYS, familyRulesSchema, partialFamilyRulesSchema, resolveFamilyRules } from '../src/family';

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

  it('signs family-rules.v1 at minor 1 (the categories are its additive fields)', () => {
    expect(FAMILY_RULES_V1_MINOR).toBe(1);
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
