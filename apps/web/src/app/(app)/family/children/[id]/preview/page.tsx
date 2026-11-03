'use client';

import { useParams } from 'next/navigation';
import { ChildDayGone } from '@/components/family/ChildDay';
import s from '@/components/family/family.module.css';
import { Resource } from '@/components/ui/DataState';
import { Card, PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { cx } from '@/lib/cx';
import { useT } from '@/lib/i18n';
import { useApi } from '@/lib/useApi';

/** What the child's own app shows (the child page's former "What Maya can see" tab; OK-158 rebuilds it). */
export default function ChildPreviewPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const child = children.data?.find((c) => c.id === id);
  const view = useApi(child ? `family:sees:${id}` : null, (signal) => rd.family.transparency(id, signal));
  if (children.data && !child) return <ChildDayGone />;
  return (
    <Resource {...view} label={t('fam.sees.loading')}>
      {(v) =>
        child ? (
          <div className={s.sees}>
            <PageHeader eyebrow={child.display_name} title={t('fam.sees.title', { name: child.display_name })} />
            <p className={cx('secondary', s.tabIntro)}>{t('fam.sees.intro', { name: child.display_name })}</p>
            <Card tone="ink" className={s.seesCard} label={t('fam.sees.title', { name: child.display_name })}>
              <p className={s.seesKicker}>{t('fam.sees.kicker')}</p>
              <h2 className={s.seesTitle}>{v.teen ? t('fam.sees.headTeen') : t('fam.sees.head')}</h2>
              <h3 className={s.seesSub}>{t('fam.sees.canSee')}</h3>
              <ul className={s.seesList}>
                {v.can_see.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <h3 className={s.seesSub}>{t('fam.sees.never')}</h3>
              <ul className={cx(s.seesList, s.seesNever)}>
                {v.never_sees.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <p className={s.seesFoot}>{v.rules.allow_requests ? t('fam.sees.canAsk') : t('fam.sees.talk')}</p>
            </Card>
          </div>
        ) : null
      }
    </Resource>
  );
}
