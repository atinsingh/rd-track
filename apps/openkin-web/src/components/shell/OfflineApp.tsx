'use client';

import { useEffect, useState } from 'react';
import { Empty, Loading } from '@/components/ui/DataState';
import { useT } from '@/lib/i18n';
import { announceLocale, setLocale } from '@/lib/locale';
import { readCachedToday, readOfflineContext, type CachedToday } from '@/lib/offline';
import { browserTimeZone } from '@/lib/time';
import { OfflineToday } from './OfflineToday';

/**
 * What the signed-in app shows when it can't reach the server at all (OK-149 AC4): the cached
 * Today in the parent's language, or, with nothing saved on this device, a plain notice. It
 * retries as soon as the browser is back online.
 */
export function OfflineApp({ onOnline, className }: { onOnline: () => void; className?: string }) {
  const t = useT();
  const [cached, setCached] = useState<CachedToday | null | undefined>(undefined);
  const [ctx] = useState(readOfflineContext);
  useEffect(() => {
    if (ctx.locale) {
      setLocale(ctx.locale, false);
      announceLocale();
    }
    let live = true;
    void readCachedToday().then((c) => live && setCached(c));
    return () => {
      live = false;
    };
  }, [ctx.locale]);
  useEffect(() => {
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [onOnline]);

  if (cached === undefined)
    return (
      <div className={className}>
        <Loading />
      </div>
    );
  if (!cached)
    return (
      <main className={className}>
        <Empty title={t('offline.nothingSaved')}>{t('offline.nothingSavedBody')}</Empty>
      </main>
    );
  return <OfflineToday today={cached.today} savedAt={cached.savedAt} timezone={ctx.timezone ?? browserTimeZone()} />;
}
