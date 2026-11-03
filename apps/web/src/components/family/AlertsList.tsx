'use client';

import { useId } from 'react';
import type { AlertDTO } from '@openkin/contracts';
import { alertText, alertTime, groupAlerts } from '@/lib/alerts';
import { useT } from '@/lib/i18n';
import s from './requests.module.css';

/** A child as an alert row names them: their name (the dot's text) and colour. */
export interface AlertChild {
  name: string;
  color: string;
}

/**
 * The alerts list of Requests and alerts (OK-135 AC3, AC4, AC7; board Requests.dc.html "Earlier
 * today"): a region "Alerts", grouped by day, newest first. Each alert is a list item with the
 * child's coloured dot (an image named by the child: its text equivalent), a title and body from
 * its read-time shape (a teen's in category form), and a `time`. "Show earlier" loads the next
 * page (`before=`). The alert a bell item opened (`?alert=`) is marked `aria-current`.
 */
export function AlertsList({
  items,
  childOf,
  tz,
  locale,
  now,
  more,
  loadingMore,
  onMore,
  selected = null,
}: {
  items: readonly AlertDTO[];
  childOf: (id: string) => AlertChild;
  tz: string;
  locale: string;
  now: number;
  /** There is a next page. */
  more: boolean;
  loadingMore: boolean;
  onMore: () => void;
  selected?: string | null;
}) {
  const t = useT();
  const id = useId();
  if (!items.length) return null;
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={s.sectionHeader}>
        {t('fam.alerts.title')}
      </h2>
      {groupAlerts(t, items, tz, now).map((g) => (
        <div key={g.key} className={s.alertDay}>
          <h3 className={s.dayHeader}>{g.label}</h3>
          <ul className={s.rows}>
            {g.items.map((a) => {
              const child = childOf(a.child_id);
              const { title, body } = alertText(t, a, child.name, tz, locale);
              return (
                <li key={a.id} className={s.row} data-alert-id={a.id} aria-current={a.id === selected ? 'true' : undefined}>
                  <span className={s.dot} style={{ background: child.color }} role="img" aria-label={child.name} />
                  <span className={s.rowText}>
                    <span className={s.rowTitle}>{title}</span>
                    {body ? <span className={s.rowDetail}>{body}</span> : null}
                  </span>
                  <time dateTime={a.created_at} className={s.rowTime}>
                    {alertTime(a, tz, locale)}
                  </time>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {more ? (
        <p className={s.more}>
          <button type="button" className={s.plain} onClick={onMore} disabled={loadingMore}>
            {loadingMore ? t('fam.alerts.loadingMore') : t('fam.alerts.more')}
          </button>
        </p>
      ) : null}
    </section>
  );
}
