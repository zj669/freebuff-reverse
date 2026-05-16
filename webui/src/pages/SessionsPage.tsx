import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Table, type TableColumn } from '@/components/ui/Table';
import {
  accountScoreLabel,
  fmtRemainingMs,
  poolTone,
  schedulerAccountMap,
  schedulerSessionMap,
  schedulerSnapshot,
  sessionModel,
  sessionUpstreamInstance,
  stateTone,
} from '@/features/freebuffOperations';
import { useFreeBuffStore, useNotificationsStore, useSessionsStore } from '@/stores';
import { POLL_FAST_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { Session, SessionHealth } from '@/types';
import styles from './OperationsConsole.module.scss';

function healthVariant(h: SessionHealth): 'ok' | 'warn' | 'bad' {
  if (h === 'healthy') return 'ok';
  if (h === 'expired') return 'bad';
  return 'warn';
}

export function SessionsPage() {
  const { t } = useTranslation();
  const sessions = useSessionsStore((s) => s.list);
  const loading = useSessionsStore((s) => s.loading);
  const fetchSessions = useSessionsStore((s) => s.fetch);
  const accounts = useFreeBuffStore((s) => s.accounts);
  const schedulerRaw = useFreeBuffStore((s) => s.scheduler);
  const fetchFreeBuff = useFreeBuffStore((s) => s.fetch);
  const scheduler = schedulerSnapshot(schedulerRaw);
  const schedulerSessions = useMemo(() => schedulerSessionMap(scheduler), [scheduler]);
  const schedulerAccounts = useMemo(() => schedulerAccountMap(scheduler), [scheduler]);
  const accountNames = useMemo(
    () => new Map(accounts.map((account) => [account.id, account.name || account.id])),
    [accounts]
  );

  const load = useCallback(() => {
    Promise.allSettled([fetchSessions(), fetchFreeBuff()]).then((results) => {
      const failed = results.find(
        (item): item is PromiseRejectedResult => item.status === 'rejected'
      );
      if (failed) {
        const message =
          failed.reason instanceof Error ? failed.reason.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      }
    });
  }, [fetchFreeBuff, fetchSessions, t]);

  useEffect(() => {
    load();
    const id = window.setInterval(load, POLL_FAST_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const columns: TableColumn<Session>[] = [
    {
      key: 'id',
      header: t('sessions.col.id'),
      render: (row) => (
        <span className={styles.identity}>
          <strong className="mono">{fmtShortId(row.id, 12)}</strong>
          <span className="mono dim">{fmtShortId(row.selection_key, 16)}</span>
        </span>
      ),
    },
    {
      key: 'account',
      header: t('sessions.col.account'),
      render: (row) => {
        const schedulerAccount = schedulerAccounts.get(row.account_id);
        return (
          <span className={styles.identity}>
            <strong>
              {schedulerAccount?.name ||
                accountNames.get(row.account_id) ||
                fmtShortId(row.account_id)}
            </strong>
            <span className="mono dim">{fmtShortId(row.account_id, 12)}</span>
          </span>
        );
      },
    },
    {
      key: 'model',
      header: t('sessions.col.model'),
      render: (row) => {
        const schedulerSession = schedulerSessions.get(row.id);
        return (
          <span className={styles.metricStack}>
            <strong className="mono">{sessionModel(row, schedulerSession)}</strong>
            <span className="dim">{schedulerSession?.quota_group || '-'}</span>
          </span>
        );
      },
    },
    {
      key: 'pool',
      header: t('sessions.col.pool'),
      render: (row) => {
        const schedulerSession = schedulerSessions.get(row.id);
        const schedulerAccount = schedulerAccounts.get(row.account_id);
        const pool = schedulerSession?.pool || schedulerAccount?.pool;
        const state = schedulerSession?.account_state || schedulerAccount?.state;
        return (
          <span className={styles.inlineList}>
            <Badge variant={poolTone(pool)}>
              {t(`scheduler.pool.${pool || 'unknown'}`, {
                defaultValue: pool || t('common.unknown'),
              })}
            </Badge>
            <Badge variant={stateTone(state)}>
              {t(`scheduler.state.${state || 'unknown'}`, {
                defaultValue: state || t('common.unknown'),
              })}
            </Badge>
          </span>
        );
      },
    },
    {
      key: 'reason',
      header: t('sessions.col.reason'),
      render: (row) => {
        const schedulerSession = schedulerSessions.get(row.id);
        const schedulerAccount = schedulerAccounts.get(row.account_id);
        return (
          <span className={styles.metricStack}>
            <strong>
              {schedulerSession?.selection_reason ||
                schedulerAccount?.last_decision_reason ||
                t('sessions.reasonUnavailable')}
            </strong>
            <span className="dim">
              {schedulerSession?.selection_score ?? accountScoreLabel(schedulerAccount)}
            </span>
          </span>
        );
      },
    },
    {
      key: 'upstream',
      header: t('sessions.col.upstream'),
      render: (row) => (
        <span className="mono dim">
          {fmtShortId(sessionUpstreamInstance(row, accounts), 12) || '-'}
        </span>
      ),
    },
    {
      key: 'health',
      header: t('sessions.col.health'),
      render: (row) => (
        <Badge variant={healthVariant(row.health)}>{t(`sessions.health.${row.health}`)}</Badge>
      ),
    },
    {
      key: 'concurrency',
      header: t('sessions.col.concurrency'),
      render: (row) => <span className="mono">{`${row.in_flight}/${row.max_concurrency}`}</span>,
    },
    {
      key: 'expires',
      header: t('sessions.col.expires'),
      render: (row) => {
        const schedulerSession = schedulerSessions.get(row.id);
        return (
          <span className={styles.metricStack}>
            <strong>{fmtRemainingMs(schedulerSession?.remaining_life_ms)}</strong>
            <span className="dim">{fmtTime(row.expires_at_unix)}</span>
          </span>
        );
      },
    },
    {
      key: 'flags',
      header: t('sessions.col.flags'),
      render: (row) => {
        const schedulerSession = schedulerSessions.get(row.id);
        return (
          <span className={styles.inlineList}>
            <Badge variant={schedulerSession?.borrowed_unlimited ? 'warn' : 'muted'}>
              {schedulerSession?.borrowed_unlimited
                ? t('sessions.flags.borrowed')
                : t('sessions.flags.normal')}
            </Badge>
            <Badge variant={schedulerSession?.reclaimable ? 'info' : 'muted'}>
              {schedulerSession?.reclaimable
                ? t('sessions.flags.reclaimable')
                : t('sessions.flags.held')}
            </Badge>
          </span>
        );
      },
    },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1>{t('sessions.title')}</h1>
          <p>{t('sessions.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button size="sm" onClick={load} loading={loading}>
            {t('common.refresh')}
          </Button>
        </div>
      </section>

      {!scheduler && (
        <section className={styles.notice}>
          <Badge variant="warn">{t('sessions.schedulerUnavailable')}</Badge>
          <span>{t('sessions.schedulerUnavailableHint')}</span>
        </section>
      )}

      <section className={styles.kpiGrid}>
        <div className={styles.kpi}>
          <span>{t('sessions.kpi.active')}</span>
          <strong>{sessions.length}</strong>
          <em>{t('sessions.kpi.snapshot', { count: scheduler?.sessions.length ?? 0 })}</em>
        </div>
        <div className={styles.kpi}>
          <span>{t('sessions.kpi.inFlight')}</span>
          <strong>{sessions.reduce((sum, row) => sum + row.in_flight, 0)}</strong>
          <em>
            {t('sessions.kpi.capacity', {
              count: sessions.reduce((sum, row) => sum + row.max_concurrency, 0),
            })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('sessions.kpi.borrowed')}</span>
          <strong>{scheduler?.sessions.filter((row) => row.borrowed_unlimited).length ?? 0}</strong>
          <em>
            {t('sessions.kpi.reclaimable', {
              count: scheduler?.sessions.filter((row) => row.reclaimable).length ?? 0,
            })}
          </em>
        </div>
        <div className={styles.kpi}>
          <span>{t('sessions.kpi.expiring')}</span>
          <strong>
            {scheduler?.sessions.filter(
              (row) => row.remaining_life_ms > 0 && row.remaining_life_ms < 900_000
            ).length ?? 0}
          </strong>
          <em>{t('sessions.kpi.window')}</em>
        </div>
      </section>

      <Card title={t('sessions.tableTitle')}>
        <Table
          columns={columns}
          rows={sessions}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('sessions.empty')}</div>}
        />
      </Card>
    </div>
  );
}
