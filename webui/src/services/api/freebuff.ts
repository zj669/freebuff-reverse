import { apiClient } from './client';
import type { FreeBuffAccount, FreeBuffBatchRefreshResult, FreeBuffModelInfo } from '@/types';

export const freebuffApi = {
  models: () => apiClient.get<FreeBuffModelInfo[]>('/api/admin/freebuff/models'),
  accounts: () => apiClient.get<FreeBuffAccount[]>('/api/admin/freebuff/accounts'),
  refreshAccount: (id: string) =>
    apiClient.post<FreeBuffAccount>(
      `/api/admin/freebuff/accounts/${encodeURIComponent(id)}/refresh`
    ),
  refreshAccounts: () =>
    apiClient.post<FreeBuffBatchRefreshResult>('/api/admin/freebuff/accounts/refresh'),
};
