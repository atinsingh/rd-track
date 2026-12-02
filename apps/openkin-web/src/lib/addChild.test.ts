import { describe, expect, it } from 'vitest';
import { translate, type Translate } from './i18n';
import { PLACES, addChildHints, childLanguageFor, newChildBody, teenAgeOf } from './addChild';

/**
 * OK-141 — the Add a child form's live hints (FR-13, FR-4; board AddChild.dc.html): when the
 * child gets teen settings where they live, how old they are, and the under-18 rule. Pure, EN and FR.
 */
const en: Translate = (k, v) => translate('en', k, v);
const fr: Translate = (k, v) => translate('fr', k, v);
const NOW = new Date('2026-11-03T15:00:00Z');

describe('places and teen ages (FR-4, ADR-0013)', () => {
  it('offers Québec, Ontario and the rest, as ISO codes', () => {
    expect(PLACES.map((p) => p.code)).toEqual(['CA-QC', 'CA-ON', 'CA', 'US', 'GB', 'FR', 'EU', 'ZZ']);
  });
  it('Québec is 14; Ontario and elsewhere 13', () => {
    expect(teenAgeOf('CA-QC')).toBe(14);
    expect(teenAgeOf('CA-ON')).toBe(13);
    expect(teenAgeOf('ZZ')).toBe(13);
  });
});

describe('the hints (AC1–AC4)', () => {
  it('AC1: Maya, May 2014, Québec', () => {
    const h = addChildHints(en, { name: 'Maya', birthYear: 2014, birthMonth: 5, place: 'CA-QC' }, NOW);
    expect(h.place).toBe('In Québec, teen settings start at 14.');
    expect(h.age).toBe('Maya is 12. At 14 (the age in Québec) Maya gets teen settings: you see less detail, and they can suggest rule changes.');
    expect(h.adult).toBe(false);
  });
  it('AC2: Ontario reads 13', () => {
    const h = addChildHints(en, { name: 'Maya', birthYear: 2014, birthMonth: 5, place: 'CA-ON' }, NOW);
    expect(h.place).toBe('In Ontario, teen settings start at 13.');
    expect(h.age).toBe('Maya is 12. At 13 (the age in Ontario) Maya gets teen settings: you see less detail, and they can suggest rule changes.');
  });
  it('AC3: Sam, 2011, is already a teen', () => {
    const h = addChildHints(en, { name: 'Sam', birthYear: 2011, birthMonth: 3, place: 'CA-QC' }, NOW);
    expect(h.age).toBe('Sam is 15, so Sam has teen settings: you see time by category only.');
  });
  it('AC4: 18 or older is refused', () => {
    const h = addChildHints(en, { name: 'Léa', birthYear: 2008, birthMonth: 10, place: 'CA-QC' }, NOW);
    expect(h.adult).toBe(true);
    expect(h.error).toBe('Clearkin is for children under 18.');
    // The month they turn 18 is in the future: still a child.
    expect(addChildHints(en, { name: 'Léa', birthYear: 2008, birthMonth: 12, place: 'CA-QC' }, NOW).adult).toBe(false);
  });
  it('a birth month still to come is refused', () => {
    expect(addChildHints(en, { name: 'Noa', birthYear: 2026, birthMonth: 12, place: 'CA' }, NOW).error).toBe('Choose a birth month that has already passed.');
  });
  it('without a name yet: "Your child"', () => {
    expect(addChildHints(en, { name: '  ', birthYear: 2016, birthMonth: 1, place: 'US' }, NOW).age).toBe(
      'Your child is 10. At 13 (the age in the United States) your child gets teen settings: you see less detail, and they can suggest rule changes.',
    );
  });
  it('in French', () => {
    const h = addChildHints(fr, { name: 'Maya', birthYear: 2014, birthMonth: 5, place: 'CA-QC' }, NOW);
    expect(h.place).toBe('Au Québec, les réglages ado commencent à 14 ans.');
    expect(h.age).toBe('Maya a 12 ans. À 14 ans (l’âge au Québec), Maya aura les réglages ado : moins de détails pour vous, et la possibilité de proposer des changements de règles.');
    expect(addChildHints(fr, { name: 'Sam', birthYear: 2011, birthMonth: 3, place: 'CA-QC' }, NOW).age).toBe('Sam a 15 ans, donc Sam a les réglages ado : vous voyez le temps par catégorie seulement.');
    expect(addChildHints(fr, { name: 'Léa', birthYear: 2008, birthMonth: 10, place: 'CA-QC' }, NOW).error).toBe('Clearkin est pour les enfants de moins de 18 ans.');
  });
});

describe('what is sent (AC6, AC7; OK-140)', () => {
  it('the language defaults to the parent’s, as English or Français', () => {
    expect(childLanguageFor('fr-FR')).toBe('fr-CA');
    expect(childLanguageFor('fr-CA')).toBe('fr-CA');
    expect(childLanguageFor('en-GB')).toBe('en-CA');
  });
  it('the body has the jurisdiction and the language, no region and no birth day', () => {
    expect(newChildBody({ name: ' Noa ', birthYear: 2017, birthMonth: 1, place: 'CA-QC', language: 'fr-CA', color: 'teal' })).toEqual({
      display_name: 'Noa',
      birth_year: 2017,
      birth_month: 1,
      jurisdiction: 'CA-QC',
      language: 'fr-CA',
      color: 'teal',
    });
  });
});
