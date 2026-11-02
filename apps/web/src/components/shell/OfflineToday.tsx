'use client';

import Image from 'next/image';
import Link from 'next/link';
import type { ChildCardDTO, TodayDTO } from '@openkin/contracts';
import { TabBar } from '@/components/hig/TabBar';
import { BudgetMeter, ColorDot, NowLines } from '@/components/family/ChildBits';
import f from '@/components/family/family.module.css';
import { Badge, Card, PageHeader } from '@/components/ui/Layout';
import { useT } from '@/lib/i18n';
import { familyTabs } from '@/lib/nav';
import { asChildToday } from '@/lib/offline';
import { formatDayLabel } from '@/lib/time';
import { OfflineNotice } from './OfflineNotice';
import s from './shell.module.css';

/** One child's card, read-only, from the cached Today. A teen's card shows no app (FR-5). */
function OfflineCard({ card, timezone }: { card: ChildCardDTO; timezone: string }) {
  const t = useT();
  const today = asChildToday(card);
  return (
    <Card className={f.childCard} label={card.display_name}>
      <div className={f.childHead}>
        <ColorDot color={card.color} size={14} />
        <h2 className={f.childName}>{card.display_name}</h2>
        {card.tier === 'category' ? <Badge>{t('fam.child.teen')}</Badge> : null}
      </div>
      <BudgetMeter today={today} />
      <NowLines today={today} tz={timezone} />
    </Card>
  );
}

/**
 * Today offline (OK-149 AC4): the app shell without the session (no /v1/me), the offline
 * notice, and the cached Today. Nothing on it writes; the tabs stay, and the worker brings any
 * other family page back here until the network returns.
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
        <PageHeader eyebrow={t('fam.today.eyebrow', { date: formatDayLabel(today.date) })} title={today.family_name} />
        <div className={f.childGrid}>
          {today.children.map((c) => (
            <OfflineCard key={c.child_id} card={c} timezone={timezone} />
          ))}
        </div>
        <p className={f.promise}>{t('fam.today.promise')}</p>
      </main>
    </div>
  );
}
