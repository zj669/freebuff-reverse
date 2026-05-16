export type SessionHealth = 'healthy' | 'refreshing' | 'expired';

export interface Session {
  id: string;
  channel_id: string;
  account_id: string;
  selection_key: string;
  created_at_unix: number;
  expires_at_unix: number;
  last_used_at_unix: number;
  in_flight: number;
  max_concurrency: number;
  health: SessionHealth;
  details?: Record<string, unknown>;
}
