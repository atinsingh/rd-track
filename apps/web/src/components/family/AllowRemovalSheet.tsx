'use client';

import { useEffect, useState } from 'react';
import type { FamilyDeviceDTO, RemovalCodeResponse } from '@openkin/contracts';
import { Sheet } from '@/components/hig/Sheet';
import { Button } from '@/components/ui/Button';
import { describeError, rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { canShowCode, formatParentCode, visibleCodes } from '@/lib/removal';
import type { StepUpOutcome } from '@/lib/stepUp';
import { formatCountdown, formatTime } from '@/lib/time';
import { useAction } from '@/lib/useApi';
import { OS_NAME } from './ChildBits';
import s from './protection.module.css';

export type AllowChoice = 'allow' | 'code';
export type AllowPhase = { kind: 'choose' } | { kind: 'allowed'; until: string } | { kind: 'code'; codes: RemovalCodeResponse };

/**
 * The AllowRemoval board (OK-164 AC2, AC4), as a view of its state: choose how ("Allow for 10
 * minutes on this device" or "Show a one-time parent code"), then the approval's expiry, or the
 * code with its countdown (and the next step's code in a step's last 2 minutes). An iOS device
 * offers the approval only, with Apple's Family Sharing line, and never a code.
 */
export function AllowRemovalView({
  open = true,
  device,
  tz,
  now,
  choice,
  phase,
  busy,
  error,
  onChoose,
  onConfirm,
  onClose,
}: {
  open?: boolean;
  device: FamilyDeviceDTO;
  tz: string;
  now: number;
  choice: AllowChoice;
  phase: AllowPhase;
  busy: boolean;
  error: string | null;
  onChoose: (c: AllowChoice) => void;
  onConfirm: (c: AllowChoice) => void;
  onClose: () => void;
}) {
  const t = useT();
  const codeOk = canShowCode(device);
  const how = codeOk ? choice : 'allow';
  const alert = error ? (
    <p role="alert" className={s.error}>
      {error}
    </p>
  ) : null;

  let body: React.ReactNode;
  let footer: React.ReactNode;
  if (phase.kind === 'allowed') {
    body = (
      <div role="status" className={s.result}>
        <strong className={s.resultTitle}>{t('rp.allowSheet.allowed', { time: formatTime(phase.until, tz) })}</strong>
        <span className={s.sheetText}>{t('rp.allowSheet.allowedBody', { device: device.name })}</span>
      </div>
    );
    footer = (
      <Button variant="primary" onClick={onClose}>
        {t('rp.allowSheet.done')}
      </Button>
    );
  } else if (phase.kind === 'code') {
    const { current, next } = visibleCodes(phase.codes, now);
    body = current ? (
      <div className={s.result}>
        <span className={s.codeLabel}>{t('rp.allowSheet.codeLabel')}</span>
        <p className={s.code} data-parent-code="">
          {formatParentCode(current.code)}
        </p>
        <span className={s.countdown}>{t('rp.allowSheet.expiresIn', { time: formatCountdown(Date.parse(current.expires_at) - now) })}</span>
        <span className={s.sheetText}>{t('rp.allowSheet.codeBody', { device: device.name })}</span>
        {next ? (
          <span className={s.next}>
            {t('rp.allowSheet.next', { time: formatTime(current.expires_at, tz) })}: <span className={s.nextCode}>{formatParentCode(next.code)}</span>
          </span>
        ) : null}
        {alert}
      </div>
    ) : (
      <div className={s.result}>
        <p className={s.sheetText}>{t('rp.allowSheet.expired')}</p>
        {alert}
      </div>
    );
    footer = current ? (
      <Button variant="primary" onClick={onClose}>
        {t('rp.allowSheet.done')}
      </Button>
    ) : (
      <Button variant="primary" disabled={busy} onClick={() => onConfirm('code')}>
        {t('rp.allowSheet.showCode')}
      </Button>
    );
  } else {
    body = (
      <>
        <div className={s.sheetDevice}>
          <span className={s.deviceName}>{device.name}</span>
          <span className={s.deviceDetail}>{OS_NAME[device.os] ?? device.os}</span>
        </div>
        {codeOk ? (
          <fieldset className={s.how}>
            <legend className={s.howLegend}>{t('rp.allowSheet.how')}</legend>
            <div className={s.howCells}>
              {(['allow', 'code'] as const).map((c) => (
                <label key={c} className={s.howOption}>
                  <input type="radio" name="allow-removal-how" value={c} checked={how === c} onChange={() => onChoose(c)} />
                  <span>{c === 'allow' ? t('rp.allowSheet.optAllow') : t('rp.allowSheet.optCode')}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : device.os === 'ios' ? (
          <p className={s.sheetText}>{t('rp.ios')}</p>
        ) : null}
        <p className={s.sheetText}>{t('rp.allowSheet.scope', { device: device.name, name: device.child_name })}</p>
        {alert}
      </>
    );
    footer = (
      <>
        <Button variant="primary" disabled={busy} onClick={() => onConfirm(how)}>
          {how === 'allow' ? t('rp.allowSheet.allow') : t('rp.allowSheet.showCode')}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t('rp.allowSheet.dontAllow')}
        </Button>
      </>
    );
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('rp.allowSheet.title')} footer={footer}>
      {body}
    </Sheet>
  );
}

/**
 * The Allow removal sheet with its calls (OK-163a AC5 and AC7, through step-up). The code lives
 * in this component's state only — never in storage or the URL — and is dropped when the sheet
 * closes.
 *
 * Opened from a device on the Removal protection page, or from a child's `removal` request
 * ("Review", CCc-6): then `requestId` is sent with the approval or the code view, which answer
 * the request in the same transaction (CC-9).
 */
export function AllowRemovalSheet({
  device,
  initialChoice = 'allow',
  requestId,
  tz,
  run,
  onClose,
  onChanged,
}: {
  device: FamilyDeviceDTO | null;
  initialChoice?: AllowChoice;
  /** The child's removal request this answers (Review), if any. */
  requestId?: string;
  tz: string;
  run: <T>(action: () => Promise<T>) => Promise<StepUpOutcome<T>>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useT();
  const [choice, setChoice] = useState<AllowChoice>(initialChoice);
  const [phase, setPhase] = useState<AllowPhase>({ kind: 'choose' });
  const [now, setNow] = useState(() => Date.now());
  const action = useAction();
  const { reset } = action;

  // A new device (or a new opening) starts from the choice, with nothing shown.
  const openKey = device ? `${device.id}:${initialChoice}` : null;
  const [seenKey, setSeenKey] = useState(openKey);
  if (openKey !== seenKey) {
    setSeenKey(openKey);
    setChoice(initialChoice);
    setPhase({ kind: 'choose' });
    reset();
  }

  // The countdown ticks while a code is on screen (`now` was set when it was shown).
  useEffect(() => {
    if (phase.kind !== 'code') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [phase.kind]);

  const close = () => {
    setPhase({ kind: 'choose' });
    onClose();
  };

  // While closing, keep rendering the last device so the same <dialog> closes and returns focus.
  const [last, setLast] = useState(device);
  if (device && device !== last) setLast(device);
  const shown = device ?? last;
  if (!shown) return <Sheet open={false} onClose={onClose} title={t('rp.allowSheet.title')} />;

  const confirm = async (c: AllowChoice) => {
    const out = await action.run((): Promise<AllowPhase | null> =>
      c === 'allow'
        ? run(() => rd.family.approveRemoval(shown.id, requestId)).then((r) => (r.done ? ({ kind: 'allowed', until: r.value.expires_at } as const) : null))
        : run(() => rd.family.removalCode(shown.id, requestId)).then((r) => (r.done ? ({ kind: 'code', codes: r.value } as const) : null)),
    );
    if (!out) return;
    setNow(Date.now());
    setPhase(out);
    if (out.kind === 'allowed') onChanged();
  };

  return (
    <AllowRemovalView
      open={device !== null}
      device={shown}
      tz={tz}
      now={now}
      choice={choice}
      phase={phase}
      busy={action.busy}
      error={action.error ? describeError(action.error) : null}
      onChoose={setChoice}
      onConfirm={confirm}
      onClose={close}
    />
  );
}
