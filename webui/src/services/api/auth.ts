import { apiClient } from './client';
import type { AuthStatus, LoginInput } from '@/types';

export const authApi = {
  login: (input: LoginInput) => apiClient.post<AuthStatus>('/api/admin/login', input),
  logout: () => apiClient.post<void>('/api/admin/logout'),
  me: () => apiClient.get<AuthStatus>('/api/admin/me'),
};
