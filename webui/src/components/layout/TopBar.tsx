import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAuthStore, useThemeStore } from '@/stores';
import styles from './TopBar.module.scss';

function formatClock(date: Date): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function TopBar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const logout = useAuthStore((s) => s.logout);
  const [clock, setClock] = useState<string>(() => formatClock(new Date()));
  const nextTheme = theme === 'light' ? 'dark' : 'light';

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(formatClock(new Date()));
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, []);

  return (
    <header className={styles.topbar}>
      <div className={styles.title}>{t('app.title')}</div>
      <div className={styles.meta}>
        <span className={styles.subtitle}>{t('app.subtitle')}</span>
        <span className={styles.separator}>·</span>
        <button
          type="button"
          className={styles.themeToggle}
          aria-label={t(`app.theme.toggleTo.${nextTheme}`)}
          aria-pressed={theme === 'dark'}
          onClick={toggleTheme}
        >
          <span
            className={[
              styles.themeOption,
              theme === 'light' ? styles.themeOptionActive : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {t('app.theme.light')}
          </span>
          <span
            className={[
              styles.themeOption,
              theme === 'dark' ? styles.themeOptionActive : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {t('app.theme.dark')}
          </span>
        </button>
        <span className={styles.separator}>·</span>
        <span className={styles.connected}>
          <span className={styles.indicator} aria-hidden="true" />
          {t('app.connected')}
        </span>
        <span className={styles.separator}>·</span>
        <span className={styles.clock}>{clock}</span>
        <span className={styles.separator}>·</span>
        <button
          type="button"
          className={styles.logoutButton}
          onClick={() => {
            void logout().finally(() => navigate('/login', { replace: true }));
          }}
        >
          {t('auth.logout')}
        </button>
      </div>
    </header>
  );
}
