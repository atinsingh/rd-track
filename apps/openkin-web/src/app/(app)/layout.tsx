'use client';

import { useRouter } from 'next/navigation';
import { Suspense, useEffect, type ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { OfflineApp } from '@/components/shell/OfflineApp';
import { ErrorState, Loading } from '@/components/ui/DataState';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { MeProvider } from '@/lib/me';
import { isOfflineError } from '@/lib/offline';
import { useApi } from '@/lib/useApi';
import s from './gate.module.css';

const PRIVILEGED = new Set(['org_admin', 'super_admin', 'finance']);

export default function SignedInLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  // The hook, not the module `t`: it renders the server's language until hydrated (G27).
  const t = useT();
  const me = useApi('me', (signal) => rd.me({ signal }));
  const needsMfa = !!me.data && PRIVILEGED.has(me.data.user.org_role) && !me.data.mfa_verified;

  useEffect(() => {
    if (needsMfa) router.replace(`/login/mfa?next=${encodeURIComponent(window.location.pathname)}`);
  }, [needsMfa, router]);

  // OK-149 AC4: no network at all (not a server answer): the cached Today, read-only.
  if (me.error && isOfflineError(me.error)) return <OfflineApp onOnline={me.reload} className={s.gate} />;
  if (me.error) {
    const redirecting = me.error.code === 'unauthenticated' || me.error.code === 'mfa_required';
    return (
      <div className={s.gate}>
        {redirecting ? <Loading label={t('common.redirectingSignIn')} /> : <ErrorState error={me.error} onRetry={me.reload} />}
      </div>
    );
  }
  if (!me.data || needsMfa) {
    return (
      <div className={s.gate}>
        <Loading label={needsMfa ? t('common.mfaRequired') : t('common.loadingWorkspace')} />
      </div>
    );
  }
  return (
    <MeProvider me={me.data} reload={me.reload}>
      <AppShell>
        <Suspense fallback={<Loading />}>{children}</Suspense>
      </AppShell>
    </MeProvider>
  );
}
