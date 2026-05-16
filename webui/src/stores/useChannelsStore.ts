import { create } from 'zustand';
import type { Channel, ChannelConfigInput, ChannelConfigResult } from '@/types';
import { channelsApi } from '@/services/api';

interface ChannelsState {
  list: Channel[];
  loading: boolean;
  error: string | null;
  fetch: () => Promise<void>;
  updateConfig: (id: string, input: ChannelConfigInput) => Promise<ChannelConfigResult>;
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

  updateConfig: async (id, input) => {
    const result = await channelsApi.updateConfig(id, input);
    set((state) => ({
      list: state.list.map((channel) =>
        channel.id === id
          ? {
              ...channel,
              config: result.config,
              effective_session_policy: result.effective_session_policy,
            }
          : channel
      ),
    }));
    return result;
  },
}));
