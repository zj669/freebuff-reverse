import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Table, type TableColumn } from '@/components/ui/Table';
import { useChannelsStore, useNotificationsStore, useUsageStore } from '@/stores';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { ResponseClass, UsageAccount, UsageEvent, UsageQuery, UsageRange } from '@/types';
import styles from './MonitoringPage.module.scss';

type ViewMode = 'table' | 'cards';

const accountLimit = 120;
const eventLimit = 150;

function fmtNumber(value: number | null | undefined): string {
  return Math.max(0, Number(value ?? 0)).toLocaleString('zh-CN');
}

function fmtCompact(value: number | null | undefined): string {
  const n = Math.max(0, Number(value ?? 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function fmtPercent(value: number | null | undefined): string {
  return `${Math.max(0, Number(value ?? 0)).toFixed(1)}%`;
}

function fmtLatency(ms: number | null | undefined): string {
  const value = Number(ms ?? 0);
  if (value <= 0) return '-';
  if (value < 1000) return `${value.toFixed(0)}ms`;
  return `${(value / 1000).toFixed(2)}s`;
}

function responseClassVariant(cls: ResponseClass): 'ok' | 'warn' | 'bad' | 'muted' {
  if (cls === 'ok') return 'ok';
  if (
    cls === 'rate_limited' ||
    cls === 'auth_expired' ||
    cls === 'retryable' ||
    cls === 'lease_failed' ||
    cls === 'prepare_failed' ||
    cls === 'prepare_stream_failed' ||
    cls === 'stream_unsupported' ||
    cls === 'stream_transport_unsupported'
  ) {
    return 'warn';
  }
  if (
    cls === 'fatal' ||
    cls === 'not_found' ||
    cls === 'transport_error' ||
    cls === 'stream_transport_error'
  )
    return 'bad';
  return 'muted';
}

function statusVariant(status: number): 'ok' | 'warn' | 'bad' {
  if (status === 0 || status >= 500) return 'bad';
  if (status >= 400) return 'warn';
  return 'ok';
}

function accountTone(row: UsageAccount): 'ok' | 'warn' | 'bad' | 'muted' {
  if (!row.is_active) return 'muted';
  if (row.on_cooldown) return 'warn';
  if (row.failure_count > row.success_count && row.total_requests > 0) return 'bad';
  return 'ok';
}

function quotaLabel(row: UsageAccount): string {
  if (!row.quota_total || row.quota_total <= 0) return '-';
  const pct = Math.min(100, (row.quota_used / row.quota_total) * 100);
  return `${fmtCompact(row.quota_used)} / ${fmtCompact(row.quota_total)} (${pct.toFixed(0)}%)`;
}

function runtimeLabel(row: UsageAccount): string {
  const runtime = row.runtime;
  if (!runtime) return '-';
  return `${runtime.session_count} / ${runtime.consecutive_failures}`;
}

export function MonitoringPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<UsageRange>('today');
  const [channelFilter, setChannelFilter] = useState('');
  const [searchText, setSearchText] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [autoRefresh, setAutoRefresh] = useState('10');

  const summary = useUsageStore((s) => s.summary);
  const accounts = useUsageStore((s) => s.accounts);
  const events = useUsageStore((s) => s.events);
  const loading = useUsageStore((s) => s.loading);
  const fetchUsage = useUsageStore((s) => s.fetch);
  const channels = useChannelsStore((s) => s.list);
  const fetchChannels = useChannelsStore((s) => s.fetch);

  const query = useMemo<UsageQuery>(
    () => ({
      range,
      channel: channelFilter || undefined,
      search: searchText.trim() || undefined,
      limit: Math.max(accountLimit, eventLimit),
    }),
    [channelFilter, range, searchText]
  );

  const loadUsage = useCallback(() => {
    return fetchUsage(query).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : t('common.error.generic');
      useNotificationsStore.getState().notify({ kind: 'error', message });
    });
  }, [fetchUsage, query, t]);

  useEffect(() => {
    fetchChannels().catch(() => {
      // Channels page owns detailed channel load errors.
    });
  }, [fetchChannels]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  useEffect(() => {
    const seconds = Number(autoRefresh);
    if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
    const id = window.setInterval(() => {
      void loadUsage();
    }, seconds * 1000);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadUsage]);

  const rangeOptions = [
    { value: 'today', label: t('monitoring.range.today') },
    { value: '7d', label: t('monitoring.range.7d') },
    { value: '14d', label: t('monitoring.range.14d') },
    { value: '30d', label: t('monitoring.range.30d') },
    { value: 'all', label: t('monitoring.range.all') },
  ];
  const autoRefreshOptions = [
    { value: '0', label: t('monitoring.autoRefresh.off') },
    { value: '5', label: t('monitoring.autoRefresh.5s') },
    { value: '10', label: t('monitoring.autoRefresh.10s') },
    { value: '30', label: t('monitoring.autoRefresh.30s') },
  ];
  const channelOptions = [
    { value: '', label: t('common.all') },
    ...channels.map((channel) => ({ value: channel.id, label: channel.id })),
  ];

  const successRate =
    summary && summary.total_requests > 0
      ? (summary.success_count / summary.total_requests) * 100
      : 0;

  const accountColumns: TableColumn<UsageAccount>[] = [
    {
      key: 'account',
      header: t('monitoring.account.col.account'),
      render: (row) => (
        <div className={styles.accountCell}>
          <strong>{row.account_name || fmtShortId(row.account_id) || '-'}</strong>
          <span className="dim">{row.channel_id}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: t('monitoring.account.col.status'),
      render: (row) => (
        <Badge variant={accountTone(row)}>
          {row.on_cooldown
            ? t('monitoring.account.status.cooldown')
            : row.is_active
              ? t('monitoring.account.status.active')
              : t('monitoring.account.status.inactive')}
        </Badge>
      ),
    },
    {
      key: 'requests',
      header: t('monitoring.account.col.requests'),
      render: (row) => (
        <span className="mono">
          {fmtNumber(row.total_requests)}
          <span className="dim"> / {fmtNumber(row.failure_count)}</span>
        </span>
      ),
    },
    {
      key: 'success_rate',
      header: t('monitoring.account.col.successRate'),
      render: (row) => <span className={styles.rate}>{fmtPercent(row.success_rate)}</span>,
    },
    {
      key: 'tokens',
      header: t('monitoring.account.col.tokens'),
      render: (row) => <span className="mono">{fmtCompact(row.total_tokens)}</span>,
    },
    {
      key: 'quota',
      header: t('monitoring.account.col.quota'),
      render: (row) => <span className="dim">{quotaLabel(row)}</span>,
    },
    {
      key: 'runtime',
      header: t('monitoring.account.col.runtime'),
      render: (row) => <span className="mono">{runtimeLabel(row)}</span>,
    },
    {
      key: 'top_model',
      header: t('monitoring.account.col.model'),
      render: (row) => <span className="mono dim">{row.top_model || '-'}</span>,
    },
    {
      key: 'last_request_at',
      header: t('monitoring.account.col.lastRequest'),
      render: (row) => <span className="dim">{fmtTime(row.last_request_at)}</span>,
    },
  ];

  const eventColumns: TableColumn<UsageEvent>[] = [
    {
      key: 'created_at',
      header: t('monitoring.events.col.time'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'account',
      header: t('monitoring.events.col.account'),
      render: (row) => (
        <div className={styles.accountCell}>
          <strong>{row.account_name || fmtShortId(row.account_id)}</strong>
          <span className="dim">{row.channel_id}</span>
        </div>
      ),
    },
    {
      key: 'route',
      header: t('monitoring.events.col.route'),
      render: (row) => (
        <span className="mono dim" title={row.path}>
          {row.method} {row.path}
        </span>
      ),
    },
    {
      key: 'model',
      header: t('monitoring.events.col.model'),
      render: (row) => <span className="mono">{row.model || '-'}</span>,
    },
    {
      key: 'status',
      header: t('monitoring.events.col.status'),
      render: (row) => <Badge variant={statusVariant(row.status)}>{row.status}</Badge>,
    },
    {
      key: 'class',
      header: t('monitoring.events.col.class'),
      render: (row) => (
        <Badge variant={responseClassVariant(row.response_class)}>
          {t(`logs.class.${row.response_class}`)}
        </Badge>
      ),
    },
    {
      key: 'latency',
      header: t('monitoring.events.col.latency'),
      render: (row) => <span className="mono">{fmtLatency(row.latency_ms)}</span>,
    },
    {
      key: 'first_response',
      header: t('monitoring.events.col.firstResponse'),
      render: (row) => <span className="mono">{fmtLatency(row.first_response_ms)}</span>,
    },
    {
      key: 'tokens',
      header: t('monitoring.events.col.tokens'),
      render: (row) => <span className="mono">{fmtCompact(row.tokens_total)}</span>,
    },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1>{t('monitoring.title')}</h1>
          <p>{t('monitoring.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button size="sm" onClick={loadUsage} loading={loading}>
            {t('common.refresh')}
          </Button>
          <div className={styles.segmented} aria-label={t('monitoring.viewMode.label')}>
            <button
              type="button"
              className={viewMode === 'table' ? styles.segmentActive : styles.segment}
              onClick={() => setViewMode('table')}
            >
              {t('monitoring.viewMode.table')}
            </button>
            <button
              type="button"
              className={viewMode === 'cards' ? styles.segmentActive : styles.segment}
              onClick={() => setViewMode('cards')}
            >
              {t('monitoring.viewMode.cards')}
            </button>
          </div>
        </div>
      </section>

      <section className={styles.filters}>
        <Select
          label={t('monitoring.filter.range')}
          value={range}
          options={rangeOptions}
          onChange={(event) => setRange(event.target.value as UsageRange)}
        />
        <Select
          label={t('monitoring.filter.channel')}
          value={channelFilter}
          options={channelOptions}
          onChange={(event) => setChannelFilter(event.target.value)}
        />
        <Input
          label={t('monitoring.filter.search')}
          value={searchText}
          placeholder={t('monitoring.filter.searchPlaceholder')}
          onChange={(event) => setSearchText(event.target.value)}
        />
        <Select
          label={t('monitoring.filter.autoRefresh')}
          value={autoRefresh}
          options={autoRefreshOptions}
          onChange={(event) => setAutoRefresh(event.target.value)}
        />
      </section>

      <section className={styles.kpis}>
        <div className={styles.kpi}>
          <span>{t('monitoring.kpi.requests')}</span>
          <strong>{fmtNumber(summary?.total_requests)}</strong>
          <em>{t('monitoring.kpi.failures', { count: fmtNumber(summary?.failure_count) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('monitoring.kpi.successRate')}</span>
          <strong>{fmtPercent(successRate)}</strong>
          <em>{t('monitoring.kpi.successes', { count: fmtNumber(summary?.success_count) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('monitoring.kpi.tokens')}</span>
          <strong>{fmtCompact(summary?.total_tokens)}</strong>
          <em>
            {t('monitoring.kpi.tokenSplit', {
              input: fmtCompact(summary?.tokens_in),
              output: fmtCompact(summary?.tokens_out),
            })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('monitoring.kpi.latency')}</span>
          <strong>{fmtLatency(summary?.avg_latency_ms)}</strong>
          <em>{t('monitoring.kpi.window', { range: t(`monitoring.range.${range}`) })}</em>
        </div>
      </section>

      <Card title={t('monitoring.account.title')}>
        {viewMode === 'table' ? (
          <Table
            columns={accountColumns}
            rows={accounts}
            getRowKey={(row) => `${row.channel_id}:${row.account_id}`}
            empty={<div className="empty">{t('monitoring.account.empty')}</div>}
          />
        ) : (
          <div className={styles.accountGrid}>
            {accounts.length === 0 && <div className="empty">{t('monitoring.account.empty')}</div>}
            {accounts.map((account) => (
              <article
                key={`${account.channel_id}:${account.account_id}`}
                className={styles.accountCard}
              >
                <header>
                  <div>
                    <strong>{account.account_name || fmtShortId(account.account_id) || '-'}</strong>
                    <span>{account.channel_id}</span>
                  </div>
                  <Badge variant={accountTone(account)}>
                    {account.on_cooldown
                      ? t('monitoring.account.status.cooldown')
                      : account.is_active
                        ? t('monitoring.account.status.active')
                        : t('monitoring.account.status.inactive')}
                  </Badge>
                </header>
                <div className={styles.healthStrip} aria-hidden="true">
                  {Array.from({ length: 18 }).map((_, index) => (
                    <span
                      key={index}
                      className={
                        index < Math.round(account.success_rate / 6)
                          ? styles.healthGood
                          : account.failure_count > 0 && index % 5 === 0
                            ? styles.healthBad
                            : styles.healthIdle
                      }
                    />
                  ))}
                </div>
                <div className={styles.cardMetrics}>
                  <span>
                    {t('monitoring.account.metric.requests')}
                    <strong>{fmtNumber(account.total_requests)}</strong>
                  </span>
                  <span>
                    {t('monitoring.account.metric.success')}
                    <strong>{fmtPercent(account.success_rate)}</strong>
                  </span>
                  <span>
                    {t('monitoring.account.metric.tokens')}
                    <strong>{fmtCompact(account.total_tokens)}</strong>
                  </span>
                  <span>
                    {t('monitoring.account.metric.quota')}
                    <strong>{quotaLabel(account)}</strong>
                  </span>
                </div>
                <footer>
                  <span className="mono">{account.top_model || '-'}</span>
                  <span>{fmtTime(account.last_request_at)}</span>
                </footer>
              </article>
            ))}
          </div>
        )}
      </Card>

      <Card title={t('monitoring.events.title')}>
        <Table
          columns={eventColumns}
          rows={events}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('monitoring.events.empty')}</div>}
        />
      </Card>
    </div>
  );
}
