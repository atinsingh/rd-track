import { useId, type ReactNode } from 'react';
import type { LinkRequestView } from '@openkin/contracts';
import { Button } from '@/components/ui/Button';
import { cx } from '@/lib/cx';
import { canApprove, pickChild, spokenCode, type ApprovalChoice } from '@/lib/connect';
import type { Translate } from '@/lib/i18n';
import s from './approval.module.css';

/**
 * The family's `/connect` approval (OK-109b; PRD FR-18, FR-78, P1 step 4). No board of its own:
 * the tokens and voice of ConnectDevices.dc.html, as inset grouped sections with the filled
 * Approve at the bottom on phones (NFR-21). Presentational: the page holds the state and calls
 * the API, so the markup is tested on its own (connect.test.tsx).
 */

const OS_LABEL: Record<LinkRequestView['os'], string> = { macos: 'macOS', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS' };

/** "ABCD-EFGH" as tiles, announced as "A B C D E F G H" (AC5). */
function Code({ code }: { code: string }) {
  return (
    <span role="img" aria-label={spokenCode(code)} className={s.code}>
      {[...code].map((c, i) =>
        c === '-' ? (
          <span key={i} className={s.dash}>
            -
          </span>
        ) : (
          <span key={i} className={s.tile}>
            {c}
          </span>
        ),
      )}
    </span>
  );
}

/** One catalogue sentence with the code tiles where its `{code}` is (no concatenation, shared DoD 4). */
function CodeQuestion({ t, code }: { t: Translate; code: string }) {
  const [before = '', after = ''] = t('fam.approve.isThisCode', { code: '\u0000' }).split('\u0000');
  return (
    <p className={s.question}>
      {before}
      <Code code={code} />
      {after}
    </p>
  );
}

function Laptop() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 5h13a1 1 0 0 1 1 1v9.5h-15V6a1 1 0 0 1 1-1zM2.5 18.5h19" />
    </svg>
  );
}

export interface ApprovalFormProps {
  t: Translate;
  req: LinkRequestView;
  choice: ApprovalChoice;
  onChoice: (c: ApprovalChoice) => void;
  onApprove: () => void;
  onDeny: () => void;
  busy?: boolean;
  /** An error the parent can act on (shown above the actions). */
  error?: ReactNode;
  /** "This request ends in 04:12." */
  countdown?: ReactNode;
}

export function ApprovalForm({ t, req, choice, onChoice, onApprove, onDeny, busy, error, countdown }: ApprovalFormProps) {
  const id = useId();
  const child = req.children.find((c) => c.id === choice.childId);
  const ready = canApprove(req, choice);
  return (
    <div className={s.form}>
      <section className={s.group} aria-labelledby={`${id}-code`}>
        <div className={s.cell}>
          <div className={s.device}>
            <span className={s.deviceIcon}>
              <Laptop />
            </span>
            <span className={s.deviceText}>
              <strong>{req.device_name}</strong>
              <span>{OS_LABEL[req.os]}</span>
            </span>
          </div>
          <div id={`${id}-code`}>
            <CodeQuestion t={t} code={req.user_code} />
            <p className={s.inFront}>{t('fam.approve.inFront')}</p>
          </div>
        </div>
      </section>

      <fieldset className={s.group} disabled={busy}>
        <legend className={s.groupHeader}>{t('fam.pick.legend')}</legend>
        <ul className={s.cells}>
          {req.children.map((c) => (
            <li key={c.id}>
              <label className={s.option}>
                <input type="radio" name={`${id}-child`} value={c.id} checked={choice.childId === c.id} onChange={() => onChoice(pickChild(choice, c.id))} />
                <span>{c.display_name}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      {child ? (
        <div className={s.group}>
          <ul className={s.cells}>
            <li>
              <label className={s.option}>
                <input type="checkbox" checked={choice.attested} disabled={busy} onChange={(e) => onChoice({ ...choice, attested: e.target.checked })} />
                <span>{t('fam.approve.statement', { name: child.display_name })}</span>
              </label>
            </li>
          </ul>
        </div>
      ) : null}

      {req.network_matches ? null : (
        <div className={s.group}>
          <p id={`${id}-away`} className={s.away}>
            {t('fam.approve.otherNetwork')}
          </p>
          <ul className={s.cells}>
            <li>
              <label className={s.option}>
                <input
                  type="checkbox"
                  aria-describedby={`${id}-away`}
                  checked={choice.nearby}
                  disabled={busy}
                  onChange={(e) => onChoice({ ...choice, nearby: e.target.checked })}
                />
                <span>{t('fam.approve.nearby')}</span>
              </label>
            </li>
          </ul>
        </div>
      )}

      {error}
      <div className={s.actions}>
        <Button variant="primary" className={s.primary} disabled={!ready || busy} onClick={onApprove}>
          {busy ? t('fam.approve.approving') : t('fam.approve.approve')}
        </Button>
        <Button variant="danger" className={s.deny} disabled={busy} onClick={onDeny}>
          {t('fam.approve.deny')}
        </Button>
        {countdown ? <p className={s.countdown}>{countdown}</p> : null}
      </div>
    </div>
  );
}

export type ApprovalOutcomeKind = 'approved' | 'denied' | 'expired' | 'consent';

/** What the page reads once the request is answered, or can no longer be (AC3, AC4). */
export function ApprovalOutcome({ t, outcome, childName, actions }: { t: Translate; outcome: ApprovalOutcomeKind; childName?: string; actions?: ReactNode }) {
  const name = childName ?? '';
  const [title, body, role] = (
    {
      approved: [t('fam.approve.done', { name }), t('fam.approve.doneBody', { name }), 'status'],
      denied: [t('fam.approve.refused'), t('fam.approve.refusedBody'), 'status'],
      expired: [childName ? t('fam.approve.expired', { name }) : t('fam.approve.expiredAny'), null, 'alert'],
      consent: [t('fam.consent.required', { child: name }), null, 'alert'],
    } as const satisfies Record<ApprovalOutcomeKind, readonly [string, string | null, 'status' | 'alert']>
  )[outcome];
  return (
    <div className={cx(s.outcome, outcome === 'approved' && s.outcomeDone)} role={role}>
      {outcome === 'approved' ? (
        <span className={s.check} aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
      ) : null}
      <p className={s.outcomeTitle}>{title}</p>
      {body ? <p className={s.outcomeBody}>{body}</p> : null}
      {actions ? <div className={s.outcomeActions}>{actions}</div> : null}
    </div>
  );
}
