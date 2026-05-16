import { FormEvent, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useAuthStore } from '@/stores';
import styles from './LoginPage.module.scss';

type LoginLocationState = {
  from?: {
    pathname?: string;
  };
};

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const authenticated = useAuthStore((s) => s.authenticated);
  const initialized = useAuthStore((s) => s.initialized);
  const checking = useAuthStore((s) => s.checking);
  const loggingIn = useAuthStore((s) => s.loggingIn);
  const error = useAuthStore((s) => s.error);
  const check = useAuthStore((s) => s.check);
  const login = useAuthStore((s) => s.login);
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!initialized && !checking) {
      check().catch(() => undefined);
    }
  }, [check, checking, initialized]);

  if (!initialized || checking) {
    return (
      <div className={styles.root}>
        <LoadingSpinner />
      </div>
    );
  }

  if (authenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  const state = location.state as LoginLocationState | null;
  const target =
    state?.from?.pathname && state.from.pathname !== '/login' ? state.from.pathname : '/dashboard';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      await login(password);
      navigate(target, { replace: true });
    } catch {
      // The store exposes the normalized error message for the form field.
    }
  };

  return (
    <div className={styles.root}>
      <form className={styles.panel} onSubmit={(event) => void submit(event)}>
        <div className={styles.brand}>
          <span className={styles.mark} aria-hidden="true" />
          <div>
            <h1>{t('auth.title')}</h1>
            <p>{t('auth.subtitle')}</p>
          </div>
        </div>
        <Input
          label={t('auth.password')}
          type="password"
          value={password}
          autoFocus
          autoComplete="current-password"
          error={error ?? undefined}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button
          type="submit"
          variant="primary"
          full
          loading={loggingIn}
          disabled={!password.trim()}
        >
          {t('auth.login')}
        </Button>
      </form>
    </div>
  );
}
