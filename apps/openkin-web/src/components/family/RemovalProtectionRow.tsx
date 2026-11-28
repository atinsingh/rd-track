'use client';

import { InsetGroupedRow, InsetGroupedSection } from '@/components/hig/InsetGrouped';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { protectionSummaryLabel } from '@/lib/removal';
import { useApi } from '@/lib/useApi';

/**
 * Rules › Removal protection (OK-164 AC5; the Rules board's last row): "On for 2 of 3 devices",
 * linking to the Removal protection screen. Also on Connect, which leads to Protection (AC1).
 */
export function RemovalProtectionRow() {
  const t = useT();
  const devices = useApi('family:devices', (signal) => rd.family.devices(signal));
  return (
    <InsetGroupedSection title={t('rp.rules.section')}>
      <InsetGroupedRow label={t('rp.rules.row')} detail={devices.data ? protectionSummaryLabel(t, devices.data.items) : null} href="/family/protection" />
    </InsetGroupedSection>
  );
}
