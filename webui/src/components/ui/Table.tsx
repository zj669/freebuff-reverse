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
  empty?: ReactNode;
  className?: string;
}

export function Table<T>({
  columns,
  rows,
  getRowKey,
  empty,
  className = '',
}: TableProps<T>) {
  const wrapClass = [styles.wrap, className].filter(Boolean).join(' ');

  if (rows.length === 0 && empty !== undefined) {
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
          {rows.map((row, index) => {
            const key = getRowKey ? getRowKey(row, index) : String(index);
            return (
              <tr key={key}>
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
