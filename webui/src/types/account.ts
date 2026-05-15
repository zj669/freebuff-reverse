export interface AccountRuntime {
  account_id: string;
  session_count: number;
  cooldown_until_unix: number;
  consecutive_failures: number;
  last_used_at_unix: number;
  on_cooldown: boolean;
}

export interface Account {
  id: string;
  channel_id: string;
  name: string;
  priority: number;
  rpm_limit: number;
  is_active: boolean;
  metadata?: Record<string, unknown>;
  created_at: number;
  updated_at: number;
  runtime?: AccountRuntime;
}

export interface AccountInput {
  channel_id: string;
  name: string;
  credential: string;
  priority?: number;
  rpm_limit?: number;
  is_active?: boolean;
  metadata?: Record<string, unknown> | null;
}
