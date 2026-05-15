import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styles from './Sidebar.module.scss';

interface NavItem {
  to: string;
  i18nKey: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/overview', i18nKey: 'nav.overview' },
  { to: '/channels', i18nKey: 'nav.channels' },
  { to: '/accounts', i18nKey: 'nav.accounts' },
  { to: '/sessions', i18nKey: 'nav.sessions' },
  { to: '/logs', i18nKey: 'nav.logs' },
];

export function Sidebar() {
  const { t } = useTranslation();
  return (
    <aside className={styles.sidebar}>
      <div className={styles.brand}>
        <span className={styles.dot} />
        <span className={styles.brandText}>any-reverse</span>
      </div>
      <nav className={styles.nav}>
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              isActive ? `${styles.link} ${styles.active}` : styles.link
            }
          >
            {t(item.i18nKey)}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
