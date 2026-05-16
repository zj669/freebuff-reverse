import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styles from './Sidebar.module.scss';

interface NavItem {
  to: string;
  i18nKey: string;
  icon: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/overview', i18nKey: 'nav.overview', icon: '01' },
  { to: '/monitoring', i18nKey: 'nav.monitoring', icon: '02' },
  { to: '/channels', i18nKey: 'nav.channels', icon: '03' },
  { to: '/accounts', i18nKey: 'nav.accounts', icon: '04' },
  { to: '/sessions', i18nKey: 'nav.sessions', icon: '05' },
  { to: '/logs', i18nKey: 'nav.logs', icon: '06' },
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
