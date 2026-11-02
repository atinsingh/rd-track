'use client';

import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { PageHeader } from '@/components/ui/Layout';
import { useT } from '@/lib/i18n';

/**
 * Places before R2 (OK-149 AC2, PRD NFR-21): the tab is there, as on the boards, with a
 * "Coming soon" state. Location and places are E6; the plan-without-location state comes then.
 */
export default function PlacesPage() {
  const t = useT();
  return (
    <>
      <PageHeader eyebrow={t('fam.nav.group')} title={t('fam.places.title')} />
      <InsetGroupedSection label={t('fam.places.title')} footer={t('fam.places.soonBody')}>
        <InsetGroupedRow label={t('fam.places.soon')} />
      </InsetGroupedSection>
    </>
  );
}
