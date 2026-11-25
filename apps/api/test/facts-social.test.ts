import { FAMILY_RULE_DEFAULTS, ruleFactsDTO, type FamilyRules } from '@openkin/contracts';
import { describe, expect, it } from 'vitest';
import { lang } from '../src/i18n';
import { renderFacts, ruleFactsOf, type FactsDevice } from '../src/modules/facts';

/**
 * OK-1001: social media in the rule facts. No database: the facts are a pure function of the
 * rules, the devices and the lists in force. A category enforced from Openkin's list (gambling,
 * social media) is only called blocked once its list is in force; until then the facts say it
 * isn't blocked yet (never assume it, family-device.ts FAMILY_RULES_V1_MINOR).
 */
const mac: FactsDevice = {
  id: 'd1',
  name: 'Maya’s Mac',
  os: 'macos',
  account_type: 'standard',
  extension_state: { chrome: { state: 'installed_enabled' } },
  removal_protection: 'on',
  protection_state: null,
};
const allOn: FamilyRules = { ...FAMILY_RULE_DEFAULTS, web: { ...FAMILY_RULE_DEFAULTS.web, block_social: true } };
const web = (rules: FamilyRules, inForce?: ReadonlySet<'gambling' | 'social'>) =>
  ruleFactsOf(rules, [mac], inForce).groups.find((g) => g.group === 'websites');

describe('OK-1001 social media in the rule facts', () => {
  it('lists a list category as pending, not blocked, until its list is in force', () => {
    expect(web(allOn)).toMatchObject({ blocked_categories: ['adult', 'malware', 'phishing'], pending_categories: ['gambling', 'social'] });
    expect(ruleFactsDTO.safeParse(ruleFactsOf(allOn, [mac])).success).toBe(true);
  });

  it('calls every category blocked, within the contract, once the lists are in force', () => {
    const inForce = new Set(['gambling', 'social'] as const);
    expect(web(allOn, inForce)).toMatchObject({ blocked_categories: ['adult', 'malware', 'phishing', 'gambling', 'social'], pending_categories: [] });
    expect(ruleFactsDTO.safeParse(ruleFactsOf(allOn, [mac], inForce)).success).toBe(true);
  });

  it('says social media isn’t blocked yet, in English and French, for the parent and the child', () => {
    const facts = ruleFactsOf(allOn, [mac]);
    for (const reader of ['parent', 'child'] as const) {
      const en = renderFacts(facts, lang('en-CA'), reader);
      expect(en).toContain('Social media sites aren’t blocked yet: Openkin’s list isn’t in use yet.');
      expect(en.join('\n')).not.toMatch(/Social media sites blocked/);
      expect(renderFacts(facts, lang('fr-CA'), reader)).toContain('Les réseaux sociaux ne sont pas encore bloqués : la liste d’Openkin n’est pas en service.');
    }
  });

  it('words the blocked line once the list is in force', () => {
    const facts = ruleFactsOf(allOn, [mac], new Set(['social'] as const));
    expect(renderFacts(facts, lang('en-CA'), 'parent')).toContain('Social media sites blocked in Chrome, from Openkin’s list');
    expect(renderFacts(facts, lang('fr-CA'), 'child')).toContain('Les réseaux sociaux sont bloqués dans Chrome, d’après la liste d’Openkin');
  });

  it('leaves social media out entirely when it is off (the default)', () => {
    expect(web(FAMILY_RULE_DEFAULTS)).toMatchObject({ blocked_categories: ['adult', 'malware', 'phishing'], pending_categories: ['gambling'] });
  });
});
