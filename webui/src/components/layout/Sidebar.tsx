import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styles from './Sidebar.module.scss';

interface NavItem {
  to: string;
  i18nKey: string;
  icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', i18nKey: 'nav.dashboard', icon: '01' },
  { to: '/account-pools', i18nKey: 'nav.accountPools', icon: '02' },
  { to: '/sessions', i18nKey: 'nav.sessions', icon: '03' },
  { to: '/traffic', i18nKey: 'nav.traffic', icon: '04' },
  { to: '/settings', i18nKey: 'nav.settings', icon: '05' },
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
