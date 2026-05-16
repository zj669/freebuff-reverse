export interface AuthStatus {
  authenticated: boolean;
  expires_at?: number;
}

export interface LoginInput {
  password: string;
}
