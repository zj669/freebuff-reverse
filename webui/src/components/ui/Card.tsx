import type { PropsWithChildren, ReactNode } from 'react';
import styles from './Card.module.scss';

interface CardProps {
  title?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function Card({
  title,
  actions,
  className,
  children,
}: PropsWithChildren<CardProps>) {
  const rootClass = className ? `card ${className}` : 'card';
  return (
    <div className={rootClass}>
      {(title || actions) && (
        <div className="card-header">
          <div className="title">{title}</div>
          {actions}
        </div>
      )}
      <div className={styles.body}>{children}</div>
    </div>
  );
}
