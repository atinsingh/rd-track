import { useId } from 'react';
import type { Weekday } from '@openkin/contracts';
import type { Translate } from '@/lib/i18n';
import { barPercent, budgetLabel, budgetScale, type BudgetDay } from '@/lib/rules';
import s from './rules.module.css';

/** Minutes a parent can pick for a day (null = no limit is offered first). */
export const BUDGET_CHOICES = [0, 15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

/** A weekday with its short name for the bars ("Mon", "lun.") and full name for the editor. */
export type DayLabel = [day: Weekday, short: string, long: string];

/** "Maya differs", announced in full as "Maya differs from the family rule" (AC7). */
export function Differs({ t, name }: { t: Translate; name: string }) {
  return (
    <span className={s.badge}>
      <span aria-hidden="true">{t('fam.rules.differs', { name })}</span>
      <span className="visually-hidden">{t('fam.rules.differsLong', { name })}</span>
    </span>
  );
}

/**
 * "Daily screen time  Edit" (OK-114; board Rules.dc.html): Mon–Sun bars, each with its value as
 * text. On a child's tab, a day the child sets is marked "<Name> differs" and has "Reset to
 * family". Edit opens one select per weekday. Presentational: RulesEditor holds the document.
 */
export function DailyBudget({
  t,
  labels,
  days,
  mode,
  childName = '',
  editing,
  onEdit,
  onSet,
  onReset,
  disabled,
}: {
  t: Translate;
  labels: DayLabel[];
  days: BudgetDay[];
  mode: 'family' | 'child';
  childName?: string;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  onSet: (day: Weekday, minutes: number | null) => void;
  onReset: (day: Weekday) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const scale = budgetScale(days.map((d) => d.minutes));
  const name = (day: Weekday, i: 1 | 2) => labels.find((l) => l[0] === day)?.[i] ?? day;
  const differing = days.filter((d) => d.differs);

  const reset = (d: BudgetDay) => (
    <button type="button" className={s.reset} aria-describedby={`${id}-${d.day}`} disabled={disabled} onClick={() => onReset(d.day)}>
      {t('fam.rules.resetFamily')}
    </button>
  );

  return (
    <section className={s.budget} aria-labelledby={`${id}-h`}>
      <div className={s.budgetHead}>
        <h2 id={`${id}-h`} className={s.sectionHeader}>
          {t('fam.rules.budget')}
        </h2>
        <button
          type="button"
          className={s.edit}
          aria-expanded={editing}
          aria-controls={editing ? `${id}-edit` : undefined}
          aria-label={editing ? t('fam.rules.doneBudget') : t('fam.rules.editBudget')}
          onClick={() => onEdit(!editing)}
        >
          {editing ? t('fam.rules.doneEdit') : t('fam.rules.edit')}
        </button>
      </div>
      <div className={s.card}>
        <ul className={s.bars} aria-labelledby={`${id}-h`}>
          {days.map((d) => (
            <li key={d.day} data-day={d.day} className={s.bar} data-differs={d.differs || undefined}>
              <span aria-hidden="true" data-track className={s.track}>
                <span className={s.fill} style={{ height: `${barPercent(d.minutes, scale)}%` }} data-none={d.minutes === null || undefined} />
              </span>
              <span className={s.dayName}>{name(d.day, 1)}</span>
              <span className={s.dayValue}>{budgetLabel(t, d.minutes)}</span>
              {d.differs ? (
                <>
                  <span aria-hidden="true" className={s.dot} />
                  <span className="visually-hidden">{t('fam.rules.differsLong', { name: childName })}</span>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </div>

      {editing ? (
        <ul id={`${id}-edit`} className={s.rows} aria-label={t('fam.rules.byDay')}>
          {days.map((d) => {
            const options = [...new Set([...BUDGET_CHOICES, ...(d.minutes === null ? [] : [d.minutes])])].sort((a, b) => a - b);
            return (
              <li key={d.day} className={s.row}>
                <label htmlFor={`${id}-${d.day}-v`} id={`${id}-${d.day}`} className={s.rowLabel}>
                  {name(d.day, 2)}
                </label>
                {d.differs ? <Differs t={t} name={childName} /> : null}
                <select
                  id={`${id}-${d.day}-v`}
                  className={s.select}
                  value={d.minutes === null ? 'none' : String(d.minutes)}
                  disabled={disabled}
                  onChange={(e) => onSet(d.day, e.target.value === 'none' ? null : Number(e.target.value))}
                >
                  <option value="none">{t('fam.rules.noLimit')}</option>
                  {options.map((m) => (
                    <option key={m} value={m}>
                      {budgetLabel(t, m)}
                    </option>
                  ))}
                </select>
                {d.differs ? reset(d) : null}
              </li>
            );
          })}
        </ul>
      ) : mode === 'child' && differing.length ? (
        <ul className={s.rows} aria-label={t('fam.rules.byDay')}>
          {differing.map((d) => (
            <li key={d.day} className={s.row}>
              <span id={`${id}-${d.day}`} className={s.rowLabel}>
                {name(d.day, 2)}
              </span>
              <Differs t={t} name={childName} />
              <span className={s.rowValue}>
                {budgetLabel(t, d.minutes)}
                <span className={s.familyValue}>
                  {t('fam.rules.familyValue', {
                    value: budgetLabel(t, d.familyMinutes),
                  })}
                </span>
              </span>
              {reset(d)}
            </li>
          ))}
        </ul>
      ) : null}
      <p className={s.sectionFooter}>{t('fam.rules.budgetIntro')}</p>
    </section>
  );
}
