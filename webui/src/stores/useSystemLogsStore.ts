import { create } from 'zustand';
import { systemLogsApi } from '@/services/api';
import type { SystemLogEntry, SystemLogQuery } from '@/types';

interface SystemLogsState {
  list: SystemLogEntry[];
  loading: boolean;
  error: string | null;
  fetch: (q?: SystemLogQuery) => Promise<void>;
}

export const useSystemLogsStore = create<SystemLogsState>((set) => ({
  list: [],
  loading: false,
  error: null,

  fetch: async (q) => {
    set({ loading: true, error: null });
    try {
      const list = await systemLogsApi.list(q);
      set({ list: Array.isArray(list) ? list : [], loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load system logs',
      });
      throw err;
    }
  },
}));
