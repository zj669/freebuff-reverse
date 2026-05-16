import { apiClient } from './client';
import type {
  AccountLoginCompleteInput,
  AccountLoginPollResult,
  AccountLoginStartInput,
  AccountLoginStartResult,
} from '@/types';

export const accountLoginsApi = {
  start: (channelId: string, input: AccountLoginStartInput) =>
    apiClient.post<AccountLoginStartResult>(
      `/api/admin/channels/${encodeURIComponent(channelId)}/account-logins`,
      input
    ),
  poll: (channelId: string, sessionId: string) =>
    apiClient.get<AccountLoginPollResult>(
      `/api/admin/channels/${encodeURIComponent(channelId)}/account-logins/${encodeURIComponent(
        sessionId
      )}`
    ),
  complete: (
    channelId: string,
    sessionId: string,
    input: AccountLoginCompleteInput
  ) =>
    apiClient.post<AccountLoginPollResult>(
      `/api/admin/channels/${encodeURIComponent(channelId)}/account-logins/${encodeURIComponent(
        sessionId
      )}/complete`,
      input
    ),
};
