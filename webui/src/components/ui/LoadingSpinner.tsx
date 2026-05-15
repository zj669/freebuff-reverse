import styles from './LoadingSpinner.module.scss';

interface LoadingSpinnerProps {
  size?: 'sm' | 'md';
  className?: string;
}

export function LoadingSpinner({ size = 'md', className = '' }: LoadingSpinnerProps) {
  const classes = [styles.spinner, size === 'sm' ? styles.sm : styles.md, className]
    .filter(Boolean)
    .join(' ');
  return <span className={classes} role="status" aria-label="loading" />;
}
