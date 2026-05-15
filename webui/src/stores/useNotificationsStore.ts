import { create } from 'zustand';

export type NotificationKind = 'info' | 'success' | 'warn' | 'error';

export interface Notification {
  id: string;
  kind: NotificationKind;
  message: string;
  timeoutMs: number;
}

export interface NotifyInput {
  kind?: NotificationKind;
  message: string;
  timeoutMs?: number;
}

interface NotificationsState {
  items: Notification[];
  notify: (input: NotifyInput) => string;
  dismiss: (id: string) => void;
}

const DEFAULT_TIMEOUT_MS = 5000;
let counter = 0;
const nextId = () => `n${Date.now().toString(36)}-${(++counter).toString(36)}`;

export const useNotificationsStore = create<NotificationsState>((set, get) => ({
  items: [],

  notify: ({ kind = 'info', message, timeoutMs = DEFAULT_TIMEOUT_MS }) => {
    const id = nextId();
    set({ items: [...get().items, { id, kind, message, timeoutMs }] });
    if (timeoutMs > 0 && typeof window !== 'undefined') {
      window.setTimeout(() => {
        get().dismiss(id);
      }, timeoutMs);
    }
    return id;
  },

  dismiss: (id) => {
    set({ items: get().items.filter((n) => n.id !== id) });
  },
}));
