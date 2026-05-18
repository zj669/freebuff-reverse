import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Table, type TableColumn } from '@/components/ui/Table';
import { schedulerSnapshot } from '@/features/freebuffOperations';
import {
  useAuthKeysStore,
  useFreeBuffStore,
  useNotificationsStore,
  useProxyPoolStore,
  useSystemLogsStore,
} from '@/stores';
import { fmtLatency, fmtTime } from '@/utils/format';
import type { AuthKey, FreeBuffProxy, FreeBuffProxyInput, SystemLogEntry } from '@/types';
import styles from './OperationsConsole.module.scss';

const defaultSystemLogFilter = {
  component: 'freebuff_protocol_login',
  level: '',
  job_id: '',
  limit: '100',
};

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
  const proxyTestingID = useProxyPoolStore((s) => s.testingID);
  const proxyImportResult = useProxyPoolStore((s) => s.importResult);
  const fetchProxies = useProxyPoolStore((s) => s.fetch);
  const createProxy = useProxyPoolStore((s) => s.create);
  const updateProxy = useProxyPoolStore((s) => s.update);
  const testProxy = useProxyPoolStore((s) => s.test);
  const removeProxy = useProxyPoolStore((s) => s.remove);
  const importProxies = useProxyPoolStore((s) => s.importText);
  const systemLogs = useSystemLogsStore((s) => s.list);
  const systemLogsLoading = useSystemLogsStore((s) => s.loading);
  const fetchSystemLogs = useSystemLogsStore((s) => s.fetch);
  const [name, setName] = useState('');
  const [systemLogFilter, setSystemLogFilter] = useState(defaultSystemLogFilter);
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
    Promise.allSettled([
      fetchKeys(),
      fetchFreeBuff(),
      fetchProxies(),
      fetchSystemLogs({
        component: defaultSystemLogFilter.component,
        limit: parseSystemLogLimit(defaultSystemLogFilter.limit),
      }),
    ]).then((results) => {
      const failed = results.find(
        (item): item is PromiseRejectedResult => item.status === 'rejected'
      );
      if (failed) {
        const message =
          failed.reason instanceof Error ? failed.reason.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      }
    });
  }, [fetchFreeBuff, fetchKeys, fetchProxies, fetchSystemLogs, t]);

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

  const systemLogQuery = () => ({
    component: systemLogFilter.component || undefined,
    level: systemLogFilter.level || undefined,
    job_id: systemLogFilter.job_id.trim() || undefined,
    limit: parseSystemLogLimit(systemLogFilter.limit),
  });

  const loadSystemLogs = async () => {
    try {
      await fetchSystemLogs(systemLogQuery());
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('settings.systemLogs.notify.fetchError'),
      });
    }
  };

  const submitSystemLogFilter = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await loadSystemLogs();
  };

  const resetSystemLogFilter = () => {
    setSystemLogFilter(defaultSystemLogFilter);
    void fetchSystemLogs({
      component: defaultSystemLogFilter.component,
      limit: parseSystemLogLimit(defaultSystemLogFilter.limit),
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

  const testProxyNow = async (proxy: FreeBuffProxy) => {
    try {
      const tested = await testProxy(proxy.id);
      useNotificationsStore.getState().notify({
        kind: tested.health_status === 'healthy' ? 'success' : 'warn',
        message: t('proxyPool.notify.tested', { status: healthStatusLabel(tested.health_status) }),
      });
    } catch (err) {
      useNotificationsStore.getState().notify({
        kind: 'error',
        message: err instanceof Error ? err.message : t('proxyPool.notify.testError'),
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

  const healthStatusLabel = (status: FreeBuffProxy['health_status']) => {
    if (status === 'healthy') return t('proxyPool.health.healthy');
    if (status === 'unhealthy') return t('proxyPool.health.unhealthy');
    return t('proxyPool.health.unknown');
  };

  const healthLabel = (proxy: FreeBuffProxy) => {
    if (!proxy.is_active) return t('proxyPool.health.disabled');
    return healthStatusLabel(proxy.health_status);
  };

  const systemLogLevelText = (level: string) => {
    if (level === 'error') return t('settings.systemLogs.level.error');
    if (level === 'warn') return t('settings.systemLogs.level.warn');
    return t('settings.systemLogs.level.info');
  };

  const systemLogComponentText = (component: string) => {
    if (component === 'freebuff_protocol_login') {
      return t('settings.systemLogs.component.freebuffProtocolLogin');
    }
    if (component === 'proxy_pool') return t('settings.systemLogs.component.proxyPool');
    if (component === 'system') return t('settings.systemLogs.component.system');
    return component;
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

  const systemLogColumns: TableColumn<SystemLogEntry>[] = [
    {
      key: 'created_at',
      header: t('settings.systemLogs.col.time'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'level',
      header: t('settings.systemLogs.col.level'),
      render: (row) => (
        <Badge variant={systemLogLevelVariant(row.level)}>{systemLogLevelText(row.level)}</Badge>
      ),
    },
    {
      key: 'event',
      header: t('settings.systemLogs.col.event'),
      render: (row) => (
        <span className={styles.stack}>
          <strong>{row.event}</strong>
          <span className="mono dim">{systemLogComponentText(row.component)}</span>
        </span>
      ),
    },
    {
      key: 'message',
      header: t('settings.systemLogs.col.message'),
      render: (row) => <span className={styles.messageText}>{row.message || '-'}</span>,
    },
    {
      key: 'job_id',
      header: t('settings.systemLogs.col.job'),
      render: (row) => <span className="mono dim">{row.job_id || '-'}</span>,
    },
    {
      key: 'metadata',
      header: t('settings.systemLogs.col.metadata'),
      render: (row) => <code className={styles.metadataText}>{systemLogMetadataText(row)}</code>,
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
          <Button size="sm" type="button" onClick={() => editProxy(row)}>
            {t('common.edit')}
          </Button>
          <Button
            size="sm"
            type="button"
            onClick={() => void testProxyNow(row)}
            loading={proxyTestingID === row.id}
          >
            {t('proxyPool.action.test')}
          </Button>
          <Button
            size="sm"
            type="button"
            onClick={() => void toggleProxy(row)}
            loading={proxySaving}
          >
            {row.is_active ? t('proxyPool.action.disable') : t('proxyPool.action.enable')}
          </Button>
          <Button size="sm" type="button" variant="danger" onClick={() => void deleteProxy(row)}>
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
            loading={loading || proxiesLoading || systemLogsLoading}
            onClick={() => {
              Promise.allSettled([
                fetchKeys(),
                fetchFreeBuff(),
                fetchProxies(),
                fetchSystemLogs(systemLogQuery()),
              ]).then((results) => {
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

      <Card title={t('settings.systemLogs.title')}>
        <form
          className={`${styles.filters} ${styles.systemLogFilters}`}
          onSubmit={(event) => void submitSystemLogFilter(event)}
        >
          <Select
            className={styles.filterNarrow}
            label={t('settings.systemLogs.filter.component')}
            value={systemLogFilter.component}
            options={[
              { value: '', label: t('common.all') },
              {
                value: 'freebuff_protocol_login',
                label: t('settings.systemLogs.component.freebuffProtocolLogin'),
              },
              { value: 'proxy_pool', label: t('settings.systemLogs.component.proxyPool') },
              { value: 'system', label: t('settings.systemLogs.component.system') },
            ]}
            onChange={(event) =>
              setSystemLogFilter((prev) => ({ ...prev, component: event.target.value }))
            }
          />
          <Select
            className={styles.filterNarrow}
            label={t('settings.systemLogs.filter.level')}
            value={systemLogFilter.level}
            options={[
              { value: '', label: t('common.all') },
              { value: 'info', label: t('settings.systemLogs.level.info') },
              { value: 'warn', label: t('settings.systemLogs.level.warn') },
              { value: 'error', label: t('settings.systemLogs.level.error') },
            ]}
            onChange={(event) =>
              setSystemLogFilter((prev) => ({ ...prev, level: event.target.value }))
            }
          />
          <Input
            className={styles.filterWide}
            label={t('settings.systemLogs.filter.job')}
            value={systemLogFilter.job_id}
            placeholder={t('settings.systemLogs.placeholder.job')}
            onChange={(event) =>
              setSystemLogFilter((prev) => ({ ...prev, job_id: event.target.value }))
            }
          />
          <Input
            className={styles.filterNarrow}
            type="number"
            min={1}
            max={500}
            label={t('settings.systemLogs.filter.limit')}
            value={systemLogFilter.limit}
            onChange={(event) =>
              setSystemLogFilter((prev) => ({ ...prev, limit: event.target.value }))
            }
          />
          <div className={styles.actionsCell}>
            <Button type="submit" variant="primary" loading={systemLogsLoading}>
              {t('common.refresh')}
            </Button>
            <Button type="button" variant="ghost" onClick={resetSystemLogFilter}>
              {t('settings.systemLogs.reset')}
            </Button>
          </div>
        </form>
        <Table
          columns={systemLogColumns}
          rows={systemLogs}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('settings.systemLogs.empty')}</div>}
        />
      </Card>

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

function parseSystemLogLimit(value: string) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 100;
  return Math.min(parsed, 500);
}

function systemLogLevelVariant(level: string) {
  if (level === 'error') return 'bad';
  if (level === 'warn') return 'warn';
  return 'info';
}

function systemLogMetadataText(row: SystemLogEntry) {
  if (!row.metadata || Object.keys(row.metadata).length === 0) return '-';
  try {
    return JSON.stringify(row.metadata);
  } catch {
    return '-';
  }
}
