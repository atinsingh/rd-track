'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ChildDayGone } from '@/components/family/ChildDay';
import { ChildProfileForm, PendingChangeBanner, RemoveChild, TimezoneNote, WhoLookedSection } from '@/components/family/ChildSettings';
import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { ActionError, ErrorState, Loading } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { useAction, useApi } from '@/lib/useApi';

/**
 * A child's settings (OK-158; FR-14, FR-47, FR-2, FR-4; not on a board, annotated O-7): the
 * downgrade waiting to apply (OK-142a), the profile (name, colour, language, time zone, birth
 * month and year, place), who looked (OK-132), the preview of the child's own screen, and
 * removing the child (OK-144b).
 */
export default function ChildSettingsPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const { timezone } = useMe();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const child = children.data?.find((c) => c.id === id);
  const views = useApi(child ? `family:views:${id}` : null, (signal) => rd.family.views(id, signal));
  const cancel = useAction();

  if (children.data && !child) return <ChildDayGone />;
  if (children.error) return <ErrorState error={children.error} onRetry={children.reload} />;
  if (!child) return <Loading label={t('fam.today.loadingFamily')} />;
  const name = child.display_name;
  return (
    <>
      <LargeTitleHeader eyebrow={<Link href={`/family/children/${child.id}`}>{t('fam.set.backToDay', { name })}</Link>} title={t('fam.set.title', { name })} />
      {child.pending_change ? (
        <PendingChangeBanner
          name={name}
          pending={child.pending_change}
          tz={timezone}
          busy={cancel.busy}
          onCancel={async () => {
            const ok = await cancel.run(() => rd.family.cancelPendingChange(child.id));
            if (ok !== undefined) children.reload();
          }}
        />
      ) : null}
      <ActionError error={cancel.error} />
      <TimezoneNote child={child} />
      <ChildProfileForm key={child.id} child={child} onSaved={() => children.reload()} />
      {views.data ? (
        <WhoLookedSection name={name} items={views.data.items} tz={timezone} />
      ) : views.error ? (
        <ErrorState error={views.error} onRetry={views.reload} />
      ) : (
        <Loading label={t('fam.set.looked')} />
      )}
      <InsetGroupedSection title={t('fam.set.preview', { name })} footer={t('fam.set.previewFooter', { name })}>
        <InsetGroupedRow href={`/family/children/${child.id}/preview`} label={t('fam.set.previewLink', { name })} />
      </InsetGroupedSection>
      <RemoveChild child={child} />
    </>
  );
}
