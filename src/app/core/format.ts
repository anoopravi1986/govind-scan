/** "2026-11-30" -> "Mon, 30 Nov 2026" (calendar date, no timezone shift). */
export function fmtDate(date: string): string {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** ISO instant -> "30 Nov 2026, 2:05 pm" in the given timezone. */
export function fmtDateTime(iso: string, tz?: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
    timeZone: tz,
  }).format(new Date(iso));
}

export function fmtTime(iso: string, tz?: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: tz })
    .format(new Date(iso));
}

export function fmtDuration(ms: number): string {
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}h ${m}m ${sec}s` : m ? `${m}m ${sec}s` : `${sec}s`;
}

export function errorMessage(e: any): string {
  return e?.error?.error || e?.message || 'Something went wrong';
}
