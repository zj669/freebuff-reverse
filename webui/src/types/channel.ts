import type { AccountAuthMethod } from './accountLogin';

export interface Channel {
  id: string;
  inbound_path: string;
  has_auth_flow: boolean;
  session_ttl_secs: number;
  active_sessions: number;
  account_count: number;
  active_account_count: number;
  request_count: number;
  total_tokens: number;
  auth_methods?: AccountAuthMethod[];
}
