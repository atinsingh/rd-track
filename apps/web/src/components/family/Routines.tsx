'use client';

import { useId } from 'react';
import { WEEKDAYS, type FamilyRules, type PartialFamilyRules, type Routine } from '@openkin/contracts';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { crossesMidnight } from '@/lib/family';
import type { Translate } from '@/lib/i18n';
import { clockLabel, dayName, removeRoutine, resetRoutine, routineDiffers, routineProblem, routineSummary, toggleDay, updateRoutine } from '@/lib/routines';
import { addApp, addError, appName } from '@/lib/webRules';
import { ListEditor } from './ListEditor';
import { RuleRow } from './WebRules';
import s from './ruleRows.module.css';

/** Apps a routine may allow (the contract's bound). */
const MAX_ROUTINE_APPS = 50;

/**
 * One routine as a row of the board (OK-127; Rules.dc.html "Bedtime — Every day, 8:30 pm –
 * 7:00 am"): on a child's tab "<Name> differs" and Reset to family when the child's differs from
 * the family's. Its editor: the name, native time inputs (Starts, Ends; the error when they are
 * equal, AC3), the days as a group of toggle buttons with `aria-pressed` (AC6), the calls line
 * (Q-16, AC5) and the apps allowed during it.
 */
export function RoutineRule({
  t,
  locale,
  routine: r,
  doc,
  base,
  mode,
  childName,
  open,
  onToggle,
  onChange,
  disabled,
}: {
  t: Translate;
  locale: string;
  routine: Routine;
  doc: PartialFamilyRules;
  base: FamilyRules;
  mode: 'family' | 'child';
  childName?: string;
  open: boolean;
  onToggle: () => void;
  onChange: (doc: PartialFamilyRules) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const update = (patch: Partial<Routine>) => onChange(updateRoutine(doc, base, r.id, patch));
  const problem = routineProblem(r);
  return (
    <RuleRow
      t={t}
      title={r.name}
      detail={routineSummary(t, r, locale)}
      editLabel={t('fam.routine.edit', { name: r.name })}
      open={open}
      onToggle={onToggle}
      differs={mode === 'child' && routineDiffers(doc, base, r.id)}
      childName={childName}
      onReset={() => onChange(resetRoutine(doc, base, r.id))}
      disabled={disabled}
    >
      <TextField label={t('fam.rules.routineName')} value={r.name} maxLength={60} disabled={disabled} onChange={(e) => update({ name: e.target.value })} />
      <div className={s.times}>
        <TextField label={t('fam.routine.starts')} type="time" value={r.start} disabled={disabled} onChange={(e) => e.target.value && update({ start: e.target.value })} />
        <TextField
          label={t('fam.routine.ends')}
          type="time"
          value={r.end}
          error={problem ? t('fam.routine.sameTimes') : null}
          disabled={disabled}
          onChange={(e) => e.target.value && update({ end: e.target.value })}
        />
      </div>
      {!problem && crossesMidnight(r) ? <p className={s.note}>{t('fam.rules.overnight', { end: clockLabel(r.end, locale) })}</p> : null}
      <div role="group" aria-label={t('fam.routine.days', { name: r.name })} className={s.days} id={`${id}-days`}>
        {WEEKDAYS.map((d) => {
          const on = r.days.includes(d);
          return (
            <button
              key={d}
              type="button"
              className={s.day}
              aria-pressed={on}
              // A routine needs at least one day.
              disabled={disabled || (on && r.days.length === 1)}
              onClick={() => update({ days: toggleDay(r, d).days })}
            >
              {/* Named by the full day ("lundi"), shown short ("lun."): no aria-label, so the name is the content. */}
              <span aria-hidden="true">{dayName(d, locale)}</span>
              <span className="visually-hidden">{dayName(d, locale, 'long')}</span>
            </button>
          );
        })}
      </div>
      <p className={s.note}>{t('fam.routine.calls')}</p>
      <ListEditor
        t={t}
        label={t('fam.routine.allowList', { name: r.name })}
        hint={t('fam.routine.allowHint')}
        items={r.allow_apps}
        display={appName}
        empty={t('fam.apps.noApps')}
        disabled={disabled}
        onAdd={(input) => {
          const res = addApp(r.allow_apps, input, []);
          if (!res.ok) return addError(t, res, 'app');
          if (res.items.length > MAX_ROUTINE_APPS) return t('fam.routine.tooManyApps', { n: MAX_ROUTINE_APPS });
          update({ allow_apps: res.items });
          return { added: res.added };
        }}
        onRemove={(app) => update({ allow_apps: r.allow_apps.filter((x) => x !== app) })}
      />
      <div>
        <Button size="sm" variant="quiet" disabled={disabled} onClick={() => onChange(removeRoutine(doc, base, r.id))}>
          {t('fam.rules.removeRoutine', { name: r.name })}
        </Button>
      </div>
    </RuleRow>
  );
}
