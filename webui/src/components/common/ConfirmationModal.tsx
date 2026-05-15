import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';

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

const useConfirmStore = create<ConfirmState>((set, get) => ({
  pending: null,
  request: (opts) =>
    new Promise<boolean>((resolve) => {
      // If there is already a pending request, resolve it with false (replaced).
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

/**
 * Imperative confirm() API.
 * Renders a modal once `<ConfirmationModalHost />` is mounted.
 */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
  return useConfirmStore.getState().request(opts);
}

export function ConfirmationModalHost() {
  const pending = useConfirmStore((s) => s.pending);
  const resolveWith = useConfirmStore((s) => s.resolveWith);
  const { t } = useTranslation();

  const open = pending !== null;
  const title = pending?.title ?? '';
  const message = pending?.message ?? '';
  const danger = pending?.danger ?? false;
  const confirmLabel = pending?.confirmLabel ?? t('common.confirm');
  const cancelLabel = pending?.cancelLabel ?? t('common.cancel');

  return (
    <Modal
      open={open}
      onClose={() => resolveWith(false)}
      title={title}
      footer={
        <>
          <Button onClick={() => resolveWith(false)}>{cancelLabel}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => resolveWith(true)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}
