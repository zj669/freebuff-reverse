import { useEffect, useRef, type PropsWithChildren, type ReactNode } from 'react';
import styles from './Modal.module.scss';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  footer?: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  footer,
  children,
}: PropsWithChildren<ModalProps>) {
  const ref = useRef<HTMLDialogElement | null>(null);

  // Sync `open` prop with the imperative <dialog> API.
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
    } else if (!open && node.open) {
      node.close();
    }
  }, [open]);

  // ESC key fires `cancel` on the native dialog; intercept to notify parent.
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const handleCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    const handleClose = () => {
      // If dialog closes for any other reason (form submit, etc.), still notify.
      if (open) onClose();
    };
    node.addEventListener('cancel', handleCancel);
    node.addEventListener('close', handleClose);
    return () => {
      node.removeEventListener('cancel', handleCancel);
      node.removeEventListener('close', handleClose);
    };
  }, [open, onClose]);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={title ? 'modal-title' : undefined}
    >
      {title && (
        <header className={styles.header}>
          <h2 id="modal-title" className={styles.title}>
            {title}
          </h2>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="close"
            onClick={onClose}
          >
            ×
          </button>
        </header>
      )}
      <div className={styles.body}>{children}</div>
      {footer && <footer className={styles.footer}>{footer}</footer>}
    </dialog>
  );
}
