'use client';

import { useEffect, useMemo } from 'react';
import { TodayError, TodayView } from '@/components/family/TodayView';
import { Loading } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { useOnline } from '@/lib/offline';
import { onBecameVisible } from '@/lib/today';
import { useApi } from '@/lib/useApi';

/**
 * Today (OK-121; FR-31; board ParentToday.dc.html): every child's day from one call,
 * `GET /v1/family/today` (OK-120). It loads on open and once each time the page comes back into
 * view (AC6). Offline, the shell shows the cached Today with the same view (OK-149).
 */
export default function FamilyToday() {
  const t = useT();
  const { timezone } = useMe();
  const online = useOnline();
  const today = useApi('family:today', (signal) => rd.family.todayAll(signal));
  // The age is on the children list, not on Today; the cards show without it until it comes.
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const ages = useMemo(() => Object.fromEntries((children.data ?? []).map((c) => [c.id, c.age])), [children.data]);
  const { reload } = today;
  useEffect(() => onBecameVisible(document, reload), [reload]);

  if (today.data) return <TodayView today={today.data} ages={ages} timezone={timezone} offline={!online} />;
  if (today.error) return <TodayError onRetry={reload} />;
  return <Loading label={t('fam.today.loadingFamily')} />;
}
