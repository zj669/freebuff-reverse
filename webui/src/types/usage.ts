import type { AccountRuntime } from './account';
import type { ResponseClass } from './log';

export type UsageRange = 'today' | '7d' | '14d' | '30d' | 'all';

export interface UsageQuery {
  range?: UsageRange;
  channel?: string;
  account?: string;
  search?: string;
  limit?: number;
}

export interface UsageSummary {
  range: UsageRange | 'custom';
  start_at: number;
  end_at: number;
  total_requests: number;
  success_count: number;
  failure_count: number;
  tokens_in: number;
  tokens_out: number;
  total_tokens: number;
  avg_latency_ms: number;
}

export interface UsageAccount {
  account_id: string;
  account_name: string;
  channel_id: string;
  is_active: boolean;
  quota_total: number;
  quota_used: number;
  quota_period: string;
  quota_period_start: number;
  runtime?: AccountRuntime;
  total_requests: number;
  success_count: number;
  failure_count: number;
  success_rate: number;
  tokens_in: number;
  tokens_out: number;
  total_tokens: number;
  avg_latency_ms: number;
  last_request_at: number;
  top_model: string;
  consecutive_failures: number;
  on_cooldown: boolean;
}

export interface UsageEvent {
  id: string;
  channel_id: string;
  account_id?: string;
  account_name?: string;
  session_id?: string;
  method: string;
  path: string;
  stream: boolean;
  selection_key?: string;
  model?: string;
  status: number;
  response_class: ResponseClass;
  latency_ms: number;
  first_response_ms: number;
  tokens_in?: number;
  tokens_out?: number;
  tokens_total: number;
  error?: string;
  created_at: number;
}
