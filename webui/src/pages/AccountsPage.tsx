import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Table, type TableColumn } from '@/components/ui/Table';
import { confirm } from '@/components/common/ConfirmationModal';
import { AccountFormDialog } from '@/features/accounts';
import { useAccountsStore, useChannelsStore, useNotificationsStore } from '@/stores';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtShortId, fmtTime, periodEndUnix } from '@/utils/format';
import type { Account, BatchAccountPatch, ConfiguredQuotaPeriod } from '@/types';
import styles from './AccountsPage.module.scss';

type ViewMode = 'table' | 'cards';
type BatchAction =
  | 'enable'
  | 'disable'
  | 'priority'
  | 'rpm'
  | 'quota'
  | 'clearQuota'
  | 'resetQuota'
  | 'sessionConcurrency'
  | 'clearSessionConcurrency';

function fmtNumber(value: number | null | undefined): string {
  return Math.max(0, Number(value ?? 0)).toLocaleString('zh-CN');
}

function fmtCompact(value: number | null | undefined): string {
  const n = Math.max(0, Number(value ?? 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function quotaPercent(row: Account): number {
  if (!row.quota_total || row.quota_total <= 0) return 0;
  return Math.min(100, Math.max(0, (row.quota_used / row.quota_total) * 100));
}

function accountTone(row: Account): 'ok' | 'warn' | 'muted' {
  if (!row.is_active) return 'muted';
  if (row.runtime?.on_cooldown) return 'warn';
  return 'ok';
}

function accountSearchText(row: Account): string {
  return [
    row.id,
    row.name,
    row.channel_id,
    row.priority,
    row.rpm_limit,
    row.session_config?.max_concurrent_per_session ?? '',
    row.quota_period,
    row.is_active ? 'active' : 'inactive',
  ]
    .join(' ')
    .toLowerCase();
}

function accountSessionConcurrency(row: Account): number | null {
  const value = row.session_config?.max_concurrent_per_session;
  return typeof value === 'number' && value > 0 ? value : null;
}

export function AccountsPage() {
  const { t } = useTranslation();
  const accounts = useAccountsStore((s) => s.list);
  const loading = useAccountsStore((s) => s.loading);
  const fetchAccounts = useAccountsStore((s) => s.fetch);
  const channels = useChannelsStore((s) => s.list);
  const fetchChannels = useChannelsStore((s) => s.fetch);

  const [channelFilter, setChannelFilter] = useState<string>('');
  const [searchText, setSearchText] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Account | undefined>(undefined);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchAction, setBatchAction] = useState<BatchAction>('enable');
  const [batchPriority, setBatchPriority] = useState('50');
  const [batchRpm, setBatchRpm] = useState('0');
  const [batchQuotaTotal, setBatchQuotaTotal] = useState('100000');
  const [batchQuotaPeriod, setBatchQuotaPeriod] = useState<ConfiguredQuotaPeriod>('day');
  const [batchSessionConcurrency, setBatchSessionConcurrency] = useState('2');
  const [batchSaving, setBatchSaving] = useState(false);

  useEffect(() => {
    fetchChannels().catch(() => {
      // Channels page surfaces this error; ignore here.
    });
  }, [fetchChannels]);

  useEffect(() => {
    const safeFetch = () => {
      fetchAccounts(channelFilter || undefined).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : t('accounts.notify.fetchError');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_SLOW_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [fetchAccounts, channelFilter, t]);

  const channelOptions = [
    { value: '', label: t('common.all') },
    ...channels.map((c) => ({ value: c.id, label: c.id })),
  ];
  const batchActionOptions = [
    { value: 'enable', label: t('accounts.batch.action.enable') },
    { value: 'disable', label: t('accounts.batch.action.disable') },
    { value: 'priority', label: t('accounts.batch.action.priority') },
    { value: 'rpm', label: t('accounts.batch.action.rpm') },
    { value: 'quota', label: t('accounts.batch.action.quota') },
    { value: 'clearQuota', label: t('accounts.batch.action.clearQuota') },
    { value: 'resetQuota', label: t('accounts.batch.action.resetQuota') },
    { value: 'sessionConcurrency', label: t('accounts.batch.action.sessionConcurrency') },
    {
      value: 'clearSessionConcurrency',
      label: t('accounts.batch.action.clearSessionConcurrency'),
    },
  ];
  const batchQuotaPeriodOptions = [
    { value: 'day', label: t('accounts.form.period.day') },
    { value: 'week', label: t('accounts.form.period.week') },
    { value: 'month', label: t('accounts.form.period.month') },
  ];

  const filteredAccounts = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    if (!needle) return accounts;
    return accounts.filter((row) => accountSearchText(row).includes(needle));
  }, [accounts, searchText]);

  const stats = useMemo(() => {
    return filteredAccounts.reduce(
      (acc, row) => {
        acc.total += 1;
        if (row.is_active) acc.active += 1;
        if (row.runtime?.on_cooldown) acc.cooldown += 1;
        acc.sessions += row.runtime?.session_count ?? 0;
        if (row.quota_total > 0) {
          acc.quotaUsed += row.quota_used;
          acc.quotaTotal += row.quota_total;
        }
        return acc;
      },
      {
        total: 0,
        active: 0,
        cooldown: 0,
        sessions: 0,
        quotaUsed: 0,
        quotaTotal: 0,
      }
    );
  }, [filteredAccounts]);

  const visibleIdSet = useMemo(
    () => new Set(filteredAccounts.map((row) => row.id)),
    [filteredAccounts]
  );
  const visibleSelectedIds = useMemo(
    () => selectedIds.filter((id) => visibleIdSet.has(id)),
    [selectedIds, visibleIdSet]
  );
  const selectedIdSet = useMemo(() => new Set(visibleSelectedIds), [visibleSelectedIds]);
  const allVisibleSelected =
    filteredAccounts.length > 0 && filteredAccounts.every((row) => selectedIdSet.has(row.id));

  const openCreate = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };

  const openEdit = (row: Account) => {
    setEditing(row);
    setDialogOpen(true);
  };

  const setAccountSelected = (id: string, selected: boolean) => {
    setSelectedIds((prev) => {
      if (selected) {
        return prev.includes(id) ? prev : [...prev, id];
      }
      return prev.filter((item) => item !== id);
    });
  };

  const setVisibleSelected = (selected: boolean) => {
    setSelectedIds(selected ? filteredAccounts.map((row) => row.id) : []);
  };

  const buildBatchPatch = (): BatchAccountPatch | null => {
    switch (batchAction) {
      case 'enable':
        return { is_active: true };
      case 'disable':
        return { is_active: false };
      case 'priority': {
        const value = Number(batchPriority);
        if (!Number.isFinite(value) || value < 0) return null;
        return { priority: Math.floor(value) };
      }
      case 'rpm': {
        const value = Number(batchRpm);
        if (!Number.isFinite(value) || value < 0) return null;
        return { rpm_limit: Math.floor(value) };
      }
      case 'quota': {
        const value = Number(batchQuotaTotal);
        if (!Number.isFinite(value) || value <= 0) return null;
        return {
          quota_total: Math.floor(value),
          quota_period: batchQuotaPeriod,
          reset_quota_used: true,
        };
      }
      case 'clearQuota':
        return { quota_total: 0 };
      case 'resetQuota':
        return { reset_quota_used: true };
      case 'sessionConcurrency': {
        const value = Number(batchSessionConcurrency);
        if (!Number.isFinite(value) || value < 1 || value > 16) return null;
        return { session_max_concurrent_per_session: Math.floor(value) };
      }
      case 'clearSessionConcurrency':
        return { clear_session_max_concurrent_per_session: true };
      default:
        return null;
    }
  };

  const handleBatchApply = async () => {
    const notify = useNotificationsStore.getState().notify;
    if (visibleSelectedIds.length === 0) {
      notify({ kind: 'error', message: t('accounts.batch.error.selectAccounts') });
      return;
    }
    const patch = buildBatchPatch();
    if (!patch) {
      notify({ kind: 'error', message: t('accounts.batch.error.invalidValue') });
      return;
    }
    setBatchSaving(true);
    try {
      const result = await useAccountsStore.getState().batchUpdate({
        account_ids: visibleSelectedIds,
        patch,
      });
      await fetchAccounts(channelFilter || undefined);
      setSelectedIds([]);
      notify({
        kind: 'success',
        message: t('accounts.batch.notify.updated', { count: fmtNumber(result.affected) }),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('accounts.batch.notify.updateError');
      notify({ kind: 'error', message });
    } finally {
      setBatchSaving(false);
    }
  };

  const handleDelete = async (row: Account) => {
    const ok = await confirm({
      title: t('accounts.deleteConfirm.title'),
      message: t('accounts.deleteConfirm.message'),
      danger: true,
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
    });
    if (!ok) return;
    const notify = useNotificationsStore.getState().notify;
    try {
      await useAccountsStore.getState().remove(row.id);
      notify({ kind: 'success', message: t('accounts.notify.deleted') });
    } catch (err) {
      const message = err instanceof Error ? err.message : t('accounts.notify.deleteError');
      notify({ kind: 'error', message });
    }
  };

  const columns: TableColumn<Account>[] = [
    {
      key: 'select',
      header: (
        <input
          type="checkbox"
          className={styles.checkbox}
          aria-label={t('accounts.batch.selectVisible')}
          checked={allVisibleSelected}
          onChange={(e) => setVisibleSelected(e.target.checked)}
        />
      ),
      className: styles.selectColumn,
      render: (row) => (
        <input
          type="checkbox"
          className={styles.checkbox}
          aria-label={t('accounts.batch.selectAccount', { name: row.name || row.id })}
          checked={selectedIdSet.has(row.id)}
          onChange={(e) => setAccountSelected(row.id, e.target.checked)}
        />
      ),
    },
    {
      key: 'name',
      header: t('accounts.col.name'),
      render: (row) => (
        <div className={styles.accountIdentity}>
          <strong>{row.name || fmtShortId(row.id)}</strong>
          <span className="dim mono">{fmtShortId(row.id, 12)}</span>
        </div>
      ),
    },
    {
      key: 'channel_id',
      header: t('accounts.col.channel'),
      render: (row) => <span className="mono">{row.channel_id}</span>,
    },
    {
      key: 'priority',
      header: t('accounts.col.priority'),
      render: (row) => row.priority,
    },
    {
      key: 'rpm',
      header: t('accounts.col.rpm'),
      render: (row) => <span className="mono">{row.rpm_limit || '-'}</span>,
    },
    {
      key: 'session_concurrency',
      header: t('accounts.col.sessionConcurrency'),
      render: (row) => {
        const custom = accountSessionConcurrency(row);
        return custom ? (
          <span className="mono">{custom}</span>
        ) : (
          <span className="dim">{t('accounts.sessionConcurrency.inherit')}</span>
        );
      },
    },
    {
      key: 'quota',
      header: t('accounts.col.quota'),
      render: (row) =>
        row.quota_total > 0 ? (
          <span className={styles.quotaCell}>
            <span className={styles.quotaTrack} aria-hidden="true">
              <span style={{ width: `${quotaPercent(row)}%` }} />
            </span>
            <span className="mono">{`${row.quota_used} / ${row.quota_total}`}</span>
            <span className={styles.quotaMeta}>
              {`${t('accounts.quota.until')} ${fmtTime(
                periodEndUnix(row.quota_period_start, row.quota_period)
              )}`}
            </span>
          </span>
        ) : (
          <span className="dim">{t('accounts.quota.empty')}</span>
        ),
    },
    {
      key: 'status',
      header: t('accounts.col.status'),
      render: (row) => (
        <Badge variant={accountTone(row)}>
          {row.runtime?.on_cooldown
            ? t('accounts.status.cooldown')
            : row.is_active
              ? t('accounts.status.active')
              : t('accounts.status.inactive')}
        </Badge>
      ),
    },
    {
      key: 'sessions',
      header: t('accounts.col.sessions'),
      render: (row) => row.runtime?.session_count ?? 0,
    },
    {
      key: 'cooldown',
      header: t('accounts.col.cooldown'),
      render: (row) =>
        row.runtime?.on_cooldown ? (
          <Badge variant="warn">{t('accounts.cooldown')}</Badge>
        ) : (
          <span className="dim">-</span>
        ),
    },
    {
      key: 'failures',
      header: t('accounts.col.failures'),
      render: (row) => row.runtime?.consecutive_failures ?? 0,
    },
    {
      key: 'updated_at',
      header: t('accounts.col.updated'),
      render: (row) => <span className="dim">{fmtTime(row.updated_at)}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (row) => (
        <span className={styles.actionsCell}>
          <Button size="sm" onClick={() => openEdit(row)}>
            {t('common.edit')}
          </Button>
          <Button size="sm" variant="danger" onClick={() => void handleDelete(row)}>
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
          <h1>{t('accounts.title')}</h1>
          <p>{t('accounts.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            size="sm"
            onClick={() => {
              fetchAccounts(channelFilter || undefined).catch((err: unknown) => {
                const message =
                  err instanceof Error ? err.message : t('accounts.notify.fetchError');
                useNotificationsStore.getState().notify({ kind: 'error', message });
              });
            }}
            loading={loading}
          >
            {t('common.refresh')}
          </Button>
          <div className={styles.segmented} aria-label={t('accounts.viewMode.label')}>
            <button
              type="button"
              className={viewMode === 'table' ? styles.segmentActive : styles.segment}
              onClick={() => setViewMode('table')}
            >
              {t('accounts.viewMode.table')}
            </button>
            <button
              type="button"
              className={viewMode === 'cards' ? styles.segmentActive : styles.segment}
              onClick={() => setViewMode('cards')}
            >
              {t('accounts.viewMode.cards')}
            </button>
          </div>
        </div>
      </section>

      <section className={styles.stats}>
        <div className={styles.stat}>
          <span>{t('accounts.kpi.total')}</span>
          <strong>{fmtNumber(stats.total)}</strong>
          <em>{t('accounts.kpi.active', { count: fmtNumber(stats.active) })}</em>
        </div>
        <div className={styles.stat}>
          <span>{t('accounts.kpi.sessions')}</span>
          <strong>{fmtNumber(stats.sessions)}</strong>
          <em>{t('accounts.kpi.cooldown', { count: fmtNumber(stats.cooldown) })}</em>
        </div>
        <div className={styles.stat}>
          <span>{t('accounts.kpi.quotaUsed')}</span>
          <strong>{fmtCompact(stats.quotaUsed)}</strong>
          <em>{t('accounts.kpi.quotaTotal', { count: fmtCompact(stats.quotaTotal) })}</em>
        </div>
        <div className={styles.stat}>
          <span>{t('accounts.kpi.channels')}</span>
          <strong>{fmtNumber(new Set(filteredAccounts.map((row) => row.channel_id)).size)}</strong>
          <em>{channelFilter || t('common.all')}</em>
        </div>
      </section>

      <section className={styles.toolbar}>
        <div className={styles.filterChannel}>
          <Select
            label={t('accounts.filter.channel')}
            value={channelFilter}
            options={channelOptions}
            onChange={(e) => {
              setChannelFilter(e.target.value);
              setSelectedIds([]);
            }}
          />
        </div>
        <div className={styles.search}>
          <Input
            label={t('accounts.filter.search')}
            value={searchText}
            placeholder={t('accounts.filter.searchPlaceholder')}
            onChange={(e) => {
              setSearchText(e.target.value);
              setSelectedIds([]);
            }}
          />
        </div>
        <div className={styles.spacer} />
        <Button variant="primary" onClick={openCreate}>
          {t('accounts.create')}
        </Button>
      </section>

      <section className={styles.batchPanel}>
        <div className={styles.batchSummary}>
          <strong>
            {t('accounts.batch.selected', { count: fmtNumber(visibleSelectedIds.length) })}
          </strong>
          <span>{t('accounts.batch.hint')}</span>
        </div>
        <div className={styles.batchControls}>
          <div className={styles.batchAction}>
            <Select
              label={t('accounts.batch.field.action')}
              value={batchAction}
              options={batchActionOptions}
              onChange={(e) => setBatchAction(e.target.value as BatchAction)}
            />
          </div>
          {batchAction === 'priority' && (
            <div className={styles.batchNumber}>
              <Input
                type="number"
                min={0}
                step={1}
                label={t('accounts.batch.field.priority')}
                value={batchPriority}
                onChange={(e) => setBatchPriority(e.target.value)}
              />
            </div>
          )}
          {batchAction === 'rpm' && (
            <div className={styles.batchNumber}>
              <Input
                type="number"
                min={0}
                step={1}
                label={t('accounts.batch.field.rpm')}
                value={batchRpm}
                onChange={(e) => setBatchRpm(e.target.value)}
              />
            </div>
          )}
          {batchAction === 'quota' && (
            <>
              <div className={styles.batchNumber}>
                <Input
                  type="number"
                  min={1}
                  step={1}
                  label={t('accounts.batch.field.quotaTotal')}
                  value={batchQuotaTotal}
                  onChange={(e) => setBatchQuotaTotal(e.target.value)}
                />
              </div>
              <div className={styles.batchPeriod}>
                <Select
                  label={t('accounts.batch.field.quotaPeriod')}
                  value={batchQuotaPeriod}
                  options={batchQuotaPeriodOptions}
                  onChange={(e) => setBatchQuotaPeriod(e.target.value as ConfiguredQuotaPeriod)}
                />
              </div>
            </>
          )}
          {batchAction === 'sessionConcurrency' && (
            <div className={styles.batchNumber}>
              <Input
                type="number"
                min={1}
                max={16}
                step={1}
                label={t('accounts.batch.field.sessionConcurrency')}
                value={batchSessionConcurrency}
                onChange={(e) => setBatchSessionConcurrency(e.target.value)}
              />
            </div>
          )}
          <Button
            size="sm"
            variant="primary"
            loading={batchSaving}
            disabled={visibleSelectedIds.length === 0}
            onClick={() => void handleBatchApply()}
          >
            {t('accounts.batch.apply')}
          </Button>
          <Button
            size="sm"
            disabled={visibleSelectedIds.length === 0 || batchSaving}
            onClick={() => setSelectedIds([])}
          >
            {t('accounts.batch.clear')}
          </Button>
        </div>
      </section>

      {viewMode === 'table' ? (
        <section className={styles.panel}>
          <Table
            columns={columns}
            rows={filteredAccounts}
            getRowKey={(row) => row.id}
            empty={<div className="empty">{t('common.empty')}</div>}
          />
        </section>
      ) : (
        <section className={styles.accountGrid}>
          {filteredAccounts.length === 0 && <div className="empty">{t('common.empty')}</div>}
          {filteredAccounts.map((account) => (
            <article key={account.id} className={styles.accountCard}>
              <header>
                <div className={styles.cardTitle}>
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    aria-label={t('accounts.batch.selectAccount', {
                      name: account.name || account.id,
                    })}
                    checked={selectedIdSet.has(account.id)}
                    onChange={(e) => setAccountSelected(account.id, e.target.checked)}
                  />
                  <div className={styles.accountIdentity}>
                    <strong>{account.name || fmtShortId(account.id)}</strong>
                    <span className="dim mono">{account.channel_id}</span>
                  </div>
                </div>
                <Badge variant={accountTone(account)}>
                  {account.runtime?.on_cooldown
                    ? t('accounts.status.cooldown')
                    : account.is_active
                      ? t('accounts.status.active')
                      : t('accounts.status.inactive')}
                </Badge>
              </header>
              <div className={styles.cardQuota}>
                <div>
                  <span>{t('accounts.metric.quota')}</span>
                  <strong>
                    {account.quota_total > 0
                      ? `${fmtCompact(account.quota_used)} / ${fmtCompact(account.quota_total)}`
                      : t('accounts.quota.empty')}
                  </strong>
                </div>
                <span className={styles.quotaTrack} aria-hidden="true">
                  <span style={{ width: `${quotaPercent(account)}%` }} />
                </span>
              </div>
              <div className={styles.cardMetrics}>
                <span>
                  {t('accounts.metric.priority')}
                  <strong>{account.priority}</strong>
                </span>
                <span>
                  {t('accounts.metric.rpm')}
                  <strong>{account.rpm_limit || '-'}</strong>
                </span>
                <span>
                  {t('accounts.metric.sessionConcurrency')}
                  <strong>
                    {accountSessionConcurrency(account) ??
                      t('accounts.sessionConcurrency.inherit')}
                  </strong>
                </span>
                <span>
                  {t('accounts.metric.sessions')}
                  <strong>{account.runtime?.session_count ?? 0}</strong>
                </span>
                <span>
                  {t('accounts.metric.failures')}
                  <strong>{account.runtime?.consecutive_failures ?? 0}</strong>
                </span>
              </div>
              <footer>
                <span>{fmtTime(account.updated_at)}</span>
                <span className={styles.actionsCell}>
                  <Button size="sm" onClick={() => openEdit(account)}>
                    {t('common.edit')}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void handleDelete(account)}>
                    {t('common.delete')}
                  </Button>
                </span>
              </footer>
            </article>
          ))}
        </section>
      )}
      <AccountFormDialog
        key={editing ? `edit-${editing.id}` : `create-${dialogOpen ? 'open' : 'closed'}`}
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        editing={editing}
        channels={channels}
      />
    </div>
  );
}
