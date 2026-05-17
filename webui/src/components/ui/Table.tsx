import type { ReactNode } from 'react';
import styles from './Table.module.scss';

export interface TableColumn<T> {
  key: string;
  header: ReactNode;
  render?: (row: T) => ReactNode;
  className?: string;
}

interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: T[];
  getRowKey?: (row: T, index: number) => string;
  onRowClick?: (row: T) => void;
  rowActionLabel?: (row: T) => string;
  empty?: ReactNode;
  className?: string;
}

export function Table<T>({
  columns,
  rows,
  getRowKey,
  onRowClick,
  rowActionLabel,
  empty,
  className = '',
}: TableProps<T>) {
  const wrapClass = [styles.wrap, className].filter(Boolean).join(' ');
  const safeRows = Array.isArray(rows) ? rows : [];

  if (safeRows.length === 0 && empty !== undefined) {
    return <div className={wrapClass}>{empty}</div>;
  }

  return (
    <div className={wrapClass}>
      <table className={styles.table}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} className={col.className}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {safeRows.map((row, index) => {
            const key = getRowKey ? getRowKey(row, index) : String(index);
            const rowClick = onRowClick;
            const clickable = typeof rowClick === 'function';
            return (
              <tr
                key={key}
                className={clickable ? styles.clickableRow : undefined}
                tabIndex={clickable ? 0 : undefined}
                role={clickable ? 'button' : undefined}
                aria-label={clickable && rowActionLabel ? rowActionLabel(row) : undefined}
                onClick={rowClick ? () => rowClick(row) : undefined}
                onKeyDown={
                  rowClick
                    ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          rowClick(row);
                        }
                      }
                    : undefined
                }
              >
                {columns.map((col) => (
                  <td key={col.key} className={col.className}>
                    {col.render
                      ? col.render(row)
                      : ((row as Record<string, unknown>)[col.key] as ReactNode)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
