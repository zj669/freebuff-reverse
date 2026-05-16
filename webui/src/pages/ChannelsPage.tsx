import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Table, type TableColumn } from '@/components/ui/Table';
import { ChannelConfigDialog } from '@/features/channels';
import { useChannelsStore, useNotificationsStore } from '@/stores';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtDuration } from '@/utils/format';
import type { Channel } from '@/types';
import styles from './ChannelsPage.module.scss';

function fmtNumber(value: number | null | undefined): string {
  return Math.max(0, Number(value ?? 0)).toLocaleString('zh-CN');
}

function fmtCompact(value: number | null | undefined): string {
  const n = Math.max(0, Number(value ?? 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function concurrencyLabel(
  row: Channel,
  t: (key: string, options?: { count?: string }) => string
): string {
  const effective = row.effective_session_policy?.max_concurrent_per_session ?? 1;
  const configured = row.config?.max_concurrent_per_session ?? 0;
  if (configured > 0) return String(configured);
  return t('channels.config.inheritedValue', { count: String(effective) });
}

export function ChannelsPage() {
  const { t } = useTranslation();
  const channels = useChannelsStore((s) => s.list);
  const loading = useChannelsStore((s) => s.loading);
  const fetch = useChannelsStore((s) => s.fetch);
  const [configuring, setConfiguring] = useState<Channel | undefined>(undefined);

  useEffect(() => {
    const safeFetch = () => {
      fetch().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_SLOW_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [fetch, t]);

  const stats = useMemo(
    () =>
      channels.reduce(
        (acc, row) => {
          acc.accounts += row.account_count;
          acc.activeAccounts += row.active_account_count;
          acc.sessions += row.active_sessions;
          acc.requests += row.request_count;
          acc.tokens += row.total_tokens;
          return acc;
        },
        {
          accounts: 0,
          activeAccounts: 0,
          sessions: 0,
          requests: 0,
          tokens: 0,
        }
      ),
    [channels]
  );

  const columns: TableColumn<Channel>[] = [
    {
      key: 'id',
      header: t('channels.col.id'),
      render: (row) => <span className="mono">{row.id}</span>,
    },
    {
      key: 'inbound_path',
      header: t('channels.col.inboundPath'),
      render: (row) => <span className="mono">{row.inbound_path}</span>,
    },
    {
      key: 'account_count',
      header: t('channels.col.accounts'),
      render: (row) => (
        <span className={styles.stackMetric}>
          <strong>{fmtNumber(row.active_account_count)}</strong>
          <span>{t('channels.accountsTotal', { count: fmtNumber(row.account_count) })}</span>
        </span>
      ),
    },
    {
      key: 'active_sessions',
      header: t('channels.col.activeSessions'),
      render: (row) => fmtNumber(row.active_sessions),
    },
    {
      key: 'request_count',
      header: t('channels.col.requestCount'),
      render: (row) => fmtNumber(row.request_count),
    },
    {
      key: 'total_tokens',
      header: t('channels.col.totalTokens'),
      render: (row) => <span className="mono">{fmtCompact(row.total_tokens)}</span>,
    },
    {
      key: 'has_auth_flow',
      header: t('channels.col.hasAuthFlow'),
      render: (row) => (
        <Badge variant={row.has_auth_flow ? 'info' : 'muted'}>
          {row.has_auth_flow ? t('common.yes') : t('common.no')}
        </Badge>
      ),
    },
    {
      key: 'session_ttl_secs',
      header: t('channels.col.sessionTtl'),
      render: (row) => fmtDuration(row.session_ttl_secs),
    },
    {
      key: 'session_policy',
      header: t('channels.col.sessionPolicy'),
      render: (row) => (
        <span className={styles.stackMetric}>
          <strong>{concurrencyLabel(row, t)}</strong>
          <span>
            {row.effective_session_policy?.wait_on_full
              ? t('channels.waitOnFull.enabled')
              : t('channels.waitOnFull.disabled')}
          </span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (row) => (
        <Button size="sm" onClick={() => setConfiguring(row)}>
          {t('channels.config.action')}
        </Button>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      <Card
        title={t('channels.title')}
        actions={
          <Button
            size="sm"
            onClick={() => {
              fetch().catch((err: unknown) => {
                const message =
                  err instanceof Error ? err.message : t('common.error.generic');
                useNotificationsStore.getState().notify({ kind: 'error', message });
              });
            }}
            loading={loading}
          >
            {t('common.refresh')}
          </Button>
        }
      >
        <section className={styles.stats}>
          <div className={styles.stat}>
            <span>{t('channels.kpi.accounts')}</span>
            <strong>{fmtNumber(stats.accounts)}</strong>
            <em>{t('channels.kpi.activeAccounts', { count: fmtNumber(stats.activeAccounts) })}</em>
          </div>
          <div className={styles.stat}>
            <span>{t('channels.kpi.sessions')}</span>
            <strong>{fmtNumber(stats.sessions)}</strong>
            <em>{t('channels.kpi.channelCount', { count: fmtNumber(channels.length) })}</em>
          </div>
          <div className={styles.stat}>
            <span>{t('channels.kpi.requests')}</span>
            <strong>{fmtNumber(stats.requests)}</strong>
            <em>{t('channels.kpi.allTime')}</em>
          </div>
          <div className={styles.stat}>
            <span>{t('channels.kpi.tokens')}</span>
            <strong>{fmtCompact(stats.tokens)}</strong>
            <em>{t('channels.kpi.allTime')}</em>
          </div>
        </section>
        <div className={styles.toolbar}>
          <span className={styles.hint}>{t('channels.hint')}</span>
        </div>
        <Table
          columns={columns}
          rows={channels}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('channels.emptyHint')}</div>}
        />
      </Card>
      <ChannelConfigDialog
        key={configuring?.id ?? 'closed'}
        open={!!configuring}
        channel={configuring}
        onClose={() => setConfiguring(undefined)}
      />
    </div>
  );
}
