import { apiClient } from './client';
import type {
  FreeBuffAccount,
  FreeBuffBatchRefreshResult,
  FreeBuffGitHubAutoLoginInput,
  FreeBuffGitHubAutoLoginResult,
  FreeBuffModelInfo,
  FreeBuffSchedulerResponse,
} from '@/types';

const GITHUB_AUTO_LOGIN_TIMEOUT_MS = 30 * 60 * 1000;

export const freebuffApi = {
  models: () => apiClient.get<FreeBuffModelInfo[]>('/api/admin/freebuff/models'),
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
