'use client';

import Link from 'next/link';
import { useId } from 'react';
import type { ChildCardDTO, TodayDTO } from '@openkin/contracts';
import { LargeTitleHeader } from '@/components/hig/LargeTitle';
import { Badge } from '@/components/ui/Layout';
import { CHILD_COLOR_HEX } from '@/lib/family';
import { useT } from '@/lib/i18n';
import { appLine, devicesLine, formatTodayDate, meterOf, stateLine, statusLine, timeLeftOf, waitingRequests } from '@/lib/today';
import s from './today.module.css';

/**
 * The Today screen (OK-121; FR-31; board ParentToday.dc.html), drawn from one TodayDTO: the date
 * and the family name, the requests waiting, then one card per child. The same view renders the
 * live Today and the cached one offline (OK-149), where nothing on it writes.
 */
export interface TodayViewProps {
  today: TodayDTO;
  /** Each child's age by id, from the children list; absent offline (Today carries no age). */
  ages?: Readonly<Record<string, number>>;
  timezone: string;
  /** No network: Answer can't be pressed (OK-149 AC4). */
  offline?: boolean;
}

export function TodayView({ today, ages, timezone, offline = false }: TodayViewProps) {
  const t = useT();
  return (
    <>
      <LargeTitleHeader eyebrow={formatTodayDate(today.date)} title={today.family_name} />
      <Waiting today={today} offline={offline} />
      {today.children.length === 0 ? (
        <section className={s.emptyFamily} aria-label={t('fam.today.emptyTitle')}>
          <h2>{t('fam.today.emptyTitle')}</h2>
          <p>{t('fam.today.emptyBody')}</p>
          {offline ? null : (
            <Link href="/family/children/new" className={s.filled}>
              {t('fam.today.addChild')}
            </Link>
          )}
        </section>
      ) : (
        <div className={s.cards}>
          {today.children.map((c) => (
            <ChildCard key={c.child_id} card={c} age={ages?.[c.child_id]} timezone={timezone} offline={offline} />
          ))}
        </div>
      )}
      <p className={s.promise}>{t('fam.today.promise')}</p>
      {/* Room under the last card for the docked Answer on phones, so it never hides a card. */}
      {!offline && today.children.some((c) => c.open_requests.length) ? <div className={s.dockSpace} aria-hidden="true" /> : null}
    </>
  );
}

/** The banner: a region with a heading (AC8), one row per request, Answer on each (AC4). */
function Waiting({ today, offline }: { today: TodayDTO; offline: boolean }) {
  const t = useT();
  const id = useId();
  const waiting = waitingRequests(t, today);
  if (!waiting.length) return null;
  return (
    <section className={s.waiting} aria-labelledby={id}>
      <h2 id={id} className={s.visuallyHidden}>
        {t('fam.today.waiting')}
      </h2>
      <ul className={s.requests}>
        {waiting.map((w, i) => (
          <li key={w.id} className={s.request}>
            <span className={s.lampDot} aria-hidden="true" />
            <span className={s.requestText}>
              <span className={s.requestTitle} id={`${id}-${w.id}`}>
                {w.title}
              </span>
              {w.note ? <span className={s.requestNote}>{w.note}</span> : null}
            </span>
            {offline ? (
              <button type="button" className={s.answer} disabled aria-describedby={`${id}-${w.id}`}>
                {t('fam.today.answer')}
              </button>
            ) : (
              // On phones the first Answer sits at the bottom, above the tab bar (NFR-21).
              <Link href={w.href} className={i === 0 ? `${s.answer} ${s.answerDock}` : s.answer} aria-describedby={`${id}-${w.id}`}>
                {t('fam.today.answer')}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One child's card: initial and colour, name, status line, time left, meter, apps or categories. */
function ChildCard({ card, age, timezone, offline }: { card: ChildCardDTO; age: number | undefined; timezone: string; offline: boolean }) {
  const t = useT();
  const color = CHILD_COLOR_HEX[card.color] ?? CHILD_COLOR_HEX.amber;
  const noDevices = card.state === 'no_devices';
  const status = statusLine(age, devicesLine(t, card.devices_line, timezone));
  const state = noDevices ? null : stateLine(t, card, timezone);
  const left = timeLeftOf(t, card);
  const meter = noDevices ? null : meterOf(t, card);
  return (
    <section className={s.card} aria-label={card.display_name}>
      <div className={s.head}>
        <span className={s.avatar} style={{ background: color }} aria-hidden="true">
          {card.display_name.slice(0, 1).toLocaleUpperCase()}
        </span>
        <span className={s.who}>
          <h2 className={s.name}>
            <Link href={`/family/children/${card.child_id}`} className={s.nameLink}>
              {card.display_name}
            </Link>
          </h2>
          {status ? <span className={s.status}>{status}</span> : null}
        </span>
        {card.tier === 'category' ? <Badge className={s.teen}>{t('fam.child.teen')}</Badge> : null}
        <svg className={s.chevron} width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
          <path d="m1.5 1.5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      {noDevices ? (
        <p className={s.noDevices}>
          {t('fam.today.noDevicesYet', { name: card.display_name })}{' '}
          {offline ? null : (
            <Link href={`/family/connect?child=${encodeURIComponent(card.child_id)}`} className={s.inner}>
              {t('fam.today.connect')}
            </Link>
          )}
        </p>
      ) : (
        <>
          <p className={s.left}>
            <span className={s.leftBig}>{left.left}</span> <span className={s.leftRest}>{left.rest}</span>
          </p>
          {state ? <p className={s.state}>{state}</p> : null}
          {meter ? (
            <div
              className={s.meter}
              role="meter"
              aria-label={t('fam.today.meterLabel', { name: card.display_name })}
              aria-valuemin={0}
              aria-valuemax={meter.max}
              aria-valuenow={meter.now}
              aria-valuetext={meter.valueText}
            >
              <span className={s.meterFill} style={{ width: `${meter.usedPct}%`, background: color }} />
            </div>
          ) : null}
          {card.tier === 'detail' && card.top_apps.length ? (
            <ul className={s.apps} aria-label={t('fam.today.topApps')}>
              {card.top_apps.slice(0, 3).map((a) => (
                <li key={a.app_id}>{appLine(t, a)}</li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Today didn't load (AC7): the message and Retry; offline is handled by the shell (OK-149). */
export function TodayError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div className={s.error} role="alert">
      <p>{t('fam.today.error')}</p>
      <button type="button" className={s.plain} onClick={onRetry}>
        {t('fam.today.retry')}
      </button>
    </div>
  );
}
