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

export const freebuffApi = {
  models: () => apiClient.get<FreeBuffModelInfo[]>('/api/admin/freebuff/models'),
  proxies: () => apiClient.get<FreeBuffProxy[]>('/api/admin/freebuff/proxies'),
  createProxy: (input: FreeBuffProxyInput) =>
    apiClient.post<FreeBuffProxy>('/api/admin/freebuff/proxies', input),
  importProxies: async (text: string) => {
    const result = await apiClient.post<FreeBuffProxyImportResult>(
      '/api/admin/freebuff/proxies/import',
      { text }
    );
    return {
      ...result,
      created: result.created ?? 0,
      skipped: result.skipped ?? 0,
      proxies: Array.isArray(result.proxies) ? result.proxies : [],
      skipped_proxies: Array.isArray(result.skipped_proxies) ? result.skipped_proxies : [],
      failures: Array.isArray(result.failures) ? result.failures : [],
    };
  },
  updateProxy: (id: string, input: FreeBuffProxyInput) =>
    apiClient.put<FreeBuffProxy>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}`, input),
  testProxy: (id: string) =>
    apiClient.post<FreeBuffProxy>(`/api/admin/freebuff/proxies/${encodeURIComponent(id)}/test`),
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
      input
    ),
  githubAutoLoginStatus: (jobID: string) =>
    apiClient.get<FreeBuffGitHubAutoLoginResult>(
      `/api/admin/freebuff/accounts/github-auto-login/${encodeURIComponent(jobID)}`
    ),
  githubProtocolLogin: (input: FreeBuffGitHubAutoLoginInput) =>
    apiClient.post<FreeBuffGitHubAutoLoginResult>(
      '/api/admin/freebuff/accounts/github-protocol-login',
      input
    ),
  githubProtocolLoginStatus: (jobID: string) =>
    apiClient.get<FreeBuffGitHubAutoLoginResult>(
      `/api/admin/freebuff/accounts/github-protocol-login/${encodeURIComponent(jobID)}`
    ),
};
