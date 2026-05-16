import { create } from 'zustand';
import type { FreeBuffAccount, FreeBuffBatchRefreshResult, FreeBuffModelInfo } from '@/types';
import { freebuffApi } from '@/services/api';

interface FreeBuffState {
  models: FreeBuffModelInfo[];
  accounts: FreeBuffAccount[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  fetch: () => Promise<void>;
  refreshAccount: (id: string) => Promise<FreeBuffAccount>;
  refreshAccounts: () => Promise<FreeBuffBatchRefreshResult>;
}

function upsertAccount(list: FreeBuffAccount[], account: FreeBuffAccount): FreeBuffAccount[] {
  const found = list.some((item) => item.id === account.id);
  if (!found) return [...list, account];
  return list.map((item) => (item.id === account.id ? account : item));
}

export const useFreeBuffStore = create<FreeBuffState>((set, get) => ({
  models: [],
  accounts: [],
  loading: false,
  refreshing: false,
  error: null,

  fetch: async () => {
    set({ loading: true, error: null });
    try {
      const [models, accounts] = await Promise.all([freebuffApi.models(), freebuffApi.accounts()]);
      set({ models, accounts, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load FreeBuff state',
      });
      throw err;
    }
  },

  refreshAccount: async (id) => {
    set({ refreshing: true, error: null });
    try {
      const account = await freebuffApi.refreshAccount(id);
      set({ accounts: upsertAccount(get().accounts, account), refreshing: false });
      return account;
    } catch (err) {
      set({
        refreshing: false,
        error: err instanceof Error ? err.message : 'Failed to refresh FreeBuff account',
      });
      throw err;
    }
  },

  refreshAccounts: async () => {
    set({ refreshing: true, error: null });
    try {
      const result = await freebuffApi.refreshAccounts();
      set((state) => {
        const accounts = result.accounts.reduce(
          (list, account) => upsertAccount(list, account),
          state.accounts
        );
        return { accounts, refreshing: false };
      });
      return result;
    } catch (err) {
      set({
        refreshing: false,
        error: err instanceof Error ? err.message : 'Failed to refresh FreeBuff accounts',
      });
      throw err;
    }
  },
}));
