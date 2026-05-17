import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Table, type TableColumn } from '@/components/ui/Table';
import {
  fmtCompact,
  fmtLatencyCompact,
  fmtNumber,
  FREEBUFF_CHANNEL_ID,
} from '@/features/freebuffOperations';
import { useLogsStore, useMetricsStore, useNotificationsStore, useUsageStore } from '@/stores';
import { LOG_DEFAULT_LIMIT, LOG_MAX_LIMIT, LOG_MIN_LIMIT } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type {
  LogEntry,
  MetricsRow,
  ResponseClass,
  UsageEvent,
  UsageQuery,
  UsageRange,
} from '@/types';
import styles from './OperationsConsole.module.scss';

const eventLimit = 150;
const autoRefreshIntervals = {
  off: 0,
  '5s': 5_000,
  '10s': 10_000,
  '30s': 30_000,
} as const;

type AutoRefreshValue = keyof typeof autoRefreshIntervals;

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
  ) {
    return 'bad';
  }
  return 'muted';
}

function statusVariant(status: number): 'ok' | 'warn' | 'bad' {
  if (status === 0 || status >= 500) return 'bad';
  if (status >= 400) return 'warn';
  return 'ok';
}

function clampLimit(raw: number): number {
  if (!Number.isFinite(raw)) return LOG_DEFAULT_LIMIT;
  const n = Math.floor(raw);
  if (n < LOG_MIN_LIMIT) return LOG_MIN_LIMIT;
  if (n > LOG_MAX_LIMIT) return LOG_MAX_LIMIT;
  return n;
}

export function MonitoringPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<UsageRange>('today');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [limitInput, setLimitInput] = useState(String(LOG_DEFAULT_LIMIT));
  const [autoRefresh, setAutoRefresh] = useState<AutoRefreshValue>('off');
  const autoRefreshInFlightRef = useRef(false);

  const summary = useUsageStore((s) => s.summary);
  const usageAccounts = useUsageStore((s) => s.accounts);
  const events = useUsageStore((s) => s.events);
  const usageLoading = useUsageStore((s) => s.loading);
  const fetchUsage = useUsageStore((s) => s.fetch);
  const logs = useLogsStore((s) => s.list ?? []);
  const logsLoading = useLogsStore((s) => s.loading);
  const fetchLogs = useLogsStore((s) => s.fetch);
  const metrics = useMetricsStore((s) => s.list);
  const metricsSeries = useMetricsStore((s) => s.series);
  const metricsLoading = useMetricsStore((s) => s.loading);
  const fetchMetrics = useMetricsStore((s) => s.fetch);

  const query = useMemo<UsageQuery>(
    () => ({
      range,
      channel: FREEBUFF_CHANNEL_ID,
      search: search.trim() || undefined,
      limit: eventLimit,
    }),
    [range, search]
  );

  const loadTraffic = useCallback(async () => {
    const limit = clampLimit(Number(limitInput));
    const results = await Promise.allSettled([
      fetchUsage(query),
      fetchLogs({ channel: FREEBUFF_CHANNEL_ID, limit }),
      fetchMetrics('1h'),
    ]);
    const failed = results.find(
      (item): item is PromiseRejectedResult => item.status === 'rejected'
    );
    if (failed) {
      const message =
        failed.reason instanceof Error ? failed.reason.message : t('common.error.generic');
      useNotificationsStore.getState().notify({ kind: 'error', message });
    }
  }, [fetchLogs, fetchMetrics, fetchUsage, limitInput, query, t]);

  useEffect(() => {
    void loadTraffic();
  }, [loadTraffic]);

  useEffect(() => {
    const interval = autoRefreshIntervals[autoRefresh];
    if (interval <= 0) return undefined;
    const refresh = () => {
      if (autoRefreshInFlightRef.current) return;
      autoRefreshInFlightRef.current = true;
      void loadTraffic().finally(() => {
        autoRefreshInFlightRef.current = false;
      });
    };
    refresh();
    const id = window.setInterval(refresh, interval);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadTraffic]);

  const rangeOptions = [
    { value: 'today', label: t('traffic.range.today') },
    { value: '7d', label: t('traffic.range.7d') },
    { value: '14d', label: t('traffic.range.14d') },
    { value: '30d', label: t('traffic.range.30d') },
    { value: 'all', label: t('traffic.range.all') },
  ];
  const statusOptions = [
    { value: '', label: t('common.all') },
    { value: 'ok', label: t('logs.class.ok') },
    { value: 'warn', label: t('traffic.status.warn') },
    { value: 'bad', label: t('traffic.status.bad') },
  ];
  const autoRefreshOptions = [
    { value: 'off', label: t('traffic.autoRefresh.off') },
    { value: '5s', label: t('traffic.autoRefresh.5s') },
    { value: '10s', label: t('traffic.autoRefresh.10s') },
    { value: '30s', label: t('traffic.autoRefresh.30s') },
  ];

  const filteredEvents = useMemo(() => {
    if (!statusFilter) return events;
    return events.filter((event) => responseClassVariant(event.response_class) === statusFilter);
  }, [events, statusFilter]);

  const filteredLogs = useMemo(() => {
    if (!statusFilter) return logs;
    return logs.filter((log) => responseClassVariant(log.response_class) === statusFilter);
  }, [logs, statusFilter]);

  const successRate =
    summary && summary.total_requests > 0
      ? (summary.success_count / summary.total_requests) * 100
      : 0;
  const totalRPM = metrics.reduce((sum, row) => sum + row.rpm, 0);
  const totalTPM = metrics.reduce((sum, row) => sum + row.tpm, 0);
  const trend = (metricsSeries?.points ?? []).slice(-12);
  const maxTrend = Math.max(1, ...trend.map((point) => Math.max(point.requests, point.tokens)));
  const usageAccountNames = useMemo(
    () => new Map(usageAccounts.map((account) => [account.account_id, account.account_name])),
    [usageAccounts]
  );

  const accountColumns: TableColumn<MetricsRow>[] = [
    {
      key: 'account',
      header: t('traffic.metrics.col.account'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{usageAccountNames.get(row.account_id) || fmtShortId(row.account_id, 12)}</strong>
          <span className="dim">{row.window}</span>
        </span>
      ),
    },
    {
      key: 'rpm',
      header: t('traffic.metrics.col.rpm'),
      render: (row) => <span className="mono">{row.rpm}</span>,
    },
    {
      key: 'tpm',
      header: t('traffic.metrics.col.tpm'),
      render: (row) => <span className="mono">{fmtCompact(row.tpm)}</span>,
    },
  ];

  const eventColumns: TableColumn<UsageEvent>[] = [
    {
      key: 'time',
      header: t('traffic.events.col.time'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'account',
      header: t('traffic.events.col.account'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.account_name || fmtShortId(row.account_id)}</strong>
          <span className="mono dim">{fmtShortId(row.session_id, 12) || '-'}</span>
        </span>
      ),
    },
    {
      key: 'route',
      header: t('traffic.events.col.route'),
      render: (row) => (
        <span className={styles.monoClip} title={row.path}>
          {row.method} {row.path}
        </span>
      ),
    },
    {
      key: 'model',
      header: t('traffic.events.col.model'),
      render: (row) => <span className="mono">{row.model || '-'}</span>,
    },
    {
      key: 'status',
      header: t('traffic.events.col.status'),
      render: (row) => <Badge variant={statusVariant(row.status)}>{row.status}</Badge>,
    },
    {
      key: 'class',
      header: t('traffic.events.col.class'),
      render: (row) => (
        <Badge variant={responseClassVariant(row.response_class)}>
          {t(`logs.class.${row.response_class}`)}
        </Badge>
      ),
    },
    {
      key: 'latency',
      header: t('traffic.events.col.latency'),
      render: (row) => (
        <span className={styles.metricStack}>
          <strong>{fmtLatencyCompact(row.latency_ms)}</strong>
          <span className="dim">{fmtLatencyCompact(row.first_response_ms)}</span>
        </span>
      ),
    },
    {
      key: 'tokens',
      header: t('traffic.events.col.tokens'),
      render: (row) => <span className="mono">{fmtCompact(row.tokens_total)}</span>,
    },
  ];

  const logColumns: TableColumn<LogEntry>[] = [
    {
      key: 'time',
      header: t('logs.col.time'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'route',
      header: t('logs.col.path'),
      render: (row) => (
        <span className={styles.monoClip} title={row.path}>
          {row.method} {row.path}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('logs.col.status'),
      render: (row) => <Badge variant={statusVariant(row.status)}>{row.status}</Badge>,
    },
    {
      key: 'class',
      header: t('logs.col.class'),
      render: (row) => (
        <Badge variant={responseClassVariant(row.response_class)}>
          {t(`logs.class.${row.response_class}`)}
        </Badge>
      ),
    },
    {
      key: 'latency',
      header: t('logs.col.latency'),
      render: (row) => (
        <span className={styles.metricStack}>
          <strong>{fmtLatencyCompact(row.latency_ms)}</strong>
          <span className="dim">{fmtLatencyCompact(row.first_response_ms)}</span>
        </span>
      ),
    },
    {
      key: 'account',
      header: t('logs.col.account'),
      render: (row) => <span className="mono dim">{fmtShortId(row.account_id, 12) || '-'}</span>,
    },
    {
      key: 'error',
      header: t('logs.col.error'),
      render: (row) => row.error || <span className="dim">-</span>,
    },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1>{t('traffic.title')}</h1>
          <p>{t('traffic.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            size="sm"
            onClick={() => void loadTraffic()}
            loading={usageLoading || logsLoading || metricsLoading}
          >
            {t('common.refresh')}
          </Button>
        </div>
      </section>

      <section className={styles.filters}>
        <div className={styles.filterNarrow}>
          <Select
            label={t('traffic.filter.range')}
            value={range}
            options={rangeOptions}
            onChange={(event) => setRange(event.target.value as UsageRange)}
          />
        </div>
        <div className={styles.filterNarrow}>
          <Select
            label={t('traffic.filter.status')}
            value={statusFilter}
            options={statusOptions}
            onChange={(event) => setStatusFilter(event.target.value)}
          />
        </div>
        <div className={styles.filterWide}>
          <Input
            label={t('traffic.filter.search')}
            value={search}
            placeholder={t('traffic.filter.searchPlaceholder')}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className={styles.filterNarrow}>
          <Input
            type="number"
            label={t('logs.filter.limit')}
            value={limitInput}
            min={LOG_MIN_LIMIT}
            max={LOG_MAX_LIMIT}
            onChange={(event) => setLimitInput(event.target.value)}
          />
        </div>
        <div className={styles.filterNarrow}>
          <Select
            label={t('traffic.filter.autoRefresh')}
            value={autoRefresh}
            options={autoRefreshOptions}
            onChange={(event) => setAutoRefresh(event.target.value as AutoRefreshValue)}
          />
        </div>
      </section>

      <section className={styles.kpiGrid}>
        <div className={styles.kpi}>
          <span>{t('traffic.kpi.requests')}</span>
          <strong>{fmtNumber(summary?.total_requests)}</strong>
          <em>{t('traffic.kpi.failures', { count: fmtNumber(summary?.failure_count) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('traffic.kpi.successRate')}</span>
          <strong>{`${successRate.toFixed(1)}%`}</strong>
          <em>{t('traffic.kpi.successes', { count: fmtNumber(summary?.success_count) })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('traffic.kpi.tokens')}</span>
          <strong>{fmtCompact(summary?.total_tokens)}</strong>
          <em>
            {t('traffic.kpi.tokenSplit', {
              input: fmtCompact(summary?.tokens_in),
              output: fmtCompact(summary?.tokens_out),
            })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('traffic.kpi.rate')}</span>
          <strong>{fmtCompact(totalRPM)}</strong>
          <em>{t('traffic.kpi.tpm', { count: fmtCompact(totalTPM) })}</em>
        </div>
      </section>

      <section className={styles.gridTwo}>
        <Card title={t('traffic.trend.title')}>
          <div className={styles.trendBars}>
            {trend.length === 0 && <div className="empty">{t('traffic.trend.empty')}</div>}
            {trend.map((point) => (
              <div key={point.timestamp} className={styles.trendBar}>
                <span>
                  {new Date(point.timestamp * 1000).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </span>
                <span className={styles.barTrack}>
                  <span
                    style={{
                      width: `${Math.min(100, (Math.max(point.requests, point.tokens) / maxTrend) * 100)}%`,
                    }}
                  />
                </span>
                <span className="mono">{`${point.requests}/${fmtCompact(point.tokens)}`}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title={t('traffic.metrics.title')}>
          <Table
            columns={accountColumns}
            rows={metrics.filter((row) => row.channel_id === FREEBUFF_CHANNEL_ID).slice(0, 10)}
            getRowKey={(row) => `${row.window}:${row.account_id}`}
            empty={<div className="empty">{t('traffic.metrics.empty')}</div>}
          />
        </Card>
      </section>

      <Card title={t('traffic.events.title')}>
        <Table
          columns={eventColumns}
          rows={filteredEvents}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('traffic.events.empty')}</div>}
        />
      </Card>

      <Card title={t('traffic.logs.title')}>
        <Table
          columns={logColumns}
          rows={filteredLogs}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('logs.empty')}</div>}
        />
      </Card>
    </div>
  );
}
