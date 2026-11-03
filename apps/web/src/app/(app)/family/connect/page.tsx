'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ConnectPlatform, PlatformAvailability } from '@openkin/contracts';
import { ConnectLines, ConsentBlock, DeviceOptions, SetupFooter } from '@/components/family/ConnectDevices';
import s from '@/components/family/connectDevices.module.css';
import { RemovalProtectionRow } from '@/components/family/RemovalProtectionRow';
import { Sheet } from '@/components/hig/Sheet';
import { Button, buttonClass } from '@/components/ui/Button';
import { Resource } from '@/components/ui/DataState';
import { Banner, PageHeader } from '@/components/ui/Layout';
import { rd } from '@/lib/api';
import { POLL_MS, consentBlock, platformOptions } from '@/lib/connectDevices';
import { useT, type MessageKey } from '@/lib/i18n';
import { useApi } from '@/lib/useApi';

/** Until `GET /v1/family` answers: R1's platforms (the server's defaults). */
const R1: PlatformAvailability = { computer: 'available', android: 'coming_soon', ios: 'coming_soon', chromebook: 'coming_later' };
const SOON: Record<Exclude<ConnectPlatform, 'computer'>, MessageKey> = {
  android: 'fam.connect.androidSoon',
  ios: 'fam.connect.iosSoon',
  chromebook: 'fam.connect.chromebookSoon',
};

/**
 * Connect devices (OK-145; PRD FR-17, FR-18; board ConnectDevices.dc.html): one page per child
 * (`?child=`), with the four ways to connect and which are possible yet (`config_flags`, through
 * `GET /v1/family`), the child's devices online and last seen, the computer's steps
 * (`&show=computer`), and in setup (`&setup=1`) "Step 2 of 3" with Continue and "I'll do this
 * later". Until the family's consent is verified (OK-146, FR-79), a block above the options says
 * why and how, and every option is disabled with the reason in its name. The device list refetches once when the page gains focus and every 5 s while it is
 * visible and online, so an approved device shows "Connected" within 5 s (S2-14).
 */
export default function FamilyConnect() {
  const t = useT();
  const params = useSearchParams();
  const children = useApi('family:children', (signal) => rd.family.children(signal));
  const header = useApi('family:header', (signal) => rd.family.header(signal));
  const devices = useApi('family:devices', (signal) => rd.family.devices(signal));
  const [soon, setSoon] = useState<Exclude<ConnectPlatform, 'computer'> | null>(null);

  const reload = devices.reload;
  useEffect(() => {
    const refetch = () => {
      if (navigator.onLine) reload();
    };
    window.addEventListener('focus', refetch);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refetch();
    }, POLL_MS);
    return () => {
      window.removeEventListener('focus', refetch);
      window.clearInterval(timer);
    };
  }, [reload]);

  const kids = children.data ?? [];
  const child = kids.find((c) => c.id === params.get('child')) ?? kids[0];
  const setup = params.get('setup') === '1';
  const show = params.get('show');
  const query = (extra: Record<string, string> = {}) =>
    `/family/connect?${new URLSearchParams({ ...(child ? { child: child.id } : {}), ...(setup ? { setup: '1' } : {}), ...extra }).toString()}`;
  const rulesHref = child ? `/family/rules?child=${encodeURIComponent(child.id)}&setup=1` : '/family/rules';

  if (children.data && kids.length === 0) {
    return (
      <>
        <PageHeader eyebrow={t('fam.nav.group')} title={t('fam.connect.title')} description={t('fam.connect.description')} />
        <Banner title={t('fam.connect.noChildren')} actions={<Link href="/family/children/new">{t('fam.today.addChild')}</Link>}>
          {t('fam.connect.noChildrenBody')}
        </Banner>
      </>
    );
  }

  return (
    <>
      {setup ? (
        <p>
          <Link href="/family/children/new" className={s.later}>
            {t('fam.today.addChild')}
          </Link>
        </p>
      ) : null}
      <PageHeader
        eyebrow={setup ? t('fam.setup.step', { n: 2, total: 3 }) : t('fam.nav.group')}
        title={child ? t('fam.connect.titleFor', { name: child.display_name }) : t('fam.connect.title')}
        description={child ? t('fam.connect.intro', { name: child.display_name }) : undefined}
      />
      {kids.length > 1 && !setup ? (
        <nav aria-label={t('fam.connect.children')}>
          <ul className={s.kids}>
            {kids.map((k) => (
              <li key={k.id}>
                <Link className={s.kid} href={`/family/connect?child=${encodeURIComponent(k.id)}`} aria-current={k.id === child?.id ? 'page' : undefined}>
                  {k.display_name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <Resource {...children} label={t('fam.connect.loading')}>
        {() => {
          if (!child) return null;
          // OK-146: none, pending, rejected or revoked (verified, or not known yet: no block).
          const consent = header.data ? consentBlock(t, header.data.consent, child.display_name) : null;
          return (
            <>
              {consent ? <ConsentBlock block={consent} /> : null}
              <DeviceOptions
                t={t}
                options={platformOptions(
                  t,
                  header.data?.platforms ?? R1,
                  (devices.data?.items ?? []).filter((d) => d.child_id === child.id),
                )}
                computerHref={query({ show: 'computer' })}
                hrefFor={(p) => query({ show: p })}
                onSoon={(p) => setSoon(p === 'computer' ? null : p)}
                blocked={consent ? t('fam.consent.why', { name: child.display_name }) : undefined}
              />
              <ConnectLines t={t} childName={child.display_name} />
              {show === 'computer' && !consent ? <ComputerSteps /> : null}
              {show === 'android' && !consent && header.data?.platforms.android === 'available' ? (
                <section className={s.steps} aria-labelledby="connect-android">
                  <h2 id="connect-android">{t('fam.connect.androidSteps')}</h2>
                  <p>{t('fam.connect.androidHow', { name: child.display_name })}</p>
                </section>
              ) : null}
              {setup ? <SetupFooter t={t} rulesHref={rulesHref} /> : null}
              <Sheet
                open={soon !== null}
                onClose={() => setSoon(null)}
                title={soon ? t(`fam.connect.${soon}`) : ''}
                footer={
                  <Button variant="primary" onClick={() => setSoon(null)}>
                    {t('fam.connect.done')}
                  </Button>
                }
              >
                {soon ? (
                  <div className={s.sheetBody}>
                    <p>
                      <strong>{t(soon === 'chromebook' ? 'fam.connect.statusComingLater' : 'fam.connect.statusComingSoon')}</strong>
                    </p>
                    <p>{t(SOON[soon], { name: child.display_name })}</p>
                  </div>
                ) : null}
              </Sheet>
            </>
          );
        }}
      </Resource>
      <RemovalProtectionRow />
    </>
  );
}

/** The computer's steps (AC4): download, then "Sign in with your browser" and pick the child. */
function ComputerSteps() {
  const t = useT();
  const downloads = useApi('agent:downloads', (signal) => rd.my.agentDownloads(signal));
  const steps = [
    { title: t('fam.connect.s1'), body: t('fam.connect.s1b') },
    { title: t('fam.connect.s2'), body: t('fam.connect.s2b') },
    { title: t('fam.connect.s3'), body: t('fam.connect.s3b') },
    { title: t('fam.connect.s4'), body: t('fam.connect.s4b') },
  ];
  return (
    <section className={s.steps} aria-labelledby="connect-computer">
      <h2 id="connect-computer">{t('fam.connect.computerSteps')}</h2>
      <ol>
        {steps.map((st) => (
          <li key={st.title}>
            <strong>{st.title}</strong>
            <span>{st.body}</span>
          </li>
        ))}
      </ol>
      <h3>{t('fam.connect.download')}</h3>
      <Resource {...downloads} label={t('fam.connect.loadingDownloads')}>
        {(d) =>
          d.available && d.files.length ? (
            <ul className={s.downloads}>
              {d.files.map((f) => (
                <li key={f.url}>
                  <a className={buttonClass('secondary', 'sm')} href={f.url}>
                    {f.label}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small secondary">{t('fam.connect.noDownloads')}</p>
          )
        }
      </Resource>
    </section>
  );
}
