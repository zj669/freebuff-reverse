export interface AuthKey {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  last_used_at: number;
  created_at: number;
  updated_at: number;
}

export interface AuthKeyCreateInput {
  name: string;
}

export interface AuthKeyCreateResult extends AuthKey {
  key: string;
}
