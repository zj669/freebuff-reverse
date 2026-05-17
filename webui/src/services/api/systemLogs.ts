import { apiClient } from './client';
import type { SystemLogEntry, SystemLogQuery } from '@/types';

export const systemLogsApi = {
  list: async (q: SystemLogQuery = {}) => {
    const params = new URLSearchParams();
    if (q.component) params.set('component', q.component);
    if (q.level) params.set('level', q.level);
    if (q.job_id) params.set('job_id', q.job_id);
    if (q.limit) params.set('limit', String(q.limit));
    const qs = params.toString();
    const logs = await apiClient.get<SystemLogEntry[] | null>(
      qs ? `/api/admin/system-logs?${qs}` : '/api/admin/system-logs'
    );
    return logs ?? [];
  },
};
