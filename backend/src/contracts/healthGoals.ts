/**
 * Health-goal contract (analysis F4 — Tier 2, item 8).
 *
 * Request schemas are the ones middleware/validation.ts always applied
 * (moved here verbatim); the response schemas are new and describe what
 * healthGoalsController.toResponse actually sends — including
 * `progressHistory`, which the frontend used to extend its own type to read.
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
  uuid,
} from './common.js';

export const goalDirection = z.enum(['INCREASE', 'DECREASE', 'MAINTAIN']);
export const goalStatus = z.enum(['ACTIVE', 'PAUSED', 'ACHIEVED', 'FAILED', 'CANCELLED']);
export const reminderFrequency = z.enum(['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY']);

// Goal numeric fields map to Decimal(10, 4) columns — max magnitude 999999.9999.
const goalNumber = finiteNumber.pipe(z.number().max(999999.9999));

// ---------------------------------------------------------------- requests --

export const healthGoalRequests = {
  create: z.object({
    name: sanitizedString(1, 200),
    description: optionalSanitizedString(1000),
    // M22: category is a free-text label (the column is VarChar(100); goal
    // suggestions derive their category from the linked biomarker).
    category: sanitizedString(1, 100),
    targetValue: goalNumber,
    currentValue: goalNumber.optional(),
    // The goal-suggestion flow sends the value-at-creation as `startValue`
    // (manual/legacy callers send `currentValue`); the controller maps
    // `currentValue ?? startValue` to the initial value.
    startValue: goalNumber.optional(),
    unit: sanitizedString(1, 50),
    direction: goalDirection,
    relatedBiomarkerId: uuid.optional(),
    startDate: dateString,
    targetDate: dateString,
    milestones: z
      .array(
        z.object({
          value: goalNumber,
          label: sanitizedString(1, 100),
        })
      )
      .optional(),
    reminderFrequency: reminderFrequency.optional(),
  }),

  update: z.object({
    name: sanitizedString(1, 200).optional(),
    description: optionalSanitizedString(1000),
    targetValue: goalNumber.optional(),
    currentValue: goalNumber.optional(),
    targetDate: dateString.optional(),
    status: goalStatus.optional(),
    milestones: z
      .array(
        z.object({
          value: goalNumber,
          label: sanitizedString(1, 100),
          achieved: z.boolean().optional(),
          achievedAt: dateString.optional(),
        })
      )
      .optional(),
    reminderFrequency: reminderFrequency.nullable().optional(),
  }),

  updateProgress: z.object({
    value: goalNumber,
    note: optionalSanitizedString(500),
  }),

  listQuery: z.object({
    status: goalStatus.optional(),
    category: optionalSanitizedString(100),
    page: pageQuery,
    limit: limitQuery,
  }),
};

/** What a client sends (before server-side sanitisation transforms). */
export type CreateHealthGoal = z.input<typeof healthGoalRequests.create>;
export type UpdateHealthGoal = z.input<typeof healthGoalRequests.update>;
export type UpdateGoalProgress = z.input<typeof healthGoalRequests.updateProgress>;

// --------------------------------------------------------------- responses --

export const goalMilestone = z.object({
  value: z.number(),
  label: z.string(),
  achieved: z.boolean(),
  achievedAt: z.string().optional(),
});

export const goalProgressEntry = z.object({
  id: z.string(),
  value: z.number(),
  progress: z.number(),
  note: z.string().nullable(),
  recordedAt: timestamp,
});

export const healthGoal = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string(),
  targetValue: z.number(),
  currentValue: z.number().nullable(),
  startValue: z.number().nullable(),
  unit: z.string(),
  direction: goalDirection,
  relatedBiomarkerId: z.string().nullable(),
  startDate: dateOnly,
  targetDate: dateOnly,
  status: goalStatus,
  progress: z.number(),
  milestones: z.array(goalMilestone).nullable(),
  reminderFrequency: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  completedAt: timestamp.nullable(),
  /** Present on single-goal reads and mutations (the list omits it). */
  progressHistory: z.array(goalProgressEntry).optional(),
});

export const goalsSummary = z.object({
  byStatus: z.record(z.string(), z.number()),
  byCategory: z.record(z.string(), z.number()),
  total: z.number(),
  active: z.number(),
  achieved: z.number(),
  needAttention: z.number(),
  recentlyAchieved: z.number(),
});

export const goalSuggestion = z.object({
  name: z.string(),
  description: z.string(),
  category: z.string(),
  unit: z.string(),
  direction: goalDirection,
  targetValue: z.number(),
  relatedBiomarkerId: z.string(),
});

export type HealthGoal = z.infer<typeof healthGoal>;
export type GoalMilestone = z.infer<typeof goalMilestone>;
export type GoalProgressEntry = z.infer<typeof goalProgressEntry>;
export type GoalsSummary = z.infer<typeof goalsSummary>;
export type GoalSuggestion = z.infer<typeof goalSuggestion>;
export type GoalDirection = z.infer<typeof goalDirection>;
export type GoalStatus = z.infer<typeof goalStatus>;
