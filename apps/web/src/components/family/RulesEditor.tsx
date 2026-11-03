'use client';

import { useState, type ReactNode } from 'react';
import { ROUTINE_KINDS, WEEKDAYS, type FamilyRules, type PartialFamilyRules, type Routine, type RoutineKind } from '@openkin/contracts';
import { Button } from '@/components/ui/Button';
import { Checkbox, SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Badge } from '@/components/ui/Layout';
import { cx } from '@/lib/cx';
import {
  crossesMidnight,
  effective,
  inherit,
  isoDay,
  minutesLabel,
  override,
  parseList,
  pauseForAnHour,
  pauseUntilMorning,
  pausedNow,
  routineId,
  sets,
  type RuleField,
} from '@/lib/family';
import { t, useT } from '@/lib/i18n';
import { budgetDays, resetBudgetDay, setBudgetDay } from '@/lib/rules';
import { formatDateTime, formatTime, weekdayLong, weekdayShort } from '@/lib/time';
import { DailyBudget, type DayLabel } from './DailyBudget';
import { AppsRule, WebsitesRule } from './WebRules';
import { appIdFor, appName } from '@/lib/webRules';

/** "07:00" as the locale writes a time of day ("7:00 AM" in English). */
const clockTime = (hhmm: string) => formatTime(`2026-01-05T${hhmm}:00Z`, 'UTC');
import s from './family.module.css';

/** Minutes a parent can pick for an app. */
const BUDGETS = [0, 15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

/**
 * Common apps, offered as examples only: names differ by platform and version. None of them is a
 * seeded teen's app, so the OK-150a DOM sweep can't confuse an example with a teen's detail.
 */
export const APP_EXAMPLES: { name: string; id: string }[] = [
  { name: 'Roblox', id: 'com.roblox.client' },
  { name: 'TikTok', id: 'com.zhiliaoapp.musically' },
  { name: 'Steam', id: 'steam.exe' },
];

export interface RulesEditorProps {
  /** What this document sets. */
  doc: PartialFamilyRules;
  /** What applies to a field the document doesn't set: the defaults, or the family's rules. */
  base: FamilyRules;
  onChange: (doc: PartialFamilyRules) => void;
  /** `child` shows, per field, whether it follows the family rule or is set for this child. */
  mode: 'family' | 'child';
  childName?: string;
  tz: string;
  disabled?: boolean;
  /** Help lines and health sites, refused in the blocked sites before a save (FR-77, OK-128 AC3). */
  protectedDomains?: readonly string[];
  /** Shown after Websites: a child's grants from approved requests (OK-128 AC6). */
  afterWeb?: ReactNode;
}

type OpenRule = 'apps' | 'web' | `routine:${string}` | null;

export function RulesEditor({ doc, base, onChange, mode, childName, tz, disabled, protectedDomains = [], afterWeb }: RulesEditorProps) {
  const tr = useT();
  const [editing, setEditing] = useState(false);
  // One rule's editor open at a time (board: a row opens its detail).
  const [open, setOpen] = useState<OpenRule>(null);
  const toggle = (r: Exclude<OpenRule, null>) => setOpen((o) => (o === r ? null : r));
  const value = <F extends RuleField>(f: F) => effective(doc, base, f);
  const set = <F extends RuleField>(f: F, v: FamilyRules[F]) => onChange(override(doc, f, v));

  const ctx: SectionCtx = { doc, base, onChange, mode, childName, disabled };
  // OK-114: the bars and the per-weekday override (a child sets some days; the rest follow the family).
  const labels: DayLabel[] = WEEKDAYS.map((d) => [d, weekdayShort(isoDay(d)), weekdayLong(isoDay(d))]);

  return (
    <div className={s.rules}>
      <DailyBudget
        t={tr}
        labels={labels}
        days={budgetDays(doc, base, mode)}
        mode={mode}
        childName={childName}
        editing={editing}
        onEdit={setEditing}
        onSet={(d, v) => onChange(setBudgetDay(doc, d, v))}
        onReset={(d) => onChange(resetBudgetDay(doc, d))}
        disabled={disabled}
      />

      <RuleSection ctx={ctx} field="routines" title={t('fam.rules.routines')} intro={t('fam.rules.routinesIntro')}>
        <Routines routines={value('routines')} onChange={(r) => set('routines', r)} />
      </RuleSection>

      <AppsRule
        t={tr}
        doc={doc}
        base={base}
        mode={mode}
        childName={childName}
        open={open === 'apps'}
        onToggle={() => toggle('apps')}
        onChange={onChange}
        disabled={disabled}
        limits={
          <section aria-labelledby="rule-app-limits">
            <h3 id="rule-app-limits" className={s.ruleTitle}>
              {t('fam.rules.appLimits')}
            </h3>
            <p className={cx('small', 'secondary', s.ruleIntro)}>{t('fam.rules.appLimitsIntro')}</p>
            <AppLimits limits={value('app_limits')} onChange={(v) => set('app_limits', v)} />
          </section>
        }
      />

      <WebsitesRule
        t={tr}
        doc={doc}
        base={base}
        mode={mode}
        childName={childName}
        open={open === 'web'}
        onToggle={() => toggle('web')}
        onChange={onChange}
        disabled={disabled}
        protectedDomains={protectedDomains}
      />

      {afterWeb}

      <RuleSection ctx={ctx} field="pause_until" title={t('fam.rules.pause')} intro={t('fam.rules.pauseIntro')}>
        <p className={s.pauseState} role="status">
          {pausedNow(value('pause_until'))
            ? t('fam.rules.pausedUntil', { when: formatDateTime(value('pause_until'), tz) })
            : t('fam.rules.notPaused')}
        </p>
        <div className={s.presets}>
          <Button size="sm" onClick={() => set('pause_until', pauseForAnHour())}>
            {t('fam.rules.pauseHour')}
          </Button>
          <Button size="sm" onClick={() => set('pause_until', pauseUntilMorning(tz))}>
            {t('fam.rules.pauseMorning')}
          </Button>
          <Button size="sm" variant="quiet" disabled={!pausedNow(value('pause_until'))} onClick={() => set('pause_until', null)}>
            {t('fam.rules.resume')}
          </Button>
        </div>
      </RuleSection>

      <RuleSection ctx={ctx} field="allow_requests" title={t('fam.rules.requests')}>
        <Checkbox
          label={t('fam.rules.allowRequests')}
          hint={t('fam.rules.allowRequestsHint')}
          checked={value('allow_requests')}
          onChange={(e) => set('allow_requests', e.target.checked)}
        />
      </RuleSection>
    </div>
  );
}

interface SectionCtx {
  doc: PartialFamilyRules;
  base: FamilyRules;
  onChange: (doc: PartialFamilyRules) => void;
  mode: 'family' | 'child';
  childName?: string;
  disabled?: boolean;
}

/**
 * One rule. In child mode it follows the family until the parent sets it for the child. It is a
 * module-level component, so typing in one of its fields never remounts it.
 */
function RuleSection({ field, title, intro, children, ctx }: { field: RuleField; title: string; intro?: string; children: ReactNode; ctx: SectionCtx }) {
  const { doc, base, onChange, mode, childName, disabled } = ctx;
  const own = mode === 'family' || sets(doc, field);
  return (
    <section className={s.rule} aria-labelledby={`rule-${field}`}>
      <div className={s.ruleHead}>
        <div>
          <h2 id={`rule-${field}`} className={s.ruleTitle}>
            {title}
          </h2>
          {intro ? <p className={cx('small', 'secondary', s.ruleIntro)}>{intro}</p> : null}
        </div>
        {mode === 'child' ? (
          <div className={s.ruleSource}>
            <Badge tone={own ? 'solid' : 'outline'}>{own ? t('fam.rules.setFor', { name: childName ?? '' }) : t('fam.rules.usesFamily')}</Badge>
            <Button size="sm" variant="quiet" disabled={disabled} onClick={() => onChange(own ? inherit(doc, field) : override(doc, field, base[field]))}>
              {own ? t('fam.rules.useFamily') : t('fam.rules.setForAction', { name: childName ?? '' })}
            </Button>
          </div>
        ) : null}
      </div>
      <fieldset className={s.ruleBody} disabled={disabled || !own}>
        <legend className="visually-hidden">{title}</legend>
        {children}
      </fieldset>
    </section>
  );
}

/** A list typed one per line; kept as typed until it changes, so commas and blank lines don't jump. */
function ListField({ label, hint, items, onChange }: { label: string; hint?: string; items: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(items.join('\n'));
  const parsed = parseList(text);
  // The list changed from outside (a preset, "use the family rule"): show it.
  const shown = parsed.join('\n') === items.join('\n') ? text : items.join('\n');
  return (
    <TextArea
      label={label}
      hint={hint}
      rows={3}
      spellCheck={false}
      value={shown}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseList(e.target.value));
      }}
    />
  );
}

function Routines({ routines, onChange }: { routines: Routine[]; onChange: (r: Routine[]) => void }) {
  const t = useT();
  const [kind, setKind] = useState<RoutineKind>('school');
  const kindName = (k: RoutineKind) => t(`fam.routine.${k}`);
  const update = (i: number, patch: Partial<Routine>) => onChange(routines.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => {
    const defaults: Record<RoutineKind, Pick<Routine, 'start' | 'end' | 'days'>> = {
      bedtime: { start: '21:00', end: '07:00', days: [...WEEKDAYS] },
      school: { start: '08:30', end: '15:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
      homework: { start: '16:00', end: '17:30', days: ['mon', 'tue', 'wed', 'thu'] },
      custom: { start: '12:00', end: '13:00', days: [...WEEKDAYS] },
    };
    onChange([...routines, { id: routineId(kind, routines.map((r) => r.id)), kind, name: kindName(kind), allow_apps: [], ...defaults[kind] }]);
  };
  return (
    <div className={s.routines}>
      {routines.length === 0 ? <p className="small secondary">{t('fam.rules.noRoutines')}</p> : null}
      {routines.map((r, i) => (
        <div key={r.id} className={s.routine}>
          <div className={s.routineRow}>
            <TextField label={t('fam.rules.routineName')} value={r.name} maxLength={60} onChange={(e) => update(i, { name: e.target.value })} />
            <TextField label={t('fam.rules.from')} type="time" value={r.start} onChange={(e) => update(i, { start: e.target.value })} />
            <TextField label={t('fam.rules.to')} type="time" value={r.end} onChange={(e) => update(i, { end: e.target.value })} />
          </div>
          <fieldset className={s.dayChips}>
            <legend className="small secondary">{t('fam.rules.on')}</legend>
            {WEEKDAYS.map((d) => {
              const on = r.days.includes(d);
              return (
                <label key={d} className={cx(s.chip, on && s.chipOn)}>
                  <input
                    type="checkbox"
                    checked={on}
                    // A routine needs at least one day.
                    disabled={on && r.days.length === 1}
                    onChange={() => update(i, { days: on ? r.days.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || r.days.includes(x)) })}
                  />
                  {weekdayShort(isoDay(d))}
                </label>
              );
            })}
          </fieldset>
          {crossesMidnight(r) ? <p className="small secondary">{t('fam.rules.overnight', { end: clockTime(r.end) })}</p> : null}
          <ListField
            label={t('fam.rules.routineAllow')}
            hint={t('fam.rules.routineAllowHint')}
            items={r.allow_apps}
            onChange={(v) => update(i, { allow_apps: v })}
          />
          <div>
            <Button size="sm" variant="quiet" onClick={() => onChange(routines.filter((_, j) => j !== i))}>
              {t('fam.rules.removeRoutine', { name: r.name })}
            </Button>
          </div>
        </div>
      ))}
      {routines.length < 10 ? (
        <div className={s.addRow}>
          <SelectField label={t('fam.rules.newRoutine')} value={kind} onChange={(e) => setKind(e.target.value as RoutineKind)}>
            {ROUTINE_KINDS.map((k) => (
              <option key={k} value={k}>
                {kindName(k)}
              </option>
            ))}
          </SelectField>
          <Button onClick={add}>{t('fam.rules.addRoutine')}</Button>
        </div>
      ) : null}
    </div>
  );
}

function AppLimits({ limits, onChange }: { limits: FamilyRules['app_limits']; onChange: (v: FamilyRules['app_limits']) => void }) {
  const t = useT();
  const [app, setApp] = useState('');
  return (
    <div className={s.routines}>
      {limits.length === 0 ? <p className="small secondary">{t('fam.rules.noAppLimits')}</p> : null}
      {limits.length ? (
        <ul className={s.limitList}>
          {limits.map((l, i) => (
            <li key={`${l.app}-${i}`} className={s.limitRow}>
              <span className={s.limitApp}>{appName(l.app)}</span>
              <SelectField
                label={t('fam.rules.perDay', { app: appName(l.app) })}
                value={String(l.minutes)}
                onChange={(e) => onChange(limits.map((x, j) => (j === i ? { ...x, minutes: Number(e.target.value) } : x)))}
              >
                {[...new Set([...BUDGETS, l.minutes])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? t('fam.rules.notAtAll') : minutesLabel(m)}
                    </option>
                  ))}
              </SelectField>
              <Button size="sm" variant="quiet" onClick={() => onChange(limits.filter((_, j) => j !== i))}>
                {t('fam.rules.remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={s.addRow}>
        <TextField label={t('fam.rules.limitApp')} hint={t('fam.rules.limitAppHint')} value={app} spellCheck={false} onChange={(e) => setApp(e.target.value)} />
        <Button
          disabled={!appIdFor(app) || limits.some((l) => l.app === appIdFor(app)) || limits.length >= 100}
          onClick={() => {
            onChange([...limits, { app: appIdFor(app)!, minutes: 60 }]);
            setApp('');
          }}
        >
          {t('fam.rules.addLimit')}
        </Button>
      </div>
    </div>
  );
}
