import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Table, type TableColumn } from '@/components/ui/Table';
import { useFreeBuffStore, useNotificationsStore } from '@/stores';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type {
  FreeBuffAccount,
  FreeBuffModelInfo,
  FreeBuffQuotaSnapshot,
  FreeBuffUpstreamSession,
} from '@/types';
import styles from './FreeBuffPage.module.scss';

function fmtNumber(value: number | null | undefined): string {
  return Math.max(0, Number(value ?? 0)).toLocaleString('zh-CN');
}

function activeSession(
  account: FreeBuffAccount,
  nowUnix: number
): FreeBuffUpstreamSession | undefined {
  return account.upstream_sessions
    .filter((session) => {
      if (session.status !== 'active' || session.ended_at > 0) return false;
      return !session.expires_at || !nowUnix || session.expires_at > nowUnix;
    })
    .sort((a, b) => b.updated_at - a.updated_at)[0];
}

function premiumQuota(account: FreeBuffAccount): FreeBuffQuotaSnapshot | undefined {
  return account.quota_snapshots
    .filter((quota) => quota.quota_group === 'premium_shared')
    .sort((a, b) => b.updated_at - a.updated_at)[0];
}

function quotaRemaining(quota: FreeBuffQuotaSnapshot | undefined): number {
  if (!quota || quota.limit_count <= 0) return 0;
  return Math.max(0, quota.limit_count - quota.recent_count);
}

function modelTone(model: FreeBuffModelInfo): 'ok' | 'warn' | 'muted' {
  if (!model.enabled) return 'muted';
  return model.quota_group === 'premium_shared' ? 'warn' : 'ok';
}

function accountTone(account: FreeBuffAccount): 'ok' | 'warn' | 'muted' {
  if (!account.is_active) return 'muted';
  if (account.runtime?.on_cooldown) return 'warn';
  return 'ok';
}

export function FreeBuffPage() {
  const { t } = useTranslation();
  const models = useFreeBuffStore((s) => s.models);
  const accounts = useFreeBuffStore((s) => s.accounts);
  const loading = useFreeBuffStore((s) => s.loading);
  const refreshing = useFreeBuffStore((s) => s.refreshing);
  const fetch = useFreeBuffStore((s) => s.fetch);
  const refreshAccount = useFreeBuffStore((s) => s.refreshAccount);
  const refreshAccounts = useFreeBuffStore((s) => s.refreshAccounts);
  const [nowUnix, setNowUnix] = useState(0);

  useEffect(() => {
    const safeFetch = () => {
      fetch().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_SLOW_MS);
    return () => window.clearInterval(id);
  }, [fetch, t]);

  useEffect(() => {
    const tick = () => setNowUnix(Math.floor(Date.now() / 1000));
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const stats = useMemo(() => {
    const activeAccounts = accounts.filter((account) => account.is_active).length;
    const sessions = accounts
      .map((account) => activeSession(account, nowUnix))
      .filter(Boolean).length;
    const premiumAccounts = accounts
      .map(premiumQuota)
      .filter((quota): quota is FreeBuffQuotaSnapshot => Boolean(quota));
    const premiumRemaining = premiumAccounts.reduce((sum, quota) => sum + quotaRemaining(quota), 0);
    const expiringSoon = accounts
      .map((account) => activeSession(account, nowUnix))
      .filter((session): session is FreeBuffUpstreamSession => Boolean(session))
      .filter((session) => session.expires_at > 0 && session.expires_at - nowUnix < 900).length;
    return {
      totalAccounts: accounts.length,
      activeAccounts,
      sessions,
      premiumRemaining,
      expiringSoon,
    };
  }, [accounts, nowUnix]);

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

  const accountColumns: TableColumn<FreeBuffAccount>[] = [
    {
      key: 'name',
      header: t('freebuff.accounts.col.account'),
      render: (row) => (
        <span className={styles.identity}>
          <strong>{row.name || fmtShortId(row.id)}</strong>
          <span className="mono dim">{fmtShortId(row.id, 12)}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('freebuff.accounts.col.status'),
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
      key: 'session',
      header: t('freebuff.accounts.col.session'),
      render: (row) => {
        const session = activeSession(row, nowUnix);
        return session ? (
          <span className={styles.stack}>
            <strong>{session.model}</strong>
            <span className="mono dim">{fmtShortId(session.instance_id, 12)}</span>
          </span>
        ) : (
          <span className="dim">-</span>
        );
      },
    },
    {
      key: 'expires',
      header: t('freebuff.accounts.col.expires'),
      render: (row) => (
        <span className="dim">{fmtTime(activeSession(row, nowUnix)?.expires_at)}</span>
      ),
    },
    {
      key: 'premium',
      header: t('freebuff.accounts.col.premium'),
      render: (row) => {
        const quota = premiumQuota(row);
        return quota ? (
          <span className={styles.stack}>
            <strong>{`${quota.recent_count} / ${quota.limit_count}`}</strong>
            <span className="dim">{fmtTime(quota.reset_at)}</span>
          </span>
        ) : (
          <span className="dim">-</span>
        );
      },
    },
    {
      key: 'runtime',
      header: t('freebuff.accounts.col.runtime'),
      render: (row) => (
        <span className="mono">{`${row.runtime?.session_count ?? 0} / ${
          row.runtime?.consecutive_failures ?? 0
        }`}</span>
      ),
    },
    {
      key: 'last_sync',
      header: t('freebuff.accounts.col.lastSync'),
      render: (row) => <span className="dim">{fmtTime(row.upstream_state?.last_sync_at)}</span>,
    },
    {
      key: 'actions',
      header: t('common.actions'),
      render: (row) => (
        <Button size="sm" loading={refreshing} onClick={() => void refreshOne(row)}>
          {t('common.refresh')}
        </Button>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div>
          <h1>{t('freebuff.title')}</h1>
          <p>{t('freebuff.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            size="sm"
            onClick={() => {
              fetch().catch((err: unknown) => {
                const message = err instanceof Error ? err.message : t('common.error.generic');
                useNotificationsStore.getState().notify({ kind: 'error', message });
              });
            }}
            loading={loading}
          >
            {t('common.refresh')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={refreshing}
            onClick={() => void refreshAll()}
          >
            {t('freebuff.actions.refreshAll')}
          </Button>
        </div>
      </section>

      <section className={styles.stats}>
        <div className={styles.stat}>
          <span>{t('freebuff.kpi.accounts')}</span>
          <strong>{fmtNumber(stats.totalAccounts)}</strong>
          <em>{t('freebuff.kpi.activeAccounts', { count: fmtNumber(stats.activeAccounts) })}</em>
        </div>
        <div className={styles.stat}>
          <span>{t('freebuff.kpi.sessions')}</span>
          <strong>{fmtNumber(stats.sessions)}</strong>
          <em>{t('freebuff.kpi.expiringSoon', { count: fmtNumber(stats.expiringSoon) })}</em>
        </div>
        <div className={styles.stat}>
          <span>{t('freebuff.kpi.premiumRemaining')}</span>
          <strong>{fmtNumber(stats.premiumRemaining)}</strong>
          <em>{t('freebuff.kpi.premiumShared')}</em>
        </div>
        <div className={styles.stat}>
          <span>{t('freebuff.kpi.models')}</span>
          <strong>{fmtNumber(models.length)}</strong>
          <em>
            {t('freebuff.kpi.enabledModels', {
              count: fmtNumber(models.filter((m) => m.enabled).length),
            })}
          </em>
        </div>
      </section>

      <section className={styles.modelGrid}>
        {models.map((model) => {
          const activeCount = accounts
            .map((account) => activeSession(account, nowUnix))
            .filter((session) => session?.model === model.id).length;
          return (
            <article key={model.id} className={styles.modelTile}>
              <header>
                <strong>{model.id}</strong>
                <Badge variant={modelTone(model)}>
                  {model.quota_group === 'unlimited'
                    ? t('freebuff.quotaGroup.unlimited')
                    : model.quota_group === 'premium_shared'
                      ? t('freebuff.quotaGroup.premium_shared')
                      : model.quota_group}
                </Badge>
              </header>
              <div className={styles.modelMeta}>
                <span>
                  {t('freebuff.models.agent')}
                  <strong className="mono">{model.agent_id || '-'}</strong>
                </span>
                <span>
                  {t('freebuff.models.sessions')}
                  <strong>{fmtNumber(activeCount)}</strong>
                </span>
              </div>
              {model.aliases.length > 0 && (
                <p className={styles.aliases}>{model.aliases.join(' · ')}</p>
              )}
            </article>
          );
        })}
      </section>

      <Card title={t('freebuff.accounts.title')}>
        <Table
          columns={accountColumns}
          rows={accounts}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('common.empty')}</div>}
        />
      </Card>
    </div>
  );
}
