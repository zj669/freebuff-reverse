import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Table, type TableColumn } from '@/components/ui/Table';
import {
  useAccountsStore,
  useChannelsStore,
  useLogsStore,
  useMetricsStore,
  useNotificationsStore,
  useSessionsStore,
} from '@/stores';
import { LOG_DEFAULT_LIMIT, POLL_FAST_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { LogEntry, MetricsRow, MetricsSeriesPoint, ResponseClass } from '@/types';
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

interface TrendLabels {
  requests: string;
  tokens: string;
  maxRequests: string;
  maxTokens: string;
  loading: string;
  empty: string;
}

interface MetricTrendChartProps {
  points: MetricsSeriesPoint[];
  granularity: 'second' | 'minute';
  loading: boolean;
  labels: TrendLabels;
}

const chartWidth = 640;
const chartHeight = 260;
const chartPadding = {
  top: 20,
  right: 18,
  bottom: 34,
  left: 42,
};

function pointX(index: number, count: number): number {
  const plotWidth = chartWidth - chartPadding.left - chartPadding.right;
  if (count <= 1) return chartPadding.left;
  return chartPadding.left + (plotWidth * index) / (count - 1);
}

function pointY(value: number, maxValue: number): number {
  const plotHeight = chartHeight - chartPadding.top - chartPadding.bottom;
  const ratio = maxValue > 0 ? value / maxValue : 0;
  return chartPadding.top + plotHeight - ratio * plotHeight;
}

function buildLinePath(
  points: MetricsSeriesPoint[],
  maxValue: number,
  valueOf: (point: MetricsSeriesPoint) => number
): string {
  return points
    .map(
      (point, index) =>
        `${pointX(index, points.length).toFixed(1)},${pointY(valueOf(point), maxValue).toFixed(1)}`
    )
    .join(' ');
}

function buildAreaPath(
  points: MetricsSeriesPoint[],
  maxValue: number,
  valueOf: (point: MetricsSeriesPoint) => number
): string {
  if (points.length === 0) return '';
  const baseline = chartHeight - chartPadding.bottom;
  const firstX = pointX(0, points.length);
  const lastX = pointX(points.length - 1, points.length);
  const line = points
    .map(
      (point, index) =>
        `L ${pointX(index, points.length).toFixed(1)} ${pointY(valueOf(point), maxValue).toFixed(1)}`
    )
    .join(' ');
  return `M ${firstX.toFixed(1)} ${baseline} ${line} L ${lastX.toFixed(1)} ${baseline} Z`;
}

function formatTrendTime(timestamp: number, granularity: 'second' | 'minute'): string {
  return new Date(timestamp * 1000).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: granularity === 'second' ? '2-digit' : undefined,
  });
}

function MetricTrendChart({ points, granularity, loading, labels }: MetricTrendChartProps) {
  const maxRequests = Math.max(0, ...points.map((p) => p.requests));
  const maxTokens = Math.max(0, ...points.map((p) => p.tokens));
  const hasActivity = maxRequests > 0 || maxTokens > 0;
  const requestLine = buildLinePath(points, Math.max(maxRequests, 1), (p) => p.requests);
  const tokenLine = buildLinePath(points, Math.max(maxTokens, 1), (p) => p.tokens);
  const tokenArea = buildAreaPath(points, Math.max(maxTokens, 1), (p) => p.tokens);
  const axisPoints =
    points.length > 0
      ? [points[0], points[Math.floor((points.length - 1) / 2)], points[points.length - 1]]
      : [];

  return (
    <div className={styles.trendWrap}>
      <div className={styles.trendStats}>
        <span>
          {labels.maxRequests}: <strong>{maxRequests}</strong>
        </span>
        <span>
          {labels.maxTokens}: <strong>{maxTokens}</strong>
        </span>
      </div>
      <div className={styles.chartShell}>
        <svg
          className={styles.trendChart}
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          role="img"
          aria-label={`${labels.requests} / ${labels.tokens}`}
          preserveAspectRatio="none"
        >
          {[0, 1, 2, 3].map((line) => {
            const y =
              chartPadding.top +
              ((chartHeight - chartPadding.top - chartPadding.bottom) * line) / 3;
            return (
              <line
                key={line}
                className={styles.gridLine}
                x1={chartPadding.left}
                x2={chartWidth - chartPadding.right}
                y1={y}
                y2={y}
              />
            );
          })}
          {hasActivity && <path className={styles.tokenArea} d={tokenArea} />}
          {hasActivity && (
            <>
              <polyline className={styles.tokenLine} points={tokenLine} />
              <polyline className={styles.requestLine} points={requestLine} />
            </>
          )}
          {axisPoints.map((point, index) => (
            <text
              key={`${point.timestamp}-${index}`}
              className={styles.axisLabel}
              x={pointX(
                index === 0
                  ? 0
                  : index === 1
                    ? Math.floor((points.length - 1) / 2)
                    : points.length - 1,
                points.length
              )}
              y={chartHeight - 10}
              textAnchor={
                index === 0 ? 'start' : index === axisPoints.length - 1 ? 'end' : 'middle'
              }
            >
              {formatTrendTime(point.timestamp, granularity)}
            </text>
          ))}
        </svg>
        {(loading || !hasActivity) && (
          <div className={styles.chartOverlay}>{loading ? labels.loading : labels.empty}</div>
        )}
      </div>
      <div className={styles.trendLegend}>
        <span className={styles.legendItem}>
          <span className={styles.legendDotRequest} />
          {labels.requests}
        </span>
        <span className={styles.legendItem}>
          <span className={styles.legendDotToken} />
          {labels.tokens}
        </span>
      </div>
    </div>
  );
}

export function OverviewPage() {
  const { t } = useTranslation();
  const channels = useChannelsStore((s) => s.list);
  const accounts = useAccountsStore((s) => s.list);
  const sessions = useSessionsStore((s) => s.list);
  const logs = useLogsStore((s) => s.list ?? []);
  const metrics = useMetricsStore((s) => s.list);
  const metricsSeries = useMetricsStore((s) => s.series);
  const metricsLoading = useMetricsStore((s) => s.loading);

  const fetchChannels = useChannelsStore((s) => s.fetch);
  const fetchAccounts = useAccountsStore((s) => s.fetch);
  const fetchSessions = useSessionsStore((s) => s.fetch);
  const fetchLogs = useLogsStore((s) => s.fetch);
  const fetchMetrics = useMetricsStore((s) => s.fetch);

  useEffect(() => {
    const safeFetch = () => {
      Promise.allSettled([
        fetchChannels(),
        fetchAccounts(),
        fetchSessions(),
        fetchLogs({ limit: LOG_DEFAULT_LIMIT }),
        fetchMetrics('1m'),
      ]).then((results) => {
        const firstError = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (firstError) {
          const reason = firstError.reason;
          const message = reason instanceof Error ? reason.message : t('common.error.generic');
          useNotificationsStore.getState().notify({ kind: 'error', message });
        }
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_FAST_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [fetchChannels, fetchAccounts, fetchSessions, fetchLogs, fetchMetrics, t]);

  const successRate = useMemo(() => {
    if (logs.length === 0) return '—';
    const ok = logs.filter((l) => l.response_class === 'ok').length;
    const pct = (ok / logs.length) * 100;
    return `${pct.toFixed(1)}%`;
  }, [logs]);

  const recent = logs.slice(0, 20);
  const totalRPM = metrics.reduce((sum, row) => sum + row.rpm, 0);
  const totalTPM = metrics.reduce((sum, row) => sum + row.tpm, 0);
  const topMetrics = metrics
    .slice()
    .sort((a, b) => b.rpm - a.rpm)
    .slice(0, 5);
  const trendPoints = metricsSeries?.points ?? [];
  const trendGranularity = metricsSeries?.granularity ?? 'second';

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
      render: (row) => <Badge variant={statusVariant(row.status)}>{row.status}</Badge>,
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

  const metricsColumns: TableColumn<MetricsRow>[] = [
    {
      key: 'channel_id',
      header: t('overview.metrics.col.channel'),
      render: (row) => <span className="mono">{row.channel_id}</span>,
    },
    {
      key: 'account_id',
      header: t('overview.metrics.col.account'),
      render: (row) => (
        <span className="mono dim" title={row.account_id}>
          {fmtShortId(row.account_id)}
        </span>
      ),
    },
    {
      key: 'rpm',
      header: t('overview.metrics.col.rpm'),
      render: (row) => <span className="mono">{row.rpm}</span>,
    },
    {
      key: 'tpm',
      header: t('overview.metrics.col.tpm'),
      render: (row) => <span className="mono">{row.tpm}</span>,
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
            <span className={styles.statLabel}>{t('overview.stat.successRate')}</span>
            <span className={styles.statValue}>{successRate}</span>
          </div>
        </Card>
      </div>

      <section className={styles.metricsSection}>
        <h2 className={styles.sectionTitle}>{t('overview.metrics.title')}</h2>
        <div className={styles.metricGrid}>
          <Card>
            <div className={styles.statTile}>
              <span className={styles.statLabel}>{t('overview.metrics.totalRpm')}</span>
              <span className={styles.statValue}>
                {metrics.length === 0 ? t('overview.metrics.emptyValue') : totalRPM}
              </span>
            </div>
          </Card>
          <Card>
            <div className={styles.statTile}>
              <span className={styles.statLabel}>{t('overview.metrics.totalTpm')}</span>
              <span className={styles.statValue}>
                {metrics.length === 0 ? t('overview.metrics.emptyValue') : totalTPM}
              </span>
            </div>
          </Card>
        </div>
        <Card
          title={t('overview.metrics.trendTitle')}
          actions={
            <span className={styles.windowBadge}>
              {t('overview.metrics.windowValue', {
                window: metricsSeries?.window ?? '1m',
              })}
            </span>
          }
        >
          <MetricTrendChart
            points={trendPoints}
            granularity={trendGranularity}
            loading={metricsLoading}
            labels={{
              requests: t('overview.metrics.trendRequests'),
              tokens: t('overview.metrics.trendTokens'),
              maxRequests: t('overview.metrics.maxRequests'),
              maxTokens: t('overview.metrics.maxTokens'),
              loading: t('common.loading'),
              empty: t('overview.metrics.trendEmpty'),
            }}
          />
        </Card>
        <Card title={t('overview.metrics.topAccounts')}>
          <Table
            columns={metricsColumns}
            rows={topMetrics}
            getRowKey={(row) => `${row.channel_id}:${row.account_id}`}
            empty={<div className="empty">{t('common.empty')}</div>}
          />
        </Card>
      </section>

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
