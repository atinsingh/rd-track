'use client';

import type { FamilyDeviceDTO, FamilyDevicesResponse } from '@openkin/contracts';
import { InsetGroupedSection } from '@/components/hig/InsetGrouped';
import hig from '@/components/hig/hig.module.css';
import { Button } from '@/components/ui/Button';
import { Empty } from '@/components/ui/DataState';
import { cx } from '@/lib/cx';
import { useT } from '@/lib/i18n';
import { canShowCode, deviceDetail, groupByChild, protectionBadge } from '@/lib/removal';
import s from './protection.module.css';

const GLYPH: Record<string, string> = {
  phone: 'M8 2.5h8A1.5 1.5 0 0 1 17.5 4v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM10.5 18.5h3',
  laptop: 'M5.5 5h13a1 1 0 0 1 1 1v9.5h-15V6a1 1 0 0 1 1-1zM2.5 18.5h19',
  tablet: 'M6 2.5h12A1.5 1.5 0 0 1 19.5 4v16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5zM10.5 18.5h3',
};
const glyphFor = (os: string) => (os === 'ios' ? GLYPH.phone : os === 'android' ? GLYPH.tablet : GLYPH.laptop);

function DeviceIcon({ os }: { os: string }) {
  return (
    <span className={s.icon} aria-hidden="true">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={glyphFor(os)} />
      </svg>
    </span>
  );
}

const Check = () => (
  <svg width="15" height="15" viewBox="0 0 14 14" aria-hidden="true">
    <path d="m2 7.5 3.2 3L12 3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const Chevron = () => (
  <svg className={hig.chevron} width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
    <path d="m1.5 1.5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * The Protection board (OK-164 AC1, AC5): one inset grouped section per child, a row per device
 * with its protection line, "On" or "Turn on", and for a protected device "Allow removal" and
 * "Turn off"; then the parent-code section and the honest footer. Every control names its
 * device. No attempt is ever named (AC6): the rows hold none.
 */
export function ProtectionList({
  devices,
  locked,
  tz,
  now,
  onToggle,
  onAllow,
  onShowCode,
}: {
  devices: FamilyDeviceDTO[];
  locked: FamilyDevicesResponse['protection_locked'];
  tz: string;
  /** For tests; the screen reads the clock. */
  now?: number;
  onToggle: (device: FamilyDeviceDTO, next: 'on' | 'off') => void;
  onAllow: (device: FamilyDeviceDTO) => void;
  onShowCode: (device: FamilyDeviceDTO) => void;
}) {
  const t = useT();
  if (devices.length === 0) {
    return <Empty title={t('rp.none')}>{t('rp.noneBody')}</Empty>;
  }
  const withCode = devices.filter(canShowCode);
  return (
    <div className={s.list}>
      {locked ? (
        <p className={s.locked} role="note">
          {t('rp.locked')}
        </p>
      ) : null}
      {groupByChild(devices).map((g) => (
        <InsetGroupedSection key={g.childId} title={g.childName}>
          {g.devices.map((d) => {
            const on = d.protection === 'protected';
            return (
              <li key={d.id} className={s.device}>
                <div className={s.deviceRow}>
                  <DeviceIcon os={d.os} />
                  <span className={s.deviceText}>
                    <span className={s.deviceName}>{d.name}</span>
                    <span className={s.deviceDetail}>{deviceDetail(t, d, tz, now)}</span>
                  </span>
                  {on && protectionBadge(d) === 'unsupported' ? (
                    <span className={s.unsupported}>{t('rp.badge.unsupported')}</span>
                  ) : on ? (
                    <span className={s.on}>
                      <Check />
                      {t('rp.on')}
                    </span>
                  ) : (
                    <Button size="sm" variant="secondary" aria-label={t('rp.turnOnFor', { device: d.name })} disabled={locked !== null} onClick={() => onToggle(d, 'on')}>
                      {t('rp.turnOn')}
                    </Button>
                  )}
                </div>
                {on ? (
                  <div className={s.deviceActions}>
                    <button type="button" className={s.plain} aria-label={t('rp.allowFor', { device: d.name })} onClick={() => onAllow(d)}>
                      {t('rp.allow')}
                    </button>
                    <button type="button" className={cx(s.plain, s.destructive)} aria-label={t('rp.turnOffFor', { device: d.name })} onClick={() => onToggle(d, 'off')}>
                      {t('rp.turnOff')}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </InsetGroupedSection>
      ))}
      <InsetGroupedSection title={t('rp.code.section')} footer={t('rp.code.footer')}>
        {withCode.length ? (
          withCode.map((d) => (
            <li key={d.id}>
              {/* Named by its visible text, "Show a one-time parent code" and the device (WCAG 2.5.3). */}
              <button type="button" className={cx(hig.row, s.rowButton)} onClick={() => onShowCode(d)}>
                <span className={hig.rowLabel}>{t('rp.code.row')}</span>
                <span className={hig.rowDetail}>{d.name}</span>
                <Chevron />
              </button>
            </li>
          ))
        ) : (
          <li>
            <div className={hig.row}>
              <span className={hig.rowLabel}>{t('rp.code.none')}</span>
            </div>
          </li>
        )}
      </InsetGroupedSection>
      <p className={s.footnote}>{t('rp.footer')}</p>
    </div>
  );
}
