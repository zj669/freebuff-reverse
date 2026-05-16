import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Table, type TableColumn } from '@/components/ui/Table';
import { useSessionsStore, useNotificationsStore } from '@/stores';
import { POLL_FAST_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { Session, SessionHealth } from '@/types';
import styles from './SessionsPage.module.scss';

function healthVariant(h: SessionHealth): 'ok' | 'warn' | 'bad' {
  if (h === 'healthy') return 'ok';
  if (h === 'expired') return 'bad';
  return 'warn';
}

function sessionDetails(row: Session): string {
  if (!row.details) return '—';
  const model = row.details.freebuff_model;
  const instance = row.details.freebuff_instance_id;
  const parts = [];
  if (typeof model === 'string' && model) parts.push(model);
  if (typeof instance === 'string' && instance) parts.push(fmtShortId(instance, 12));
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export function SessionsPage() {
  const { t } = useTranslation();
  const sessions = useSessionsStore((s) => s.list);
  const loading = useSessionsStore((s) => s.loading);
  const fetch = useSessionsStore((s) => s.fetch);

  useEffect(() => {
    const safeFetch = () => {
      fetch().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_FAST_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [fetch, t]);

  const columns: TableColumn<Session>[] = [
    {
      key: 'id',
      header: t('sessions.col.id'),
      render: (row) => (
        <span className="mono" title={row.id}>
          {fmtShortId(row.id)}
        </span>
      ),
    },
    {
      key: 'channel_id',
      header: t('sessions.col.channel'),
      render: (row) => <span className="mono">{row.channel_id}</span>,
    },
    {
      key: 'account_id',
      header: t('sessions.col.account'),
      render: (row) => (
        <span className="mono" title={row.account_id}>
          {fmtShortId(row.account_id)}
        </span>
      ),
    },
    {
      key: 'selection_key',
      header: t('sessions.col.key'),
      render: (row) => (
        <span className="mono dim" title={row.selection_key}>
          {fmtShortId(row.selection_key, 12)}
        </span>
      ),
    },
    {
      key: 'health',
      header: t('sessions.col.health'),
      render: (row) => (
        <Badge variant={healthVariant(row.health)}>
          {t(`sessions.health.${row.health}`)}
        </Badge>
      ),
    },
    {
      key: 'details',
      header: t('sessions.col.details'),
      render: (row) => (
        <span className="mono dim" title={sessionDetails(row)}>
          {sessionDetails(row)}
        </span>
      ),
    },
    {
      key: 'concurrency',
      header: t('sessions.col.concurrency'),
      render: (row) => (
        <span className="mono">{`${row.in_flight}/${row.max_concurrency}`}</span>
      ),
    },
    {
      key: 'created_at_unix',
      header: t('sessions.col.created'),
      render: (row) => <span className="dim">{fmtTime(row.created_at_unix)}</span>,
    },
    {
      key: 'expires_at_unix',
      header: t('sessions.col.expires'),
      render: (row) => <span className="dim">{fmtTime(row.expires_at_unix)}</span>,
    },
  ];

  return (
    <div className={styles.page}>
      <Card
        title={t('sessions.title')}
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
        <div className={styles.toolbar}>
          <span className={styles.hint}>{t('sessions.hint')}</span>
        </div>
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
