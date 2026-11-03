'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AddChildForm } from '@/components/family/AddChildForm';
import s from '@/components/family/requests.module.css';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { Resource } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { defaultPlace } from '@/lib/addChild';
import { announceFamilyChanged } from '@/lib/events';
import { useT } from '@/lib/i18n';
import { useLocale } from '@/lib/locale';
import { useApi } from '@/lib/useApi';

/**
 * Add a child, Step 1 of 3 (OK-141; board AddChild.dc.html). Continue saves the child and goes
 * on to Connect <Name>'s devices, Step 2 of 3 (OK-145, `&setup=1`), then the child's rules.
 */
export default function NewChild() {
  const t = useT();
  const router = useRouter();
  const locale = useLocale();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  return (
    <>
      <Link href="/family" className={s.back} aria-label={t('fam.add.backLabel')}>
        <svg width="13" height="21" viewBox="0 0 13 21" aria-hidden="true">
          <path d="M11 2 2.5 10.5 11 19" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t('fam.add.back')}
      </Link>
      <LargeTitleHeader eyebrow={<span aria-hidden="true">{t('fam.setup.step', { n: 1, total: 3 })}</span>} title={t('fam.add.title')} />
      <Resource {...children} label={t('fam.add.loading')}>
        {(kids) => (
          <AddChildForm
            childCount={kids.length}
            defaultPlace={defaultPlace(kids)}
            parentLocale={locale}
            onSaved={(c) => {
              announceFamilyChanged();
              router.push(`/family/connect?child=${encodeURIComponent(c.id)}&setup=1`);
            }}
          />
        )}
      </Resource>
    </>
  );
}
