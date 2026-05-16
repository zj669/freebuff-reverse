import { apiClient } from './client';
import type { MetricsRow, MetricsSeries, MetricsWindow } from '@/types';

export const metricsApi = {
  list: (q: { window?: MetricsWindow } = {}) => {
    const params = new URLSearchParams();
    if (q.window) params.set('window', q.window);
    const qs = params.toString();
    return apiClient.get<MetricsRow[]>(qs ? `/api/admin/metrics?${qs}` : '/api/admin/metrics');
  },
  series: (q: { window?: MetricsWindow } = {}) => {
    const params = new URLSearchParams();
    if (q.window) params.set('window', q.window);
    const qs = params.toString();
    return apiClient.get<MetricsSeries>(
      qs ? `/api/admin/metrics/series?${qs}` : '/api/admin/metrics/series'
    );
  },
};
