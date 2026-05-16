import type { AccountAuthMethod } from './accountLogin';

export interface Channel {
  id: string;
  inbound_path: string;
  has_auth_flow: boolean;
  session_ttl_secs: number;
  config: ChannelConfig;
  effective_session_policy: ChannelSessionPolicy;
  active_sessions: number;
  account_count: number;
  active_account_count: number;
  request_count: number;
  total_tokens: number;
  auth_methods?: AccountAuthMethod[];
}

export interface ChannelConfig {
  max_concurrent_per_session: number;
  wait_on_full: boolean | null;
}

export interface ChannelSessionPolicy {
  max_concurrent_per_session: number;
  wait_on_full: boolean;
}

export interface ChannelConfigInput {
  max_concurrent_per_session: number;
  wait_on_full: boolean;
}

export interface ChannelConfigResult {
  config: ChannelConfig;
  effective_session_policy: ChannelSessionPolicy;
}
