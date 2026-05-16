export type ResponseClass =
  | 'ok'
  | 'rate_limited'
  | 'auth_expired'
  | 'retryable'
  | 'fatal'
  | 'unknown';

export interface LogEntry {
  id: string;
  channel_id: string;
  account_id?: string;
  session_id?: string;
  method: string;
  path: string;
  status: number;
  response_class: ResponseClass;
  latency_ms: number;
  tokens_in?: number;
  tokens_out?: number;
  error?: string;
  created_at: number;
}

export interface LogQuery {
  channel?: string;
  account?: string;
  limit?: number;
}
