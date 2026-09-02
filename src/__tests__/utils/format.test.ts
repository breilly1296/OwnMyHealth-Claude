/**
 * Date formatting + calendar-day arithmetic (OF-29).
 *
 * The whole suite runs under a forced non-UTC timezone (vitest.config.ts
 * `test.env.TZ`, default America/Los_Angeles; CI adds a Pacific/Auckland leg).
 * These tests are the guard for the "date-only value vs. local Date" class
 * that shipped three separate fixes (b376949, ea57001, 45a0cbc) with nothing
 * able to fail: under UTC every one of them is invisible. The canary below
 * fails if the forced zone ever stops taking effect, so a green suite always
 * means "green in a zone where the bug can show".
 */

import { describe, it, expect } from 'vitest';
import {
  formatDate,
  formatDateOnly,
  daysUntilDateOnly,
  todayDateOnly,
  dateOnlyPlusDays,
  parseDateOnlyLocal,
} from '../../utils/format';

const tz = process.env.TZ;
// Offset in minutes for a summer instant; > 0 means the zone is BEHIND UTC.
const offsetMin = new Date('2026-07-01T12:00:00Z').getTimezoneOffset();

describe('timezone canary (OF-29)', () => {
  it('runs under the timezone vitest.config.ts forced', () => {
    expect(tz).toBeTruthy();
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz);
  });

  it('is not UTC — the one zone where the date-only class cannot fail', () => {
    expect(offsetMin).not.toBe(0);
  });
});

describe('formatDateOnly', () => {
  it('renders the calendar day the string names, regardless of viewer zone', () => {
    // Behind UTC, a naive toLocaleDateString() on this value shows Dec 31.
    expect(formatDateOnly('2026-01-01')).toBe('Jan 1, 2026');
  });

  it('accepts a Date that was parsed from a date-only string', () => {
    expect(formatDateOnly(new Date('2026-01-01'))).toBe('Jan 1, 2026');
  });

  it('honours custom Intl options while keeping the UTC pin', () => {
    expect(formatDateOnly('2026-01-01', { month: 'long', day: 'numeric' })).toBe('January 1');
  });

  it('returns an unparseable string unchanged rather than "Invalid Date"', () => {
    expect(formatDateOnly('not-a-date')).toBe('not-a-date');
  });
});

describe('formatDate (full timestamps stay LOCAL)', () => {
  it("renders an instant in the viewer's local calendar day", () => {
    // 03:00 UTC on Jan 1 is still Dec 31 anywhere behind UTC, and Jan 1 ahead of it.
    expect(formatDate('2026-01-01T03:00:00Z')).toBe(offsetMin > 0 ? 'Dec 31, 2025' : 'Jan 1, 2026');
  });
});

describe('daysUntilDateOnly', () => {
  // Local wall-clock instants — what a viewer's `new Date()` actually is.
  const aug1Afternoon = new Date(2026, 7, 1, 14, 0, 0);
  const aug1Evening = new Date(2026, 7, 1, 20, 0, 0);
  const aug1LateNight = new Date(2026, 7, 1, 23, 30, 0);
  const aug2Morning = new Date(2026, 7, 2, 8, 0, 0);
  const aug2Afternoon = new Date(2026, 7, 2, 14, 0, 0);

  it('a goal due tomorrow is 1 day away all day — including late at night', () => {
    expect(daysUntilDateOnly('2026-08-02', aug1Afternoon)).toBe(1);
    expect(daysUntilDateOnly('2026-08-02', aug1Evening)).toBe(1);
    // 23:30 local is already the next day in UTC for anyone behind it; "today"
    // is deliberately the viewer's LOCAL calendar day, so this stays 1.
    expect(daysUntilDateOnly('2026-08-02', aug1LateNight)).toBe(1);
  });

  it('a goal due today is 0 from morning to evening', () => {
    expect(daysUntilDateOnly('2026-08-02', aug2Morning)).toBe(0);
    expect(daysUntilDateOnly('2026-08-02', aug2Afternoon)).toBe(0);
  });

  it('a goal due yesterday is -1', () => {
    expect(daysUntilDateOnly('2026-07-31', aug1Afternoon)).toBe(-1);
  });

  it('is unaffected by the target carrying a UTC-midnight time part', () => {
    expect(daysUntilDateOnly('2026-08-02T00:00:00.000Z', aug1Afternoon)).toBe(1);
    expect(daysUntilDateOnly(new Date('2026-08-02'), aug1Afternoon)).toBe(1);
  });

  it('counts whole calendar days across a month boundary', () => {
    expect(daysUntilDateOnly('2026-09-01', aug1Afternoon)).toBe(31);
  });

  it('returns null for an unparseable value instead of NaN', () => {
    expect(daysUntilDateOnly('not-a-date', aug1Afternoon)).toBeNull();
  });

  it('documents the replaced formula failing in this zone (why the helper exists)', () => {
    // The old implementation: UTC-midnight target minus local now, ceil'd.
    const oldDays = (target: string, now: Date) =>
      Math.ceil((new Date(target).getTime() - now.getTime()) / 86_400_000);
    if (offsetMin > 0) {
      // Behind UTC: a goal due tomorrow read as "Due today" from the evening on.
      expect(Math.abs(oldDays('2026-08-02', aug1Evening))).toBe(0);
    } else {
      // Ahead of UTC: the mirror image — the due day read as "1 day remaining"
      // all morning.
      expect(oldDays('2026-08-02', aug2Morning)).toBe(1);
    }
    expect(daysUntilDateOnly('2026-08-02', aug1Evening)).toBe(1);
    expect(daysUntilDateOnly('2026-08-02', aug2Morning)).toBe(0);
  });
});

describe('todayDateOnly / dateOnlyPlusDays (OF-39 — form date defaults)', () => {
  // Local wall-clock instants near the day boundary, where the UTC calendar
  // day differs from the local one for every non-UTC viewer.
  const aug1LateEvening = new Date(2026, 7, 1, 23, 30, 0);
  const aug1EarlyMorning = new Date(2026, 7, 1, 0, 30, 0);

  it('is the LOCAL calendar day, not the UTC one', () => {
    expect(todayDateOnly(aug1LateEvening)).toBe('2026-08-01');
    expect(todayDateOnly(aug1EarlyMorning)).toBe('2026-08-01');
  });

  it('documents the replaced idiom failing in this zone (why the helper exists)', () => {
    // `new Date().toISOString().split('T')[0]` — the UTC calendar day.
    const utcIdiom = (d: Date) => d.toISOString().split('T')[0];
    if (offsetMin > 0) {
      // Behind UTC: late evening is already "tomorrow" in UTC.
      expect(utcIdiom(aug1LateEvening)).toBe('2026-08-02');
    } else {
      // Ahead of UTC: early morning is still "yesterday" in UTC.
      expect(utcIdiom(aug1EarlyMorning)).toBe('2026-07-31');
    }
  });

  it('zero-pads month and day', () => {
    expect(todayDateOnly(new Date(2026, 0, 5, 12))).toBe('2026-01-05');
  });

  it('shifts by whole local calendar days across month and year ends', () => {
    expect(dateOnlyPlusDays(1, aug1LateEvening)).toBe('2026-08-02');
    expect(dateOnlyPlusDays(31, aug1LateEvening)).toBe('2026-09-01');
    expect(dateOnlyPlusDays(180, aug1LateEvening)).toBe('2027-01-28');
    expect(dateOnlyPlusDays(-1, aug1EarlyMorning)).toBe('2026-07-31');
  });

  it('round-trips with daysUntilDateOnly', () => {
    expect(daysUntilDateOnly(dateOnlyPlusDays(7, aug1LateEvening), aug1LateEvening)).toBe(7);
  });
});

describe('parseDateOnlyLocal', () => {
  it('parses a date-only string as LOCAL midnight of that calendar day', () => {
    const d = parseDateOnlyLocal('2026-08-01');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 7, 1, 0]);
  });

  it('leaves a full timestamp alone', () => {
    expect(parseDateOnlyLocal('2026-08-01T15:00:00Z').getTime()).toBe(Date.UTC(2026, 7, 1, 15));
  });
});
