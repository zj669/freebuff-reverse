import { useNotificationsStore, type NotificationKind } from '@/stores';
import { Badge } from '@/components/ui/Badge';
import styles from './NotificationContainer.module.scss';

const kindToVariant: Record<NotificationKind, 'ok' | 'warn' | 'bad' | 'info'> = {
  info: 'info',
  success: 'ok',
  warn: 'warn',
  error: 'bad',
};

export function NotificationContainer() {
  const items = useNotificationsStore((s) => s.items);
  const dismiss = useNotificationsStore((s) => s.dismiss);

  if (items.length === 0) return null;

  return (
    <div className={styles.stack} role="region" aria-label="notifications">
      {items.map((item) => (
        <div key={item.id} className={`${styles.toast} ${styles[item.kind]}`}>
          <Badge variant={kindToVariant[item.kind]}>{item.kind}</Badge>
          <span className={styles.message}>{item.message}</span>
          <button
            type="button"
            className={styles.close}
            aria-label="dismiss"
            onClick={() => dismiss(item.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
