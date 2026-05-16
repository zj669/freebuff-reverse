import { apiClient } from './client';
import type { AuthKey, AuthKeyCreateInput, AuthKeyCreateResult } from '@/types';

export const authKeysApi = {
  list: () => apiClient.get<AuthKey[]>('/api/admin/auth-keys'),
  create: (input: AuthKeyCreateInput) =>
    apiClient.post<AuthKeyCreateResult>('/api/admin/auth-keys', input),
  delete: (id: string) => apiClient.delete<void>(`/api/admin/auth-keys/${encodeURIComponent(id)}`),
};
