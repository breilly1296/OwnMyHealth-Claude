/**
 * Biomarker and insurance-plan queries (analysis F3 — Tier 2, item 7,
 * Dashboard half). The Dashboard's `useBiomarkerData` hook used to be the
 * de-facto store for one page; it is now a thin set of mutations over these
 * two cached lists.
 *
 * Cache policy: a successful create merges the server's response into the
 * cache by id (the backend appends a reading to an existing series and
 * returns that series' id, so a blind append would render it twice) and
 * marks the list stale, so the next mount refetches while the current screen
 * shows the authoritative rows immediately. A failed create falls back to a
 * local copy in the cache, as before, with the failure announced.
 */

import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { Biomarker, InsurancePlan } from '../../types';
import { biomarkersApi, insuranceApi } from '../../services/api';
import { transformPlanForDisplay } from '../../utils/insurance/insuranceUtils';

// Backend clamps list `limit` to 100 (schemas.biomarker.listQuery), so a single
// large-limit request silently truncates. Page through instead.
const BIOMARKER_PAGE_SIZE = 100;
const MAX_BIOMARKER_PAGES = 50;

// Pages 2+ are fetched in parallel, but bounded: the backend is a 1-vCPU
// Cloud Run instance doing per-row AES decryption, and the API rate-limits
// per IP, so an unbounded ~49-request burst is self-defeating.
const BIOMARKER_FETCH_CONCURRENCY = 5;

export interface BiomarkerListData {
  biomarkers: Biomarker[];
  /** True when the page cap was hit before the record was exhausted. */
  truncated: boolean;
}

/**
 * Fetch every page of biomarkers (page size 100, capped at MAX_BIOMARKER_PAGES).
 * Page 1 goes first (it reveals totalPages); remaining pages are fetched in
 * parallel batches of BIOMARKER_FETCH_CONCURRENCY, so a many-page record costs
 * roughly ceil(pages / concurrency) round-trips of wall-clock, not pages.
 *
 * @returns All fetched biomarkers in page order, plus `truncated: true` if the
 *          page cap was hit before totalPages was exhausted (caller should
 *          warn the user).
 */
export async function fetchAllBiomarkers(): Promise<BiomarkerListData> {
  const first = await biomarkersApi.getAll({ page: 1, limit: BIOMARKER_PAGE_SIZE });
  const totalPages = first.pagination?.totalPages ?? 1;
  const pageCount = Math.min(totalPages, MAX_BIOMARKER_PAGES);
  // The API module types rows as BiomarkerData (category: string); the UI
  // type narrows category. Same cast the hook made before the query layer.
  const pages: Biomarker[][] = [first.biomarkers as unknown as Biomarker[]];

  for (let start = 2; start <= pageCount; start += BIOMARKER_FETCH_CONCURRENCY) {
    const end = Math.min(start + BIOMARKER_FETCH_CONCURRENCY - 1, pageCount);
    const batch = await Promise.all(
      Array.from({ length: end - start + 1 }, (_, i) =>
        biomarkersApi.getAll({ page: start + i, limit: BIOMARKER_PAGE_SIZE })
      )
    );
    for (const page of batch) pages.push(page.biomarkers as unknown as Biomarker[]);
  }

  const all = pages.flat();
  return { biomarkers: all, truncated: totalPages > MAX_BIOMARKER_PAGES };
}

/**
 * Merge `incoming` biomarkers into `prev` by id. The backend appends a new
 * reading to its existing series and returns that series' (existing) id, so a
 * create/upload response can carry an id already in local state — a blind
 * append would then render the same series twice until the next refresh. Last
 * write wins (the server response is the freshest copy, with full history).
 */
export function mergeBiomarkersById(prev: Biomarker[], incoming: Biomarker[]): Biomarker[] {
  const byId = new Map(prev.map((b) => [b.id, b]));
  for (const b of incoming) byId.set(b.id, b);
  return Array.from(byId.values());
}

export const biomarkerKeys = {
  all: ['biomarkers'] as const,
  list: () => [...biomarkerKeys.all, 'list'] as const,
};

export const insurancePlanKeys = {
  all: ['plans'] as const,
  list: () => [...insurancePlanKeys.all, 'list'] as const,
};

export function useBiomarkersQuery(enabled: boolean) {
  return useQuery({
    queryKey: biomarkerKeys.list(),
    queryFn: fetchAllBiomarkers,
    enabled,
  });
}

export function useInsurancePlansQuery(enabled: boolean) {
  return useQuery({
    queryKey: insurancePlanKeys.list(),
    queryFn: async (): Promise<InsurancePlan[]> => {
      const plans = await insuranceApi.getPlans();
      // Flat API fields → benefits/costs arrays for display.
      return plans.map(transformPlanForDisplay);
    },
    enabled,
  });
}

/** Merge rows into the cached biomarker list by id and mark it stale. */
export function mergeBiomarkersIntoCache(client: QueryClient, rows: Biomarker[]): void {
  client.setQueryData<BiomarkerListData>(biomarkerKeys.list(), (prev) => ({
    biomarkers: mergeBiomarkersById(prev?.biomarkers ?? [], rows),
    truncated: prev?.truncated ?? false,
  }));
  void client.invalidateQueries({ queryKey: biomarkerKeys.all, refetchType: 'none' });
}

/** Append plans to the cached list and mark it stale. */
export function appendPlansToCache(client: QueryClient, plans: InsurancePlan[]): void {
  client.setQueryData<InsurancePlan[]>(insurancePlanKeys.list(), (prev) => [...(prev ?? []), ...plans]);
  void client.invalidateQueries({ queryKey: insurancePlanKeys.all, refetchType: 'none' });
}

export function removePlanFromCache(client: QueryClient, planId: string): void {
  client.setQueryData<InsurancePlan[]>(insurancePlanKeys.list(), (prev) => (prev ?? []).filter((p) => p.id !== planId));
  void client.invalidateQueries({ queryKey: insurancePlanKeys.all, refetchType: 'none' });
}
