/**
 * Biomarker contract (analysis F4 — Tier 2, item 8).
 *
 * Request schemas moved verbatim from middleware/validation.ts; the response
 * schema describes what biomarkerController.toResponse sends (the list view
 * embeds the last 30 history points; the full series is the history endpoint).
 */

import { z } from 'zod';
import {
  dateOnly,
  dateString,
  finiteNumber,
  limitQuery,
  optionalSanitizedString,
  pageQuery,
  sanitizedString,
  timestamp,
} from './common.js';

export const biomarkerSourceType = z.enum(['MANUAL', 'LAB_UPLOAD', 'EHR_IMPORT', 'DEVICE_SYNC', 'API_IMPORT']);

const normalRangeInput = z.object({
  min: finiteNumber,
  max: finiteNumber,
  source: optionalSanitizedString(100),
});

const biomarkerCreateFields = {
  name: sanitizedString(1, 100),
  value: finiteNumber.pipe(z.number().min(0, 'Value must be non-negative')),
  unit: sanitizedString(1, 20),
  category: sanitizedString(1, 50),
  date: dateString,
  normalRange: normalRangeInput,
  notes: optionalSanitizedString(1000),
  sourceType: biomarkerSourceType.optional(),
  sourceFile: optionalSanitizedString(255),
  extractionConfidence: z.number().min(0).max(1).optional(),
  labName: optionalSanitizedString(200),
};

// ---------------------------------------------------------------- requests --

export const biomarkerRequests = {
  create: z.object(biomarkerCreateFields),

  update: z.object({
    name: sanitizedString(1, 100).optional(),
    value: finiteNumber.pipe(z.number().min(0)).optional(),
    unit: sanitizedString(1, 20).optional(),
    category: sanitizedString(1, 50).optional(),
    date: dateString.optional(),
    normalRange: normalRangeInput.optional(),
    notes: optionalSanitizedString(1000),
    labName: optionalSanitizedString(200),
    isAcknowledged: z.boolean().optional(),
  }),

  batchCreate: z.object({
    biomarkers: z
      .array(z.object(biomarkerCreateFields))
      .min(1, 'At least one biomarker is required')
      .max(100, 'Maximum 100 biomarkers per batch'),
  }),

  listQuery: z.object({
    category: z.string().optional(),
    page: pageQuery,
    limit: limitQuery,
  }),
};

export type CreateBiomarker = z.input<typeof biomarkerRequests.create>;
export type UpdateBiomarker = z.input<typeof biomarkerRequests.update>;

// --------------------------------------------------------------- responses --

export const biomarkerHistoryPoint = z.object({
  date: dateOnly,
  value: z.number(),
});

export const biomarker = z.object({
  id: z.string(),
  userId: z.string(),
  category: z.string(),
  name: z.string(),
  unit: z.string(),
  value: z.number(),
  notes: z.string().optional(),
  normalRange: z.object({
    min: z.number(),
    max: z.number(),
    source: z.string().optional(),
  }),
  date: dateOnly,
  sourceType: z.string(),
  sourceFile: z.string().optional(),
  extractionConfidence: z.number().optional(),
  labName: z.string().optional(),
  isOutOfRange: z.boolean(),
  isAcknowledged: z.boolean(),
  /** Most recent readings (bounded); the history endpoint serves the full series. */
  history: z.array(biomarkerHistoryPoint),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export type Biomarker = z.infer<typeof biomarker>;
export type BiomarkerHistoryPoint = z.infer<typeof biomarkerHistoryPoint>;
export type BiomarkerSourceType = z.infer<typeof biomarkerSourceType>;
