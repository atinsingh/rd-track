'use client';

import type { ActivityCategoryDTO } from '@openkin/contracts';
import { activityFooter, categoryBarText, teenBadge, teenBlockedLine, teenEmpty, teenIntro, teenTotal } from '@/lib/activity';
import { useT, type MessageKey } from '@/lib/i18n';
import { durationText } from '@/lib/rules';
import { ActivityFooter } from './Activity';
import { DaySection } from './ChildDay';
import s from './childDay.module.css';

/**
 * A teen's activity (OK-138; FR-44, FR-5; board TeenActivity.dc.html): "TEEN · 15", what the
 * parents see since the teen age, the total against the budget, each category with its time and
 * a bar whose text value is in its name, and the blocked tries as a count only — no app, site,
 * title or blocked category, which the category DTO cannot carry. The board's "Talk about it with
 * Sam" link waits for its tips page (stretch OK-182) and is not drawn.
 */
export function TeenActivityView({ name, activity }: { name: string; activity: ActivityCategoryDTO }) {
  const t = useT();
  const empty = teenEmpty(activity);
  return (
    <>
      <p className={s.controls}>
        <span className={s.badge}>{teenBadge(t, activity)}</span>
      </p>
      <p className={s.intro}>{teenIntro(t, name, activity)}</p>
      <DaySection title={activity.range === 'today' ? t('fam.act.today') : t('fam.act.week')}>
        <div className={s.cell}>
          <p className={s.big}>{teenTotal(t, activity)}</p>
        </div>
      </DaySection>
      <DaySection title={t('fam.day.categories')}>
        {empty || activity.categories.length === 0 ? (
          <p className={s.empty}>{activity.range === 'today' ? t('fam.act.empty') : t('fam.act.emptyWeek')}</p>
        ) : (
          <ul className={s.rows} aria-label={t('fam.day.categories')}>
            {activity.categories.map((c) => (
              <li key={c.category}>
                <span className={s.rowMain}>
                  <span className={s.rowName}>{t(`fam.category.${c.category}` as MessageKey)}</span>
                  <span className={s.bar} role="img" aria-label={categoryBarText(t, c)}>
                    <span className={s.barFill} style={{ width: `${c.pct}%` }} />
                  </span>
                </span>
                <span className={s.rowTime}>{durationText(t, c.minutes)}</span>
              </li>
            ))}
          </ul>
        )}
      </DaySection>
      <DaySection title={t('fam.act.blockedTitle')}>
        <p className={s.empty}>{teenBlockedLine(t, name, activity)}</p>
      </DaySection>
      <ActivityFooter lines={activityFooter(t, name, activity)} />
    </>
  );
}
