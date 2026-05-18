import { create } from 'zustand';
import type {
  Account,
  AccountInput,
  BatchAccountInput,
  BatchAccountResult,
  AccountLoginCompleteInput,
  AccountLoginPollResult,
  AccountLoginStartInput,
  AccountLoginStartResult,
  FreeBuffGitHubAutoLoginInput,
  FreeBuffGitHubAutoLoginResult,
} from '@/types';
import { accountLoginsApi, accountsApi, freebuffApi } from '@/services/api';

interface AccountsState {
  list: Account[];
  loading: boolean;
  error: string | null;
  fetch: (channelId?: string) => Promise<void>;
  create: (input: AccountInput) => Promise<Account>;
  startLogin: (
    channelId: string,
    input: AccountLoginStartInput
  ) => Promise<AccountLoginStartResult>;
  pollLogin: (channelId: string, sessionId: string) => Promise<AccountLoginPollResult>;
  completeLogin: (
    channelId: string,
    sessionId: string,
    input: AccountLoginCompleteInput
  ) => Promise<AccountLoginPollResult>;
  githubAutoLogin: (input: FreeBuffGitHubAutoLoginInput) => Promise<FreeBuffGitHubAutoLoginResult>;
  githubAutoLoginStatus: (jobID: string) => Promise<FreeBuffGitHubAutoLoginResult>;
  githubProtocolLogin: (
    input: FreeBuffGitHubAutoLoginInput
  ) => Promise<FreeBuffGitHubAutoLoginResult>;
  githubProtocolLoginStatus: (jobID: string) => Promise<FreeBuffGitHubAutoLoginResult>;
  batchUpdate: (input: BatchAccountInput) => Promise<BatchAccountResult>;
  update: (id: string, input: Partial<AccountInput>) => Promise<Account>;
  remove: (id: string) => Promise<void>;
}

function upsertAccount(list: Account[], account: Account): Account[] {
  const found = list.some((item) => item.id === account.id);
  if (!found) return [...list, account];
  return list.map((item) => (item.id === account.id ? account : item));
}

function upsertFreeBuffAutoLoginAccounts(
  list: Account[],
  result: FreeBuffGitHubAutoLoginResult
): Account[] {
  if (result.accounts.length === 0) return list;
  return result.accounts.reduce<Account[]>((next, account) => upsertAccount(next, account), list);
}

export const useAccountsStore = create<AccountsState>((set, get) => ({
  list: [],
  loading: false,
  error: null,

  fetch: async (channelId) => {
    set({ loading: true, error: null });
    try {
      const list = await accountsApi.list(channelId);
      set({ list, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load accounts',
      });
      throw err;
    }
  },

  create: async (input) => {
    const created = await accountsApi.create(input);
    set({ list: upsertAccount(get().list, created) });
    return created;
  },

  startLogin: (channelId, input) => accountLoginsApi.start(channelId, input),

  pollLogin: async (channelId, sessionId) => {
    const result = await accountLoginsApi.poll(channelId, sessionId);
    if (result.account) {
      set({ list: upsertAccount(get().list, result.account) });
    }
    return result;
  },

  completeLogin: async (channelId, sessionId, input) => {
    const result = await accountLoginsApi.complete(channelId, sessionId, input);
    if (result.account) {
      set({ list: upsertAccount(get().list, result.account) });
    }
    return result;
  },

  githubAutoLogin: async (input) => {
    const result = await freebuffApi.githubAutoLogin(input);
    set({ list: upsertFreeBuffAutoLoginAccounts(get().list, result) });
    return result;
  },

  githubAutoLoginStatus: async (jobID) => {
    const result = await freebuffApi.githubAutoLoginStatus(jobID);
    set({ list: upsertFreeBuffAutoLoginAccounts(get().list, result) });
    return result;
  },

  githubProtocolLogin: async (input) => {
    const result = await freebuffApi.githubProtocolLogin(input);
    set({ list: upsertFreeBuffAutoLoginAccounts(get().list, result) });
    return result;
  },

  githubProtocolLoginStatus: async (jobID) => {
    const result = await freebuffApi.githubProtocolLoginStatus(jobID);
    set({ list: upsertFreeBuffAutoLoginAccounts(get().list, result) });
    return result;
  },

  batchUpdate: (input) => accountsApi.batchUpdate(input),

  update: async (id, input) => {
    const updated = await accountsApi.update(id, input);
    set({ list: get().list.map((a) => (a.id === id ? updated : a)) });
    return updated;
  },

  remove: async (id) => {
    await accountsApi.delete(id);
    set({ list: get().list.filter((a) => a.id !== id) });
  },
}));
