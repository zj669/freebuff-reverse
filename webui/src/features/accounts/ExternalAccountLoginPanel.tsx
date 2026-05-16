import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { useAccountsStore, useNotificationsStore } from '@/stores';
import type {
  AccountAuthMethod,
  AccountLoginCompletionMode,
  AccountLoginPollResult,
  AccountLoginStartInput,
  AccountLoginStartResult,
} from '@/types';
import styles from './AccountFormDialog.module.scss';

type FlowStatus = 'idle' | 'starting' | 'pending' | 'completing' | 'completed' | 'expired' | 'error';

interface ExternalAccountLoginPanelProps {
  channelId: string;
  method: AccountAuthMethod;
  buildInput: () => AccountLoginStartInput | null;
  onCompleted: () => void;
}

function methodLabel(method: AccountAuthMethod, t: (key: string, options?: { defaultValue?: string }) => string) {
  return t(`accounts.form.authMethod.${method.id}`, {
    defaultValue: method.label || method.id,
  });
}

function resultCompleted(result: AccountLoginPollResult): boolean {
  return result.completed && result.status === 'completed' && !!result.account;
}

export function ExternalAccountLoginPanel({
  channelId,
  method,
  buildInput,
  onCompleted,
}: ExternalAccountLoginPanelProps) {
  const { t } = useTranslation();
  const notify = useNotificationsStore((s) => s.notify);
  const startLogin = useAccountsStore((s) => s.startLogin);
  const pollLogin = useAccountsStore((s) => s.pollLogin);
  const completeLogin = useAccountsStore((s) => s.completeLogin);

  const [status, setStatus] = useState<FlowStatus>('idle');
  const [startResult, setStartResult] = useState<AccountLoginStartResult | null>(null);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lastUser, setLastUser] = useState('');

  const completionMode: AccountLoginCompletionMode = useMemo(
    () =>
      startResult?.completion_mode ??
      method.completion_mode ??
      'poll',
    [method.completion_mode, startResult?.completion_mode]
  );
  const callbackRequired =
    completionMode === 'manual_callback' || startResult?.callback_required === true;
  const label = methodLabel(method, t);

  const handleCompleted = useCallback(
    (result: AccountLoginPollResult) => {
      const user = result.user_name || result.user_email || result.user_id || '';
      setLastUser(user);
      setStatus('completed');
      notify({
        kind: 'success',
        message: t('accounts.external.notify.completed'),
      });
      onCompleted();
    },
    [notify, onCompleted, t]
  );

  const handleResult = useCallback(
    (result: AccountLoginPollResult) => {
      if (resultCompleted(result)) {
        handleCompleted(result);
        return true;
      }
      if (result.status === 'expired') {
        setStatus('expired');
        setError(t('accounts.external.error.expired'));
        return true;
      }
      return false;
    },
    [handleCompleted, t]
  );

  const handleStart = async () => {
    if (status === 'starting' || status === 'completing') return;
    const input = buildInput();
    if (!input) return;
    setStatus('starting');
    setError(null);
    setCallbackUrl('');
    setLastUser('');
    try {
      const result = await startLogin(channelId, input);
      setStartResult(result);
      setStatus('pending');
      if (result.login_url) {
        window.open(result.login_url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : t('common.error.generic'));
    }
  };

  const handleCopy = async () => {
    if (!startResult?.login_url) return;
    try {
      await navigator.clipboard.writeText(startResult.login_url);
      notify({ kind: 'success', message: t('accounts.external.notify.copied') });
    } catch {
      notify({ kind: 'error', message: t('accounts.external.error.copy') });
    }
  };

  const handleOpen = () => {
    if (startResult?.login_url) {
      window.open(startResult.login_url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleComplete = async () => {
    if (!startResult || status === 'completing') return;
    const trimmed = callbackUrl.trim();
    if (!trimmed) {
      setError(t('accounts.external.error.callbackRequired'));
      return;
    }
    setStatus('completing');
    setError(null);
    try {
      const result = await completeLogin(channelId, startResult.session_id, {
        callback_url: trimmed,
      });
      if (!handleResult(result)) {
        setStatus('pending');
      }
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : t('common.error.generic'));
    }
  };

  useEffect(() => {
    if (!startResult || status !== 'pending' || completionMode !== 'poll') {
      return undefined;
    }
    let stopped = false;
    let timer = 0;
    const pollDelay = Math.max(1, startResult.poll_after_seconds || 3) * 1000;

    const pollOnce = async () => {
      if (stopped) return;
      if (
        startResult.expires_at > 0 &&
        Math.floor(Date.now() / 1000) > startResult.expires_at
      ) {
        setStatus('expired');
        setError(t('accounts.external.error.expired'));
        return;
      }
      try {
        const result = await pollLogin(channelId, startResult.session_id);
        if (stopped) return;
        if (!handleResult(result)) {
          timer = window.setTimeout(pollOnce, pollDelay);
        }
      } catch (err) {
        if (stopped) return;
        setStatus('error');
        setError(err instanceof Error ? err.message : t('common.error.generic'));
      }
    };

    timer = window.setTimeout(pollOnce, pollDelay);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [
    channelId,
    completionMode,
    handleResult,
    pollLogin,
    startResult,
    status,
    t,
  ]);

  const busy = status === 'starting' || status === 'completing';
  const canStart = status === 'idle' || status === 'error' || status === 'expired';
  const showStart = canStart || status === 'starting';
  const statusKey = `accounts.external.status.${status}`;

  return (
    <div className={styles.loginPanel}>
      <div className={styles.loginHeader}>
        <span>{label}</span>
        <span className={styles.loginStatus}>{t(statusKey)}</span>
      </div>

      {startResult?.login_url && (
        <div className={styles.loginLinkBox}>
          <a href={startResult.login_url} target="_blank" rel="noreferrer">
            {startResult.login_url}
          </a>
          <div className={styles.loginActions}>
            <Button type="button" size="sm" onClick={handleOpen}>
              {t('accounts.external.action.open')}
            </Button>
            <Button type="button" size="sm" onClick={() => void handleCopy()}>
              {t('accounts.external.action.copy')}
            </Button>
          </div>
        </div>
      )}

      {callbackRequired && startResult && status !== 'completed' && (
        <div className={styles.row}>
          <label className={styles.label} htmlFor="account-login-callback">
            {t('accounts.external.field.callbackUrl')}
          </label>
          <textarea
            id="account-login-callback"
            className={styles.metadata}
            value={callbackUrl}
            placeholder={
              method.callback_placeholder ||
              t('accounts.external.placeholder.callbackUrl')
            }
            disabled={busy}
            onChange={(event) => setCallbackUrl(event.target.value)}
          />
          <Button
            type="button"
            variant="primary"
            loading={status === 'completing'}
            disabled={status === 'starting'}
            onClick={() => void handleComplete()}
          >
            {t('accounts.external.action.complete')}
          </Button>
        </div>
      )}

      {status === 'pending' && completionMode === 'poll' && (
        <div className={styles.loginHint}>
          {t('accounts.external.hint.polling')}
        </div>
      )}

      {status === 'completed' && lastUser && (
        <div className={styles.loginHint}>
          {t('accounts.external.hint.completedUser', { user: lastUser })}
        </div>
      )}

      {error && <span className={styles.error}>{error}</span>}

      {showStart && (
        <Button
          type="button"
          variant="primary"
          loading={status === 'starting'}
          disabled={!canStart}
          onClick={() => void handleStart()}
        >
          {t('accounts.external.action.start')}
        </Button>
      )}
    </div>
  );
}
