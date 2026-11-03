'use client';

import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import type { ChildDayDTO } from '@openkin/contracts';
import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { dayDevicesLine, dayMeter, dayTitle, nothingUsed, ruleNoteText, screenTimeText, teenRuleLines } from '@/lib/childDay';
import { useT, type MessageKey } from '@/lib/i18n';
import { durationText } from '@/lib/rules';
import { formatTodayDate } from '@/lib/today';
import s from './childDay.module.css';

/** A titled section of the day: an uppercase Footnote header over its cell or rows. */
export function DaySection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={s.sectionHeader}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * A child's day (OK-131; FR-32, FR-5; board ChildDay.dc.html): screen time against the day's
 * budget with a meter, then Apps today (under 13: each app's rule note and time) or time by
 * category and the rules without per-app minutes (a teen), the devices line, and the links to the
 * child's activity, rules and settings. Pause now, +15 min and the hourly timeline are stretch
 * (FR-27, FR-33, FR-32b) and are not drawn at all.
 */
export function ChildDayView({ child, day, tz, now }: { child: { id: string; display_name: string }; day: ChildDayDTO; tz: string; now?: number }) {
  const t = useT();
  const name = child.display_name;
  const meter = dayMeter(t, day);
  const empty = nothingUsed(day);
  const devices = dayDevicesLine(t, day.devices, tz, now);
  return (
    <>
      <LargeTitleHeader eyebrow={formatTodayDate(day.date)} title={dayTitle(t, name)} />
      <DaySection title={t('fam.day.screenTime')}>
        <div className={s.cell}>
          <p className={s.big}>{screenTimeText(t, day)}</p>
          {meter ? (
            <div
              className={s.meter}
              role="meter"
              aria-label={t('fam.day.meterLabel')}
              aria-valuemin={0}
              aria-valuemax={meter.max}
              aria-valuenow={meter.now}
              aria-valuetext={meter.valueText}
            >
              <span className={s.meterFill} style={{ width: `${meter.max > 0 ? Math.round((meter.now / meter.max) * 100) : 100}%` }} />
            </div>
          ) : null}
          <p className={s.line}>
            {devices || (
              <>
                {t('fam.day.noDevices', { name })} <Link href={`/family/connect?child=${encodeURIComponent(child.id)}`}>{t('fam.nav.connect')}</Link>
              </>
            )}
          </p>
        </div>
      </DaySection>

      {day.tier === 'detail' ? (
        <DaySection title={t('fam.day.apps')}>
          {empty || day.apps.length === 0 ? (
            <p className={s.empty}>{t('fam.day.nothing')}</p>
          ) : (
            <ul className={s.rows} aria-label={t('fam.day.apps')}>
              {day.apps.map((a) => {
                const note = ruleNoteText(t, a.rule_note);
                return (
                  <li key={a.app_id}>
                    <span className={s.rowMain}>
                      <span className={s.rowName}>{a.name}</span>
                      {note ? <span className={s.rowNote}>{note}</span> : null}
                    </span>
                    <span className={s.rowTime}>{durationText(t, a.minutes)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </DaySection>
      ) : (
        <>
          <DaySection title={t('fam.day.categories')}>
            {empty || day.categories.length === 0 ? (
              <p className={s.empty}>{t('fam.day.nothing')}</p>
            ) : (
              <ul className={s.rows} aria-label={t('fam.day.categories')}>
                {day.categories.map((c) => (
                  <li key={c.category}>
                    <span className={s.rowMain}>
                      <span className={s.rowName}>{t(`fam.category.${c.category}` as MessageKey)}</span>
                    </span>
                    <span className={s.rowTime}>{durationText(t, c.minutes)}</span>
                  </li>
                ))}
              </ul>
            )}
          </DaySection>
          <DaySection title={t('fam.day.rules')}>
            <ul className={s.rows} aria-label={t('fam.day.rules')}>
              {(() => {
                const lines = teenRuleLines(t, day.rules);
                return (lines.length ? lines : [t('fam.day.teenNoRules', { name })]).map((l) => (
                  <li key={l}>
                    <span className={s.rowName}>{l}</span>
                  </li>
                ));
              })()}
            </ul>
          </DaySection>
        </>
      )}

      <InsetGroupedSection title={t('fam.day.more', { name })}>
        <InsetGroupedRow href={`/family/children/${child.id}/activity`} label={t('fam.day.activity', { name })} />
        <InsetGroupedRow href={`/family/rules?child=${child.id}`} label={t('fam.day.rulesLink', { name })} />
        <InsetGroupedRow href={`/family/children/${child.id}/settings`} label={t('fam.day.settings', { name })} />
      </InsetGroupedSection>
    </>
  );
}

/** AC5: the child was removed (404), or isn't in this family. */
export function ChildDayGone() {
  const t = useT();
  return (
    <>
      <LargeTitleHeader title={t('fam.day.gone')} />
      <p className={s.line}>
        <Link href="/family">{t('fam.nav.today')}</Link>
      </p>
    </>
  );
}
