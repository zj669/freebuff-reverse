import { apiClient } from './client';
import type {
  FreeBuffAccount,
  FreeBuffBatchRefreshResult,
  FreeBuffGitHubAutoLoginInput,
  FreeBuffGitHubAutoLoginResult,
  FreeBuffModelInfo,
  FreeBuffProxy,
  FreeBuffProxyImportResult,
  FreeBuffProxyInput,
  FreeBuffSchedulerResponse,
} from '@/types';

const GITHUB_AUTO_LOGIN_TIMEOUT_MS = 30 * 60 * 1000;

export const freebuffApi = {
  models: () => apiClient.get<FreeBuffModelInfo[]>('/api/admin/freebuff/models'),
  proxies: () => apiClient.get<FreeBuffProxy[]>('/api/admin/freebuff/proxies'),
  createProxy: (input: FreeBuffProxyInput) =>
    apiClient.post<FreeBuffProxy>('/api/admin/freebuff/proxies', input),
  importProxies: (text: string) =>
    apiClient.post<FreeBuffProxyImportResult>('/api/admin/freebuff/proxies/import', { text }),
  updateProxy: (id: string, input: FreeBuffProxyInput) =>
    apiClient.put<FreeBuffProxy>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}`, input),
  deleteProxy: (id: string) =>
    apiClient.delete<void>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}`),
  accounts: () => apiClient.get<FreeBuffAccount[]>('/api/admin/freebuff/accounts'),
  scheduler: () => apiClient.get<FreeBuffSchedulerResponse>('/api/admin/freebuff/scheduler'),
  refreshAccount: (id: string) =>
    apiClient.post<FreeBuffAccount>(
      `/api/admin/freebuff/accounts/${encodeURIComponent(id)}/refresh`
    ),
  refreshAccounts: () =>
    apiClient.post<FreeBuffBatchRefreshResult>('/api/admin/freebuff/accounts/refresh'),
  githubAutoLogin: (input: FreeBuffGitHubAutoLoginInput) =>
    apiClient.post<FreeBuffGitHubAutoLoginResult>(
      '/api/admin/freebuff/accounts/github-auto-login',
      input,
      { timeout: GITHUB_AUTO_LOGIN_TIMEOUT_MS }
    ),
};
