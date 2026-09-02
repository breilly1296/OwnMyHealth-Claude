/**
 * Shared formatting utilities
 */

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatPercent(value: number, decimals = 0): string {
  return `${(value * 100).toFixed(decimals)}%`;
}

export function formatDate(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Format a DATE-ONLY value (a `YYYY-MM-DD` string, e.g. biomarker
 * measurementDate, insurance effectiveDate, expense serviceDate) for display.
 *
 * `new Date('2026-01-01')` parses as UTC midnight, so a plain
 * `toLocaleDateString()` renders it in the LOCAL timezone and shows the
 * previous day for any negative-UTC offset. Pinning `timeZone: 'UTC'` displays
 * the intended calendar day regardless of locale.
 *
 * Use this ONLY for date-only values — NOT for full timestamps (createdAt,
 * etc.), which should render in the viewer's local time via `formatDate`.
 */
export function formatDateOnly(
  value: string | Date,
  options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' },
): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return typeof value === 'string' ? value : '';
  return d.toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
}

/**
 * Whole calendar days from "today" to a DATE-ONLY value (`YYYY-MM-DD`, e.g.
 * HealthGoal.targetDate, which is `@db.Date`). Positive = future, 0 = today,
 * negative = past. `null` when the value does not parse.
 *
 * Both sides are reduced to a calendar day BEFORE subtracting, so the answer
 * is the same at 09:00 and at 23:59 and never moves when the clock crosses UTC
 * midnight. The pattern this replaces — `new Date('2026-08-02')` (UTC
 * midnight) minus a local `new Date()`, then `Math.ceil` — read "Due today" on
 * the evening of Aug 1 and "Overdue by 1 day" on the evening of Aug 2 for
 * every viewer behind UTC, and the mirror image for every viewer ahead of it
 * (OF-29).
 *
 * Deliberate choice — "today" is the VIEWER'S LOCAL calendar day, not UTC.
 * A goal due "2026-08-02" is due on the user's own Aug 2, the day they typed,
 * wherever that falls in UTC. The target side reads the string's own calendar
 * fields back out as UTC (it was parsed as UTC midnight), so it is never
 * shifted by the viewer's offset. Do not "simplify" either side to a plain
 * timestamp subtraction; that is the bug.
 */
export function daysUntilDateOnly(value: string | Date, now: Date = new Date()): number | null {
  const target = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(target.getTime())) return null;
  const targetDay = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((targetDay - today) / 86_400_000);
}

export function truncate(str: string, maxLength: number): string {
  if (str.length <= maxLength) return str;
  return str.slice(0, maxLength - 3) + '...';
}
