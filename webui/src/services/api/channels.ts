import { apiClient } from './client';
import type { Channel } from '@/types';

export const channelsApi = {
  list: () => apiClient.get<Channel[]>('/api/admin/channels'),
};
