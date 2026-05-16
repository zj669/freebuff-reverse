import { create } from 'zustand';

export interface ConfirmOptions {
  title: string;
  message: string;
  danger?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
}

interface PendingRequest extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

interface ConfirmState {
  pending: PendingRequest | null;
  request: (opts: ConfirmOptions) => Promise<boolean>;
  resolveWith: (value: boolean) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  pending: null,
  request: (opts) =>
    new Promise<boolean>((resolve) => {
      const current = get().pending;
      if (current) current.resolve(false);
      set({ pending: { ...opts, resolve } });
    }),
  resolveWith: (value) => {
    const current = get().pending;
    if (!current) return;
    current.resolve(value);
    set({ pending: null });
  },
}));

export function confirm(opts: ConfirmOptions): Promise<boolean> {
  return useConfirmStore.getState().request(opts);
}
