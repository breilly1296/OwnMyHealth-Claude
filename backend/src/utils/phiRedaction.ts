/**
 * PHI Redaction Utility
 *
 * Best-effort pattern-based scrubber. NOT a complete PHI oracle — regex
 * cannot catch patient names without contextual labels, handwritten /
 * scanned content, or freeform identifiers. Use as defense-in-depth
 * alongside minimum-necessary principles, never as the sole control.
 *
 * Applied to BOTH input (before sending to AI) and output (after receiving).
 * For structured (JSON) output, parse first and use stripPHIFromStrings.
 *
 * @module utils/phiRedaction
 */

const PHI_PATTERNS: Array<{ name: string; pattern: RegExp; replacement: string }> = [
  // Identifiers — check the labeled/provider ones BEFORE the generic phone /
  // ZIP matchers so labeled NPI/DEA don't get swallowed by the phone pattern.
  { name: 'SSN', pattern: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: '[SSN_REDACTED]' },
  {
    name: 'MRN labeled',
    pattern: /\b(?:MRN|Medical Record(?: Number)?|Account(?: Number)?|Patient ID|Chart Number)[:\s#]*[\w-]+/gi,
    replacement: '[MRN_REDACTED]',
  },
  { name: 'NPI', pattern: /\bNPI[:\s#]*\d{10}\b/gi, replacement: '[NPI_REDACTED]' },
  { name: 'DEA', pattern: /\bDEA[:\s#]*[A-Z]{2}\d{7}\b/gi, replacement: '[DEA_REDACTED]' },

  // Contact
  {
    name: 'Phone US',
    pattern: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
    replacement: '[PHONE_REDACTED]',
  },
  { name: 'Email', pattern: /\b[\w._%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, replacement: '[EMAIL_REDACTED]' },

  // Dates of birth — labeled form runs first so the "DOB:" prefix itself
  // is swallowed along with the value; otherwise the generic date pattern
  // below would leave "DOB:" behind as a dangling label.
  {
    name: 'DOB labeled',
    pattern: /\b(?:DOB|Date of Birth|Birth Date|Born)[:\s]*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/gi,
    replacement: '[DOB_REDACTED]',
  },
  // Freestanding date near the word "birth"/"born" within a small window.
  {
    name: 'DOB contextual',
    pattern: /(?:birth|born)[^\n]{0,20}\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/gi,
    replacement: '[DOB_REDACTED]',
  },
  // Any remaining MM/DD/YYYY or MM-DD-YYYY date (also 2-digit year). Lab
  // reports carry collection, draw, accession, and report dates in clear
  // view — all re-identifiers under HIPAA §164.514(b)(2)(i)(C) when paired
  // with other context. Minimum-necessary says strip them before Claude
  // ever sees them; labDate is extracted from the PDF locally when needed.
  {
    name: 'Date freestanding',
    pattern: /\b(?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])[/-](?:\d{2}|\d{4})\b/g,
    replacement: '[DATE_REDACTED]',
  },

  // Address — US-style street + suffix
  {
    name: 'Street address',
    pattern: /\b\d{1,5}\s+[\w\s]{2,30}(?:Street|St|Avenue|Ave|Boulevard|Blvd|Drive|Dr|Road|Rd|Lane|Ln|Way|Court|Ct|Circle|Cir|Place|Pl|Parkway|Pkwy|Terrace|Ter|Trail|Trl)\b/gi,
    replacement: '[ADDRESS_REDACTED]',
  },
  // ZIP codes (US) — 5-digit or 5+4. Negative lookahead skips reference-range
  // strings like "12345-10" that lab reports occasionally emit.
  { name: 'ZIP', pattern: /\b\d{5}(?:-\d{4})?\b(?!\s*[-/])/g, replacement: '[ZIP_REDACTED]' },

  // Labeled patient name — defensive. Catches "Patient: John Doe",
  // "Patient Name: Jane M Doe", "Name: John Smith". Two-word minimum so
  // single-token sign-offs like "Name: System" don't trip it.
  {
    name: 'Patient name labeled',
    pattern: /\b(?:Patient(?:\s*Name)?|Name)[:\s]+[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z]+)+/g,
    replacement: '[NAME_REDACTED]',
  },
];

/**
 * Strip common PHI patterns from text before sending to AI services.
 *
 * Kept for backward compatibility with existing callers. New code should
 * prefer `redactPHI` so it can log which patterns fired without logging
 * the (sensitive) original content.
 */
export function stripPHIFromText(text: string): string {
  return redactPHI(text).text;
}

/**
 * Scrub PHI patterns from every string inside an already-parsed value.
 * Objects and arrays are walked; numbers, booleans and null pass through.
 *
 * Use this on STRUCTURED model output, after JSON.parse. Running
 * stripPHIFromText over the raw JSON text instead corrupts it: any 5-digit
 * number (a family out-of-pocket max of 12000, a WBC of 10500) matches the
 * ZIP pattern, becomes [ZIP_REDACTED], and the parse fails.
 */
export function stripPHIFromStrings<T>(value: T): T {
  if (typeof value === 'string') return stripPHIFromText(value) as T;
  if (Array.isArray(value)) return value.map((item) => stripPHIFromStrings(item)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = stripPHIFromStrings(item);
    return out as T;
  }
  return value;
}

/**
 * Redact PHI and report which pattern categories actually fired.
 *
 * Callers can log `firedPatterns` as diagnostic / audit metadata without
 * logging the original text, which is the whole point: "we stripped an
 * SSN and a phone" is safe to persist; "we stripped 123-45-6789" is not.
 */
export function redactPHI(text: string): { text: string; firedPatterns: string[] } {
  const firedPatterns: string[] = [];
  let result = text;

  for (const { name, pattern, replacement } of PHI_PATTERNS) {
    const before = result;
    result = result.replace(pattern, replacement);
    if (result !== before) {
      firedPatterns.push(name);
    }
  }

  return { text: result, firedPatterns };
}
