'use client';

import { useState } from 'react';
import { FamilyChildrenSection, takeRemovedFlash } from '@/components/family/ChildSettings';
import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { ErrorState, Loading } from '@/components/ui/DataState';
import { Banner, PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useApi } from '@/lib/useApi';

/**
 * The Family tab (OK-149 AC1, OK-158 AC1): each child with initial, colour, name, age and device
 * count (each opens the child's settings), adding a child, connecting a computer, removal
 * protection and the parent's account.
 */
export default function FamilyHubPage() {
  const t = useT();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  // OK-144b AC2: "Maya was removed." after the Remove dialog.
  const [removed] = useState(takeRemovedFlash);
  return (
    <>
      <PageHeader eyebrow={t('fam.nav.group')} title={t('fam.members.title')} description={t('fam.members.description')} />
      {removed ? (
        <div role="status">
          <Banner title={removed} />
        </div>
      ) : null}
      {children.data ? (
        <FamilyChildrenSection kids={children.data} />
      ) : (
        <InsetGroupedSection title={t('fam.nav.children')}>
          {/* The loading and error states sit in a list item, so the list stays a list. */}
          <li>{children.error ? <ErrorState error={children.error} onRetry={children.reload} /> : <Loading label={t('fam.today.loadingFamily')} />}</li>
          <InsetGroupedRow href="/family/children/new" label={t('fam.set.addChild')} />
        </InsetGroupedSection>
      )}
      <InsetGroupedSection title={t('fam.members.devices')}>
        <InsetGroupedRow href="/family/connect" label={t('fam.nav.connect')} />
        <InsetGroupedRow href="/family/protection" label={t('rp.title')} />
      </InsetGroupedSection>
      <InsetGroupedSection title={t('settings.account')}>
        <InsetGroupedRow href="/me/settings" label={t('fam.nav.settings')} />
      </InsetGroupedSection>
    </>
  );
}
