import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { NotificationContainer } from '@/components/common/NotificationContainer';
import { ConfirmationModalHost } from '@/components/common/ConfirmationModal';
import styles from './MainLayout.module.scss';

export function MainLayout() {
  return (
    <div className={styles.root}>
      <Sidebar />
      <div className={styles.column}>
        <TopBar />
        <main className={styles.content}>
          <Outlet />
        </main>
      </div>
      <NotificationContainer />
      <ConfirmationModalHost />
    </div>
  );
}
