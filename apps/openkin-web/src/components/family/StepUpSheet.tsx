'use client';

import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { Sheet } from '@/components/hig/Sheet';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { describeError, rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useMe } from '@/lib/me';
import { runWithStepUp, stepUpErrorKey, type StepUpOutcome } from '@/lib/stepUp';
import { useAction } from '@/lib/useApi';
import s from './protection.module.css';

/** The password (and MFA code) form; its fields reset each time the sheet opens. */
function StepUpForm({ formId, mfa, error, onSubmit }: { formId: string; mfa: boolean; error: string | null; onSubmit: (password: string, code?: string) => void }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  return (
    <form
      id={formId}
      className={s.stepUpForm}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(password, mfa ? code.trim() : undefined);
      }}
    >
      <p className={s.sheetText}>{t('rp.stepUp.body')}</p>
      <TextField label={t('rp.stepUp.password')} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      {mfa ? (
        <TextField
          label={t('rp.stepUp.code')}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      ) : null}
      {error ? (
        <p role="alert" className={s.error}>
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * "Confirm it's you" (OK-164 AC3; design-system.md §5): an HIG sheet asking for the password,
 * and the MFA code when the account has one, with a filled Confirm button at the bottom.
 */
export function StepUpSheet({
  open,
  mfa,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  mfa: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (password: string, code?: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const formId = useId();
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title={t('rp.stepUp.title')}
      footer={
        <Button type="submit" form={formId} variant="primary" disabled={busy}>
          {busy ? t('rp.stepUp.confirming') : t('rp.stepUp.confirm')}
        </Button>
      }
    >
      <StepUpForm formId={formId} mfa={mfa} error={error} onSubmit={onSubmit} />
    </Sheet>
  );
}

/**
 * Step-up for any action that may answer 403 `step_up_required`: `run(action)` runs it, and on
 * that answer opens "Confirm it's you", calls `POST /v1/auth/step-up` and retries the action
 * once (lib/stepUp.ts). Render `sheet` once on the page.
 */
export function useStepUp(): { run: <T>(action: () => Promise<T>) => Promise<StepUpOutcome<T>>; sheet: ReactNode } {
  const t = useT();
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  const confirm = useAction();
  const { reset } = confirm;

  const ask = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        pending.current = resolve;
        reset();
        setOpen(true);
      }),
    [reset],
  );
  const finish = (ok: boolean) => {
    pending.current?.(ok);
    pending.current = null;
    setOpen(false);
  };
  const run = useCallback(<T,>(action: () => Promise<T>) => runWithStepUp(action, ask), [ask]);

  const key = confirm.error ? stepUpErrorKey(confirm.error) : null;
  const sheet = (
    <StepUpSheet
      open={open}
      mfa={me.user.mfa_enabled}
      busy={confirm.busy}
      error={confirm.error ? (key ? t(key) : describeError(confirm.error)) : null}
      onCancel={() => finish(false)}
      onSubmit={async (password, code) => {
        const done = await confirm.run(() => rd.auth.stepUp(password, code));
        if (done) finish(true);
      }}
    />
  );
  return { run, sheet };
}
