import { apiClient } from './client';
import type { Account, AccountInput, BatchAccountInput, BatchAccountResult } from '@/types';

export const accountsApi = {
  list: (channelId?: string) =>
    apiClient.get<Account[]>(
      channelId
        ? `/api/admin/accounts?channel=${encodeURIComponent(channelId)}`
        : '/api/admin/accounts'
    ),
  create: (input: AccountInput) => apiClient.post<Account>('/api/admin/accounts', input),
  batchUpdate: (input: BatchAccountInput) =>
    apiClient.post<BatchAccountResult>('/api/admin/accounts/batch', input),
  update: (id: string, input: Partial<AccountInput>) =>
    apiClient.put<Account>(`/api/admin/accounts/${encodeURIComponent(id)}`, input),
  delete: (id: string) =>
    apiClient.delete<void>(`/api/admin/accounts/${encodeURIComponent(id)}`),
};
