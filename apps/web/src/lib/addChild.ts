import { ADULT_AGE, ageOn, type AppLocale, type ChildDTO } from '@openkin/contracts';
import type { MessageKey, Translate } from './i18n';

/**
 * Add a child (OK-141; PRD FR-13, FR-4; board AddChild.dc.html): where the child lives, when
 * they get teen settings there, and the live hints the form shows. Pure, so the words are
 * unit-tested (addChild.test.ts).
 *
 * The places are ISO 3166 codes (OK-140). The teen age mirrors the server's `jurisdiction_rules`
 * (036: Québec 14, every other listed place and the `ZZ` default 13); the server decides, and an
 * unlisted code such as `CA-ON` is stored as the listed code its rules start from (`CA`).
 */

export const PLACES = [
  { code: 'CA-QC', teenAge: 14 },
  { code: 'CA-ON', teenAge: 13 },
  { code: 'CA', teenAge: 13 },
  { code: 'US', teenAge: 13 },
  { code: 'GB', teenAge: 13 },
  { code: 'FR', teenAge: 13 },
  { code: 'EU', teenAge: 13 },
  { code: 'ZZ', teenAge: 13 },
] as const;
export type PlaceCode = (typeof PLACES)[number]['code'];

export const teenAgeOf = (code: PlaceCode): number => PLACES.find((p) => p.code === code)?.teenAge ?? 13;

/** "Québec", "Ontario", "Elsewhere in Canada". */
export const placeName = (t: Translate, code: PlaceCode): string => t(`fam.add.place.${code}` as MessageKey);
/** "in Québec", "au Québec": the place inside a sentence. */
const placeIn = (t: Translate, code: PlaceCode): string => t(`fam.add.in.${code}` as MessageKey);
const capitalise = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** The place a new child starts with: where the family's other children live, else Canada outside Québec. */
export function defaultPlace(children: readonly Pick<ChildDTO, 'jurisdiction'>[]): PlaceCode {
  const known = children.map((c) => c.jurisdiction).find((j) => PLACES.some((p) => p.code === j));
  return (known as PlaceCode | undefined) ?? 'CA';
}

/** A family has up to five children (OK-140 AC4). */
export const MAX_CHILDREN = 5;

export interface ChildDraft {
  name: string;
  birthYear: number;
  birthMonth: number;
  place: PlaceCode;
}

export interface AddChildHints {
  /** "In Québec, teen settings start at 14." */
  place: string;
  /** "Maya is 12. At 14 (the age in Québec) Maya gets teen settings: …"; empty when there is an error. */
  age: string;
  /** 18 or older (AC4): Continue is disabled. */
  adult: boolean;
  /** "Openkin is for children under 18.", or a birth month still to come; null when none. */
  error: string | null;
}

/** The live hints (AC1–AC4), in the form's language, for a child born `birthMonth`/`birthYear`, on `now`. */
export function addChildHints(t: Translate, d: ChildDraft, now: Date = new Date()): AddChildHints {
  const teen = teenAgeOf(d.place);
  const where = placeIn(t, d.place);
  const place = t('fam.add.teenAt', { where: capitalise(where), age: teen });
  const age = ageOn(d.birthYear, d.birthMonth, now);
  if (age >= ADULT_AGE) return { place, age: '', adult: true, error: t('fam.add.adult') };
  const born = d.birthYear * 12 + d.birthMonth;
  if (born > now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) return { place, age: '', adult: false, error: t('fam.add.future') };
  const own = d.name.trim();
  const name = own || t('fam.add.yourChild');
  const later = own || t('fam.add.yourChildLower');
  const line =
    age >= teen
      ? t('fam.add.isTeen', { name, later, age })
      : t('fam.add.becomesTeen', { name, later, age, teen, theAge: t('fam.add.theAge', { where }) });
  return { place, age: line, adult: false, error: null };
}

/** The child's language (AC7): the parent's, as English or Français. */
export function childLanguageFor(parent: AppLocale | string): 'en-CA' | 'fr-CA' {
  return parent.toLowerCase().startsWith('fr') ? 'fr-CA' : 'en-CA';
}

export interface NewChild extends ChildDraft {
  language: 'en-CA' | 'fr-CA';
  color: ChildDTO['color'];
}

/** `POST /v1/family/children` (OK-140): the jurisdiction and the language; no region, no birth day. */
export function newChildBody(c: NewChild) {
  return { display_name: c.name.trim(), birth_year: c.birthYear, birth_month: c.birthMonth, jurisdiction: c.place, language: c.language, color: c.color };
}
