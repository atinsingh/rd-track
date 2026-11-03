'use client';

import { useRef, type KeyboardEvent } from 'react';
import type { ActivityDetailDTO, ActivityRange } from '@openkin/contracts';
import { Segmented } from '@/components/ui/Field';
import { activityEmpty, activityFooter, appMeta, siteMeta, siteTime, type SiteRules } from '@/lib/activity';
import { useT } from '@/lib/i18n';
import { durationText, tabAfterKey } from '@/lib/rules';
import s from './childDay.module.css';

export type ActivityTab = 'sites' | 'apps';
const TABS: ActivityTab[] = ['sites', 'apps'];
const tabId = (k: ActivityTab) => `activity-tab-${k}`;
const panelId = (k: ActivityTab) => `activity-panel-${k}`;

/** Today | 7 days (OK-137 AC2): native radios, so the selected one is announced and the arrow keys work. */
export function ActivityRangeSwitch({ value, onChange }: { value: ActivityRange; onChange: (r: ActivityRange) => void }) {
  const t = useT();
  return (
    <Segmented
      legend={t('fam.act.range')}
      name="activity-range"
      value={value}
      onChange={onChange}
      options={[
        { value: 'today', label: t('fam.act.today') },
        { value: '7d', label: t('fam.act.week') },
      ]}
    />
  );
}

/** The footer (FR-46): from which devices, what the platforms keep, that the child sees the same list. */
export function ActivityFooter({ lines }: { lines: string[] }) {
  return <p className={s.footer}>{lines.join(' ')}</p>;
}

/**
 * Under 13 (OK-137; FR-43; board Activity.dc.html): Websites | Apps and social as a tablist (the
 * board's YouTube tab waits for the titles flag, stretch OK-180, and Social is merged with the
 * apps; S2-24). Each site: its domain, category and note ("Search · SafeSearch on", "Games ·
 * 2 tries"), "Blocked" as text, and its time; each app: its name, category and time.
 */
export function ActivityDetailView({
  name,
  activity,
  rules,
  tab,
  onTab,
}: {
  name: string;
  activity: ActivityDetailDTO;
  rules: SiteRules;
  tab: ActivityTab;
  onTab: (tab: ActivityTab) => void;
}) {
  const t = useT();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = tabAfterKey(index, e.key, TABS.length);
    if (next === null) return;
    e.preventDefault();
    onTab(TABS[next]!);
    refs.current[next]?.focus();
  };
  const label = (k: ActivityTab) => (k === 'sites' ? t('fam.act.sites') : t('fam.act.apps'));
  const empty = activityEmpty(activity);
  return (
    <>
      <div role="tablist" aria-label={t('fam.act.tabs', { name })} className={s.tabs}>
        {TABS.map((k, i) => (
          <button
            key={k}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            id={tabId(k)}
            aria-selected={tab === k}
            aria-controls={panelId(k)}
            tabIndex={tab === k ? 0 : -1}
            className={s.tab}
            onClick={() => onTab(k)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {label(k)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)} className={s.panel}>
        {empty ? (
          <p className={s.empty}>{activity.range === 'today' ? t('fam.act.empty') : t('fam.act.emptyWeek')}</p>
        ) : tab === 'sites' ? (
          activity.sites.length === 0 ? (
            <p className={s.empty}>{t('fam.act.noSites')}</p>
          ) : (
            <ul className={s.rows}>
              {activity.sites.map((site) => (
                <li key={site.domain}>
                  <span className={s.rowMain}>
                    <span className={s.rowName}>{site.domain}</span>
                    <span className={s.rowNote}>{siteMeta(t, site, rules)}</span>
                  </span>
                  {site.blocked ? <span className={s.blocked}>{t('fam.act.blocked')}</span> : <span className={s.rowTime}>{siteTime(t, site)}</span>}
                </li>
              ))}
            </ul>
          )
        ) : activity.apps.length === 0 ? (
          <p className={s.empty}>{t('fam.act.noApps')}</p>
        ) : (
          <ul className={s.rows}>
            {activity.apps.map((a) => (
              <li key={a.app_id}>
                <span className={s.rowMain}>
                  <span className={s.rowName}>{a.name}</span>
                  <span className={s.rowNote}>{appMeta(t, a)}</span>
                </span>
                <span className={s.rowTime}>{durationText(t, a.minutes)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ActivityFooter lines={activityFooter(t, name, activity)} />
    </>
  );
}
