'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ChildDTO } from '@openkin/contracts';
import { ChildDayGone } from '@/components/family/ChildDay';
import { ChildForm } from '@/components/family/ChildBits';
import s from '@/components/family/family.module.css';
import { Button } from '@/components/ui/Button';
import { ActionError, Resource } from '@/components/ui/DataState';
import { TextField } from '@/components/ui/Field';
import { Card, PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { announceFamilyChanged } from '@/lib/events';
import { useT } from '@/lib/i18n';
import { useAction, useApi } from '@/lib/useApi';

/** A child's settings: the profile and removing the child (the child page's former Settings tab; OK-158 rebuilds it). */
function Settings({ child, reload }: { child: ChildDTO; reload: () => void }) {
  const t = useT();
  const router = useRouter();
  const remove = useAction();
  const [confirm, setConfirm] = useState('');
  return (
    <div className={s.detailGrid}>
      <Card title={t('fam.child.profile')}>
        <ChildForm
          key={`${child.display_name}-${child.birth_year}-${child.birth_month}-${child.region}-${child.color}`}
          initial={{ display_name: child.display_name, birth_year: child.birth_year, birth_month: child.birth_month, region: child.region, color: child.color }}
          submitLabel={t('common.save')}
          busyLabel={t('common.saving')}
          onSubmit={async (input) => {
            await rd.family.updateChild(child.id, input);
            announceFamilyChanged();
            reload();
          }}
        />
      </Card>
      <Card title={t('fam.child.removeTitle', { name: child.display_name })}>
        <p className="small secondary">{t('fam.child.removeBody', { name: child.display_name })}</p>
        <TextField label={t('fam.child.removeConfirm', { name: child.display_name })} value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} />
        <ActionError error={remove.error} />
        <div className={s.formButtons}>
          <Button
            variant="danger"
            disabled={confirm.trim() !== child.display_name || remove.busy}
            onClick={async () => {
              const ok = await remove.run(() => rd.family.removeChild(child.id, confirm.trim()));
              if (ok) {
                announceFamilyChanged();
                router.push('/family');
              }
            }}
          >
            {remove.busy ? t('fam.child.removing') : t('fam.child.remove', { name: child.display_name })}
          </Button>
        </div>
      </Card>
    </div>
  );
}

export default function ChildSettingsPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const child = children.data?.find((c) => c.id === id);
  if (children.data && !child) return <ChildDayGone />;
  return (
    <Resource {...children} label={t('fam.today.loadingFamily')}>
      {() =>
        child ? (
          <>
            <PageHeader eyebrow={child.display_name} title={t('fam.day.settings', { name: child.display_name })} />
            <Settings child={child} reload={children.reload} />
          </>
        ) : null
      }
    </Resource>
  );
}
