import type { Account } from './account';

export type AccountAuthKind = 'credential' | 'external_link';
export type AccountLoginCompletionMode = 'poll' | 'manual_callback';
export type AccountLoginStatus = 'pending' | 'completed' | 'expired';

export interface AccountAuthMethod {
  id: string;
  label: string;
  description?: string;
  kind: AccountAuthKind;
  completion_mode?: AccountLoginCompletionMode;
  requires_credential: boolean;
  callback_placeholder?: string;
  credential_input_mode?: 'import' | 'github_auto' | 'github_protocol';
  credential_placeholder?: string;
  credential_import_hint?: string;
  credential_drop_title?: string;
  credential_drop_hint?: string;
}

export interface AccountLoginStartInput {
  method_id: string;
}

export interface AccountLoginStartResult {
  session_id: string;
  login_url: string;
  redirect_uri?: string;
  expires_at: number;
  poll_after_seconds: number;
  completion_mode?: AccountLoginCompletionMode;
  callback_required?: boolean;
}

export interface AccountLoginCompleteInput {
  callback_url?: string;
}

export interface AccountLoginPollResult {
  status: AccountLoginStatus;
  completed: boolean;
  account?: Account;
  user_name?: string;
  user_email?: string;
  user_id?: string;
}
