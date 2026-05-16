import { create } from 'zustand';
import { usageApi } from '@/services/api';
import type { UsageAccount, UsageEvent, UsageQuery, UsageSummary } from '@/types';

interface UsageState {
  summary: UsageSummary | null;
  accounts: UsageAccount[];
  events: UsageEvent[];
  loading: boolean;
  error: string | null;
  fetch: (q?: UsageQuery) => Promise<void>;
}

export const useUsageStore = create<UsageState>((set) => ({
  summary: null,
  accounts: [],
  events: [],
  loading: false,
  error: null,

  fetch: async (q = {}) => {
    set({ loading: true, error: null });
    try {
      const [summary, accounts, events] = await Promise.all([
        usageApi.summary(q),
        usageApi.accounts(q),
        usageApi.events(q),
      ]);
      set({
        summary,
        accounts: Array.isArray(accounts) ? accounts : [],
        events: Array.isArray(events) ? events : [],
        loading: false,
      });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load usage',
      });
      throw err;
    }
  },
}));
