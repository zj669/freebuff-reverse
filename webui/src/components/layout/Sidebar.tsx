import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styles from './Sidebar.module.scss';

interface NavItem {
  to: string;
  i18nKey: string;
  icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/freebuff', i18nKey: 'nav.freebuff', icon: '01' },
  { to: '/api-keys', i18nKey: 'nav.apiKeys', icon: '02' },
  { to: '/overview', i18nKey: 'nav.overview', icon: '03' },
  { to: '/monitoring', i18nKey: 'nav.monitoring', icon: '04' },
  { to: '/channels', i18nKey: 'nav.channels', icon: '05' },
  { to: '/accounts', i18nKey: 'nav.accounts', icon: '06' },
  { to: '/sessions', i18nKey: 'nav.sessions', icon: '07' },
  { to: '/logs', i18nKey: 'nav.logs', icon: '08' },
];

export function Sidebar() {
  const { t } = useTranslation();
  return (
    <aside className={styles.sidebar}>
      <div className={styles.brand}>
        <span className={styles.dot} />
        <span className={styles.brandText}>FreeBuffReverse</span>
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
            <span className={styles.icon} aria-hidden="true">
              {item.icon}
            </span>
            {t(item.i18nKey)}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
