'use client';

import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { ErrorState, Loading } from '@/components/ui/DataState';
import { PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useApi } from '@/lib/useApi';

/**
 * The Family tab (OK-149 AC1): each child, adding a child, connecting a computer, removal
 * protection and the parent's account. OK-158 grows it into the full Family screen (child
 * settings, who looked, preview).
 */
export default function FamilyHubPage() {
  const t = useT();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  return (
    <>
      <PageHeader eyebrow={t('fam.nav.group')} title={t('fam.members.title')} description={t('fam.members.description')} />
      <InsetGroupedSection title={t('fam.nav.children')}>
        {children.data ? (
          children.data.length === 0 ? (
            <InsetGroupedRow label={t('fam.members.none')} />
          ) : (
            children.data.map((c) => (
              <InsetGroupedRow
                key={c.id}
                href={`/family/children/${c.id}`}
                label={c.display_name}
                detail={c.teen ? `${t('fam.child.age', { age: String(c.age) })} · ${t('fam.child.teen')}` : t('fam.child.age', { age: String(c.age) })}
              />
            ))
          )
        ) : (
          // The loading and error states sit in a list item, so the list stays a list.
          <li>{children.error ? <ErrorState error={children.error} onRetry={children.reload} /> : <Loading label={t('fam.today.loadingFamily')} />}</li>
        )}
        <InsetGroupedRow href="/family/children/new" label={t('fam.today.addChild')} />
      </InsetGroupedSection>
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
