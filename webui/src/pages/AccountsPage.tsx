import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { Table, type TableColumn } from '@/components/ui/Table';
import { confirm } from '@/components/common/ConfirmationModal';
import { AccountFormDialog } from '@/features/accounts';
import {
  useAccountsStore,
  useChannelsStore,
  useNotificationsStore,
} from '@/stores';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtTime, periodEndUnix } from '@/utils/format';
import type { Account } from '@/types';
import styles from './AccountsPage.module.scss';

export function AccountsPage() {
  const { t } = useTranslation();
  const accounts = useAccountsStore((s) => s.list);
  const loading = useAccountsStore((s) => s.loading);
  const fetchAccounts = useAccountsStore((s) => s.fetch);
  const channels = useChannelsStore((s) => s.list);
  const fetchChannels = useChannelsStore((s) => s.fetch);

  const [channelFilter, setChannelFilter] = useState<string>('');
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
        const message =
          err instanceof Error ? err.message : t('accounts.notify.fetchError');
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
      const message =
        err instanceof Error ? err.message : t('accounts.notify.deleteError');
      notify({ kind: 'error', message });
    }
  };

  const columns: TableColumn<Account>[] = [
    {
      key: 'name',
      header: t('accounts.col.name'),
      render: (row) => row.name,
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
      key: 'quota',
      header: t('accounts.col.quota'),
      render: (row) =>
        row.quota_total > 0 ? (
          <span className={styles.quotaCell}>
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
        <Badge variant={row.is_active ? 'ok' : 'muted'}>
          {row.is_active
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
      <Card
        title={t('accounts.title')}
        actions={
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
        }
      >
        <div className={styles.toolbar}>
          <div className={styles.filterChannel}>
            <Select
              label={t('accounts.filter.channel')}
              value={channelFilter}
              options={channelOptions}
              onChange={(e) => setChannelFilter(e.target.value)}
            />
          </div>
          <div className={styles.spacer} />
          <Button variant="primary" onClick={openCreate}>
            {t('accounts.create')}
          </Button>
        </div>
        <Table
          columns={columns}
          rows={accounts}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('common.empty')}</div>}
        />
      </Card>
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
