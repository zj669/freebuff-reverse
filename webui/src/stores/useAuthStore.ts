import { create } from 'zustand';
import { authApi } from '@/services/api';

interface AuthState {
  authenticated: boolean;
  initialized: boolean;
  checking: boolean;
  loggingIn: boolean;
  error: string | null;
  expiresAt: number;
  check: () => Promise<boolean>;
  login: (password: string) => Promise<void>;
  logout: () => Promise<void>;
  markUnauthenticated: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  authenticated: false,
  initialized: false,
  checking: false,
  loggingIn: false,
  error: null,
  expiresAt: 0,

  check: async () => {
    set({ checking: true, error: null });
    try {
      const status = await authApi.me();
      set({
        authenticated: status.authenticated,
        expiresAt: status.expires_at ?? 0,
        initialized: true,
        checking: false,
      });
      return status.authenticated;
    } catch (err) {
      set({
        authenticated: false,
        expiresAt: 0,
        initialized: true,
        checking: false,
        error: err instanceof Error ? err.message : 'Authentication check failed',
      });
      return false;
    }
  },

  login: async (password) => {
    set({ loggingIn: true, error: null });
    try {
      const status = await authApi.login({ password });
      set({
        authenticated: status.authenticated,
        expiresAt: status.expires_at ?? 0,
        initialized: true,
        loggingIn: false,
      });
    } catch (err) {
      set({
        authenticated: false,
        expiresAt: 0,
        initialized: true,
        loggingIn: false,
        error: err instanceof Error ? err.message : 'Login failed',
      });
      throw err;
    }
  },

  logout: async () => {
    try {
      await authApi.logout();
    } finally {
      set({ authenticated: false, expiresAt: 0, initialized: true, error: null });
    }
  },

  markUnauthenticated: () => {
    set({ authenticated: false, expiresAt: 0, initialized: true });
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('unauthorized', () => {
    useAuthStore.getState().markUnauthenticated();
  });
}
