'use client';

import Image from 'next/image';
import Link from 'next/link';
import type { TodayDTO } from '@openkin/contracts';
import { TodayView } from '@/components/family/TodayView';
import { TabBar } from '@/components/hig/TabBar';
import { useT } from '@/lib/i18n';
import { familyTabs } from '@/lib/nav';
import { OfflineNotice } from './OfflineNotice';
import s from './shell.module.css';

/**
 * Today offline (OK-149 AC4): the app shell without the session (no /v1/me), the offline
 * notice, and the cached Today, drawn by the same view as online (OK-121) with nothing that
 * writes (Answer is disabled). The tabs stay, and the worker brings any other family page back
 * here until the network returns. A teen's card shows no app (FR-5): the cached DTO has none.
 */
export function OfflineToday({ today, savedAt, timezone }: { today: TodayDTO; savedAt: string; timezone: string }) {
  const t = useT();
  const tabs = familyTabs('/family');
  return (
    <div className={s.app}>
      <a className={s.skip} href="#main">
        {t('shell.skip')}
      </a>
      <nav className={s.rail} aria-label={t('shell.mainNav')}>
        <div className={s.bar}>
          <Link href="/family" className={s.brand} aria-label={t('shell.home')}>
            <Image className={s.logoLight} src="/brand/openkin-logo-color.svg" alt="" width={112} height={24} unoptimized />
            <Image className={s.logoDark} src="/brand/openkin-logo-reversed.svg" alt="" width={112} height={24} unoptimized />
            <span className={s.product} aria-hidden="true">
              FAMILY
            </span>
          </Link>
        </div>
        <div className={s.drawer}>
          <span className={s.familyName}>{today.family_name}</span>
          <div className={s.nav}>
            <ul className={s.items} aria-label={t('fam.nav.group')}>
              {tabs.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} className={s.link} aria-current={i.current ? 'page' : undefined}>
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <TabBar as="div" className={s.tabs} label={t('fam.tab.label')} items={tabs} />
      </nav>
      <main id="main" className={s.main} tabIndex={-1}>
        <OfflineNotice savedAt={savedAt} timezone={timezone} />
        <TodayView today={today} timezone={timezone} offline />
      </main>
    </div>
  );
}
