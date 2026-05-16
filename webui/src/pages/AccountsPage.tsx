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
import type { Account } from '@/types';
import styles from './AccountsPage.module.scss';

type ViewMode = 'table' | 'cards';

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
    row.quota_period,
    row.is_active ? 'active' : 'inactive',
  ]
    .join(' ')
    .toLowerCase();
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

  const openCreate = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };

  const openEdit = (row: Account) => {
    setEditing(row);
    setDialogOpen(true);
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
            onChange={(e) => setChannelFilter(e.target.value)}
          />
        </div>
        <div className={styles.search}>
          <Input
            label={t('accounts.filter.search')}
            value={searchText}
            placeholder={t('accounts.filter.searchPlaceholder')}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>
        <div className={styles.spacer} />
        <Button variant="primary" onClick={openCreate}>
          {t('accounts.create')}
        </Button>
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
                <div className={styles.accountIdentity}>
                  <strong>{account.name || fmtShortId(account.id)}</strong>
                  <span className="dim mono">{account.channel_id}</span>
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
