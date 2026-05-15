import type { PropsWithChildren } from 'react';

type BadgeVariant = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

interface BadgeProps {
  variant?: BadgeVariant;
  className?: string;
}

export function Badge({
  variant = 'muted',
  className = '',
  children,
}: PropsWithChildren<BadgeProps>) {
  const classes = ['badge', variant, className].filter(Boolean).join(' ');
  return <span className={classes}>{children}</span>;
}
