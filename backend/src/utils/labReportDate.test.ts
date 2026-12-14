import { describe, expect, it } from 'vitest';
import { extractCollectionDate, normaliseDateToken, toIsoDateOnly } from './labReportDate.js';

// Fixed "now" so two-digit years and the future-date bound are deterministic.
const NOW = new Date(Date.UTC(2026, 11, 13));

describe('extractCollectionDate', () => {
  it.each([
    ['Quest style', 'Patient: [NAME]\nCollected: 01/15/2026 09:12\nReceived: 01/15/2026', '2026-01-15'],
    ['LabCorp style', 'Date Collected: 01/15/2026\nDate Reported: 01/17/2026', '2026-01-15'],
    ['date/time label', 'Date/Time Collected: 3/4/2026 08:00 AM', '2026-03-04'],
    ['collection date, ISO', 'Collection Date: 2026-01-15', '2026-01-15'],
    ['specimen collected, no space after colon', 'Specimen Collected:01-15-2026', '2026-01-15'],
    ['spelled-out month', 'Collected on Jan 15, 2026', '2026-01-15'],
    ['drawn', 'Drawn: 12/01/25', '2025-12-01'],
  ])('reads a labelled collection date (%s)', (_name, text, expected) => {
    expect(extractCollectionDate(text, NOW)).toBe(expected);
  });

  it('prefers the collection date over received and reported dates, wherever they appear', () => {
    const text = 'Reported: 01/20/2026\nReceived: 01/16/2026\nCollected: 01/15/2026';
    expect(extractCollectionDate(text, NOW)).toBe('2026-01-15');
  });

  it('falls back to the received, then the reported date', () => {
    expect(extractCollectionDate('Received: 01/16/2026\nReported: 01/20/2026', NOW)).toBe('2026-01-16');
    expect(extractCollectionDate('Report Date: 01/20/2026', NOW)).toBe('2026-01-20');
  });

  it('never returns a date of birth, or any unlabelled date', () => {
    expect(extractCollectionDate('DOB: 02/03/1961\nDate of Birth: 02/03/1961\nPage 1 of 2 01/15/2026', NOW)).toBeNull();
  });

  it('skips a labelled date that is not a real calendar date', () => {
    expect(extractCollectionDate('Collected: 02/30/2026', NOW)).toBeNull();
    expect(extractCollectionDate('Collected: 02/30/2026\nReported: 03/02/2026', NOW)).toBe('2026-03-02');
  });

  it('returns null when the text has no labelled date', () => {
    expect(extractCollectionDate('Glucose 95 mg/dL 70-99', NOW)).toBeNull();
  });
});

describe('normaliseDateToken', () => {
  it('rejects dates beyond next year and before 1900', () => {
    expect(normaliseDateToken('01/15/2029', NOW)).toBeNull();
    expect(normaliseDateToken('01/15/1899', NOW)).toBeNull();
  });

  it('maps a two-digit year to this century unless that is in the future', () => {
    expect(normaliseDateToken('01/15/26', NOW)).toBe('2026-01-15');
    expect(normaliseDateToken('01/15/61', NOW)).toBe('1961-01-15');
  });

  it('accepts a leap day only in a leap year', () => {
    expect(normaliseDateToken('02/29/2024', NOW)).toBe('2024-02-29');
    expect(normaliseDateToken('02/29/2026', NOW)).toBeNull();
  });
});

describe('toIsoDateOnly', () => {
  it('keeps a real YYYY-MM-DD date and nothing else', () => {
    expect(toIsoDateOnly('2026-01-15')).toBe('2026-01-15');
    expect(toIsoDateOnly('2026-02-30')).toBeUndefined();
    expect(toIsoDateOnly('[DATE_REDACTED]')).toBeUndefined();
    expect(toIsoDateOnly('01/15/2026')).toBeUndefined();
    expect(toIsoDateOnly(undefined)).toBeUndefined();
  });
});
