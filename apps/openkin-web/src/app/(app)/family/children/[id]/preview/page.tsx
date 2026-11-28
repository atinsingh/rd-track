'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ChildDayGone } from '@/components/family/ChildDay';
import { PreviewView } from '@/components/family/ChildSettings';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { ErrorState, Loading } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useApi } from '@/lib/useApi';

/**
 * "Preview what Maya sees" (OK-158 AC5, FR-2): `GET /v1/family/children/:id/transparency`
 * rendered as the child's own app does, in the child's language and age register.
 */
export default function ChildPreviewPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const child = children.data?.find((c) => c.id === id);
  const doc = useApi(child ? `family:sees:${id}` : null, (signal) => rd.family.transparency(id, signal));
  if ((children.data && !child) || doc.error?.status === 404) return <ChildDayGone />;
  if (children.error) return <ErrorState error={children.error} onRetry={children.reload} />;
  if (!child) return <Loading label={t('fam.today.loadingFamily')} />;
  const name = child.display_name;
  return (
    <>
      <LargeTitleHeader eyebrow={<Link href={`/family/children/${child.id}/settings`}>{t('fam.set.title', { name })}</Link>} title={t('fam.prev.title', { name })} />
      {doc.data ? (
        <PreviewView name={name} language={child.language} doc={doc.data} />
      ) : doc.error ? (
        <ErrorState error={doc.error} onRetry={doc.reload} />
      ) : (
        <Loading label={t('fam.prev.loading', { name })} />
      )}
    </>
  );
}
