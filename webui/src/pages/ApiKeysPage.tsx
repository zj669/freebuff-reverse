import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Table, type TableColumn } from '@/components/ui/Table';
import { schedulerSnapshot } from '@/features/freebuffOperations';
import { useAuthKeysStore, useFreeBuffStore, useNotificationsStore } from '@/stores';
import { fmtTime } from '@/utils/format';
import type { AuthKey } from '@/types';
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
  const [name, setName] = useState('');

  const scheduler = schedulerSnapshot(schedulerRaw);
  const warningRows = useMemo(
    () => [...(scheduler?.warnings ?? []), ...(scheduler?.limits.warnings ?? [])],
    [scheduler]
  );

  useEffect(() => {
    Promise.allSettled([fetchKeys(), fetchFreeBuff()]).then((results) => {
      const failed = results.find(
        (item): item is PromiseRejectedResult => item.status === 'rejected'
      );
      if (failed) {
        const message =
          failed.reason instanceof Error ? failed.reason.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      }
    });
  }, [fetchFreeBuff, fetchKeys, t]);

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
            loading={loading}
            onClick={() => {
              Promise.allSettled([fetchKeys(), fetchFreeBuff()]).then((results) => {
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
