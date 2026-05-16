import { apiClient } from './client';
import type { UsageAccount, UsageEvent, UsageQuery, UsageSummary } from '@/types';

function usageQueryString(q: UsageQuery = {}): string {
  const params = new URLSearchParams();
  if (q.range) params.set('range', q.range);
  if (q.channel) params.set('channel', q.channel);
  if (q.account) params.set('account', q.account);
  if (q.search) params.set('search', q.search);
  if (q.limit) params.set('limit', String(q.limit));
  return params.toString();
}

function usageUrl(path: string, q: UsageQuery = {}): string {
  const qs = usageQueryString(q);
  return qs ? `${path}?${qs}` : path;
}

export const usageApi = {
  summary: (q: UsageQuery = {}) =>
    apiClient.get<UsageSummary>(usageUrl('/api/admin/usage/summary', q)),
  accounts: (q: UsageQuery = {}) =>
    apiClient.get<UsageAccount[]>(usageUrl('/api/admin/usage/accounts', q)),
  events: (q: UsageQuery = {}) =>
    apiClient.get<UsageEvent[]>(usageUrl('/api/admin/usage/events', q)),
};
