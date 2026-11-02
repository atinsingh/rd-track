'use client';

import type { TodayDTO } from '@openkin/contracts';
import { InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { useT } from '@/lib/i18n';
import { waitingRequests } from '@/lib/today';
import s from './today.module.css';

/**
 * What Today's Answer opens until OK-124 builds Requests and alerts: the open requests, read-only,
 * with the one Answer named marked as current. Same words as the Today banner (one source).
 */
export function RequestsWaitingList({ today, selected }: { today: TodayDTO; selected: string | null }) {
  const t = useT();
  const waiting = waitingRequests(t, today);
  return (
    <InsetGroupedSection title={t('fam.today.waiting')} footer={t('fam.requests.soon')}>
      {waiting.length === 0 ? (
        <li className={s.requestRow}>{t('fam.requests.none')}</li>
      ) : (
        waiting.map((w) => (
          <li key={w.id} className={s.requestRow} aria-current={w.id === selected ? 'true' : undefined}>
            <span className={s.requestTitle}>{w.title}</span>
            {w.note ? <span className={s.requestNote}>{w.note}</span> : null}
          </li>
        ))
      )}
    </InsetGroupedSection>
  );
}
