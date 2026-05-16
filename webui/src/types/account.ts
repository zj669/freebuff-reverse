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
  created_at: number;
  updated_at: number;
  runtime?: AccountRuntime;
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
}

export interface BatchAccountPatch {
  priority?: number;
  rpm_limit?: number;
  quota_total?: number;
  quota_period?: ConfiguredQuotaPeriod | null;
  reset_quota_used?: boolean;
  is_active?: boolean;
}

export interface BatchAccountInput {
  account_ids: string[];
  patch: BatchAccountPatch;
}

export interface BatchAccountResult {
  affected: number;
}
