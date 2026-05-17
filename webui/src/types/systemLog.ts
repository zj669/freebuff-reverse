export type SystemLogLevel = 'info' | 'warn' | 'error';

export interface SystemLogEntry {
  id: string;
  level: SystemLogLevel;
  component: string;
  event: string;
  message: string;
  job_id?: string;
  metadata?: Record<string, unknown>;
  created_at: number;
}

export interface SystemLogQuery {
  component?: string;
  level?: string;
  job_id?: string;
  limit?: number;
}
