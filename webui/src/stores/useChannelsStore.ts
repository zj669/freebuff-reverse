import { create } from 'zustand';
import type { Channel } from '@/types';
import { channelsApi } from '@/services/api';

interface ChannelsState {
  list: Channel[];
  loading: boolean;
  error: string | null;
  fetch: () => Promise<void>;
}

export const useChannelsStore = create<ChannelsState>((set) => ({
  list: [],
  loading: false,
  error: null,

  fetch: async () => {
    set({ loading: true, error: null });
    try {
      const list = await channelsApi.list();
      set({ list, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load channels',
      });
      throw err;
    }
  },
}));
