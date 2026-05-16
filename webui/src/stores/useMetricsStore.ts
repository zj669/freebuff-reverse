import { create } from 'zustand';
import type { MetricsRow, MetricsSeries, MetricsWindow } from '@/types';
import { metricsApi } from '@/services/api';

interface MetricsState {
  list: MetricsRow[];
  series: MetricsSeries | null;
  loading: boolean;
  error: string | null;
  fetch: (window?: MetricsWindow) => Promise<void>;
}

export const useMetricsStore = create<MetricsState>((set) => ({
  list: [],
  series: null,
  loading: false,
  error: null,

  fetch: async (window = '1m') => {
    set({ loading: true, error: null });
    try {
      const [list, series] = await Promise.all([
        metricsApi.list({ window }),
        metricsApi.series({ window }),
      ]);
      set({ list, series, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load metrics',
      });
      throw err;
    }
  },
}));
