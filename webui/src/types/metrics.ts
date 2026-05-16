export type MetricsWindow = '1m' | '1h';

export interface MetricsRow {
  channel_id: string;
  account_id: string;
  rpm: number;
  tpm: number;
  window: MetricsWindow;
}

export interface MetricsSeriesPoint {
  timestamp: number;
  requests: number;
  tokens: number;
}

export interface MetricsSeries {
  window: MetricsWindow;
  granularity: 'second' | 'minute';
  points: MetricsSeriesPoint[];
}
