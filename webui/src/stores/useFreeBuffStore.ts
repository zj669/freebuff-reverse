import { create } from 'zustand';
import type {
  FreeBuffAccount,
  FreeBuffBatchRefreshResult,
  FreeBuffModelInfo,
  FreeBuffSchedulerResponse,
} from '@/types';
import { freebuffApi } from '@/services/api';

interface FreeBuffState {
  models: FreeBuffModelInfo[];
  accounts: FreeBuffAccount[];
  scheduler: FreeBuffSchedulerResponse | null;
  loading: boolean;
  schedulerLoading: boolean;
  refreshing: boolean;
  error: string | null;
  schedulerError: string | null;
  fetch: () => Promise<void>;
  fetchScheduler: () => Promise<void>;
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
  scheduler: null,
  loading: false,
  schedulerLoading: false,
  refreshing: false,
  error: null,
  schedulerError: null,

  fetch: async () => {
    set({ loading: true, schedulerLoading: true, error: null, schedulerError: null });
    try {
      const [models, accounts, schedulerResult] = await Promise.all([
        freebuffApi.models(),
        freebuffApi.accounts(),
        freebuffApi.scheduler().then(
          (scheduler) => ({ ok: true as const, scheduler }),
          (err: unknown) => ({
            ok: false as const,
            error: err instanceof Error ? err.message : 'Failed to load scheduler state',
          })
        ),
      ]);
      set({
        models,
        accounts,
        scheduler: schedulerResult.ok
          ? schedulerResult.scheduler
          : { status: 'unavailable', reason: schedulerResult.error },
        loading: false,
        schedulerLoading: false,
        schedulerError: schedulerResult.ok ? null : schedulerResult.error,
      });
    } catch (err) {
      set({
        loading: false,
        schedulerLoading: false,
        error: err instanceof Error ? err.message : 'Failed to load FreeBuff state',
      });
      throw err;
    }
  },

  fetchScheduler: async () => {
    set({ schedulerLoading: true, schedulerError: null });
    try {
      const scheduler = await freebuffApi.scheduler();
      set({ scheduler, schedulerLoading: false });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load scheduler state';
      set({
        scheduler: { status: 'unavailable', reason: message },
        schedulerLoading: false,
        schedulerError: message,
      });
    }
  },

  refreshAccount: async (id) => {
    set({ refreshing: true, error: null });
    try {
      const account = await freebuffApi.refreshAccount(id);
      set({ accounts: upsertAccount(get().accounts, account), refreshing: false });
      void get().fetchScheduler();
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
      void get().fetchScheduler();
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
