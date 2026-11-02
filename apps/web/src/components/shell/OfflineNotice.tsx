'use client';

import { Banner } from '@/components/ui/Layout';
import { useT } from '@/lib/i18n';
import { offlineAsOf } from '@/lib/offline';

/**
 * The offline banner (OK-149 AC4; PRD §5 "Parent offline"): Today is the saved copy, as of
 * when it was saved, and nothing can be changed until the network is back.
 */
export function OfflineNotice({ savedAt, timezone }: { savedAt: string | null; timezone: string }) {
  const t = useT();
  return (
    <Banner tone="warn" role="status" title={savedAt ? t('offline.asOf', { time: offlineAsOf(savedAt, timezone) }) : t('offline.title')}>
      {t('offline.noWrites')}
    </Banner>
  );
}
