import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { FREEBUFF_CHANNEL_ID } from '@/features/freebuffOperations';
import { useAccountsStore, useNotificationsStore, useProxyPoolStore } from '@/stores';
import type {
  Account,
  Channel,
  AccountAuthMethod,
  AccountLoginStartInput,
  FreeBuffGitHubAutoLoginResult,
} from '@/types';
import { useAccountForm } from './useAccountForm';
import { validateCreate, validateUpdate, type ValidationErrors } from './accountValidation';
import { ExternalAccountLoginPanel } from './ExternalAccountLoginPanel';
import styles from './AccountFormDialog.module.scss';

interface AccountFormDialogProps {
  open: boolean;
  onClose: () => void;
  editing?: Account;
  channels: Channel[];
  fixedChannelId?: string;
  onSaved?: () => void;
}

const fallbackCredentialMethod: AccountAuthMethod = {
  id: 'credential',
  label: 'Credential',
  kind: 'credential',
  requires_credential: true,
};

const githubAutoPollIntervalMs = 3000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

interface CredentialImportPanelProps {
  value: string;
  method: AccountAuthMethod;
  error?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

interface GitHubAutoLoginPanelProps {
  value: string;
  method: AccountAuthMethod;
  error?: string;
  disabled?: boolean;
  running?: boolean;
  result?: FreeBuffGitHubAutoLoginResult | null;
  onChange: (value: string) => void;
  onSubmit: () => void;
}

function authMethodLabel(
  method: AccountAuthMethod,
  t: (key: string, options?: { defaultValue?: string }) => string
) {
  return t(`accounts.form.authMethod.${method.id}`, {
    defaultValue: method.label || method.id,
  });
}

function isAcceptedCredentialFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith('.json') ||
    name.endsWith('.txt') ||
    type === 'application/json' ||
    type === 'text/plain'
  );
}

function isAcceptedTextCredentialFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return name.endsWith('.txt') || type === 'text/plain';
}

function CredentialImportPanel({
  value,
  method,
  error,
  disabled = false,
  onChange,
}: CredentialImportPanelProps) {
  const { t } = useTranslation();
  const notify = useNotificationsStore((s) => s.notify);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const readFile = async (file: File) => {
    if (!isAcceptedCredentialFile(file)) {
      notify({
        kind: 'error',
        message: t('accounts.form.credentialImport.error.fileType'),
      });
      return;
    }
    try {
      onChange(await file.text());
    } catch {
      notify({
        kind: 'error',
        message: t('accounts.form.credentialImport.error.fileRead'),
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void readFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    void readFile(file);
  };

  return (
    <div className={styles.credentialImportPanel}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.txt,application/json,text/plain"
        className={styles.hiddenFileInput}
        onChange={handleFileSelect}
      />
      <button
        type="button"
        className={[styles.credentialDropZone, dragging ? styles.credentialDropZoneActive : '']
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span className={styles.credentialDropTitle}>
          {t('accounts.form.credentialImport.dropTitle', {
            defaultValue: method.credential_drop_title,
          })}
        </span>
        <span className={styles.credentialDropHint}>
          {t('accounts.form.credentialImport.dropHint', {
            defaultValue: method.credential_drop_hint,
          })}
        </span>
      </button>

      <div className={styles.row}>
        <label className={styles.label} htmlFor="account-credential-import">
          {t('accounts.form.credentialImport.manualLabel')}
        </label>
        <textarea
          id="account-credential-import"
          className={styles.credentialImportTextarea}
          value={value}
          disabled={disabled}
          placeholder={t('accounts.form.credentialImport.placeholder', {
            defaultValue: method.credential_placeholder,
          })}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className={styles.loginHint}>
          {t('accounts.form.credentialImport.hint', {
            defaultValue: method.credential_import_hint,
          })}
        </span>
        {error && <span className={styles.error}>{t(`accounts.form.error.${error}`)}</span>}
      </div>
    </div>
  );
}

function GitHubAutoLoginPanel({
  value,
  method,
  error,
  disabled = false,
  running = false,
  result,
  onChange,
  onSubmit,
}: GitHubAutoLoginPanelProps) {
  const { t } = useTranslation();
  const notify = useNotificationsStore((s) => s.notify);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const textKey =
    method.id === 'github_protocol' || method.credential_input_mode === 'github_protocol'
      ? 'githubProtocol'
      : 'githubAuto';

  const readFile = async (file: File) => {
    if (!isAcceptedTextCredentialFile(file)) {
      notify({
        kind: 'error',
        message: t(`accounts.form.${textKey}.error.fileType`),
      });
      return;
    }
    try {
      onChange(await file.text());
    } catch {
      notify({
        kind: 'error',
        message: t(`accounts.form.${textKey}.error.fileRead`),
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void readFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    void readFile(file);
  };

  return (
    <div className={styles.credentialImportPanel}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,text/plain"
        className={styles.hiddenFileInput}
        onChange={handleFileSelect}
      />
      <button
        type="button"
        className={[styles.credentialDropZone, dragging ? styles.credentialDropZoneActive : '']
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span className={styles.credentialDropTitle}>
          {t(`accounts.form.${textKey}.dropTitle`, {
            defaultValue: method.credential_drop_title,
          })}
        </span>
        <span className={styles.credentialDropHint}>
          {t(`accounts.form.${textKey}.dropHint`, {
            defaultValue: method.credential_drop_hint,
          })}
        </span>
      </button>

      <div className={styles.row}>
        <label className={styles.label} htmlFor="account-github-auto-credentials">
          {t(`accounts.form.${textKey}.manualLabel`)}
        </label>
        <textarea
          id="account-github-auto-credentials"
          className={styles.credentialImportTextarea}
          value={value}
          disabled={disabled}
          placeholder={t(`accounts.form.${textKey}.placeholder`, {
            defaultValue: method.credential_placeholder,
          })}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className={styles.loginHint}>
          {t(`accounts.form.${textKey}.hint`, {
            defaultValue: method.credential_import_hint,
          })}
        </span>
        {error && <span className={styles.error}>{t(`accounts.form.error.${error}`)}</span>}
      </div>

      {result && (
        <div className={styles.githubAutoResult}>
          <span>
            {result.completed
              ? t(`accounts.form.${textKey}.result`, {
                  imported: result.imported.length,
                  failed: result.failures.length,
                })
              : t(`accounts.form.${textKey}.pending`)}
          </span>
          {result.error && (
            <span className={styles.error}>
              {t(`accounts.form.${textKey}.jobError`, { error: result.error })}
            </span>
          )}
          {result.job_id && (
            <span className={styles.githubAutoJobID}>
              {t(`accounts.form.${textKey}.jobId`)}
              <code>{result.job_id}</code>
            </span>
          )}
          {result.failures.length > 0 && (
            <ul className={styles.githubAutoFailureList}>
              {result.failures.map((failure, index) => (
                <li key={`${failure.username}-${index}`} className={styles.githubAutoFailureItem}>
                  <span>{failure.username || t('common.unknown')}</span>
                  <span>{failure.error}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className={styles.loginActions}>
        <Button
          type="button"
          variant="primary"
          loading={disabled}
          disabled={disabled || running}
          onClick={onSubmit}
        >
          {running
            ? t(`accounts.form.${textKey}.runningAction`)
            : t(`accounts.form.${textKey}.action`)}
        </Button>
      </div>
    </div>
  );
}

/**
 * AccountFormDialog is wrapped in a key-based remount by its parent
 * (`<AccountFormDialog key={...} />`) so that opening a different account or
 * switching between create/edit modes produces a fresh component instance.
 * That keeps form state derivation purely from props (via `useAccountForm`),
 * avoiding `useEffect`-driven resets.
 */
export function AccountFormDialog({
  open,
  onClose,
  editing,
  channels,
  fixedChannelId = '',
  onSaved,
}: AccountFormDialogProps) {
  const { t } = useTranslation();
  const { values, setField, parsedMetadata, toCreateInput, toLoginStartInput, toUpdateInput } =
    useAccountForm(editing, fixedChannelId);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [authMethodId, setAuthMethodId] = useState(fallbackCredentialMethod.id);
  const [githubAutoResult, setGithubAutoResult] = useState<FreeBuffGitHubAutoLoginResult | null>(
    null
  );
  const [githubAutoPollingJobID, setGithubAutoPollingJobID] = useState('');
  const githubAutoPollTokenRef = useRef(0);
  const proxies = useProxyPoolStore((s) => s.proxies);
  const fetchProxies = useProxyPoolStore((s) => s.fetch);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === (values.channel_id || fixedChannelId)),
    [channels, fixedChannelId, values.channel_id]
  );
  const authMethods = useMemo(() => {
    const methods = selectedChannel?.auth_methods;
    return methods && methods.length > 0 ? methods : [fallbackCredentialMethod];
  }, [selectedChannel]);
  const effectiveAuthMethodId = authMethods.some((method) => method.id === authMethodId)
    ? authMethodId
    : (authMethods[0]?.id ?? fallbackCredentialMethod.id);
  const selectedAuthMethod =
    authMethods.find((method) => method.id === effectiveAuthMethodId) ??
    authMethods[0] ??
    fallbackCredentialMethod;
  const externalMode = !editing && selectedAuthMethod.kind === 'external_link';
  const credentialImportMode =
    !editing &&
    selectedAuthMethod.kind === 'credential' &&
    selectedAuthMethod.credential_input_mode === 'import';
  const githubCredentialLoginMode =
    !editing &&
    selectedAuthMethod.kind === 'credential' &&
    (selectedAuthMethod.credential_input_mode === 'github_auto' ||
      selectedAuthMethod.credential_input_mode === 'github_protocol');
  const githubProtocolMode =
    selectedAuthMethod.id === 'github_protocol' ||
    selectedAuthMethod.credential_input_mode === 'github_protocol';
  const showAdvancedFields = !!editing;
  const showCredential =
    !!editing || (!externalMode && !credentialImportMode && !githubCredentialLoginMode);
  const showName =
    !!editing || (!externalMode && !credentialImportMode && !githubCredentialLoginMode);
  const showMetadata = !!editing;
  const isFreeBuffAccount = (values.channel_id || fixedChannelId) === FREEBUFF_CHANNEL_ID;
  const showProxySelector = isFreeBuffAccount && !externalMode;

  useEffect(() => {
    if (!open || !isFreeBuffAccount) return;
    void fetchProxies();
  }, [fetchProxies, isFreeBuffAccount, open]);

  useEffect(
    () => () => {
      githubAutoPollTokenRef.current += 1;
    },
    []
  );

  const cancelGitHubAutoPolling = () => {
    githubAutoPollTokenRef.current += 1;
    setGithubAutoPollingJobID('');
  };

  const closeDialog = () => {
    cancelGitHubAutoPolling();
    onClose();
  };

  const showChannelField = !fixedChannelId;
  const channelOptions = (() => {
    const list = channels.map((c) => ({ value: c.id, label: c.id }));
    if (!editing && list.length > 0) {
      return [{ value: '', label: t('common.unknown') }, ...list];
    }
    return list;
  })();
  const quotaTotal = Number(values.quota_total);
  const quotaEnabled = Number.isFinite(quotaTotal) && quotaTotal > 0;
  const quotaPeriodOptions = [
    { value: '', label: t('common.none') },
    { value: 'day', label: t('accounts.form.period.day') },
    { value: 'week', label: t('accounts.form.period.week') },
    { value: 'month', label: t('accounts.form.period.month') },
  ];
  const selectedProxyID = values.proxy_id.trim();
  const activeProxyOptions = proxies.filter(
    (proxy) => proxy.is_active || proxy.id === selectedProxyID
  );
  const proxyOptions = [
    { value: '', label: t('accounts.form.proxy.direct') },
    ...activeProxyOptions.map((proxy) => ({
      value: proxy.id,
      label: `${proxy.name} · ${proxy.url_redacted}${
        proxy.is_active ? '' : ` · ${t('accounts.form.proxy.disabled')}`
      }`,
    })),
  ];

  const buildLoginInput = (): AccountLoginStartInput | null => {
    const input = toLoginStartInput(selectedAuthMethod.id);
    const validation = validateCreate(
      {
        channel_id: values.channel_id,
      },
      { requireCredential: false, requireName: false }
    );
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      return null;
    }
    setErrors({});
    return input;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (externalMode || githubCredentialLoginMode) return;

    if (showMetadata && !parsedMetadata.ok) {
      setErrors({ metadata: parsedMetadata.error });
      return;
    }

    const createInput = toCreateInput();
    const validation = editing
      ? validateUpdate(toUpdateInput())
      : validateCreate(createInput, { requireName: !credentialImportMode });
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      return;
    }
    setErrors({});

    const notify = useNotificationsStore.getState().notify;
    setSubmitting(true);
    try {
      if (editing) {
        await useAccountsStore.getState().update(editing.id, toUpdateInput());
        notify({ kind: 'success', message: t('accounts.notify.updated') });
      } else {
        await useAccountsStore.getState().create(createInput);
        notify({ kind: 'success', message: t('accounts.notify.created') });
      }
      onSaved?.();
      closeDialog();
    } catch (err) {
      const message = err instanceof Error ? err.message : t('common.error.generic');
      notify({ kind: 'error', message });
    } finally {
      setSubmitting(false);
    }
  };

  const finishGitHubAutoLogin = (result: FreeBuffGitHubAutoLoginResult) => {
    const notify = useNotificationsStore.getState().notify;
    const notifyKey = githubProtocolMode ? 'githubProtocol' : 'githubAuto';
    if (result.error) {
      notify({
        kind: 'error',
        message: t(`accounts.form.${notifyKey}.jobError`, { error: result.error }),
        timeoutMs: 8000,
      });
      return;
    }
    notify({
      kind: result.failures.length > 0 ? 'warn' : 'success',
      message: t(
        githubProtocolMode
          ? 'accounts.notify.githubProtocolImported'
          : 'accounts.notify.githubAutoImported',
        {
          imported: result.imported.length,
          failed: result.failures.length,
        }
      ),
      timeoutMs: result.failures.length > 0 ? 8000 : 5000,
    });
    if (result.imported.length > 0) {
      onSaved?.();
    }
    if (result.failures.length === 0 && result.imported.length > 0) {
      closeDialog();
    }
  };

  const pollGitHubAutoLogin = async (jobID: string, token: number) => {
    const notify = useNotificationsStore.getState().notify;
    try {
      while (githubAutoPollTokenRef.current === token) {
        await wait(githubAutoPollIntervalMs);
        if (githubAutoPollTokenRef.current !== token) return;
        const result = githubProtocolMode
          ? await useAccountsStore.getState().githubProtocolLoginStatus(jobID)
          : await useAccountsStore.getState().githubAutoLoginStatus(jobID);
        if (githubAutoPollTokenRef.current !== token) return;
        setGithubAutoResult(result);
        if (result.completed) {
          setGithubAutoPollingJobID('');
          finishGitHubAutoLogin(result);
          return;
        }
      }
    } catch (err) {
      if (githubAutoPollTokenRef.current !== token) return;
      setGithubAutoPollingJobID('');
      const message = err instanceof Error ? err.message : t('common.error.generic');
      notify({ kind: 'error', message });
    }
  };

  const handleGitHubAutoLogin = async () => {
    if (submitting) return;
    const validation = validateCreate(
      {
        channel_id: values.channel_id,
        credential: values.credential,
      },
      { requireName: false }
    );
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      return;
    }
    if (values.proxy_id.trim() === '') {
      setErrors({ proxy_id: 'proxyRequired' });
      return;
    }
    setErrors({});
    setGithubAutoResult(null);

    const notify = useNotificationsStore.getState().notify;
    setSubmitting(true);
    try {
      const result = githubProtocolMode
        ? await useAccountsStore.getState().githubProtocolLogin({
            credentials: values.credential,
            method_id: 'github_protocol',
            proxy_id: values.proxy_id.trim(),
          })
        : await useAccountsStore.getState().githubAutoLogin({
            credentials: values.credential,
            method_id: 'github_auto',
            proxy_id: values.proxy_id.trim(),
          });
      setGithubAutoResult(result);
      if (result.job_id && !result.completed) {
        const token = githubAutoPollTokenRef.current + 1;
        githubAutoPollTokenRef.current = token;
        setGithubAutoPollingJobID(result.job_id);
        notify({
          kind: 'info',
          message: t(
            githubProtocolMode
              ? 'accounts.notify.githubProtocolSubmitted'
              : 'accounts.notify.githubAutoSubmitted'
          ),
        });
        void pollGitHubAutoLogin(result.job_id, token);
        return;
      }
      finishGitHubAutoLogin(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : t('common.error.generic');
      notify({ kind: 'error', message });
    } finally {
      setSubmitting(false);
    }
  };

  const title = editing ? t('accounts.form.title.edit') : t('accounts.form.title.create');

  return (
    <Modal
      open={open}
      onClose={closeDialog}
      title={title}
      footer={
        <>
          <Button type="button" onClick={closeDialog} disabled={submitting}>
            {t('common.cancel')}
          </Button>
          {!externalMode && !githubCredentialLoginMode && (
            <Button type="submit" form="account-form" variant="primary" loading={submitting}>
              {editing
                ? t('common.save')
                : credentialImportMode
                  ? t('accounts.form.action.import')
                  : t('accounts.form.action.add')}
            </Button>
          )}
        </>
      }
    >
      <form id="account-form" className={styles.form} onSubmit={handleSubmit}>
        {showChannelField && (
          <Select
            label={t('accounts.form.field.channel')}
            value={values.channel_id}
            options={channelOptions}
            disabled={!!editing}
            error={errors.channel_id ? t(`accounts.form.error.${errors.channel_id}`) : undefined}
            onChange={(e) => setField('channel_id', e.target.value)}
          />
        )}

        {!editing && authMethods.length > 1 && (
          <div className={styles.row}>
            <span className={styles.label}>{t('accounts.form.field.authMethod')}</span>
            <div className={styles.methodSelector}>
              {authMethods.map((method) => (
                <button
                  key={method.id}
                  type="button"
                  className={[
                    styles.methodButton,
                    method.id === selectedAuthMethod.id ? styles.methodButtonActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    setAuthMethodId(method.id);
                    setErrors({});
                    setGithubAutoResult(null);
                    githubAutoPollTokenRef.current += 1;
                    setGithubAutoPollingJobID('');
                  }}
                >
                  {authMethodLabel(method, t)}
                </button>
              ))}
            </div>
          </div>
        )}

        {showName && (
          <Input
            label={t('accounts.form.field.name')}
            value={values.name}
            error={errors.name ? t(`accounts.form.error.${errors.name}`) : undefined}
            onChange={(e) => setField('name', e.target.value)}
          />
        )}

        {showProxySelector && (
          <Select
            label={t('accounts.form.field.proxy')}
            value={values.proxy_id}
            options={proxyOptions}
            hint={t('accounts.form.proxy.hint')}
            error={errors.proxy_id ? t(`accounts.form.error.${errors.proxy_id}`) : undefined}
            disabled={submitting}
            onChange={(e) => setField('proxy_id', e.target.value)}
          />
        )}

        {githubCredentialLoginMode ? (
          <GitHubAutoLoginPanel
            value={values.credential}
            method={selectedAuthMethod}
            error={errors.credential}
            disabled={submitting}
            running={githubAutoPollingJobID !== ''}
            result={githubAutoResult}
            onChange={(next) => setField('credential', next)}
            onSubmit={handleGitHubAutoLogin}
          />
        ) : credentialImportMode ? (
          <CredentialImportPanel
            value={values.credential}
            method={selectedAuthMethod}
            error={errors.credential}
            disabled={submitting}
            onChange={(next) => setField('credential', next)}
          />
        ) : showCredential ? (
          <div className={styles.row}>
            <label className={styles.label} htmlFor="account-credential">
              {t('accounts.form.field.credential')}
            </label>
            <textarea
              id="account-credential"
              className={styles.textarea}
              value={values.credential}
              placeholder={
                editing
                  ? t('accounts.form.hint.credentialEdit')
                  : t('accounts.form.placeholder.credential')
              }
              onChange={(e) => setField('credential', e.target.value)}
            />
            {errors.credential && (
              <span className={styles.error}>{t(`accounts.form.error.${errors.credential}`)}</span>
            )}
          </div>
        ) : (
          <ExternalAccountLoginPanel
            channelId={values.channel_id}
            method={selectedAuthMethod}
            buildInput={buildLoginInput}
            onCompleted={() => {
              onSaved?.();
              closeDialog();
            }}
          />
        )}

        {showAdvancedFields && (
          <>
            <div className={styles.gridTwo}>
              <Input
                type="number"
                label={t('accounts.form.field.priority')}
                value={values.priority}
                onChange={(e) => setField('priority', e.target.value)}
              />
              <Input
                type="number"
                label={t('accounts.form.field.rpmLimit')}
                value={values.rpm_limit}
                onChange={(e) => setField('rpm_limit', e.target.value)}
              />
            </div>

            <div className={styles.row}>
              <span className={styles.label}>{t('accounts.form.field.sessionConcurrency')}</span>
              <div className={styles.methodSelector}>
                <button
                  type="button"
                  className={[
                    styles.methodButton,
                    values.session_concurrency_mode === 'inherit' ? styles.methodButtonActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => setField('session_concurrency_mode', 'inherit')}
                >
                  {t('accounts.sessionConcurrency.inherit')}
                </button>
                <button
                  type="button"
                  className={[
                    styles.methodButton,
                    values.session_concurrency_mode === 'custom' ? styles.methodButtonActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => setField('session_concurrency_mode', 'custom')}
                >
                  {t('accounts.sessionConcurrency.custom')}
                </button>
              </div>
            </div>

            {values.session_concurrency_mode === 'custom' && (
              <Input
                type="number"
                min={1}
                max={16}
                step={1}
                label={t('accounts.form.field.sessionConcurrencyValue')}
                value={values.session_max_concurrent_per_session}
                error={
                  errors.session_max_concurrent_per_session
                    ? t(`accounts.form.error.${errors.session_max_concurrent_per_session}`)
                    : undefined
                }
                onChange={(e) => setField('session_max_concurrent_per_session', e.target.value)}
              />
            )}

            <div className={styles.toggleRow}>
              <ToggleSwitch
                checked={values.is_active}
                onChange={(next) => setField('is_active', next)}
                label={t('accounts.form.field.isActive')}
              />
            </div>

            <div className={styles.gridTwo}>
              <Input
                type="number"
                label={t('accounts.form.field.quotaTotal')}
                value={values.quota_total}
                min={0}
                step={1}
                onChange={(e) => setField('quota_total', e.target.value)}
              />
              <Select
                label={t('accounts.form.field.quotaPeriod')}
                value={values.quota_period}
                options={quotaPeriodOptions}
                disabled={!quotaEnabled}
                error={
                  errors.quota_period ? t(`accounts.form.error.${errors.quota_period}`) : undefined
                }
                onChange={(e) =>
                  setField('quota_period', e.target.value as '' | 'day' | 'week' | 'month')
                }
              />
            </div>
          </>
        )}

        {showMetadata && (
          <div className={styles.row}>
            <label className={styles.label} htmlFor="account-metadata">
              {t('accounts.form.field.metadata')}
            </label>
            <textarea
              id="account-metadata"
              className={styles.metadata}
              value={values.metadata}
              placeholder={t('accounts.form.placeholder.metadata')}
              onChange={(e) => setField('metadata', e.target.value)}
            />
            {errors.metadata && (
              <span className={styles.error}>{t(`accounts.form.error.${errors.metadata}`)}</span>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
