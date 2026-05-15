export function fmtTime(unixSecs: number | null | undefined): string {
  if (!unixSecs) return '-';
  const d = new Date(unixSecs * 1000);
  return d.toLocaleString('zh-CN', { hour12: false });
}

export function fmtDuration(secs: number | null | undefined): string {
  if (!secs || secs < 0) return '-';
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  return `${(secs / 3600).toFixed(1)}h`;
}

export function fmtShortId(id: string | null | undefined, n: number = 8): string {
  if (!id) return '';
  return id.length > n ? id.slice(0, n) : id;
}

export function fmtLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '-';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}
