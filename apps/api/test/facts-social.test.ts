import { FAMILY_RULE_DEFAULTS, WEB_FACT_CATEGORIES, ruleFactsDTO, type FamilyRules, type WebFactCategory } from '@rd/contracts';
import { describe, expect, it } from 'vitest';
import { lang } from '../src/i18n';
import { renderFacts, ruleFactsOf, type FactsDevice } from '../src/modules/facts';

/**
 * OK-1001: the web categories in the rule facts. No database: the facts are a pure function of
 * the rules, the devices and the categories in force. A category is only called blocked once it
 * is in force on the child's computers (the family filter, or Clearkin's list); until then the
 * facts say it isn't blocked yet (never assume it, family-device.ts FAMILY_RULES_V1_MINOR).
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
const ALL: ReadonlySet<WebFactCategory> = new Set(WEB_FACT_CATEGORIES);
const web = (rules: FamilyRules, inForce?: ReadonlySet<WebFactCategory>) =>
  ruleFactsOf(rules, [mac], inForce).groups.find((g) => g.group === 'websites');

describe('OK-1001 social media in the rule facts', () => {
  it('lists every category as pending, not blocked, until it is in force', () => {
    expect(web(allOn)).toMatchObject({ blocked_categories: [], pending_categories: [...WEB_FACT_CATEGORIES] });
    expect(web(allOn, new Set(['adult', 'malware', 'phishing'] as const))).toMatchObject({ blocked_categories: ['adult', 'malware', 'phishing'], pending_categories: ['gambling', 'social'] });
    expect(ruleFactsDTO.safeParse(ruleFactsOf(allOn, [mac])).success).toBe(true);
  });

  it('calls every category blocked, within the contract, once all are in force', () => {
    const inForce = ALL;
    expect(web(allOn, inForce)).toMatchObject({ blocked_categories: ['adult', 'malware', 'phishing', 'gambling', 'social'], pending_categories: [] });
    expect(ruleFactsDTO.safeParse(ruleFactsOf(allOn, [mac], inForce)).success).toBe(true);
  });

  it('says social media isn’t blocked yet, in English and French, for the parent and the child', () => {
    const facts = ruleFactsOf(allOn, [mac]);
    for (const reader of ['parent', 'child'] as const) {
      const en = renderFacts(facts, lang('en-CA'), reader);
      expect(en).toContain('Social media sites aren’t blocked yet: Clearkin’s list isn’t in use yet.');
      expect(en.join('\n')).not.toMatch(/Social media sites blocked/);
      expect(renderFacts(facts, lang('fr-CA'), reader)).toContain('Les réseaux sociaux ne sont pas encore bloqués : la liste de Clearkin n’est pas en service.');
    }
  });

  it('words the blocked line once the list is in force', () => {
    const facts = ruleFactsOf(allOn, [mac], new Set(['social'] as const));
    expect(renderFacts(facts, lang('en-CA'), 'parent')).toContain('Social media sites blocked in Chrome, from Clearkin’s list');
    expect(renderFacts(facts, lang('fr-CA'), 'child')).toContain('Les réseaux sociaux sont bloqués dans Chrome, d’après la liste de Clearkin');
  });

  it('leaves social media out entirely when it is off (the default)', () => {
    expect(web(FAMILY_RULE_DEFAULTS)).toMatchObject({ blocked_categories: [], pending_categories: ['adult', 'malware', 'phishing', 'gambling'] });
  });

  it('says adult sites aren’t blocked yet before the family filter is in force, in both languages', () => {
    const facts = ruleFactsOf(FAMILY_RULE_DEFAULTS, [mac]);
    const en = renderFacts(facts, lang('en-CA'), 'parent');
    expect(en).toContain('Adult sites aren’t blocked yet: the family filter isn’t in use yet.');
    expect(en.filter((l) => l.startsWith('Adult sites blocked'))).toEqual([]);
    expect(renderFacts(facts, lang('fr-CA'), 'child')).toContain('Les sites pour adultes ne sont pas encore bloqués : le filtre familial n’est pas en service.');
  });

  it('REC-5 once in force: “Adult sites blocked in Chrome and Edge”, the browsers on every computer, never the unqualified line', () => {
    const both: FactsDevice = { ...mac, extension_state: { chrome: { state: 'installed_enabled' }, edge: { state: 'installed_enabled' } } };
    expect(renderFacts(ruleFactsOf(FAMILY_RULE_DEFAULTS, [both], ALL), lang('en-CA'), 'parent')).toContain('Adult sites blocked in Chrome and Edge');
    expect(renderFacts(ruleFactsOf(FAMILY_RULE_DEFAULTS, [both, mac], ALL), lang('en-CA'), 'parent')).toContain('Adult sites blocked in Chrome');
    const none = renderFacts(ruleFactsOf(FAMILY_RULE_DEFAULTS, [{ ...mac, extension_state: null }], ALL), lang('en-CA'), 'parent');
    expect(none.filter((l) => l.startsWith('Adult sites blocked'))).toEqual([]);
    expect(none).toContain('Adult sites aren’t blocked yet: no browser has the Clearkin extension on.');
  });
});
