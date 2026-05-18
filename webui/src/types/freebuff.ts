import type { Account, AccountRuntime } from './account';

export type FreeBuffQuotaGroup = 'unlimited' | 'premium_shared' | string;

export interface FreeBuffModelInfo {
  id: string;
  aliases: string[];
  agent_id?: string;
  quota_group: FreeBuffQuotaGroup;
  enabled: boolean;
}

export interface FreeBuffAccountState {
  account_id: string;
  upstream_user_id?: string;
  email?: string;
  access_tier?: string;
  last_sync_at: number;
}

export interface FreeBuffQuotaSnapshot {
  account_id: string;
  quota_group: FreeBuffQuotaGroup;
  model: string;
  limit_count: number;
  recent_count: number;
  period: string;
  reset_timezone: string;
  reset_at: number;
  window_hours: number;
  updated_at: number;
}

export interface FreeBuffUpstreamSession {
  instance_id: string;
  account_id: string;
  local_session_id?: string;
  model: string;
  quota_group: FreeBuffQuotaGroup;
  status: string;
  admitted_at: number;
  expires_at: number;
  remaining_ms: number;
  ended_at: number;
  updated_at: number;
}

export interface FreeBuffAccount extends Account {
  runtime?: AccountRuntime;
  upstream_state?: FreeBuffAccountState;
  quota_snapshots: FreeBuffQuotaSnapshot[];
  upstream_sessions: FreeBuffUpstreamSession[];
}

export interface FreeBuffSchedulerConfig {
  premium_core_ratio: number;
  premium_max_ratio: number;
  unlimited_reserve_ratio: number;
  unlimited_min_reserve_accounts: number;
  premium_burst_queue_threshold: number;
  premium_queue_timeout_ms: number;
}

export interface FreeBuffSchedulerLimits {
  total_active_accounts: number;
  core_premium_accounts: number;
  max_premium_accounts: number;
  unlimited_reserve_accounts: number;
  premium_active_accounts: number;
  warnings: string[];
}

export interface FreeBuffSchedulerQueue {
  premium_depth: number;
  depth_by_model?: Record<string, number>;
  timeout_ms: number;
}

export interface FreeBuffSchedulerAccount {
  account_id: string;
  name?: string;
  pool: string;
  state: string;
  eligible: boolean;
  blocked_reason?: string;
  session_count: number;
  last_decision_reason?: string;
  premium_window_touched: boolean;
  ever_premium_touched: boolean;
  premium_depleted: boolean;
  premium_remaining?: number | null;
  premium_reset_at_unix?: number;
  borrowed_unlimited: boolean;
  score?: number | null;
  score_band?: string;
  score_status?: string;
  score_reasons: string[];
  rpm_1h?: number;
  tpm_1h?: number;
}

export interface FreeBuffSchedulerSession {
  id: string;
  account_id: string;
  account_display_name?: string;
  selection_key: string;
  model?: string;
  quota_group?: FreeBuffQuotaGroup;
  pool?: string;
  account_state?: string;
  selection_score?: number | null;
  selection_reason?: string;
  state: string;
  in_flight: number;
  max_concurrency: number;
  remaining_life_ms: number;
  borrowed_unlimited?: boolean;
  reclaimable?: boolean;
}

export interface FreeBuffSchedulerSnapshot {
  status?: 'ok';
  config: FreeBuffSchedulerConfig;
  limits: FreeBuffSchedulerLimits;
  queue: FreeBuffSchedulerQueue;
  warnings: string[];
  accounts: FreeBuffSchedulerAccount[];
  sessions: FreeBuffSchedulerSession[];
}

export interface FreeBuffSchedulerUnavailable {
  status: 'unavailable';
  reason?: string;
}

export type FreeBuffSchedulerResponse = FreeBuffSchedulerSnapshot | FreeBuffSchedulerUnavailable;

export type FreeBuffSchedulerStatus = FreeBuffSchedulerResponse | null;

export interface FreeBuffRefreshError {
  account_id: string;
  error: string;
}

export interface FreeBuffBatchRefreshResult {
  refreshed: number;
  failed: number;
  errors: FreeBuffRefreshError[];
  accounts: FreeBuffAccount[];
}

export interface FreeBuffGitHubAutoLoginInput {
  credentials: string;
  method_id?: 'github_auto' | 'github_protocol';
  proxy_id?: string;
}

export interface FreeBuffGitHubAutoLoginImported {
  username: string;
  account_id: string;
  status: string;
  refreshed: boolean;
  elapsed_ms: number;
}

export interface FreeBuffGitHubAutoLoginFailure {
  username: string;
  status: string;
  error: string;
}

export interface FreeBuffGitHubAutoLoginResult {
  status: string;
  job_id?: string;
  completed: boolean;
  started_at?: number;
  completed_at?: number;
  error?: string;
  imported: FreeBuffGitHubAutoLoginImported[];
  failures: FreeBuffGitHubAutoLoginFailure[];
  accounts: FreeBuffAccount[];
}

export interface FreeBuffProxy {
  id: string;
  name: string;
  url_redacted: string;
  scheme: string;
  host: string;
  port: number;
  username?: string;
  is_active: boolean;
  notes?: string;
  health_status: 'unknown' | 'healthy' | 'unhealthy' | string;
  latency_ms?: number;
  last_checked_at?: number;
  last_error?: string;
  failure_count: number;
  exit_ip?: string;
  country?: string;
  region?: string;
  city?: string;
  created_at: number;
  updated_at: number;
}

export interface FreeBuffProxyInput {
  name?: string;
  proxy_url?: string;
  is_active?: boolean;
  notes?: string;
}

export interface FreeBuffProxyImportFailure {
  line: number;
  input: string;
  error: string;
}

export interface FreeBuffProxyImportSkipped {
  line: number;
  input: string;
  reason: string;
  proxy: FreeBuffProxy;
}

export interface FreeBuffProxyImportResult {
  created: number;
  skipped: number;
  proxies: FreeBuffProxy[];
  skipped_proxies: FreeBuffProxyImportSkipped[];
  failures: FreeBuffProxyImportFailure[];
}
