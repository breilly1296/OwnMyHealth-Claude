/**
 * Health-goal queries and mutations (analysis F3 — Tier 2, item 1; Goals
 * first because it closes OF-44 as a side effect).
 *
 * Every mutation invalidates the whole `['goals']` subtree, so the list,
 * the summary tiles and the suggestions can never disagree after a
 * create / progress / status / delete — the summary is refetched, not
 * fetched once and trusted (OF-44).
 *
 * Failures are announced by the API client's default toast; components
 * that also render an inline banner get the same message deduplicated.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  healthGoalsApi,
  type CreateHealthGoalData,
  type GoalProgressUpdate,
  type HealthGoalData,
  type UpdateHealthGoalData,
} from '../../services/api/healthGoals';

export const goalKeys = {
  all: ['goals'] as const,
  list: () => [...goalKeys.all, 'list'] as const,
  summary: () => [...goalKeys.all, 'summary'] as const,
  suggestions: () => [...goalKeys.all, 'suggestions'] as const,
};

export function useHealthGoals() {
  return useQuery({
    queryKey: goalKeys.list(),
    queryFn: () => healthGoalsApi.getAll(),
  });
}

/** The summary is optional decoration: a failure falls back to the list-derived figures. */
export function useGoalsSummary() {
  return useQuery({
    queryKey: goalKeys.summary(),
    queryFn: () => healthGoalsApi.getSummary(),
    retry: 0,
  });
}

/** Server suggestions are optional too: a failure falls back to client-side suggestions. */
export function useGoalSuggestions() {
  return useQuery({
    queryKey: goalKeys.suggestions(),
    queryFn: () => healthGoalsApi.getSuggestions(),
    retry: 0,
  });
}

function useInvalidateGoals() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: goalKeys.all });
}

export function useCreateGoal() {
  const invalidate = useInvalidateGoals();
  return useMutation({
    mutationFn: (data: CreateHealthGoalData) => healthGoalsApi.create(data),
    onSuccess: invalidate,
  });
}

export function useUpdateGoal() {
  const invalidate = useInvalidateGoals();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateHealthGoalData }) => healthGoalsApi.update(id, data),
    onSuccess: invalidate,
  });
}

export function useUpdateGoalProgress() {
  const invalidate = useInvalidateGoals();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: GoalProgressUpdate }) => healthGoalsApi.updateProgress(id, data),
    onSuccess: invalidate,
  });
}

export function useDeleteGoal() {
  const invalidate = useInvalidateGoals();
  return useMutation({
    mutationFn: (id: string) => healthGoalsApi.delete(id),
    onSuccess: invalidate,
  });
}

export type { HealthGoalData };
