export interface ApiError extends Error {
  name: 'ApiError';
  status?: number;
  code?: string;
  details?: unknown;
}
