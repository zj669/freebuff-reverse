import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Table, type TableColumn } from '@/components/ui/Table';
import { schedulerSnapshot } from '@/features/freebuffOperations';
import {
  useAuthKeysStore,
  useFreeBuffStore,
  useNotificationsStore,
  useProxyPoolStore,
} from '@/stores';
import { fmtLatency, fmtTime } from '@/utils/format';
import type { AuthKey, FreeBuffProxy, FreeBuffProxyInput } from '@/types';
import styles from './OperationsConsole.module.scss';

export function ApiKeysPage() {
  const { t } = useTranslation();
  const keys = useAuthKeysStore((s) => s.keys);
  const createdKey = useAuthKeysStore((s) => s.createdKey);
  const loading = useAuthKeysStore((s) => s.loading);
  const creating = useAuthKeysStore((s) => s.creating);
  const deletingID = useAuthKeysStore((s) => s.deletingID);
  const fetchKeys = useAuthKeysStore((s) => s.fetch);
  const create = useAuthKeysStore((s) => s.create);
  const deleteKey = useAuthKeysStore((s) => s.delete);
  const clearCreatedKey = useAuthKeysStore((s) => s.clearCreatedKey);
  const schedulerRaw = useFreeBuffStore((s) => s.scheduler);
  const fetchFreeBuff = useFreeBuffStore((s) => s.fetch);
  const proxies = useProxyPoolStore((s) => s.proxies);
  const proxiesLoading = useProxyPoolStore((s) => s.loading);
  const proxySaving = useProxyPoolStore((s) => s.saving);
  const proxyImportResult = useProxyPoolStore((s) => s.importResult);
  const fetchProxies = useProxyPoolStore((s) => s.fetch);
  const createProxy = useProxyPoolStore((s) => s.create);
  const updateProxy = useProxyPoolStore((s) => s.update);
  const removeProxy = useProxyPoolStore((s) => s.remove);
  const importProxies = useProxyPoolStore((s) => s.importText);
  const [name, setName] = useState('');
  const [proxyForm, setProxyForm] = useState({
    id: '',
    name: '',
    proxy_url: '',
    notes: '',
    is_active: true,
  });
  const [proxyImportText, setProxyImportText] = useState('');

  const scheduler = schedulerSnapshot(schedulerRaw);
  const warningRows = useMemo(
    () => [
      ...(Array.isArray(scheduler?.warnings) ? scheduler.warnings : []),
      ...(Array.isArray(scheduler?.limits?.warnings) ? scheduler.limits.warnings : []),
    ],
    [scheduler]
  );

  useEffect(() => {
    Promise.allSettled([fetchKeys(), fetchFreeBuff(), fetchProxies()]).then((results) => {
      const failed = results.find(
        (item): item is PromiseRejectedResult => item.status === 'rejected'
      );
      if (failed) {
        const message =
          failed.reason instanceof Error ? failed.reason.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      }
    });
  }, [fetchFreeBuff, fetchKeys, fetchProxies, t]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      await create(trimmed);
      setName('');
      useNotificationsStore.getState().notify({
        kind: 'success',
        message: t('apiKeys.notify.created'),
      });
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('apiKeys.notify.createError'),
      });
    }
  };

  const remove = async (key: AuthKey) => {
    if (!window.confirm(t('apiKeys.deleteConfirm'))) return;
    try {
      await deleteKey(key.id);
      useNotificationsStore.getState().notify({
        kind: 'success',
        message: t('apiKeys.notify.deleted'),
      });
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('apiKeys.notify.deleteError'),
      });
    }
  };

  const copyCreatedKey = async () => {
    if (!createdKey?.key || !navigator.clipboard) return;
    await navigator.clipboard.writeText(createdKey.key);
    useNotificationsStore.getState().notify({
      kind: 'success',
      message: t('apiKeys.notify.copied'),
    });
  };

  const resetProxyForm = () =>
    setProxyForm({ id: '', name: '', proxy_url: '', notes: '', is_active: true });

  const submitProxy = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input: FreeBuffProxyInput = {
      name: proxyForm.name.trim(),
      notes: proxyForm.notes.trim(),
      is_active: proxyForm.is_active,
    };
    const proxyURL = proxyForm.proxy_url.trim();
    if (!proxyForm.id || proxyURL) {
      input.proxy_url = proxyURL;
    }
    try {
      if (proxyForm.id) {
        await updateProxy(proxyForm.id, input);
        useNotificationsStore.getState().notify({
          kind: 'success',
          message: t('proxyPool.notify.updated'),
        });
      } else {
        await createProxy(input);
        useNotificationsStore.getState().notify({
          kind: 'success',
          message: t('proxyPool.notify.created'),
        });
      }
      resetProxyForm();
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('proxyPool.notify.saveError'),
      });
    }
  };

  const submitProxyImport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!proxyImportText.trim()) return;
    try {
      const result = await importProxies(proxyImportText);
      const failures = Array.isArray(result.failures) ? result.failures : [];
      if (failures.length === 0) {
        setProxyImportText('');
      }
      useNotificationsStore.getState().notify({
        kind: failures.length > 0 ? 'warn' : 'success',
        message: t('proxyPool.notify.imported', {
          created: result.created,
          skipped: result.skipped ?? 0,
          failed: failures.length,
        }),
        timeoutMs: failures.length > 0 ? 8000 : 5000,
      });
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('proxyPool.notify.importError'),
      });
    }
  };

  const editProxy = (proxy: FreeBuffProxy) => {
    setProxyForm({
      id: proxy.id,
      name: proxy.name,
      proxy_url: '',
      notes: proxy.notes ?? '',
      is_active: proxy.is_active,
    });
    window.requestAnimationFrame(() => {
      document
        .getElementById('proxy-editor')
        ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  };

  const toggleProxy = async (proxy: FreeBuffProxy) => {
    try {
      await updateProxy(proxy.id, { is_active: !proxy.is_active });
      useNotificationsStore.getState().notify({
        kind: 'success',
        message: proxy.is_active ? t('proxyPool.notify.disabled') : t('proxyPool.notify.enabled'),
      });
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('proxyPool.notify.saveError'),
      });
    }
  };

  const deleteProxy = async (proxy: FreeBuffProxy) => {
    if (!window.confirm(t('proxyPool.deleteConfirm'))) return;
    try {
      await removeProxy(proxy.id);
      useNotificationsStore.getState().notify({
        kind: 'success',
        message: t('proxyPool.notify.deleted'),
      });
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('proxyPool.notify.deleteError'),
      });
    }
  };

  const proxyAddress = (proxy: FreeBuffProxy) => {
    const host = proxy.port > 0 ? `${proxy.host}:${proxy.port}` : proxy.host;
    return `${proxy.scheme}://${host}`;
  };

  const proxyLocation = (proxy: FreeBuffProxy) => {
    const location = [proxy.country, proxy.region, proxy.city].filter(Boolean).join(' / ');
    return location || proxy.exit_ip || '-';
  };

  const healthVariant = (proxy: FreeBuffProxy) => {
    if (!proxy.is_active) return 'muted';
    if (proxy.health_status === 'healthy') return 'ok';
    if (proxy.health_status === 'unhealthy') return 'bad';
    return 'info';
  };

  const healthLabel = (proxy: FreeBuffProxy) => {
    if (!proxy.is_active) return t('proxyPool.health.disabled');
    if (proxy.health_status === 'healthy') return t('proxyPool.health.healthy');
    if (proxy.health_status === 'unhealthy') return t('proxyPool.health.unhealthy');
    return t('proxyPool.health.unknown');
  };

  const columns: TableColumn<AuthKey>[] = [
    {
      key: 'name',
      header: t('apiKeys.col.name'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.name}</strong>
          <span className="mono dim">{row.id}</span>
        </span>
      ),
    },
    {
      key: 'key_prefix',
      header: t('apiKeys.col.prefix'),
      render: (row) => <span className="mono">{row.key_prefix}...</span>,
    },
    {
      key: 'status',
      header: t('apiKeys.col.status'),
      render: (row) => (
        <Badge variant={row.is_active ? 'ok' : 'muted'}>
          {row.is_active ? t('apiKeys.status.active') : t('apiKeys.status.inactive')}
        </Badge>
      ),
    },
    {
      key: 'last_used_at',
      header: t('apiKeys.col.lastUsed'),
      render: (row) => <span className="dim">{fmtTime(row.last_used_at)}</span>,
    },
    {
      key: 'created_at',
      header: t('apiKeys.col.created'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (row) => (
        <Button
          size="sm"
          variant="danger"
          loading={deletingID === row.id}
          onClick={() => void remove(row)}
        >
          {t('common.delete')}
        </Button>
      ),
    },
  ];

  const proxyColumns: TableColumn<FreeBuffProxy>[] = [
    {
      key: 'name',
      header: t('proxyPool.col.name'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.name}</strong>
          <span className="mono dim">{row.id}</span>
        </span>
      ),
    },
    {
      key: 'url',
      header: t('proxyPool.col.url'),
      render: (row) => (
        <span className={styles.stack}>
          <span className="mono dim">{row.url_redacted}</span>
          <span className="mono dim">{proxyAddress(row)}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('proxyPool.col.status'),
      render: (row) => (
        <span className={styles.inlineBadges}>
          <Badge variant={row.is_active ? 'ok' : 'warn'}>
            {row.is_active ? t('proxyPool.status.active') : t('proxyPool.status.disabled')}
          </Badge>
          <Badge variant={healthVariant(row)}>{healthLabel(row)}</Badge>
        </span>
      ),
    },
    {
      key: 'location',
      header: t('proxyPool.col.location'),
      render: (row) => (
        <span className={styles.stack}>
          <span className="dim">{proxyLocation(row)}</span>
          {row.exit_ip && proxyLocation(row) !== row.exit_ip && (
            <span className="mono dim">{row.exit_ip}</span>
          )}
        </span>
      ),
    },
    {
      key: 'latency',
      header: t('proxyPool.col.latency'),
      render: (row) => <span className="dim">{fmtLatency(row.latency_ms)}</span>,
    },
    {
      key: 'last_checked_at',
      header: t('proxyPool.col.lastChecked'),
      render: (row) => <span className="dim">{fmtTime(row.last_checked_at)}</span>,
    },
    {
      key: 'last_error',
      header: t('proxyPool.col.lastError'),
      render: (row) => (
        <span className={styles.stack}>
          <span className="dim">{row.last_error || '-'}</span>
          {row.failure_count > 0 && (
            <span className="dim">{t('proxyPool.failureCount', { count: row.failure_count })}</span>
          )}
        </span>
      ),
    },
    {
      key: 'notes',
      header: t('proxyPool.col.notes'),
      render: (row) => <span className="dim">{row.notes || '-'}</span>,
    },
    {
      key: 'updated_at',
      header: t('proxyPool.col.updated'),
      render: (row) => <span className="dim">{fmtTime(row.updated_at)}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (row) => (
        <span className={styles.actionsCell} onClick={(event) => event.stopPropagation()}>
          <Button size="sm" onClick={() => editProxy(row)}>
            {t('common.edit')}
          </Button>
          <Button size="sm" onClick={() => void toggleProxy(row)} loading={proxySaving}>
            {row.is_active ? t('proxyPool.action.disable') : t('proxyPool.action.enable')}
          </Button>
          <Button size="sm" variant="danger" onClick={() => void deleteProxy(row)}>
            {t('common.delete')}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1>{t('settings.title')}</h1>
          <p>{t('settings.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            size="sm"
            loading={loading || proxiesLoading}
            onClick={() => {
              Promise.allSettled([fetchKeys(), fetchFreeBuff(), fetchProxies()]).then((results) => {
                const failed = results.find(
                  (item): item is PromiseRejectedResult => item.status === 'rejected'
                );
                if (failed) {
                  const message =
                    failed.reason instanceof Error
                      ? failed.reason.message
                      : t('common.error.generic');
                  useNotificationsStore.getState().notify({ kind: 'error', message });
                }
              });
            }}
          >
            {t('common.refresh')}
          </Button>
        </div>
      </section>

      <section className={styles.gridTwo}>
        <Card title={t('settings.scheduler.title')}>
          {scheduler ? (
            <div className={styles.stateGrid}>
              <span className={styles.stateItem}>
                {t('settings.scheduler.coreRatio')}
                <strong>{scheduler.config.premium_core_ratio}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.maxRatio')}
                <strong>{scheduler.config.premium_max_ratio}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.reserveRatio')}
                <strong>{scheduler.config.unlimited_reserve_ratio}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.reserveMin')}
                <strong>{scheduler.config.unlimited_min_reserve_accounts}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.queueThreshold')}
                <strong>{scheduler.config.premium_burst_queue_threshold}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.queueTimeout')}
                <strong>{`${scheduler.config.premium_queue_timeout_ms}ms`}</strong>
              </span>
            </div>
          ) : (
            <div className="empty">{t('settings.scheduler.unavailable')}</div>
          )}
        </Card>
        <Card title={t('settings.scheduler.effectiveTitle')}>
          {scheduler ? (
            <div className={styles.stateGrid}>
              <span className={styles.stateItem}>
                {t('settings.scheduler.activeAccounts')}
                <strong>{scheduler.limits.total_active_accounts}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.coreAccounts')}
                <strong>{scheduler.limits.core_premium_accounts}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.maxAccounts')}
                <strong>{scheduler.limits.max_premium_accounts}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.reserveAccounts')}
                <strong>{scheduler.limits.unlimited_reserve_accounts}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.premiumActive')}
                <strong>{scheduler.limits.premium_active_accounts}</strong>
              </span>
              <span className={styles.stateItem}>
                {t('settings.scheduler.queueDepth')}
                <strong>{scheduler.queue.premium_depth}</strong>
              </span>
            </div>
          ) : (
            <div className="empty">{t('settings.scheduler.unavailable')}</div>
          )}
        </Card>
      </section>

      {warningRows.length > 0 && (
        <section className={styles.notice}>
          <Badge variant="warn">{t('settings.scheduler.warnings')}</Badge>
          <span>{warningRows.join(' · ')}</span>
        </section>
      )}

      <section className={styles.gridTwo}>
        <Card title={proxyForm.id ? t('proxyPool.editTitle') : t('proxyPool.createTitle')}>
          <form
            id="proxy-editor"
            className={styles.proxyForm}
            onSubmit={(event) => void submitProxy(event)}
          >
            <Input
              label={t('proxyPool.field.name')}
              value={proxyForm.name}
              placeholder={t('proxyPool.placeholder.name')}
              onChange={(event) => setProxyForm((prev) => ({ ...prev, name: event.target.value }))}
            />
            <Input
              label={t('proxyPool.field.url')}
              value={proxyForm.proxy_url}
              placeholder={
                proxyForm.id ? t('proxyPool.placeholder.urlEdit') : t('proxyPool.placeholder.url')
              }
              onChange={(event) =>
                setProxyForm((prev) => ({ ...prev, proxy_url: event.target.value }))
              }
            />
            <Input
              label={t('proxyPool.field.notes')}
              value={proxyForm.notes}
              placeholder={t('proxyPool.placeholder.notes')}
              onChange={(event) => setProxyForm((prev) => ({ ...prev, notes: event.target.value }))}
            />
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={proxyForm.is_active}
                onChange={(event) =>
                  setProxyForm((prev) => ({ ...prev, is_active: event.target.checked }))
                }
              />
              <span>{t('proxyPool.field.active')}</span>
            </label>
            <div className={styles.actionsCell}>
              <Button
                type="submit"
                variant="primary"
                loading={proxySaving}
                disabled={!proxyForm.id && !proxyForm.proxy_url.trim()}
              >
                {proxyForm.id ? t('common.save') : t('common.create')}
              </Button>
              {proxyForm.id && (
                <Button type="button" variant="ghost" onClick={resetProxyForm}>
                  {t('common.cancel')}
                </Button>
              )}
            </div>
          </form>
        </Card>

        <Card title={t('proxyPool.importTitle')}>
          <form className={styles.proxyImport} onSubmit={(event) => void submitProxyImport(event)}>
            <textarea
              className={styles.textarea}
              value={proxyImportText}
              placeholder={t('proxyPool.placeholder.import')}
              spellCheck={false}
              onChange={(event) => setProxyImportText(event.target.value)}
            />
            <div className={styles.actionsCell}>
              <Button
                type="submit"
                variant="primary"
                loading={proxySaving}
                disabled={!proxyImportText.trim()}
              >
                {t('proxyPool.importSubmit')}
              </Button>
            </div>
          </form>
          {proxyImportResult &&
            Array.isArray(proxyImportResult.failures) &&
            proxyImportResult.failures.length > 0 && (
              <ul className={styles.warningList}>
                {proxyImportResult.failures.map((failure) => (
                  <li key={`${failure.line}-${failure.input}`} className={styles.warningItem}>
                    {t('proxyPool.importFailure', {
                      line: failure.line,
                      error: failure.error,
                    })}
                  </li>
                ))}
              </ul>
            )}
          {proxyImportResult &&
            Array.isArray(proxyImportResult.skipped_proxies) &&
            proxyImportResult.skipped_proxies.length > 0 && (
              <ul className={styles.warningList}>
                {proxyImportResult.skipped_proxies.map((skipped) => (
                  <li key={`${skipped.line}-${skipped.proxy.id}`} className={styles.warningItem}>
                    {t('proxyPool.importSkipped', {
                      line: skipped.line,
                      name: skipped.proxy.name,
                    })}
                  </li>
                ))}
              </ul>
            )}
        </Card>
      </section>

      <Card title={t('proxyPool.listTitle')}>
        <Table
          columns={proxyColumns}
          rows={proxies}
          getRowKey={(row) => row.id}
          onRowClick={editProxy}
          rowActionLabel={(row) => t('proxyPool.action.editProxy', { name: row.name })}
          empty={<div className="empty">{t('proxyPool.empty')}</div>}
        />
      </Card>

      <Card title={t('apiKeys.create.title')}>
        <form className={styles.createForm} onSubmit={(event) => void submit(event)}>
          <Input
            label={t('apiKeys.create.name')}
            value={name}
            placeholder={t('apiKeys.create.placeholder')}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" variant="primary" loading={creating} disabled={!name.trim()}>
            {t('apiKeys.create.submit')}
          </Button>
        </form>
        {createdKey && (
          <div className={styles.secretBox}>
            <div>
              <span>{t('apiKeys.created.label')}</span>
              <code>{createdKey.key}</code>
            </div>
            <div className={styles.actionsCell}>
              <Button size="sm" onClick={() => void copyCreatedKey()}>
                {t('apiKeys.created.copy')}
              </Button>
              <Button size="sm" variant="ghost" onClick={clearCreatedKey}>
                {t('apiKeys.created.hide')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card title={t('apiKeys.listTitle')}>
        <Table
          columns={columns}
          rows={keys}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('apiKeys.empty')}</div>}
        />
      </Card>
    </div>
  );
}
