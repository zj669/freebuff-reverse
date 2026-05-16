import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useConfirmStore } from './confirmation';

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
          <Button variant={danger ? 'danger' : 'primary'} onClick={() => resolveWith(true)}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}
