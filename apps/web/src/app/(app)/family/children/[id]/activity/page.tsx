'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import type { ActivityRange } from '@openkin/contracts';
import { ActivityDetailView, ActivityRangeSwitch, type ActivityTab } from '@/components/family/Activity';
import { ChildDayGone } from '@/components/family/ChildDay';
import s from '@/components/family/childDay.module.css';
import { TeenActivityView } from '@/components/family/TeenActivity';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { ErrorState, Loading } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useApi } from '@/lib/useApi';

/**
 * A child's activity (OK-137 under 13, OK-138 a teen; FR-43, FR-44; boards Activity.dc.html,
 * TeenActivity.dc.html), on `GET /v1/family/children/:id/activity?range=` (OK-136), shaped by
 * tier on the server. Opened from the child's day (OK-131).
 */
export default function ChildActivityPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const [range, setRange] = useState<ActivityRange>('today');
  const [tab, setTab] = useState<ActivityTab>('sites');
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const child = children.data?.find((c) => c.id === id);
  const activity = useApi(child ? `family:activity:${id}:${range}` : null, (signal) => rd.family.activity(id, range, signal));
  // The site lines say SafeSearch and "always allowed" from the child's rules in force (under 13 only).
  const rules = useApi(child && !child.teen ? `family:rules:${id}` : null, (signal) => rd.family.childRules(id, signal));

  if ((children.data && !child) || activity.error?.status === 404) return <ChildDayGone />;
  if (children.error) return <ErrorState error={children.error} onRetry={children.reload} />;
  if (!child) return <Loading label={t('fam.today.loadingFamily')} />;
  const name = child.display_name;
  const web = rules.data?.resolved.web;
  return (
    <>
      <LargeTitleHeader
        eyebrow={<Link href={`/family/children/${child.id}`}>{t('fam.act.backToDay', { name })}</Link>}
        title={t('fam.day.activity', { name })}
      />
      <div className={s.controls}>
        <ActivityRangeSwitch value={range} onChange={setRange} />
      </div>
      {activity.error ? (
        <ErrorState error={activity.error} onRetry={activity.reload} />
      ) : !activity.data ? (
        <Loading label={t('fam.act.loading', { name })} />
      ) : activity.data.tier === 'detail' ? (
        <ActivityDetailView
          name={name}
          activity={activity.data}
          rules={{ safe_search: web?.safe_search ?? false, allowed_domains: web?.allowed_domains ?? [] }}
          tab={tab}
          onTab={setTab}
        />
      ) : (
        <TeenActivityView name={name} activity={activity.data} />
      )}
    </>
  );
}
