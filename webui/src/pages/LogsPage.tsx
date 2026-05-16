import { useEffect, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Select';
import { Input } from '@/components/ui/Input';
import { Table, type TableColumn } from '@/components/ui/Table';
import { useChannelsStore, useLogsStore, useNotificationsStore } from '@/stores';
import { LOG_DEFAULT_LIMIT, LOG_MAX_LIMIT, LOG_MIN_LIMIT, POLL_SLOW_MS } from '@/utils/constants';
import { fmtShortId, fmtTime } from '@/utils/format';
import type { LogEntry, ResponseClass } from '@/types';
import styles from './LogsPage.module.scss';

function statusVariant(status: number): 'ok' | 'warn' | 'bad' {
  if (status === 0 || status >= 500) return 'bad';
  if (status >= 400) return 'warn';
  return 'ok';
}

function classVariant(cls: ResponseClass): 'ok' | 'warn' | 'bad' | 'muted' {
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
  if (cls === 'fatal' || cls === 'not_found' || cls === 'transport_error' || cls === 'stream_transport_error') return 'bad';
  return 'muted';
}

function fmtLatency(ms: number | null | undefined): string {
  const value = Number(ms ?? 0);
  if (value <= 0) return '-';
  if (value < 1000) return `${value.toFixed(0)}ms`;
  return `${(value / 1000).toFixed(2)}s`;
}

function clampLimit(raw: number): number {
  if (!Number.isFinite(raw)) return LOG_DEFAULT_LIMIT;
  const n = Math.floor(raw);
  if (n < LOG_MIN_LIMIT) return LOG_MIN_LIMIT;
  if (n > LOG_MAX_LIMIT) return LOG_MAX_LIMIT;
  return n;
}

export function LogsPage() {
  const { t } = useTranslation();
  const logs = useLogsStore((s) => s.list ?? []);
  const loading = useLogsStore((s) => s.loading);
  const fetchLogs = useLogsStore((s) => s.fetch);
  const channels = useChannelsStore((s) => s.list);
  const fetchChannels = useChannelsStore((s) => s.fetch);

  const [channelFilter, setChannelFilter] = useState<string>('');
  const [limitInput, setLimitInput] = useState<string>(String(LOG_DEFAULT_LIMIT));

  // Load channel options once so the filter has values.
  useEffect(() => {
    fetchChannels().catch(() => {
      // silent — channels page surfaces errors
    });
  }, [fetchChannels]);

  useEffect(() => {
    const limit = clampLimit(Number(limitInput));
    const safeFetch = () => {
      fetchLogs({
        channel: channelFilter || undefined,
        limit,
      }).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : t('common.error.generic');
        useNotificationsStore.getState().notify({ kind: 'error', message });
      });
    };
    safeFetch();
    const id = window.setInterval(safeFetch, POLL_SLOW_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [fetchLogs, channelFilter, limitInput, t]);

  const channelOptions = [
    { value: '', label: t('common.all') },
    ...channels.map((c) => ({ value: c.id, label: c.id })),
  ];

  const handleLimitChange = (e: ChangeEvent<HTMLInputElement>) => {
    setLimitInput(e.target.value);
  };

  const columns: TableColumn<LogEntry>[] = [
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
      render: (row) => <span className="mono">{fmtLatency(row.latency_ms)}</span>,
    },
    {
      key: 'first_response_ms',
      header: t('logs.col.firstResponse'),
      render: (row) => <span className="mono">{fmtLatency(row.first_response_ms)}</span>,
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
    {
      key: 'error',
      header: t('logs.col.error'),
      render: (row) => (row.error ? <span className="dim">{row.error}</span> : null),
    },
  ];

  return (
    <div className={styles.page}>
      <Card
        title={t('logs.title')}
        actions={
          <Button
            size="sm"
            onClick={() => {
              const limit = clampLimit(Number(limitInput));
              fetchLogs({
                channel: channelFilter || undefined,
                limit,
              }).catch((err: unknown) => {
                const message = err instanceof Error ? err.message : t('common.error.generic');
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
          <div className={styles.filterChannel}>
            <Select
              label={t('logs.filter.channel')}
              value={channelFilter}
              options={channelOptions}
              onChange={(e) => setChannelFilter(e.target.value)}
            />
          </div>
          <div className={styles.filterLimit}>
            <Input
              type="number"
              label={t('logs.filter.limit')}
              value={limitInput}
              min={LOG_MIN_LIMIT}
              max={LOG_MAX_LIMIT}
              onChange={handleLimitChange}
            />
          </div>
        </div>
        <Table
          columns={columns}
          rows={logs}
          getRowKey={(row) => row.id}
          empty={<div className="empty">{t('logs.empty')}</div>}
        />
      </Card>
    </div>
  );
}
