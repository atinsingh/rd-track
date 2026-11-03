'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { RequestsScreen } from '@/components/family/RequestsScreen';
import s from '@/components/family/requests.module.css';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { useT } from '@/lib/i18n';

/**
 * Requests and alerts (OK-124; FR-36; board Requests.dc.html), where Today's Answer goes
 * (`?request=<id>`): answer a child's request with an optional note; the bell opens an alert
 * (`?alert=<id>`, OK-134) in the alerts list (OK-135).
 */
export default function RequestsPage() {
  const t = useT();
  const params = useSearchParams();
  const selected = params.get('request');
  return (
    <>
      <Link href="/family" className={s.back} aria-label={t('fam.requests.backLabel')}>
        <svg width="13" height="21" viewBox="0 0 13 21" aria-hidden="true">
          <path d="M11 2 2.5 10.5 11 19" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t('fam.requests.back')}
      </Link>
      <LargeTitleHeader title={t('fam.requests.title')} />
      <RequestsScreen selected={selected} selectedAlert={params.get('alert')} />
    </>
  );
}
