'use client';

import Link from 'next/link';
import { useId } from 'react';
import type { ConnectPlatform } from '@openkin/contracts';
import { ButtonLink } from '@/components/ui/Button';
import type { Translate } from '@/lib/i18n';
import type { ConsentBlockContent, PlatformOption } from '@/lib/connectDevices';
import s from './connectDevices.module.css';

const PHONE = 'M8 2.5h8A1.5 1.5 0 0 1 17.5 4v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM10.5 18.5h3';
const LAPTOP = 'M5.5 5h13a1 1 0 0 1 1 1v9.5h-15V6a1 1 0 0 1 1-1zM2.5 18.5h19';
/** The board's icon tiles: a laptop or a phone, on the platform's colour. */
const ICON: Record<ConnectPlatform, { path: string; tone: string }> = {
  computer: { path: LAPTOP, tone: s.toneComputer! },
  android: { path: PHONE, tone: s.toneAndroid! },
  ios: { path: PHONE, tone: s.toneIos! },
  chromebook: { path: LAPTOP, tone: s.toneLater! },
};

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="m2.5 7.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Chevron = () => (
  <svg className={s.chevron} width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
    <path d="m1.5 1.5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** One option's content: its name from the content ("Android phone or tablet, Coming soon"), the detail as its description. */
function OptionBody({ o, detailId, why }: { o: PlatformOption; detailId: string; why?: string }) {
  const icon = ICON[o.platform];
  const showDetail = o.detail !== o.status;
  return (
    <>
      <span className={`${s.icon} ${icon.tone}`} aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d={icon.path} />
        </svg>
      </span>
      <span className={s.text}>
        {/* The comma is read, not shown: an inline span (an out-of-flow one would add a space before it). */}
        <span className={s.label}>
          {o.label}
          <span className={s.spoken}>, </span>
        </span>
        {showDetail ? (
          <span id={detailId} className={s.detail} aria-hidden="true">
            {o.detail}
          </span>
        ) : null}
      </span>
      <span className={o.connected ? s.statusDone : s.status}>
        {o.connected ? <Check /> : null}
        {why ? (
          // OK-146: why it can't be used yet, read as part of its name (zero-size, like the comma);
          // one inline span with the status, so no space is read before the comma.
          <span>
            {o.status}
            <span className={s.spoken}>, {why}</span>
          </span>
        ) : (
          o.status
        )}
      </span>
      <Chevron />
    </>
  );
}

/**
 * The four options (OK-145 AC1, AC6; board: an inset grouped list). Each is a link (it can be
 * connected now) or a button (its "Coming soon" detail), named with its status from its content,
 * so the visible text is always part of the name; the detail is its description.
 */
export function DeviceOptions({
  t,
  options,
  computerHref,
  hrefFor,
  onSoon,
  blocked,
}: {
  t: Translate;
  options: PlatformOption[];
  computerHref: string;
  /** Where an available phone option leads (its steps). */
  hrefFor?: (p: ConnectPlatform) => string;
  onSoon: (p: ConnectPlatform) => void;
  /**
   * OK-146: consent isn't verified, so no option can be used: each is a disabled button whose
   * name ends with this reason ("…, you can connect it once you confirm you're Maya's parent").
   */
  blocked?: string;
}) {
  const id = useId();
  return (
    <section className={s.section}>
      <h2 id={`${id}-h`} className="visually-hidden">
        {t('fam.connect.ways')}
      </h2>
      <ul className={s.options} aria-labelledby={`${id}-h`}>
        {options.map((o) => {
          const detailId = `${id}-${o.platform}`;
          const described = o.detail !== o.status ? detailId : undefined;
          return (
            <li key={o.platform}>
              {blocked ? (
                <button type="button" className={s.option} aria-describedby={described} disabled>
                  <OptionBody o={o} detailId={detailId} why={blocked} />
                </button>
              ) : o.available || o.connected ? (
                <Link className={s.option} href={o.platform === 'computer' ? computerHref : (hrefFor?.(o.platform) ?? computerHref)} aria-describedby={described}>
                  <OptionBody o={o} detailId={detailId} />
                </Link>
              ) : (
                <button type="button" className={s.option} aria-describedby={described} aria-haspopup="dialog" onClick={() => onSoon(o.platform)}>
                  <OptionBody o={o} detailId={detailId} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The consent state above the options (OK-146; FR-79, NFR-17, ADR-0004): a region named by its
 * heading, the line under it, and the ways to confirm (placeholders until E3: "Available in the
 * beta").
 */
export function ConsentBlock({ block }: { block: ConsentBlockContent }) {
  const id = useId();
  return (
    <section className={s.consent} aria-labelledby={id}>
      <h2 id={id} className={s.consentHeading}>
        {block.heading}
      </h2>
      <p className={s.consentBody}>{block.body}</p>
      {block.methods.length ? (
        <ul className={s.methods}>
          {block.methods.map((m) => (
            <li key={m.key} className={s.method}>
              <span className={s.methodLabel}>{m.label}</span>
              <span className={s.methodNote}>{m.note}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The board's lines (OK-145 AC2): the notice the child sees, one child per device, no school devices. */
export function ConnectLines({ t, childName }: { t: Translate; childName: string }) {
  return (
    <div className={s.lines}>
      <p>{t('fam.connect.notice', { name: childName })}</p>
      <p>{t('fam.connect.oneChild')}</p>
      <p>{t('fam.connect.school')}</p>
    </div>
  );
}

/** Setup step 2 of 3 (AC5): Continue, or I'll do this later; both lead to the child's rules (step 3). */
export function SetupFooter({ t, rulesHref }: { t: Translate; rulesHref: string }) {
  return (
    <div className={s.footer}>
      <ButtonLink variant="primary" href={rulesHref} className={s.continue}>
        {t('fam.setup.continue')}
      </ButtonLink>
      <Link href={rulesHref} className={s.later}>
        {t('fam.setup.later')}
      </Link>
    </div>
  );
}
