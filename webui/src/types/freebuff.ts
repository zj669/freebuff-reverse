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
  imported: FreeBuffGitHubAutoLoginImported[];
  failures: FreeBuffGitHubAutoLoginFailure[];
  accounts: FreeBuffAccount[];
}
