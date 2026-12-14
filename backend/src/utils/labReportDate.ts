/**
 * Lab report collection date, read locally from the report's own text.
 *
 * Call this on the RAW extracted text, before PHI redaction. Redaction
 * replaces every MM/DD/YYYY date with [DATE_REDACTED] (minimum necessary), so
 * the model never sees the collection date; without a local read, AI-extracted
 * uploads were dated the day they were uploaded.
 *
 * Only LABELLED dates are trusted — collected / specimen / drawn, then
 * received, then reported. An unlabelled date is never guessed at: on most
 * reports the first bare date in the text is the patient's date of birth.
 *
 * Dates are built from their parts (US month-first order, as Quest and LabCorp
 * print them), never through `new Date(string)`, so no timezone can move the
 * day.
 *
 * @module utils/labReportDate
 */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const DATE_TOKEN =
  String.raw`(\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})(?!\d)` +
  String.raw`|\d{4}-\d{1,2}-\d{1,2}(?!\d)` +
  String.raw`|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})`;

/** Label tiers, most specific first: when the specimen was taken, then received, then reported. */
const LABEL_TIERS = [
  String.raw`date\s*(?:\/\s*time\s*)?(?:collected|drawn)|date\s+of\s+(?:collection|service)` +
    String.raw`|(?:specimen\s+)?collect(?:ed|ion)(?:\s+date)?(?:\s*\/\s*time|\s+time)?(?:\s+on)?` +
    String.raw`|drawn(?:\s+(?:date|on))?|draw\s+date|specimen\s+date|service\s+date`,
  String.raw`date\s+received|received(?:\s+(?:date|on))?`,
  String.raw`date\s+reported|reported(?:\s+(?:date|on))?|report\s+date|result\s+date`,
];

const TIER_PATTERNS = LABEL_TIERS.map(
  (label) => new RegExp(String.raw`\b(?:${label})\b[\s:#.-]*${DATE_TOKEN}`, 'i')
);

const pad = (n: number) => String(n).padStart(2, '0');

function isRealDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= daysInMonth;
}

/** Normalise one matched date token to YYYY-MM-DD, or null if it is not a plausible real date. */
export function normaliseDateToken(token: string, now: Date = new Date()): string | null {
  const t = token.trim();
  let y: number, m: number, d: number;

  let match = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/))) {
    [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (match[3].length === 2) {
      // Two-digit year: this century unless that would be in the future.
      const century = Math.floor(now.getUTCFullYear() / 100) * 100;
      y = century + y > now.getUTCFullYear() + 1 ? century - 100 + y : century + y;
    }
  } else if ((match = t.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i))) {
    const month = MONTHS[match[1].toLowerCase()];
    if (!month) return null;
    [y, m, d] = [Number(match[3]), month, Number(match[2])];
  } else {
    return null;
  }

  if (y < 1900 || y > now.getUTCFullYear() + 1 || !isRealDate(y, m, d)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * The report's collection date as YYYY-MM-DD, from a labelled date in the
 * unredacted text; null when no labelled date is present.
 */
export function extractCollectionDate(text: string, now: Date = new Date()): string | null {
  for (const pattern of TIER_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const date = normaliseDateToken(match[1], now);
      if (date) return date;
    }
  }
  return null;
}

/** Keep a value only if it is a real calendar date written as YYYY-MM-DD. */
export function toIsoDateOnly(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  return isRealDate(y, m, d) ? value : undefined;
}
