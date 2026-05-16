import { create } from 'zustand';
import type { LogEntry, LogQuery } from '@/types';
import { logsApi } from '@/services/api';

interface LogsState {
  list: LogEntry[];
  loading: boolean;
  error: string | null;
  fetch: (q?: LogQuery) => Promise<void>;
}

export const useLogsStore = create<LogsState>((set) => ({
  list: [],
  loading: false,
  error: null,

  fetch: async (q) => {
    set({ loading: true, error: null });
    try {
      const list = await logsApi.list(q);
      set({ list: Array.isArray(list) ? list : [], loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load logs',
      });
      throw err;
    }
  },
}));
