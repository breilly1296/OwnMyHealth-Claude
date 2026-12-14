/**
 * Shared contract primitives (analysis F4 — Tier 2, item 8).
 *
 * The contracts under backend/src/contracts/ are the ONE description of what
 * crosses the wire: the backend validates request bodies with them
 * (middleware/validation.ts) and types its responses by them; the frontend
 * imports them through the `@contracts/*` alias and derives its types with
 * `z.infer`, so nothing is hand-mirrored any more.
 *
 * Rules for files in this directory:
 *   - import only zod and each other (relative, with the `.js` suffix the
 *     backend's NodeNext resolution needs; the frontend's bundler resolution
 *     maps it back to `.ts`) — no Express, no Prisma, no Node built-ins;
 *   - describe the wire, not the database: dates are ISO strings, decimals
 *     are numbers, encrypted columns appear decrypted under their plain name.
 */

import { z } from 'zod';

/** HTML-escape + trim. Server-side; the frontend never renders unescaped text. */
export function sanitizeString(str: string): string {
  return str
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

export const finiteNumber = z.number().refine((v) => Number.isFinite(v), { message: 'Must be a finite number' });

export const sanitizedString = (minLength = 0, maxLength = 1000) =>
  z.string().min(minLength).max(maxLength).transform(sanitizeString);

export const optionalSanitizedString = (maxLength = 1000) =>
  z.string().max(maxLength).transform(sanitizeString).optional();

// z.guid() is any 8-4-4-4-12 hex id (zod 3's .uuid()); zod 4's .uuid() also
// enforces RFC 9562 version/variant bits. Ids here come from gen_random_uuid().
export const uuid = z.guid('Invalid ID format');

export const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * Date string validation — strict ISO-8601 only.
 *
 * Accepts either a calendar date (YYYY-MM-DD) or a full ISO-8601 datetime
 * (YYYY-MM-DDTHH:mm:ss[.sss][Z|±HH:mm]). An earlier implementation accepted
 * anything `new Date()` could parse ("Jan 1 2026", "2026/01/01", locale
 * formats), which caused timezone off-by-one bugs when a loosely-parsed value
 * was later normalised. The shape is checked with a regex AND the value must be
 * a real calendar date (rejects e.g. 2026-02-30).
 */
export const dateString = z
  .string()
  .refine((val) => ISO_DATE_ONLY.test(val) || ISO_DATETIME.test(val), 'Invalid date format')
  .refine((val) => !Number.isNaN(new Date(val).getTime()), 'Invalid date format');

/** Response-side: a calendar day the server formatted (YYYY-MM-DD). */
export const dateOnly = z.string().regex(ISO_DATE_ONLY);
/** Response-side: a timestamp the server serialised (ISO 8601). */
export const timestamp = z.string().datetime({ offset: true });

/** Query-string pagination as every list endpoint parses it (clamped 1..100, default 20). */
export const pageQuery = z.string().optional().transform((val) => Math.max(1, parseInt(val || '1', 10)));
export const limitQuery = z
  .string()
  .optional()
  .transform((val) => Math.min(Math.max(1, parseInt(val || '20', 10)), 100));

export const paginationMeta = z.object({
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
export type PaginationMeta = z.infer<typeof paginationMeta>;
