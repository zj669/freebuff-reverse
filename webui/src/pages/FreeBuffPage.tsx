import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Table, type TableColumn } from '@/components/ui/Table';
import {
  useFreeBuffStore,
  useLogsStore,
  useMetricsStore,
  useNotificationsStore,
  useSessionsStore,
  useUsageStore,
} from '@/stores';
import {
  activeUpstreamSession,
  fmtCompact,
  fmtLatencyCompact,
  fmtNumber,
  fmtPercent,
  poolTone,
  premiumQuota,
  quotaRemaining,
  schedulerSnapshot,
  schedulerTotals,
  schedulerUnavailableReason,
  stateTone,
} from '@/features/freebuffOperations';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type {
  FreeBuffSchedulerAccount,
  FreeBuffSchedulerSession,
  MetricsSeriesPoint,
  UsageEvent,
} from '@/types';
import styles from './OperationsConsole.module.scss';

function modelQueueRows(snapshot: ReturnType<typeof schedulerSnapshot>) {
  if (!snapshot) return [];
  const warnings = Array.isArray(snapshot.warnings) ? snapshot.warnings : [];
  const limitWarnings = Array.isArray(snapshot.limits.warnings) ? snapshot.limits.warnings : [];
  return [
    {
      model: 'premium_shared',
      waiting: snapshot.queue.premium_depth,
      active: snapshot.limits.premium_active_accounts,
      core: snapshot.limits.core_premium_accounts,
      max: snapshot.limits.max_premium_accounts,
      timeout: snapshot.queue.timeout_ms,
      warning: warnings[0] || limitWarnings[0] || '',
    },
  ];
}

function latestTrend(points: MetricsSeriesPoint[]): MetricsSeriesPoint[] {
  return points.slice(-12);
}

export function FreeBuffPage() {
  const { t } = useTranslation();
  const accounts = useFreeBuffStore((s) => s.accounts);
  const schedulerRaw = useFreeBuffStore((s) => s.scheduler);
  const loading = useFreeBuffStore((s) => s.loading);
  const fetchFreeBuff = useFreeBuffStore((s) => s.fetch);
  const sessions = useSessionsStore((s) => s.list);
  const fetchSessions = useSessionsStore((s) => s.fetch);
  const metrics = useMetricsStore((s) => s.list);
  const metricsSeries = useMetricsStore((s) => s.series);
  const fetchMetrics = useMetricsStore((s) => s.fetch);
  const usageSummary = useUsageStore((s) => s.summary);
  const usageEvents = useUsageStore((s) => s.events);
  const fetchUsage = useUsageStore((s) => s.fetch);
  const logs = useLogsStore((s) => s.list ?? []);
  const fetchLogs = useLogsStore((s) => s.fetch);
  const [nowUnix, setNowUnix] = useState(0);

  const scheduler = schedulerSnapshot(schedulerRaw);
  const unavailableReason = schedulerUnavailableReason(schedulerRaw);

  useEffect(() => {
    const load = () => {
      Promise.allSettled([
        fetchFreeBuff(),
        fetchSessions(),
        fetchMetrics('1h'),
        fetchUsage({ range: 'today', limit: 80 }),
        fetchLogs({ limit: 80 }),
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
    };
    load();
    const id = window.setInterval(load, POLL_SLOW_MS);
    return () => window.clearInterval(id);
  }, [fetchFreeBuff, fetchLogs, fetchMetrics, fetchSessions, fetchUsage, t]);

  useEffect(() => {
    const tick = () => setNowUnix(Math.floor(Date.now() / 1000));
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const totals = useMemo(() => schedulerTotals(scheduler), [scheduler]);
  const activeUpstreamSessions = useMemo(
    () => accounts.map((account) => activeUpstreamSession(account, nowUnix)).filter(Boolean).length,
    [accounts, nowUnix]
  );
  const premiumRemaining = useMemo(
    () => accounts.reduce((sum, account) => sum + quotaRemaining(premiumQuota(account)), 0),
    [accounts]
  );
  const totalRPM = metrics.reduce((sum, row) => sum + row.rpm, 0);
  const totalTPM = metrics.reduce((sum, row) => sum + row.tpm, 0);
  const successRate =
    usageSummary && usageSummary.total_requests > 0
      ? usageSummary.success_count / usageSummary.total_requests
      : 0;
  const trend = latestTrend(metricsSeries?.points ?? []);
  const maxTrend = Math.max(1, ...trend.map((point) => Math.max(point.requests, point.tokens)));

  const queueColumns: TableColumn<ReturnType<typeof modelQueueRows>[number]>[] = [
    {
      key: 'model',
      header: t('dashboard.queue.col.model'),
      render: (row) => <span className="mono">{row.model}</span>,
    },
    {
      key: 'waiting',
      header: t('dashboard.queue.col.waiting'),
      render: (row) => <Badge variant={row.waiting > 0 ? 'warn' : 'ok'}>{row.waiting}</Badge>,
    },
    {
      key: 'active',
      header: t('dashboard.queue.col.active'),
      render: (row) => <span className="mono">{`${row.active}/${row.core}/${row.max}`}</span>,
    },
    {
      key: 'timeout',
      header: t('dashboard.queue.col.timeout'),
      render: (row) => <span className="mono">{`${row.timeout}ms`}</span>,
    },
    {
      key: 'warning',
      header: t('dashboard.queue.col.warning'),
      render: (row) => row.warning || <span className="dim">-</span>,
    },
  ];

  const accountColumns: TableColumn<FreeBuffSchedulerAccount>[] = [
    {
      key: 'account',
      header: t('dashboard.accounts.col.account'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.name || fmtShortId(row.account_id)}</strong>
          <span className="mono dim">{fmtShortId(row.account_id, 12)}</span>
        </span>
      ),
    },
    {
      key: 'pool',
      header: t('dashboard.accounts.col.pool'),
      render: (row) => (
        <Badge variant={poolTone(row.pool)}>
          {t(`scheduler.pool.${row.pool}`, { defaultValue: row.pool })}
        </Badge>
      ),
    },
    {
      key: 'state',
      header: t('dashboard.accounts.col.state'),
      render: (row) => (
        <Badge variant={stateTone(row.state)}>
          {t(`scheduler.state.${row.state}`, { defaultValue: row.state })}
        </Badge>
      ),
    },
    {
      key: 'reason',
      header: t('dashboard.accounts.col.reason'),
      render: (row) => (
        <span className={styles.metricStack}>
          <strong>{row.last_decision_reason || '-'}</strong>
          <span className="dim">{row.score_reasons.slice(0, 2).join(' · ') || '-'}</span>
        </span>
      ),
    },
  ];

  const eventColumns: TableColumn<UsageEvent>[] = [
    {
      key: 'time',
      header: t('dashboard.events.col.time'),
      render: (row) => <span className="dim">{fmtTime(row.created_at)}</span>,
    },
    {
      key: 'account',
      header: t('dashboard.events.col.account'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.account_name || fmtShortId(row.account_id)}</strong>
          <span className="mono dim">{fmtShortId(row.session_id, 12) || '-'}</span>
        </span>
      ),
    },
    {
      key: 'model',
      header: t('dashboard.events.col.model'),
      render: (row) => <span className="mono">{row.model || '-'}</span>,
    },
    {
      key: 'latency',
      header: t('dashboard.events.col.latency'),
      render: (row) => (
        <span className="mono">{fmtLatencyCompact(row.first_response_ms || row.latency_ms)}</span>
      ),
    },
    {
      key: 'status',
      header: t('dashboard.events.col.status'),
      render: (row) => (
        <Badge
          variant={
            row.status >= 500 || row.status === 0 ? 'bad' : row.status >= 400 ? 'warn' : 'ok'
          }
        >
          {row.status}
        </Badge>
      ),
    },
  ];

  const shortRemainingSessions = (scheduler?.sessions ?? [])
    .filter((session) => session.remaining_life_ms > 0)
    .sort((a, b) => a.remaining_life_ms - b.remaining_life_ms)
    .slice(0, 5);

  const sessionColumns: TableColumn<FreeBuffSchedulerSession>[] = [
    {
      key: 'id',
      header: t('dashboard.sessions.col.id'),
      render: (row) => <span className="mono">{fmtShortId(row.id, 12)}</span>,
    },
    {
      key: 'account',
      header: t('dashboard.sessions.col.account'),
      render: (row) => <span className="mono">{fmtShortId(row.account_id, 12)}</span>,
    },
    {
      key: 'model',
      header: t('dashboard.sessions.col.model'),
      render: (row) => <span className="mono">{row.model || '-'}</span>,
    },
    {
      key: 'remaining',
      header: t('dashboard.sessions.col.remaining'),
      render: (row) => <span className="mono">{Math.ceil(row.remaining_life_ms / 60000)}m</span>,
    },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1>{t('dashboard.title')}</h1>
          <p>{t('dashboard.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button size="sm" onClick={() => void fetchFreeBuff()} loading={loading}>
            {t('common.refresh')}
          </Button>
        </div>
      </section>

      {!scheduler && (
        <section className={styles.notice}>
          <Badge variant="warn">{t('dashboard.schedulerUnavailable')}</Badge>
          <span>{unavailableReason || t('dashboard.schedulerUnavailableHint')}</span>
        </section>
      )}

      <section className={styles.kpiGrid}>
        <div className={styles.kpi}>
          <span>{t('dashboard.kpi.accounts')}</span>
          <strong>{fmtNumber(accounts.length)}</strong>
          <em>
            {t('dashboard.kpi.activeAccounts', {
              count: fmtNumber(accounts.filter((a) => a.is_active).length),
            })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('dashboard.kpi.premium')}</span>
          <strong>{fmtNumber(premiumRemaining)}</strong>
          <em>
            {t('dashboard.kpi.premiumStates', {
              hot: totals.premiumHot,
              ready: totals.premiumReady,
              fresh: totals.premiumFresh,
            })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('dashboard.kpi.sessions')}</span>
          <strong>{fmtNumber(sessions.length || activeUpstreamSessions)}</strong>
          <em>
            {t('dashboard.kpi.upstreamSessions', { count: fmtNumber(activeUpstreamSessions) })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('dashboard.kpi.traffic')}</span>
          <strong>{fmtCompact(totalRPM)}</strong>
          <em>
            {t('dashboard.kpi.tokens', {
              tokens: fmtCompact(totalTPM),
              success: fmtPercent(successRate),
            })}
          </em>
        </div>
      </section>

      <section className={styles.gridThree}>
        <Card title={t('dashboard.pool.title')}>
          <div className={styles.stateGrid}>
            <span className={styles.stateItem}>
              {t('dashboard.pool.premiumHot')}
              <strong>{totals.premiumHot}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.pool.premiumReady')}
              <strong>{totals.premiumReady}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.pool.premiumDepleted')}
              <strong>{totals.premiumDepleted}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.pool.lowTier')}
              <strong>{totals.lowTier}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.pool.borrowed')}
              <strong>{totals.borrowedUnlimited}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.pool.blocked')}
              <strong>{totals.blocked}</strong>
            </span>
          </div>
        </Card>

        <Card title={t('dashboard.admission.title')}>
          <div className={styles.stateGrid}>
            <span className={styles.stateItem}>
              {t('dashboard.admission.core')}
              <strong>{scheduler ? `${scheduler.limits.core_premium_accounts}` : '-'}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.admission.max')}
              <strong>{scheduler ? `${scheduler.limits.max_premium_accounts}` : '-'}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.admission.reserve')}
              <strong>{scheduler ? `${scheduler.limits.unlimited_reserve_accounts}` : '-'}</strong>
            </span>
            <span className={styles.stateItem}>
              {t('dashboard.admission.queue')}
              <strong>{scheduler ? scheduler.queue.premium_depth : '-'}</strong>
            </span>
          </div>
        </Card>

        <Card title={t('dashboard.trend.title')}>
          <div className={styles.trendBars}>
            {trend.length === 0 && <div className="empty">{t('dashboard.trend.empty')}</div>}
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
      </section>

      <section className={styles.gridTwo}>
        <Card title={t('dashboard.queue.title')}>
          <Table
            columns={queueColumns}
            rows={modelQueueRows(scheduler)}
            getRowKey={(row) => row.model}
            empty={<div className="empty">{t('dashboard.queue.empty')}</div>}
          />
        </Card>
        <Card title={t('dashboard.sessions.title')}>
          <Table
            columns={sessionColumns}
            rows={shortRemainingSessions}
            getRowKey={(row) => row.id}
            empty={<div className="empty">{t('dashboard.sessions.empty')}</div>}
          />
        </Card>
      </section>

      <Card title={t('dashboard.accounts.title')}>
        <Table
          columns={accountColumns}
          rows={(scheduler?.accounts ?? []).slice(0, 8)}
          getRowKey={(row) => row.account_id}
          empty={<div className="empty">{t('dashboard.accounts.empty')}</div>}
        />
      </Card>

      <Card title={t('dashboard.events.title')}>
        <Table
          columns={eventColumns}
          rows={usageEvents.slice(0, 12)}
          getRowKey={(row) => row.id}
          empty={
            <div className="empty">
              {logs.length > 0 ? t('dashboard.events.usageEmpty') : t('dashboard.events.empty')}
            </div>
          }
        />
      </Card>
    </div>
  );
}
