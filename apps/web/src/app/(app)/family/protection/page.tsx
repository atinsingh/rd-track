'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { FamilyDeviceDTO } from '@openkin/contracts';
import { AllowRemovalSheet, type AllowChoice } from '@/components/family/AllowRemovalSheet';
import { ProtectionList } from '@/components/family/ProtectionList';
import { useStepUp } from '@/components/family/StepUpSheet';
import s from '@/components/family/protection.module.css';
import { Button } from '@/components/ui/Button';
import { ActionError, Resource } from '@/components/ui/DataState';
import { Dialog } from '@/components/ui/Dialog';
import { PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { isConsentLocked, removalReview } from '@/lib/removal';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { useAction, useApi } from '@/lib/useApi';

/**
 * Removal protection (OK-164 AC1, AC3, AC5; PRD FR-7, FR-87; the Protection board): each
 * child's devices with their protection, a switch per device behind a confirmation that names
 * it, "Allow removal" and the one-time parent code. The three changes go through "Confirm it's
 * you" when the parent's sign-in is more than 5 minutes old. Opened from a removal request's
 * Review (`?device=&request=`, CCc-6), the Allow sheet opens on that device and its approval or
 * code view answers the request.
 */
export default function ProtectionPage() {
  const t = useT();
  const { timezone } = useMe();
  const devices = useApi('family:devices', (signal) => rd.family.devices(signal));
  const stepUp = useStepUp();
  const toggle = useAction();
  const [confirm, setConfirm] = useState<{ device: FamilyDeviceDTO; next: 'on' | 'off' } | null>(null);
  const [allow, setAllow] = useState<{ device: FamilyDeviceDTO; choice: AllowChoice; requestId?: string } | null>(null);
  // Review (CCc-6): open the sheet once on the request's device, when the list has it.
  const review = removalReview(useSearchParams());
  const [reviewed, setReviewed] = useState(false);
  const target = !reviewed && review && devices.data ? devices.data.items.find((d) => d.id === review.deviceId) : undefined;
  if (target) {
    setReviewed(true);
    setAllow({ device: target, choice: 'allow', ...(review?.requestId ? { requestId: review.requestId } : {}) });
  }
  const [notice, setNotice] = useState<string | null>(null);

  const change = async () => {
    if (!confirm) return;
    const { device, next } = confirm;
    setConfirm(null);
    setNotice(null);
    const out = await toggle.run(async () => {
      try {
        return await stepUp.run(() => rd.family.setRemovalProtection(device.id, next));
      } catch (e) {
        // Consent was lost since the page loaded (403 consent_required): say why, show the lock.
        if (isConsentLocked(e)) return 'locked' as const;
        throw e;
      }
    });
    if (out === 'locked') {
      setNotice(t('rp.locked'));
      devices.reload();
    } else if (out?.done) {
      setNotice(t(next === 'on' ? 'rp.changed.on' : 'rp.changed.off', { device: device.name }));
      devices.reload();
    }
  };

  return (
    <>
      <PageHeader eyebrow={t('fam.nav.group')} title={t('rp.title')} description={t('rp.description')} />
      <p className={s.notice} role="status">
        {notice}
      </p>
      <ActionError error={toggle.error} />
      <Resource {...devices} label={t('rp.loading')}>
        {(d) => (
          <ProtectionList
            devices={d.items}
            locked={d.protection_locked}
            tz={timezone}
            onToggle={(device, next) => setConfirm({ device, next })}
            onAllow={(device) => setAllow({ device, choice: 'allow' })}
            onShowCode={(device) => setAllow({ device, choice: 'code' })}
          />
        )}
      </Resource>
      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        size="sm"
        title={confirm ? t(confirm.next === 'on' ? 'rp.confirmOn.title' : 'rp.confirmOff.title', { device: confirm.device.name }) : ''}
        description={
          confirm ? t(confirm.next === 'on' ? 'rp.confirmOn.body' : 'rp.confirmOff.body', { device: confirm.device.name, name: confirm.device.child_name }) : undefined
        }
        footer={
          <>
            <Button variant="quiet" onClick={() => setConfirm(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant={confirm?.next === 'off' ? 'danger' : 'primary'} onClick={change}>
              {confirm?.next === 'off' ? t('rp.turnOff') : t('rp.turnOn')}
            </Button>
          </>
        }
      />
      <AllowRemovalSheet
        device={allow?.device ?? null}
        initialChoice={allow?.choice ?? 'allow'}
        requestId={allow?.requestId}
        tz={timezone}
        run={stepUp.run}
        onClose={() => setAllow(null)}
        onChanged={devices.reload}
      />
      {stepUp.sheet}
    </>
  );
}
