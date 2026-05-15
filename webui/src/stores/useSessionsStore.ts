import { create } from 'zustand';
import type { Session } from '@/types';
import { sessionsApi } from '@/services/api';

interface SessionsState {
  list: Session[];
  loading: boolean;
  error: string | null;
  fetch: () => Promise<void>;
}

export const useSessionsStore = create<SessionsState>((set) => ({
  list: [],
  loading: false,
  error: null,

  fetch: async () => {
    set({ loading: true, error: null });
    try {
      const list = await sessionsApi.list();
      set({ list, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load sessions',
      });
      throw err;
    }
  },
}));
