import { create } from 'zustand';
import { authKeysApi } from '@/services/api';
import type { AuthKey, AuthKeyCreateResult } from '@/types';

interface AuthKeysState {
  keys: AuthKey[];
  createdKey: AuthKeyCreateResult | null;
  loading: boolean;
  creating: boolean;
  deletingID: string;
  error: string | null;
  fetch: () => Promise<void>;
  create: (name: string) => Promise<AuthKeyCreateResult>;
  delete: (id: string) => Promise<void>;
  clearCreatedKey: () => void;
}

export const useAuthKeysStore = create<AuthKeysState>((set) => ({
  keys: [],
  createdKey: null,
  loading: false,
  creating: false,
  deletingID: '',
  error: null,

  fetch: async () => {
    set({ loading: true, error: null });
    try {
      const keys = await authKeysApi.list();
      set({ keys: Array.isArray(keys) ? keys : [], loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load auth keys',
      });
      throw err;
    }
  },

  create: async (name) => {
    set({ creating: true, error: null });
    try {
      const created = await authKeysApi.create({ name });
      set((state) => ({
        keys: [created, ...state.keys.filter((item) => item.id !== created.id)],
        createdKey: created,
        creating: false,
      }));
      return created;
    } catch (err) {
      set({
        creating: false,
        error: err instanceof Error ? err.message : 'Failed to create auth key',
      });
      throw err;
    }
  },

  delete: async (id) => {
    set({ deletingID: id, error: null });
    try {
      await authKeysApi.delete(id);
      set((state) => ({
        keys: state.keys.filter((item) => item.id !== id),
        deletingID: '',
        createdKey: state.createdKey?.id === id ? null : state.createdKey,
      }));
    } catch (err) {
      set({
        deletingID: '',
        error: err instanceof Error ? err.message : 'Failed to delete auth key',
      });
      throw err;
    }
  },

  clearCreatedKey: () => {
    set({ createdKey: null });
  },
}));
