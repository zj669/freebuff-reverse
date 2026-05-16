export interface AccountRuntime {
  account_id: string;
  session_count: number;
  cooldown_until_unix: number;
  consecutive_failures: number;
  last_used_at_unix: number;
  on_cooldown: boolean;
}

export type QuotaPeriod = '' | 'day' | 'week' | 'month';
export type ConfiguredQuotaPeriod = Exclude<QuotaPeriod, ''>;

export interface Account {
  id: string;
  channel_id: string;
  name: string;
  priority: number;
  rpm_limit: number;
  quota_total: number;
  quota_period: QuotaPeriod;
  quota_used: number;
  quota_period_start: number;
  is_active: boolean;
  metadata?: Record<string, unknown>;
  proxy_binding?: AccountProxyBinding | null;
  session_config?: AccountSessionConfig;
  created_at: number;
  updated_at: number;
  runtime?: AccountRuntime;
}

export type AccountProxyBindingStatus = 'active' | 'disabled' | 'missing' | string;

export interface AccountProxyBinding {
  proxy_id: string;
  name?: string;
  url_redacted?: string;
  is_active: boolean;
  status: AccountProxyBindingStatus;
}

export interface AccountSessionConfig {
  max_concurrent_per_session?: number | null;
}

export interface AccountInput {
  channel_id: string;
  name?: string;
  credential: string;
  priority?: number;
  rpm_limit?: number;
  quota_total?: number;
  quota_period?: ConfiguredQuotaPeriod | null;
  is_active?: boolean;
  metadata?: Record<string, unknown> | null;
  proxy_id?: string;
  clear_proxy?: boolean;
  session_max_concurrent_per_session?: number;
  clear_session_max_concurrent_per_session?: boolean;
}

export interface BatchAccountPatch {
  priority?: number;
  rpm_limit?: number;
  quota_total?: number;
  quota_period?: ConfiguredQuotaPeriod | null;
  reset_quota_used?: boolean;
  is_active?: boolean;
  session_max_concurrent_per_session?: number;
  clear_session_max_concurrent_per_session?: boolean;
}

export interface BatchAccountInput {
  account_ids: string[];
  patch: BatchAccountPatch;
}

export interface BatchAccountResult {
  affected: number;
}
