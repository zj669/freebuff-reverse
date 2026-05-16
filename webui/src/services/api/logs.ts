import { apiClient } from './client';
import type { LogEntry, LogQuery } from '@/types';

export const logsApi = {
  list: async (q: LogQuery = {}) => {
    const params = new URLSearchParams();
    if (q.channel) params.set('channel', q.channel);
    if (q.account) params.set('account', q.account);
    if (q.limit) params.set('limit', String(q.limit));
    const qs = params.toString();
    const logs = await apiClient.get<LogEntry[] | null>(
      qs ? `/api/admin/logs?${qs}` : '/api/admin/logs'
    );
    return logs ?? [];
  },
};
