import { create } from 'zustand';
import type { FreeBuffProxy, FreeBuffProxyImportResult, FreeBuffProxyInput } from '@/types';
import { freebuffApi } from '@/services/api';

interface ProxyPoolState {
  proxies: FreeBuffProxy[];
  loading: boolean;
  saving: boolean;
  error: string | null;
  importResult: FreeBuffProxyImportResult | null;
  fetch: () => Promise<void>;
  create: (input: FreeBuffProxyInput) => Promise<FreeBuffProxy>;
  update: (id: string, input: FreeBuffProxyInput) => Promise<FreeBuffProxy>;
  remove: (id: string) => Promise<void>;
  importText: (text: string) => Promise<FreeBuffProxyImportResult>;
}

function upsertProxy(list: FreeBuffProxy[], proxy: FreeBuffProxy): FreeBuffProxy[] {
  const found = list.some((item) => item.id === proxy.id);
  if (!found) return [proxy, ...list];
  return list.map((item) => (item.id === proxy.id ? proxy : item));
}

export const useProxyPoolStore = create<ProxyPoolState>((set, get) => ({
  proxies: [],
  loading: false,
  saving: false,
  error: null,
  importResult: null,

  fetch: async () => {
    set({ loading: true, error: null });
    try {
      const proxies = await freebuffApi.proxies();
      set({ proxies, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load proxies',
      });
      throw err;
    }
  },

  create: async (input) => {
    set({ saving: true, error: null });
    try {
      const proxy = await freebuffApi.createProxy(input);
      set({ proxies: upsertProxy(get().proxies, proxy), saving: false });
      return proxy;
    } catch (err) {
      set({
        saving: false,
        error: err instanceof Error ? err.message : 'Failed to create proxy',
      });
      throw err;
    }
  },

  update: async (id, input) => {
    set({ saving: true, error: null });
    try {
      const proxy = await freebuffApi.updateProxy(id, input);
      set({ proxies: upsertProxy(get().proxies, proxy), saving: false });
      return proxy;
    } catch (err) {
      set({
        saving: false,
        error: err instanceof Error ? err.message : 'Failed to update proxy',
      });
      throw err;
    }
  },

  remove: async (id) => {
    set({ saving: true, error: null });
    try {
      await freebuffApi.deleteProxy(id);
      set({ proxies: get().proxies.filter((item) => item.id !== id), saving: false });
    } catch (err) {
      set({
        saving: false,
        error: err instanceof Error ? err.message : 'Failed to delete proxy',
      });
      throw err;
    }
  },

  importText: async (text) => {
    set({ saving: true, error: null, importResult: null });
    try {
      const result = await freebuffApi.importProxies(text);
      const proxies = result.proxies.reduce(
        (list, proxy) => upsertProxy(list, proxy),
        get().proxies
      );
      set({ proxies, saving: false, importResult: result });
      return result;
    } catch (err) {
      set({
        saving: false,
        error: err instanceof Error ? err.message : 'Failed to import proxies',
      });
      throw err;
    }
  },
}));
