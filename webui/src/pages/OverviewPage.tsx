import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Table, type TableColumn } from '@/components/ui/Table';
import {
  useAccountsStore,
  useChannelsStore,
  useLogsStore,
  useNotificationsStore,
  useSessionsStore,
} from '@/stores';
import { LOG_DEFAULT_LIMIT, POLL_FAST_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { LogEntry, ResponseClass } from '@/types';
import styles from './OverviewPage.module.scss';

function statusVariant(status: number): 'ok' | 'warn' | 'bad' {
  if (status === 0 || status >= 500) return 'bad';
  if (status >= 400) return 'warn';
  return 'ok';
}

function classVariant(cls: ResponseClass): 'ok' | 'warn' | 'bad' | 'muted' {
  if (cls === 'ok') return 'ok';
  if (cls === 'rate_limited' || cls === 'auth_expired' || cls === 'retryable') {
    return 'warn';
  }
  if (cls === 'fatal') return 'bad';
  return 'muted';
}

export function OverviewPage() {
  const { t } = useTranslation();
  const channels = useChannelsStore((s) => s.list);
  const accounts = useAccountsStore((s) => s.list);
  const sessions = useSessionsStore((s) => s.list);
  const logs = useLogsStore((s) => s.list);

  const fetchChannels = useChannelsStore((s) => s.fetch);
  const fetchAccounts = useAccountsStore((s) => s.fetch);
  const fetchSessions = useSessionsStore((s) => s.fetch);
  const fetchLogs = useLogsStore((s) => s.fetch);

  useEffect(() => {
    const safeFetch = () => {
      Promise.allSettled([
        fetchChannels(),
        fetchAccounts(),
        fetchSessions(),
        fetchLogs({ limit: LOG_DEFAULT_LIMIT }),
      ]).then((results) => {
        const firstError = results.find(
          (r): r is PromiseRejectedResult => r.status === 'rejected'
        );
        if (firstError) {
          const reason = firstError.reason;
          const message =
            reason instanceof Error ? reason.message : t('common.error.generic');
          useNotificationsStore.getState().notify({ kind: 'error', message });
        }
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_FAST_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [fetchChannels, fetchAccounts, fetchSessions, fetchLogs, t]);

  const successRate = useMemo(() => {
    if (logs.length === 0) return '—';
    const ok = logs.filter((l) => l.response_class === 'ok').length;
    const pct = (ok / logs.length) * 100;
    return `${pct.toFixed(1)}%`;
  }, [logs]);

  const recent = logs.slice(0, 20);

  const recentColumns: TableColumn<LogEntry>[] = [
    {
      key: 'created_at',
      header: t('logs.col.time'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'channel_id',
      header: t('logs.col.channel'),
      render: (row) => <span className="mono">{row.channel_id}</span>,
    },
    {
      key: 'method',
      header: t('logs.col.method'),
      render: (row) => <span className="mono">{row.method}</span>,
    },
    {
      key: 'path',
      header: t('logs.col.path'),
      render: (row) => (
        <span className="mono dim" title={row.path}>
          {row.path}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('logs.col.status'),
      render: (row) => (
        <Badge variant={statusVariant(row.status)}>{row.status}</Badge>
      ),
    },
    {
      key: 'response_class',
      header: t('logs.col.class'),
      render: (row) => (
        <Badge variant={classVariant(row.response_class)}>
          {t(`logs.class.${row.response_class}`)}
        </Badge>
      ),
    },
    {
      key: 'latency_ms',
      header: t('logs.col.latency'),
      render: (row) => <span className="mono">{`${row.latency_ms}ms`}</span>,
    },
    {
      key: 'account_id',
      header: t('logs.col.account'),
      render: (row) =>
        row.account_id ? (
          <span className="mono dim" title={row.account_id}>
            {fmtShortId(row.account_id)}
          </span>
        ) : (
          <span className="dim">-</span>
        ),
    },
  ];

  return (
    <div className={styles.page}>
      <div className={styles.statGrid}>
        <Card>
          <div className={styles.statTile}>
            <span className={styles.statLabel}>{t('overview.stat.channels')}</span>
            <span className={styles.statValue}>{channels.length}</span>
          </div>
        </Card>
        <Card>
          <div className={styles.statTile}>
            <span className={styles.statLabel}>{t('overview.stat.accounts')}</span>
            <span className={styles.statValue}>{accounts.length}</span>
          </div>
        </Card>
        <Card>
          <div className={styles.statTile}>
            <span className={styles.statLabel}>{t('overview.stat.sessions')}</span>
            <span className={styles.statValue}>{sessions.length}</span>
          </div>
        </Card>
        <Card>
          <div className={styles.statTile}>
            <span className={styles.statLabel}>
              {t('overview.stat.successRate')}
            </span>
            <span className={styles.statValue}>{successRate}</span>
          </div>
        </Card>
      </div>

      <Card title={t('overview.recentLogs')}>
        <Table
          columns={recentColumns}
          rows={recent}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('logs.empty')}</div>}
        />
      </Card>
    </div>
  );
}
