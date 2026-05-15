import { create } from 'zustand';
import type { Account, AccountInput } from '@/types';
import { accountsApi } from '@/services/api';

interface AccountsState {
  list: Account[];
  loading: boolean;
  error: string | null;
  fetch: (channelId?: string) => Promise<void>;
  create: (input: AccountInput) => Promise<Account>;
  update: (id: string, input: Partial<AccountInput>) => Promise<Account>;
  remove: (id: string) => Promise<void>;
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
    set({ list: [...get().list, created] });
    return created;
  },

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
