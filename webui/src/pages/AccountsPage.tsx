import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { confirm } from '@/components/common/confirmation';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Table, type TableColumn } from '@/components/ui/Table';
import { AccountFormDialog } from '@/features/accounts';
import {
  accountHealthTone,
  accountScoreLabel,
  activeUpstreamSession,
  FREEBUFF_CHANNEL_ID,
  fmtCompact,
  fmtNumber,
  metricMap,
  poolTone,
  premiumQuota,
  quotaRemaining,
  schedulerAccountMap,
  schedulerSnapshot,
  stateTone,
  usageAccountMap,
} from '@/features/freebuffOperations';
import {
  useAccountsStore,
  useChannelsStore,
  useFreeBuffStore,
  useMetricsStore,
  useNotificationsStore,
  useUsageStore,
} from '@/stores';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { Account, BatchAccountPatch, ConfiguredQuotaPeriod, FreeBuffAccount } from '@/types';
import styles from './OperationsConsole.module.scss';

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

function asFreeBuffAccount(account: Account, freebuff?: FreeBuffAccount): FreeBuffAccount {
  return (
    freebuff ?? {
      ...account,
      quota_snapshots: [],
      upstream_sessions: [],
    }
  );
}

function searchText(account: FreeBuffAccount, schedulerState = ''): string {
  return [
    account.id,
    account.name,
    account.proxy_binding?.name ?? account.proxy_binding?.status ?? '',
    account.proxy_binding?.url_redacted ?? '',
    account.is_active ? 'active' : 'inactive',
    account.runtime?.on_cooldown ? 'cooldown' : '',
    schedulerState,
  ]
    .join(' ')
    .toLowerCase();
}

export function AccountsPage() {
  const { t } = useTranslation();
  const freebuffAccounts = useFreeBuffStore((s) => s.accounts);
  const schedulerRaw = useFreeBuffStore((s) => s.scheduler);
  const loading = useFreeBuffStore((s) => s.loading);
  const refreshing = useFreeBuffStore((s) => s.refreshing);
  const fetchFreeBuff = useFreeBuffStore((s) => s.fetch);
  const refreshAccount = useFreeBuffStore((s) => s.refreshAccount);
  const refreshAccounts = useFreeBuffStore((s) => s.refreshAccounts);
  const accounts = useAccountsStore((s) => s.list);
  const fetchAccounts = useAccountsStore((s) => s.fetch);
  const channels = useChannelsStore((s) => s.list);
  const fetchChannels = useChannelsStore((s) => s.fetch);
  const metrics = useMetricsStore((s) => s.list);
  const fetchMetrics = useMetricsStore((s) => s.fetch);
  const usageAccounts = useUsageStore((s) => s.accounts);
  const fetchUsage = useUsageStore((s) => s.fetch);

  const [nowUnix, setNowUnix] = useState(0);
  const [search, setSearch] = useState('');
  const [poolFilter, setPoolFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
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

  const scheduler = schedulerSnapshot(schedulerRaw);
  const schedulerByAccount = useMemo(() => schedulerAccountMap(scheduler), [scheduler]);
  const metricsByAccount = useMemo(() => metricMap(metrics), [metrics]);
  const usageByAccount = useMemo(() => usageAccountMap(usageAccounts), [usageAccounts]);

  const reload = useCallback(() => {
    return Promise.allSettled([
      fetchChannels(),
      fetchAccounts(FREEBUFF_CHANNEL_ID),
      fetchFreeBuff(),
      fetchMetrics('1h'),
      fetchUsage({ range: 'today', limit: 120 }),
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
  }, [fetchAccounts, fetchChannels, fetchFreeBuff, fetchMetrics, fetchUsage, t]);

  useEffect(() => {
    void reload();
    const id = window.setInterval(() => void reload(), POLL_SLOW_MS);
    return () => window.clearInterval(id);
  }, [reload]);

  useEffect(() => {
    const tick = () => setNowUnix(Math.floor(Date.now() / 1000));
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const freebuffByID = useMemo(
    () => new Map(freebuffAccounts.map((account) => [account.id, account])),
    [freebuffAccounts]
  );
  const rows = useMemo(() => {
    const base = accounts.length > 0 ? accounts : freebuffAccounts;
    return base
      .filter((account) => account.channel_id === FREEBUFF_CHANNEL_ID)
      .map((account) => asFreeBuffAccount(account, freebuffByID.get(account.id)));
  }, [accounts, freebuffAccounts, freebuffByID]);

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((account) => {
      const schedulerAccount = schedulerByAccount.get(account.id);
      const pool = schedulerAccount?.pool || 'unknown';
      const state = schedulerAccount?.state || 'unknown';
      if (poolFilter && pool !== poolFilter) return false;
      if (stateFilter && state !== stateFilter) return false;
      if (!needle) return true;
      return searchText(
        account,
        `${pool} ${state} ${schedulerAccount?.score_reasons.join(' ')}`
      ).includes(needle);
    });
  }, [poolFilter, rows, schedulerByAccount, search, stateFilter]);

  const stats = useMemo(() => {
    return filteredRows.reduce(
      (acc, account) => {
        const schedulerAccount = schedulerByAccount.get(account.id);
        acc.total += 1;
        if (account.is_active) acc.active += 1;
        if (account.runtime?.on_cooldown || schedulerAccount?.blocked_reason) acc.cooldown += 1;
        if (schedulerAccount?.pool === 'premium_capable') acc.premium += 1;
        if (schedulerAccount?.pool === 'low_tier') acc.lowTier += 1;
        acc.sessions += schedulerAccount?.session_count ?? account.runtime?.session_count ?? 0;
        acc.premiumRemaining += quotaRemaining(premiumQuota(account));
        return acc;
      },
      { total: 0, active: 0, cooldown: 0, premium: 0, lowTier: 0, sessions: 0, premiumRemaining: 0 }
    );
  }, [filteredRows, schedulerByAccount]);

  const visibleIdSet = useMemo(() => new Set(filteredRows.map((row) => row.id)), [filteredRows]);
  const visibleSelectedIds = useMemo(
    () => selectedIds.filter((id) => visibleIdSet.has(id)),
    [selectedIds, visibleIdSet]
  );
  const selectedIdSet = useMemo(() => new Set(visibleSelectedIds), [visibleSelectedIds]);
  const allVisibleSelected =
    filteredRows.length > 0 && filteredRows.every((row) => selectedIdSet.has(row.id));

  const setAccountSelected = (id: string, selected: boolean) => {
    setSelectedIds((prev) => {
      if (selected) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((item) => item !== id);
    });
  };

  const setVisibleSelected = (selected: boolean) => {
    setSelectedIds(selected ? filteredRows.map((row) => row.id) : []);
  };

  const openCreate = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };

  const openEdit = (row: Account) => {
    setEditing(row);
    setDialogOpen(true);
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
      await reload();
      setSelectedIds([]);
      notify({
        kind: 'success',
        message: t('accounts.batch.notify.updated', { count: fmtNumber(result.affected) }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : t('accounts.batch.notify.updateError');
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
      await reload();
      notify({ kind: 'success', message: t('accounts.notify.deleted') });
    } catch (err) {
      const message = err instanceof Error ? err.message : t('accounts.notify.deleteError');
      notify({ kind: 'error', message });
    }
  };

  const refreshOne = async (account: FreeBuffAccount) => {
    const notify = useNotificationsStore.getState().notify;
    try {
      await refreshAccount(account.id);
      notify({ kind: 'success', message: t('freebuff.notify.refreshed') });
    } catch (err) {
      const message = err instanceof Error ? err.message : t('freebuff.notify.refreshError');
      notify({ kind: 'error', message });
    }
  };

  const refreshAll = async () => {
    const notify = useNotificationsStore.getState().notify;
    try {
      const result = await refreshAccounts();
      notify({
        kind: result.failed > 0 ? 'warn' : 'success',
        message: t('freebuff.notify.batchRefreshed', {
          refreshed: fmtNumber(result.refreshed),
          failed: fmtNumber(result.failed),
        }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : t('freebuff.notify.refreshError');
      notify({ kind: 'error', message });
    }
  };

  const batchActionOptions = [
    { value: 'enable', label: t('accounts.batch.action.enable') },
    { value: 'disable', label: t('accounts.batch.action.disable') },
    { value: 'priority', label: t('accounts.batch.action.priority') },
    { value: 'rpm', label: t('accounts.batch.action.rpm') },
    { value: 'quota', label: t('accounts.batch.action.quota') },
    { value: 'clearQuota', label: t('accounts.batch.action.clearQuota') },
    { value: 'resetQuota', label: t('accounts.batch.action.resetQuota') },
    { value: 'sessionConcurrency', label: t('accounts.batch.action.sessionConcurrency') },
    { value: 'clearSessionConcurrency', label: t('accounts.batch.action.clearSessionConcurrency') },
  ];
  const batchQuotaPeriodOptions = [
    { value: 'day', label: t('accounts.form.period.day') },
    { value: 'week', label: t('accounts.form.period.week') },
    { value: 'month', label: t('accounts.form.period.month') },
  ];
  const poolOptions = [
    { value: '', label: t('common.all') },
    ...Array.from(new Set((scheduler?.accounts ?? []).map((account) => account.pool))).map(
      (pool) => ({
        value: pool,
        label: t(`scheduler.pool.${pool}`, { defaultValue: pool }),
      })
    ),
  ];
  const stateOptions = [
    { value: '', label: t('common.all') },
    ...Array.from(new Set((scheduler?.accounts ?? []).map((account) => account.state))).map(
      (state) => ({
        value: state,
        label: t(`scheduler.state.${state}`, { defaultValue: state }),
      })
    ),
  ];

  const columns: TableColumn<FreeBuffAccount>[] = [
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
      key: 'account',
      header: t('accountPools.col.account'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.name || fmtShortId(row.id)}</strong>
          <span className="mono dim">{fmtShortId(row.id, 12)}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('accountPools.col.status'),
      render: (row) => {
        const schedulerAccount = schedulerByAccount.get(row.id);
        return (
          <Badge variant={accountHealthTone(row, schedulerAccount)}>
            {row.runtime?.on_cooldown
              ? t('accounts.status.cooldown')
              : row.is_active
                ? t('accounts.status.active')
                : t('accounts.status.inactive')}
          </Badge>
        );
      },
    },
    {
      key: 'proxy',
      header: t('accountPools.col.proxy'),
      render: (row) => {
        const binding = row.proxy_binding;
        if (!binding) {
          return <span className="dim">{t('proxyPool.direct')}</span>;
        }
        const variant =
          binding.status === 'active'
            ? 'ok'
            : binding.status === 'disabled'
              ? 'warn'
              : 'bad';
        return (
          <span className={styles.metricStack}>
            <Badge variant={variant}>{binding.name || binding.proxy_id}</Badge>
            <span className="mono dim">
              {binding.url_redacted ||
                t(`proxyPool.binding.${binding.status}`, { defaultValue: binding.status })}
            </span>
          </span>
        );
      },
    },
    {
      key: 'pool',
      header: t('accountPools.col.pool'),
      render: (row) => {
        const schedulerAccount = schedulerByAccount.get(row.id);
        return (
          <span className={styles.inlineList}>
            <Badge variant={poolTone(schedulerAccount?.pool)}>
              {t(`scheduler.pool.${schedulerAccount?.pool || 'unknown'}`, {
                defaultValue: schedulerAccount?.pool || t('common.unknown'),
              })}
            </Badge>
            <Badge variant={stateTone(schedulerAccount?.state)}>
              {t(`scheduler.state.${schedulerAccount?.state || 'unknown'}`, {
                defaultValue: schedulerAccount?.state || t('common.unknown'),
              })}
            </Badge>
          </span>
        );
      },
    },
    {
      key: 'score',
      header: t('accountPools.col.score'),
      render: (row) => {
        const schedulerAccount = schedulerByAccount.get(row.id);
        return (
          <span className={styles.metricStack}>
            <strong>{accountScoreLabel(schedulerAccount)}</strong>
            <span className="dim">
              {schedulerAccount?.score_reasons.join(' · ') || t('accountPools.scoreUnavailable')}
            </span>
          </span>
        );
      },
    },
    {
      key: 'premium',
      header: t('accountPools.col.premium'),
      render: (row) => {
        const quota = premiumQuota(row);
        const schedulerAccount = schedulerByAccount.get(row.id);
        return (
          <span className={styles.metricStack}>
            <strong>
              {quota
                ? `${quota.recent_count}/${quota.limit_count}`
                : (schedulerAccount?.premium_remaining ?? '-')}
            </strong>
            <span className="dim">
              {fmtTime(quota?.reset_at || schedulerAccount?.premium_reset_at_unix)}
            </span>
          </span>
        );
      },
    },
    {
      key: 'sessions',
      header: t('accountPools.col.sessions'),
      render: (row) => {
        const schedulerAccount = schedulerByAccount.get(row.id);
        const active = activeUpstreamSession(row, nowUnix);
        return (
          <span className={styles.metricStack}>
            <strong>{schedulerAccount?.session_count ?? row.runtime?.session_count ?? 0}</strong>
            <span className="mono dim">{active?.model || '-'}</span>
          </span>
        );
      },
    },
    {
      key: 'traffic',
      header: t('accountPools.col.traffic'),
      render: (row) => {
        const metric = metricsByAccount.get(row.id);
        const usage = usageByAccount.get(row.id);
        return (
          <span className={styles.metricStack}>
            <strong>{`${fmtCompact(metric?.rpm ?? usage?.total_requests)}/${fmtCompact(metric?.tpm ?? usage?.total_tokens)}`}</strong>
            <span className="dim">{t('accountPools.rpmTpm')}</span>
          </span>
        );
      },
    },
    {
      key: 'config',
      header: t('accountPools.col.config'),
      render: (row) => (
        <span className={styles.metricStack}>
          <strong>{`P${row.priority} / RPM ${row.rpm_limit || '-'}`}</strong>
          <span className="dim">
            {t('accountPools.sessionConcurrency', {
              count: row.session_config?.max_concurrent_per_session ?? '-',
            })}
          </span>
        </span>
      ),
    },
    {
      key: 'decision',
      header: t('accountPools.col.decision'),
      render: (row) => (
        <span className={styles.metricStack}>
          <strong>{schedulerByAccount.get(row.id)?.last_decision_reason || '-'}</strong>
          <span className="dim">
            {fmtTime(row.runtime?.last_used_at_unix || row.upstream_state?.last_sync_at)}
          </span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (row) => (
        <span className={styles.actionsCell}>
          <Button size="sm" onClick={() => void refreshOne(row)} loading={refreshing}>
            {t('common.refresh')}
          </Button>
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
          <h1>{t('accountPools.title')}</h1>
          <p>{t('accountPools.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button size="sm" onClick={() => void reload()} loading={loading}>
            {t('common.refresh')}
          </Button>
          <Button size="sm" onClick={() => void refreshAll()} loading={refreshing}>
            {t('freebuff.actions.refreshAll')}
          </Button>
          <Button variant="primary" onClick={openCreate}>
            {t('accounts.create')}
          </Button>
        </div>
      </section>

      <section className={styles.kpiGrid}>
        <div className={styles.kpi}>
          <span>{t('accountPools.kpi.total')}</span>
          <strong>{fmtNumber(stats.total)}</strong>
          <em>{t('accountPools.kpi.active', { count: fmtNumber(stats.active) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('accountPools.kpi.premium')}</span>
          <strong>{fmtNumber(stats.premium)}</strong>
          <em>{t('accountPools.kpi.remaining', { count: fmtNumber(stats.premiumRemaining) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('accountPools.kpi.lowTier')}</span>
          <strong>{fmtNumber(stats.lowTier)}</strong>
          <em>{t('accountPools.kpi.cooldown', { count: fmtNumber(stats.cooldown) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('accountPools.kpi.sessions')}</span>
          <strong>{fmtNumber(stats.sessions)}</strong>
          <em>{t('accountPools.kpi.visible', { count: fmtNumber(filteredRows.length) })}</em>
        </div>
      </section>

      <section className={styles.filters}>
        <div className={styles.filterNarrow}>
          <Select
            label={t('accountPools.filter.pool')}
            value={poolFilter}
            options={poolOptions}
            onChange={(e) => {
              setPoolFilter(e.target.value);
              setSelectedIds([]);
            }}
          />
        </div>
        <div className={styles.filterNarrow}>
          <Select
            label={t('accountPools.filter.state')}
            value={stateFilter}
            options={stateOptions}
            onChange={(e) => {
              setStateFilter(e.target.value);
              setSelectedIds([]);
            }}
          />
        </div>
        <div className={styles.filterWide}>
          <Input
            label={t('accountPools.filter.search')}
            value={search}
            placeholder={t('accountPools.filter.searchPlaceholder')}
            onChange={(e) => {
              setSearch(e.target.value);
              setSelectedIds([]);
            }}
          />
        </div>
      </section>

      <section className={styles.batchPanel}>
        <div className={styles.batchSummary}>
          <strong>
            {t('accounts.batch.selected', { count: fmtNumber(visibleSelectedIds.length) })}
          </strong>
          <span>{t('accountPools.batch.hint')}</span>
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

      <section className={styles.panel}>
        <Table
          columns={columns}
          rows={filteredRows}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('common.empty')}</div>}
        />
      </section>

      <AccountFormDialog
        key={editing ? `edit-${editing.id}` : `create-${dialogOpen ? 'open' : 'closed'}`}
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        editing={editing}
        channels={channels}
        fixedChannelId={FREEBUFF_CHANNEL_ID}
        onSaved={() => void reload()}
      />
    </div>
  );
}
