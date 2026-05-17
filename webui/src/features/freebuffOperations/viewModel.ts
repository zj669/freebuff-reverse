import type {
  Account,
  FreeBuffAccount,
  FreeBuffQuotaSnapshot,
  FreeBuffSchedulerAccount,
  FreeBuffSchedulerResponse,
  FreeBuffSchedulerSession,
  FreeBuffSchedulerSnapshot,
  FreeBuffUpstreamSession,
  MetricsRow,
  Session,
  UsageAccount,
} from '@/types';

export const FREEBUFF_CHANNEL_ID = 'freebuff';

export type StatusTone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export function schedulerSnapshot(
  value: FreeBuffSchedulerResponse | null
): FreeBuffSchedulerSnapshot | null {
  if (
    value &&
    typeof value === 'object' &&
    'config' in value &&
    'limits' in value &&
    'queue' in value
  ) {
    const snapshot = value as FreeBuffSchedulerSnapshot;
    return {
      ...snapshot,
      warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings : [],
      accounts: Array.isArray(snapshot.accounts) ? snapshot.accounts : [],
      sessions: Array.isArray(snapshot.sessions) ? snapshot.sessions : [],
      limits: {
        ...snapshot.limits,
        warnings: Array.isArray(snapshot.limits?.warnings) ? snapshot.limits.warnings : [],
      },
    };
  }
  return null;
}

export function schedulerUnavailableReason(value: FreeBuffSchedulerResponse | null): string {
  if (!value) return 'unavailable';
  if ('status' in value && value.status === 'unavailable') {
    return value.reason || 'unavailable';
  }
  return '';
}

export function fmtNumber(value: number | null | undefined): string {
  return Math.max(0, Number(value ?? 0)).toLocaleString('zh-CN');
}

export function fmtCompact(value: number | null | undefined): string {
  const n = Math.max(0, Number(value ?? 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function fmtPercent(value: number | null | undefined): string {
  return `${Math.max(0, Number(value ?? 0) * 100).toFixed(0)}%`;
}

export function fmtLatencyCompact(ms: number | null | undefined): string {
  const value = Number(ms ?? 0);
  if (value <= 0) return '-';
  if (value < 1000) return `${value.toFixed(0)}ms`;
  return `${(value / 1000).toFixed(2)}s`;
}

export function fmtRemainingMs(ms: number | null | undefined): string {
  const value = Math.max(0, Number(ms ?? 0));
  if (value <= 0) return '-';
  if (value < 60_000) return `${Math.ceil(value / 1000)}s`;
  if (value < 3_600_000) return `${Math.ceil(value / 60_000)}m`;
  return `${(value / 3_600_000).toFixed(1)}h`;
}

export function activeUpstreamSession(
  account: FreeBuffAccount,
  nowUnix: number
): FreeBuffUpstreamSession | undefined {
  return account.upstream_sessions
    .filter((session) => {
      if (session.status !== 'active' || session.ended_at > 0) return false;
      return !session.expires_at || !nowUnix || session.expires_at > nowUnix;
    })
    .sort((a, b) => b.updated_at - a.updated_at)[0];
}

export function premiumQuota(account: FreeBuffAccount): FreeBuffQuotaSnapshot | undefined {
  return account.quota_snapshots
    .filter((quota) => quota.quota_group === 'premium_shared')
    .sort((a, b) => b.updated_at - a.updated_at)[0];
}

export function quotaRemaining(quota: FreeBuffQuotaSnapshot | undefined): number {
  if (!quota || quota.limit_count <= 0) return 0;
  return Math.max(0, quota.limit_count - quota.recent_count);
}

export function schedulerAccountMap(
  snapshot: FreeBuffSchedulerSnapshot | null
): Map<string, FreeBuffSchedulerAccount> {
  return new Map((snapshot?.accounts ?? []).map((account) => [account.account_id, account]));
}

export function schedulerSessionMap(
  snapshot: FreeBuffSchedulerSnapshot | null
): Map<string, FreeBuffSchedulerSession> {
  return new Map((snapshot?.sessions ?? []).map((session) => [session.id, session]));
}

export function metricMap(rows: MetricsRow[]): Map<string, MetricsRow> {
  return new Map(rows.map((row) => [row.account_id, row]));
}

export function usageAccountMap(rows: UsageAccount[]): Map<string, UsageAccount> {
  return new Map(rows.map((row) => [row.account_id, row]));
}

export function accountDisplayName(account: Pick<Account, 'id' | 'name'>): string {
  return account.name || account.id;
}

export function poolTone(pool: string | undefined): StatusTone {
  if (pool === 'premium_capable') return 'warn';
  if (pool === 'low_tier') return 'ok';
  if (pool === 'blocked' || pool === 'inactive') return 'bad';
  return 'muted';
}

export function stateTone(state: string | undefined): StatusTone {
  if (!state || state === 'unknown') return 'muted';
  if (state.includes('depleted') || state.includes('failed') || state.includes('blocked')) {
    return 'bad';
  }
  if (state.includes('fresh') || state.includes('ready') || state.includes('hot')) return 'ok';
  if (state.includes('borrowed') || state.includes('cooldown') || state.includes('stale')) {
    return 'warn';
  }
  return 'info';
}

export function accountHealthTone(
  account: Account,
  scheduler?: FreeBuffSchedulerAccount
): StatusTone {
  if (!account.is_active) return 'muted';
  if (scheduler?.blocked_reason || account.runtime?.on_cooldown) return 'warn';
  if ((account.runtime?.consecutive_failures ?? 0) >= 3) return 'bad';
  return 'ok';
}

export function accountScoreLabel(account?: FreeBuffSchedulerAccount): string {
  if (typeof account?.score === 'number') return account.score.toFixed(1);
  if (account?.score_band) return account.score_band;
  if (account?.score_status) return account.score_status;
  return 'unknown';
}

export function sessionModel(session: Session, scheduler?: FreeBuffSchedulerSession): string {
  if (scheduler?.model) return scheduler.model;
  const value = session.details?.freebuff_model;
  return typeof value === 'string' && value ? value : '-';
}

export function sessionUpstreamInstance(session: Session, accounts: FreeBuffAccount[]): string {
  const byLocalID = accounts
    .flatMap((account) => account.upstream_sessions)
    .find((item) => item.local_session_id === session.id);
  if (byLocalID?.instance_id) return byLocalID.instance_id;
  const detail = session.details?.freebuff_instance_id;
  return typeof detail === 'string' && detail ? detail : '';
}

export function schedulerTotals(snapshot: FreeBuffSchedulerSnapshot | null) {
  const empty = {
    premiumHot: 0,
    premiumReady: 0,
    premiumFresh: 0,
    premiumDepleted: 0,
    lowTier: 0,
    borrowedUnlimited: 0,
    blocked: 0,
  };
  if (!snapshot) return empty;
  return snapshot.accounts.reduce((acc, account) => {
    if (account.pool === 'premium_capable') {
      if (account.state.includes('hot')) acc.premiumHot += 1;
      else if (account.state.includes('ready')) acc.premiumReady += 1;
      else if (account.state.includes('fresh')) acc.premiumFresh += 1;
    }
    if (account.state.includes('depleted')) acc.premiumDepleted += 1;
    if (account.pool === 'low_tier') acc.lowTier += 1;
    if (account.borrowed_unlimited || account.state.includes('borrowed')) {
      acc.borrowedUnlimited += 1;
    }
    if (account.pool === 'blocked' || account.blocked_reason) acc.blocked += 1;
    return acc;
  }, empty);
}
