import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Table, type TableColumn } from '@/components/ui/Table';
import { useChannelsStore, useNotificationsStore } from '@/stores';
import { POLL_SLOW_MS } from '@/utils/constants';
import { fmtDuration } from '@/utils/format';
import type { Channel } from '@/types';
import styles from './ChannelsPage.module.scss';

export function ChannelsPage() {
  const { t } = useTranslation();
  const channels = useChannelsStore((s) => s.list);
  const loading = useChannelsStore((s) => s.loading);
  const fetch = useChannelsStore((s) => s.fetch);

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
      key: 'session_ttl_secs',
      header: t('channels.col.sessionTtl'),
      render: (row) => fmtDuration(row.session_ttl_secs),
    },
    {
      key: 'max_per_account',
      header: t('channels.col.maxPerAccount'),
      render: (row) => row.max_per_account,
    },
    {
      key: 'max_concurrent_per_session',
      header: t('channels.col.maxConcurrent'),
      render: (row) => row.max_concurrent_per_session,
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
      key: 'active_sessions',
      header: t('channels.col.activeSessions'),
      render: (row) => row.active_sessions,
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
    </div>
  );
}
