import { apiClient } from './client';
import type { Session } from '@/types';

export const sessionsApi = {
  list: () => apiClient.get<Session[]>('/api/admin/sessions'),
};
