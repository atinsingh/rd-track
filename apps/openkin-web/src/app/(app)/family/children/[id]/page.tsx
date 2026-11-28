'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { ChildDayGone, ChildDayView } from '@/components/family/ChildDay';
import { ErrorState, Loading } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { useApi } from '@/lib/useApi';

/** The child page's old tabs (before OK-131) now live on their own pages. */
const OLD_TABS: Record<string, (id: string) => string> = {
  rules: (id) => `/family/rules?child=${id}`,
  sees: (id) => `/family/children/${id}/preview`,
  settings: (id) => `/family/children/${id}/settings`,
};

/**
 * A child's day (OK-131; FR-32; board ChildDay.dc.html), opened from Today (OK-121), on
 * `GET /v1/family/children/:id/day` (OK-130): the server shapes it by tier.
 */
export default function ChildDayPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { timezone } = useMe();
  const old = params.get('tab');
  const redirect = old ? OLD_TABS[old] : undefined;
  useEffect(() => {
    if (redirect) router.replace(redirect(id));
  }, [redirect, id, router]);

  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const child = children.data?.find((c) => c.id === id);
  const day = useApi(child && !redirect ? `family:day:${id}` : null, (signal) => rd.family.day(id, signal));

  if ((children.data && !child) || day.error?.status === 404) return <ChildDayGone />;
  if (children.error) return <ErrorState error={children.error} onRetry={children.reload} />;
  if (day.error) return <ErrorState error={day.error} onRetry={day.reload} />;
  if (child && day.data) return <ChildDayView child={child} day={day.data} tz={timezone} />;
  return <Loading label={child ? t('fam.day.loading', { name: child.display_name }) : t('fam.today.loadingFamily')} />;
}
