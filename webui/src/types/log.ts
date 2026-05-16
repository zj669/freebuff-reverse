export type ResponseClass =
  | 'ok'
  | 'rate_limited'
  | 'auth_expired'
  | 'retryable'
  | 'fatal'
  | 'not_found'
  | 'lease_failed'
  | 'prepare_failed'
  | 'transport_error'
  | 'stream_unsupported'
  | 'stream_transport_unsupported'
  | 'prepare_stream_failed'
  | 'stream_transport_error'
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
  first_response_ms: number;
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
