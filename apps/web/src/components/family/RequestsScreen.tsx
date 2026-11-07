'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import type { AlertDTO, RequestDTO, TodayDTO } from '@openkin/contracts';
import { Sheet } from '@/components/hig/Sheet';
import { Loading } from '@/components/ui/DataState';
import { listedAlerts } from '@/lib/alerts';
import { rd, toApiError } from '@/lib/api';
import { CHILD_COLOR_HEX } from '@/lib/family';
import { useT } from '@/lib/i18n';
import { useLocale } from '@/lib/locale';
import { useMe } from '@/lib/me';
import { useOnline } from '@/lib/offline';
import { reviewHref } from '@/lib/removal';
import {
  NOTE_MAX,
  answerBody,
  answerChoices,
  askedLine,
  askTitle,
  historyLine,
  outcomeOfError,
  outcomeText,
  pastTitle,
  splitRequests,
  type AnswerChoice,
  type ChildDay,
  type Outcome,
} from '@/lib/requests';
import { budgetTotal, onBecameVisible } from '@/lib/today';
import { useApi } from '@/lib/useApi';
import { AlertsList } from './AlertsList';
import s from './requests.module.css';

/**
 * Requests and alerts (OK-124; PRD FR-36, NFR-15, NFR-16, NFR-21, NFR-22; board Requests.dc.html):
 * each open request as a card with its answers (+15, +30, +60 min or Not now for time; Allow or
 * Not now for an unblock) and an optional note to the child; then the answered and expired ones,
 * "Earlier". The first parent's answer wins (409 → "Marc already answered: +30 min"), and a
 * request can expire while it is open (410 → "Not answered").
 *
 * On wide screens the answers sit in the card, as on the board. On phones and tablets (< 1024 px,
 * with the tab bar) the card's Answer opens an HIG sheet whose answers are filled buttons at the
 * bottom (NFR-21, design-system.md §2, as AllowRemoval.dc.html); Today's Answer opens it directly.
 *
 * OK-135 adds the alerts list ("Earlier today", `AlertsList`): the family's alerts, newest first,
 * 20 a page with "Show earlier"; an outcome whose request is listed here is shown by its request.
 * With no request and no alert, "Nothing needs you right now." An unblock another parent answered
 * first reads "Marc already allowed it." (AC8).
 */

/** A request's child, as the card names them. */
export interface ChildInfo {
  name: string;
  /** The child's colour (hex), for the initial. */
  color: string;
  /** Their time today, from Today's card; null when Today has no card for them. */
  today: ChildDay | null;
}

// ───────── building blocks ─────────

function Avatar({ child }: { child: ChildInfo }) {
  return (
    <span className={s.avatar} style={{ background: child.color }} aria-hidden="true">
      {child.name.slice(0, 1).toLocaleUpperCase()}
    </span>
  );
}

/** The answers, a group named "Answer Maya’s request" (AC6); a removal's Review goes to Protection. */
function AnswerGroup({
  request,
  name,
  disabled,
  dock,
  onPick,
}: {
  request: RequestDTO;
  name: string;
  disabled: boolean;
  /** In the sheet: full-width rows of buttons at its bottom. */
  dock?: boolean;
  onPick: (c: AnswerChoice) => void;
}) {
  const t = useT();
  const choices = answerChoices(t, request);
  const minutes = choices.filter((c) => c.minutes !== undefined);
  const columns = request.kind === 'more_time' ? minutes.length : request.kind === 'removal' ? 2 : choices.length;
  return (
    <div role="group" aria-label={t('fam.requests.group', { name })} className={dock ? s.groupDock : s.group} style={{ ['--cols' as string]: String(columns) }}>
      {request.kind === 'removal' ? (
        <Link href={reviewHref(request)} className={`${s.choice} ${s.filled}`} aria-label={t('fam.requests.reviewLabel', { name })}>
          {t('fam.requests.review')}
        </Link>
      ) : null}
      {choices.map((c) => (
        <button
          key={c.key}
          type="button"
          className={`${s.choice} ${c.filled ? s.filled : s.tinted} ${request.kind === 'more_time' && c.decision === 'not_now' ? s.wide : ''}`}
          disabled={disabled}
          onClick={() => onPick(c)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** "Add a note for Maya (optional)", with a visible label and a 140-character counter (AC6). */
function NoteField({ name, value, onChange, disabled }: { name: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  const t = useT();
  const id = useId();
  return (
    <div className={s.note}>
      <label htmlFor={`${id}-note`} className={s.noteLabel}>
        {t('fam.requests.note', { name })}
      </label>
      <input
        id={`${id}-note`}
        className={s.noteInput}
        type="text"
        maxLength={NOTE_MAX}
        value={value}
        placeholder={t('fam.requests.notePlaceholder')}
        aria-describedby={`${id}-count`}
        autoComplete="off"
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={`${id}-count`} className={s.noteCount}>
        {t('fam.requests.noteCount', { n: value.length, max: NOTE_MAX })}
      </span>
    </div>
  );
}

/** AC5: nothing changed; the buttons stay enabled. */
function Failed() {
  const t = useT();
  return (
    <p role="alert" className={s.failed}>
      {t('fam.requests.failed')}
    </p>
  );
}

function Result({ outcome }: { outcome: Outcome }) {
  const t = useT();
  return (
    <div className={s.result}>
      <p className={outcome.kind === 'mine' ? s.resultMine : s.resultOther}>{outcomeText(t, outcome)}</p>
      {outcome.kind === 'expired' && outcome.late ? <p className={s.resultWhy}>{t('fam.requests.expiredLate')}</p> : null}
    </div>
  );
}

// ───────── the card ─────────

export interface RequestCardProps {
  request: RequestDTO;
  child: ChildInfo;
  now: number;
  /** What became of it on this page; null while it waits. */
  outcome: Outcome | null;
  /** Its answer is on its way. */
  busy: boolean;
  /** The last answer failed (network or 5xx): say so, keep the buttons. */
  failed: boolean;
  /** Offline (OK-149): nothing can be answered. */
  disabled: boolean;
  /** Answers in the card (wide screens), or one Answer that opens the sheet (phones). */
  inline: boolean;
  /** Today's Answer named this one (`?request=`). */
  current?: boolean;
  onAnswer: (request: RequestDTO, choice: AnswerChoice, note: string) => void;
  onOpenSheet: (id: string) => void;
}

/** One request (AC1–AC7): who asks for what, when, their note, then the answers or the outcome. */
export function RequestCard({ request, child, now, outcome, busy, failed, disabled, inline, current, onAnswer, onOpenSheet }: RequestCardProps) {
  const t = useT();
  const titleId = useId();
  const [note, setNote] = useState('');
  const title = askTitle(t, child.name, request);
  return (
    <li className={s.item} data-request-id={request.id} aria-current={current ? 'true' : undefined}>
      <article className={s.card} aria-labelledby={titleId}>
        <div className={s.head}>
          <Avatar child={child} />
          <span className={s.who}>
            <h3 id={titleId} className={s.title}>
              {title}
            </h3>
            <span className={s.sub}>{askedLine(t, request, child.today, now)}</span>
          </span>
        </div>
        {request.note ? <p className={s.quote}>{t('fam.today.req.note', { note: request.note })}</p> : null}
        {outcome ? (
          <Result outcome={outcome} />
        ) : inline ? (
          <>
            {failed ? <Failed /> : null}
            <AnswerGroup request={request} name={child.name} disabled={busy || disabled} onPick={(c) => onAnswer(request, c, note)} />
            <NoteField name={child.name} value={note} onChange={setNote} disabled={busy || disabled} />
          </>
        ) : (
          <button
            type="button"
            className={`${s.choice} ${s.filled} ${s.openSheet}`}
            disabled={disabled}
            aria-label={t('fam.requests.answerLabel', { title })}
            onClick={() => onOpenSheet(request.id)}
          >
            {t('fam.requests.answer')}
          </button>
        )}
      </article>
    </li>
  );
}

/** Phones (NFR-21): the request in a sheet, the note, and the answers as filled buttons at the bottom. */
function AnswerSheet({
  request,
  child,
  now,
  busy,
  failed,
  disabled,
  onAnswer,
  onClose,
}: {
  request: RequestDTO | null;
  child: ChildInfo | null;
  now: number;
  busy: boolean;
  failed: boolean;
  disabled: boolean;
  onAnswer: RequestCardProps['onAnswer'];
  onClose: () => void;
}) {
  const t = useT();
  const [note, setNote] = useState('');
  const open = !!request && !!child;
  return (
    <Sheet
      open={open}
      onClose={() => {
        setNote('');
        onClose();
      }}
      title={request && child ? askTitle(t, child.name, request) : ''}
      footer={request && child ? <AnswerGroup request={request} name={child.name} disabled={busy || disabled} dock onPick={(c) => onAnswer(request, c, note)} /> : null}
    >
      {request && child ? (
        <div className={s.sheetBody}>
          <div className={s.head}>
            <Avatar child={child} />
            <span className={s.sub}>{askedLine(t, request, child.today, now)}</span>
          </div>
          {request.note ? <p className={`${s.quote} ${s.quoteOnGrouped}`}>{t('fam.today.req.note', { note: request.note })}</p> : null}
          {failed ? <Failed /> : null}
          <NoteField name={child.name} value={note} onChange={setNote} disabled={busy || disabled} />
        </div>
      ) : null}
    </Sheet>
  );
}

// ───────── history ─────────

/** "Earlier": the answered and expired requests, newest first, each with who answered and what. */
export function RequestHistory({
  items,
  childOf,
  tz,
  now,
  selected = null,
}: {
  items: readonly RequestDTO[];
  childOf: (id: string) => ChildInfo;
  tz: string;
  now: number;
  /** Today's Answer named this one, and it has been answered or has expired since. */
  selected?: string | null;
}) {
  const t = useT();
  const id = useId();
  if (!items.length) return null;
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={s.sectionHeader}>
        {t('fam.requests.earlier')}
      </h2>
      <ul className={s.rows}>
        {items.map((r) => {
          const child = childOf(r.child_id);
          return (
            <li key={r.id} className={s.row} data-request-id={r.id} aria-current={r.id === selected ? 'true' : undefined}>
              <span className={s.dot} style={{ background: child.color }} aria-hidden="true" />
              <span className={s.rowText}>
                <span className={s.rowTitle}>{pastTitle(t, child.name, r)}</span>
                <span className={s.rowDetail}>{historyLine(t, r, tz, now)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ───────── the screen ─────────

/** ≥ 1024 px: the sidebar layout, where the answers sit in the card (design-system.md §1). */
const WIDE = '(min-width: 1024px)';
function useWide(): boolean {
  return useSyncExternalStore(
    (f) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

/** The clock the "2 min ago" lines read, moved on every 30 s. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function childrenOf(today: TodayDTO | undefined): Map<string, ChildInfo> {
  return new Map(
    (today?.children ?? []).map((c) => [
      c.child_id,
      { name: c.display_name, color: CHILD_COLOR_HEX[c.color] ?? CHILD_COLOR_HEX.amber!, today: { time_left: c.time_left, budget: budgetTotal(c) } },
    ]),
  );
}

export function RequestsScreen({ selected, selectedAlert = null }: { selected: string | null; selectedAlert?: string | null }) {
  const t = useT();
  const { timezone } = useMe();
  const locale = useLocale();
  const online = useOnline();
  const wide = useWide();
  const now = useNow();
  const requests = useApi('family:requests', (signal) => rd.family.requests({}, signal));
  const today = useApi('family:today', (signal) => rd.family.todayAll(signal));
  const alerts = useApi('family:alerts', (signal) => rd.family.alerts({}, signal));
  // "Show earlier" (AC4): the pages after the first, and the cursor of the next one.
  const [older, setOlder] = useState<{ items: AlertDTO[]; next: string | undefined } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  // Today's Answer opens the sheet on phones once; closing it is the parent's choice.
  const [autoDone, setAutoDone] = useState(false);
  const [said, setSaid] = useState('');
  const waitingId = useId();

  const { reload: reloadRequests, mutate } = requests;
  const { reload: reloadToday } = today;
  const { reload: reloadAlerts } = alerts;
  // As Today (OK-121 AC6): fresh when the page comes back into view.
  useEffect(
    () =>
      onBecameVisible(document, () => {
        reloadRequests();
        reloadToday();
        reloadAlerts();
        setOlder(null);
      }),
    [reloadRequests, reloadToday, reloadAlerts],
  );
  // A bell item opened this alert (`?alert=`): bring it into view once it is listed.
  const alertsLoaded = !!alerts.data;
  useEffect(() => {
    if (!selectedAlert || !alertsLoaded) return;
    document.querySelector(`[data-alert-id="${CSS.escape(selectedAlert)}"]`)?.scrollIntoView({ block: 'center' });
  }, [selectedAlert, alertsLoaded]);
  const next = older ? older.next : alerts.data?.next_before;
  const showEarlier = async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await rd.family.alerts({ before: next });
      setOlder((prev) => ({ items: [...(prev?.items ?? []), ...page.items], next: page.next_before }));
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  const kids = useMemo(() => childrenOf(today.data), [today.data]);
  const childOf = useCallback((id: string): ChildInfo => kids.get(id) ?? { name: '…', color: CHILD_COLOR_HEX.amber!, today: null }, [kids]);
  const { waiting, history } = useMemo(() => splitRequests(requests.data?.items ?? [], outcomes), [requests.data, outcomes]);
  const alertItems = useMemo(
    () => listedAlerts([...(alerts.data?.items ?? []), ...(older?.items ?? [])], requests.data?.items ?? []),
    [alerts.data, older, requests.data],
  );

  const answer = async (request: RequestDTO, choice: AnswerChoice, note: string) => {
    if (busy) return;
    setBusy(request.id);
    setFailed(null);
    let outcome: Outcome | null = null;
    try {
      const dto = await rd.family.answerRequest(request.id, answerBody(choice, note));
      outcome = { kind: 'mine', request: dto };
      mutate((prev) => (prev ? { items: prev.items.map((r) => (r.id === dto.id ? dto : r)) } : prev));
    } catch (e) {
      outcome = outcomeOfError(toApiError(e), request.kind);
      if (outcome) reloadRequests();
      else setFailed(request.id);
    } finally {
      setBusy(null);
    }
    if (!outcome) return;
    const o = outcome;
    setOutcomes((prev) => ({ ...prev, [request.id]: o }));
    setSaid(o.kind === 'expired' && o.late ? `${outcomeText(t, o)}. ${t('fam.requests.expiredLate')}` : outcomeText(t, o));
    setSheet(null);
    setAutoDone(true);
    // Today's time left and banner follow (AC2).
    reloadToday();
  };

  const selectedWaits = !!selected && waiting.some((r) => r.id === selected && !outcomes[r.id]);
  const sheetId = wide ? null : (sheet ?? (!autoDone && selectedWaits ? selected : null));
  const sheetRequest = sheetId ? (waiting.find((r) => r.id === sheetId && !outcomes[r.id]) ?? null) : null;

  const loading = !requests.data || !today.data;
  const error = requests.error ?? today.error;

  return (
    <>
      <p role="status" className={s.visuallyHidden}>
        {said}
      </p>
      {loading ? (
        error ? (
          <div className={s.error} role="alert">
            <p>{t('fam.requests.error')}</p>
            <button
              type="button"
              className={s.plain}
              onClick={() => {
                reloadRequests();
                reloadToday();
              }}
            >
              {t('fam.requests.retry')}
            </button>
          </div>
        ) : (
          <Loading label={t('fam.requests.loading')} />
        )
      ) : (
        <>
          <section className={s.section} aria-labelledby={`${waitingId}-h`}>
            <h2 id={`${waitingId}-h`} className={s.visuallyHidden}>
              {t('fam.requests.waiting')}
            </h2>
            {waiting.length ? (
              <ul className={s.cards}>
                {waiting.map((r) => (
                  <RequestCard
                    key={r.id}
                    request={r}
                    child={childOf(r.child_id)}
                    now={now}
                    outcome={outcomes[r.id] ?? null}
                    busy={busy === r.id}
                    failed={failed === r.id}
                    disabled={!online || (busy !== null && busy !== r.id)}
                    inline={wide}
                    current={r.id === selected}
                    onAnswer={answer}
                    onOpenSheet={(id) => {
                      setFailed(null);
                      setSheet(id);
                    }}
                  />
                ))}
              </ul>
            ) : (
              <p className={s.none}>{!history.length && alerts.data && !alertItems.length ? t('fam.alerts.nothing') : t('fam.requests.none')}</p>
            )}
          </section>
          {alerts.error && !alerts.data ? (
            <div className={s.error} role="alert">
              <p>{t('fam.alerts.error')}</p>
              <button type="button" className={s.plain} onClick={reloadAlerts}>
                {t('fam.requests.retry')}
              </button>
            </div>
          ) : null}
          <AlertsList
            items={alertItems}
            childOf={childOf}
            tz={timezone}
            locale={locale}
            now={now}
            more={!!next}
            loadingMore={loadingMore}
            onMore={() => void showEarlier()}
            selected={selectedAlert}
          />
          {moreFailed ? (
            <p role="alert" className={s.failed}>
              {t('fam.alerts.error')}
            </p>
          ) : null}
          <RequestHistory items={history} childOf={childOf} tz={timezone} now={now} selected={selected} />
        </>
      )}
      <AnswerSheet
        request={sheetRequest}
        child={sheetRequest ? childOf(sheetRequest.child_id) : null}
        now={now}
        busy={!!sheetRequest && busy === sheetRequest.id}
        failed={!!sheetRequest && failed === sheetRequest.id}
        disabled={!online}
        onAnswer={answer}
        onClose={() => {
          setSheet(null);
          setAutoDone(true);
          setFailed(null);
        }}
      />
    </>
  );
}
