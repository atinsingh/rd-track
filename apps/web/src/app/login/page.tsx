'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { ActionError } from '@/components/ui/DataState';
import { TextField } from '@/components/ui/Field';
import { rd } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useAction } from '@/lib/useApi';
import { AuthFrame, safeNext } from './AuthFrame';
import s from './login.module.css';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const action = useAction();
  const t = useT();
  const typed = email.trim().toLowerCase();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await action.run(() => rd.auth.login(typed, password));
    if (!res) return;
    if (res.mfa_required) {
      const q = new URLSearchParams({ next });
      if (!res.mfa_enrolled) q.set('enroll', '1');
      router.replace(`/login/mfa?${q.toString()}`);
    } else {
      router.replace(next);
    }
  };

  return (
    <form className={s.form} onSubmit={submit} noValidate>
      <div className={s.heading}>
        <h1>{t('login.title')}</h1>
        <p className="secondary">{t('login.subtitle')}</p>
      </div>
      <TextField
        label={t('login.email')}
        type="email"
        name="email"
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <TextField
        label={t('login.password')}
        type={showPassword ? 'text' : 'password'}
        name="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <div className={s.row}>
        <button type="button" className={s.linkButton} onClick={() => setShowPassword((v) => !v)}>
          {showPassword ? t('login.hidePassword') : t('login.showPassword')}
        </button>
        <a href="/reset">{t('login.forgot')}</a>
      </div>
      <ActionError error={action.error} />
      <Button type="submit" variant="primary" disabled={action.busy || !email || !password}>
        {action.busy ? t('login.signingIn') : t('login.submit')}
      </Button>
      <p className={s.footer}>
        {t('login.newPrefix')} <a href="/signup">{t('login.newLink')}</a> {t('login.newSuffix')}
      </p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthFrame>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthFrame>
  );
}
