'use client';

import { useSearchParams } from 'next/navigation';
import { RequestsWaitingList } from '@/components/family/RequestsWaiting';
import { TodayError } from '@/components/family/TodayView';
import { Loading } from '@/components/ui/DataState';
import { PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { formatTodayDate } from '@/lib/today';
import { useApi } from '@/lib/useApi';

/**
 * Requests and alerts, where Today's Answer goes (`?request=<id>`). OK-124 builds the screen that
 * answers (next sprint); until then this page shows what is waiting, read-only, from Today's own
 * DTO, so the banner's link never lands on a missing page.
 */
export default function RequestsPage() {
  const t = useT();
  const selected = useSearchParams().get('request');
  const today = useApi('family:today', (signal) => rd.family.todayAll(signal));
  return (
    <>
      <PageHeader eyebrow={today.data ? formatTodayDate(today.data.date) : t('fam.nav.group')} title={t('fam.requests.title')} />
      {today.data ? (
        <RequestsWaitingList today={today.data} selected={selected} />
      ) : today.error ? (
        <TodayError onRetry={today.reload} />
      ) : (
        <Loading />
      )}
    </>
  );
}
