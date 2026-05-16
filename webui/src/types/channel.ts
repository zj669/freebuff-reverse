import type { AccountAuthMethod } from './accountLogin';

export interface Channel {
  id: string;
  inbound_path: string;
  has_auth_flow: boolean;
  session_ttl_secs: number;
  max_per_account: number;
  max_concurrent_per_session: number;
  active_sessions: number;
  auth_methods?: AccountAuthMethod[];
}
