import { apiClient } from './client';
import type { Channel, ChannelConfigInput, ChannelConfigResult } from '@/types';

export const channelsApi = {
  list: () => apiClient.get<Channel[]>('/api/admin/channels'),
  updateConfig: (id: string, input: ChannelConfigInput) =>
    apiClient.put<ChannelConfigResult>(
      `/api/admin/channels/${encodeURIComponent(id)}/config`,
      input
    ),
};
