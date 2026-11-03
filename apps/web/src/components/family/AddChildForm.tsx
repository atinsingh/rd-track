'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { CHILD_COLORS, type ChildDTO } from '@openkin/contracts';
import { Button } from '@/components/ui/Button';
import { rd, toApiError } from '@/lib/api';
import { MAX_CHILDREN, PLACES, addChildHints, childLanguageFor, newChildBody, placeName, type NewChild, type PlaceCode } from '@/lib/addChild';
import { CHILD_COLOR_HEX, birthYears } from '@/lib/family';
import { useT } from '@/lib/i18n';
import { formatMonth } from '@/lib/time';
import s from './addChild.module.css';

/** Months as the locale names them ("May", "mai"). */
const months = () => Array.from({ length: 12 }, (_, i) => formatMonth(`2026-${String(i + 1).padStart(2, '0')}-01`));

/**
 * Add a child, Step 1 of 3 (OK-141; PRD FR-13, FR-4, NFR-15, NFR-16, NFR-22; board
 * AddChild.dc.html): the name, the birth month and year (never the day), where the child lives,
 * their language and colour. Live hints, in a polite live region, say when the child gets teen
 * settings there and how old they are (AC1–AC3); 18 or older (AC4) and a sixth child (AC5) keep
 * Continue disabled. Errors are linked to their fields (AC8). Continue saves the child
 * (`POST /v1/family/children`, OK-140) and calls `onSaved`, which goes on to Step 2.
 */
export function AddChildForm({
  childCount,
  defaultPlace,
  parentLocale,
  now,
  onSaved,
}: {
  /** The family's children now: at five, nothing more can be added. */
  childCount: number;
  defaultPlace: PlaceCode;
  /** The parent's locale: the child's language starts as theirs (AC7). */
  parentLocale: string;
  /** The day the age is counted on (the page's clock). */
  now?: Date;
  onSaved: (child: ChildDTO) => Promise<void> | void;
}) {
  const t = useT();
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState<NewChild>(() => ({
    name: '',
    birthYear: (now ?? new Date()).getUTCFullYear() - 10,
    birthMonth: 1,
    place: defaultPlace,
    language: childLanguageFor(parentLocale),
    color: 'amber',
  }));
  const [nameError, setNameError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<'full' | 'adult' | 'failed' | null>(null);

  const hints = addChildHints(t, f, now ?? new Date());
  const full = childCount >= MAX_CHILDREN || refused === 'full';
  const own = f.name.trim();
  const ageError = hints.error ?? (refused === 'adult' ? t('fam.add.adult') : null);
  const blocked = full || hints.adult || !!hints.error;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (blocked || busy) return;
    if (!own) {
      setNameError(true);
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    setRefused(null);
    try {
      const child = await rd.family.addChild(newChildBody(f));
      await onSaved(child);
    } catch (err) {
      const a = toApiError(err);
      setRefused(a.code === 'family_full' ? 'full' : a.code === 'adult' ? 'adult' : 'failed');
    } finally {
      setBusy(false);
    }
  };

  const ids = { step: `${id}-step`, name: `${id}-name`, nameErr: `${id}-name-err`, month: `${id}-month`, year: `${id}-year`, yearErr: `${id}-year-err`, place: `${id}-place`, lang: `${id}-lang`, langHint: `${id}-lang-hint` };

  return (
    <form className={s.form} onSubmit={submit} noValidate aria-label={t('fam.add.title')} aria-describedby={ids.step}>
      <p id={ids.step} className="visually-hidden">
        {t('fam.setup.step', { n: 1, total: 3 })}
      </p>
      <p className={s.intro}>{t('fam.add.intro')}</p>

      <div className={s.group}>
        <ul className={s.cells}>
          <li className={s.stack}>
            <label htmlFor={ids.name}>{t('fam.add.name')}</label>
            <input
              ref={nameRef}
              id={ids.name}
              type="text"
              maxLength={60}
              autoComplete="off"
              value={f.name}
              aria-invalid={nameError && !own ? true : undefined}
              aria-describedby={nameError && !own ? ids.nameErr : undefined}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
            {nameError && !own ? (
              <span id={ids.nameErr} className={s.fieldError}>
                {t('fam.add.nameMissing')}
              </span>
            ) : null}
          </li>
        </ul>
      </div>

      <div className={s.group}>
        <ul className={s.cells}>
          <li className={s.row}>
            <label htmlFor={ids.month}>{t('fam.add.month')}</label>
            <select id={ids.month} value={String(f.birthMonth)} onChange={(e) => setF({ ...f, birthMonth: Number(e.target.value) })}>
              {months().map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </li>
          <li className={s.row}>
            <label htmlFor={ids.year}>{t('fam.add.year')}</label>
            <select
              id={ids.year}
              value={String(f.birthYear)}
              aria-invalid={ageError ? true : undefined}
              aria-describedby={ageError ? ids.yearErr : undefined}
              onChange={(e) => setF({ ...f, birthYear: Number(e.target.value) })}
            >
              {birthYears(now ?? new Date()).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            {ageError ? (
              <span id={ids.yearErr} className={s.fieldError} role="alert">
                {ageError}
              </span>
            ) : null}
          </li>
          <li className={s.row}>
            <label htmlFor={ids.place}>{own ? t('fam.add.where', { name: own }) : t('fam.add.whereNoName')}</label>
            <select id={ids.place} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value as PlaceCode })}>
              {PLACES.map((p) => (
                <option key={p.code} value={p.code}>
                  {placeName(t, p.code)}
                </option>
              ))}
            </select>
          </li>
        </ul>
        <div aria-live="polite" className={s.footer}>
          <p>{hints.place}</p>
        </div>
      </div>

      <div className={s.group}>
        <ul className={s.cells}>
          <li className={s.row}>
            <label htmlFor={ids.lang}>{t('fam.add.language')}</label>
            <select id={ids.lang} value={f.language} aria-describedby={ids.langHint} onChange={(e) => setF({ ...f, language: e.target.value as NewChild['language'] })}>
              <option value="en-CA">{t('fam.add.lang.en')}</option>
              <option value="fr-CA">{t('fam.add.lang.fr')}</option>
            </select>
          </li>
        </ul>
        <p id={ids.langHint} className={s.footer}>
          {t('fam.add.languageHint')}
        </p>
      </div>

      <fieldset className={s.colors}>
        <legend className={s.legend}>{t('fam.add.color')}</legend>
        <div className={s.swatches}>
          {CHILD_COLORS.map((c) => (
            <label key={c} className={s.swatch}>
              <input type="radio" name="color" value={c} checked={f.color === c} onChange={() => setF({ ...f, color: c })} />
              <span className={s.dot} style={{ background: CHILD_COLOR_HEX[c] }} aria-hidden="true" />
              <span>{t(`fam.color.${c}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div aria-live="polite">{hints.age ? <p className={s.hint}>{hints.age}</p> : null}</div>
      {full ? (
        <p className={s.problem} role="alert">
          {t('fam.add.full')}
        </p>
      ) : null}
      {refused === 'failed' ? (
        <p className={s.problem} role="alert">
          {t('fam.add.failed')}
        </p>
      ) : null}
      <Button type="submit" variant="primary" className={s.continue} disabled={blocked || busy}>
        {busy ? t('fam.add.saving') : t('fam.add.continue')}
      </Button>
    </form>
  );
}
