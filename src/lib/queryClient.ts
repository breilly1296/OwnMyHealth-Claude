/**
 * The app's one QueryClient (analysis F3 — Tier 2, item 1).
 *
 * Before this the frontend had no data layer: 22 components fetched
 * directly from an API module, each with its own loading/error state and
 * no cache or invalidation — which is how the Goals summary tiles could
 * drift from the list beneath them (OF-44). Domains migrate page by page
 * (Goals first); each exposes query keys and mutations that invalidate
 * them in src/hooks/queries/.
 *
 * Defaults chosen for a PHI app:
 *   - staleTime 30 s: a navigation within half a minute reuses the cache
 *     instead of re-fetching, but nothing is trusted for long.
 *   - no refetch on window focus: a refetch storm on alt-tab is noise here.
 *   - retry once: the API client already retries short 429s; a second
 *     failure should surface, not spin.
 *   - the cache is wiped on logout (AuthContext) so no PHI outlives the
 *     session in memory.
 */

import { QueryClient } from '@tanstack/react-query';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export const queryClient = createQueryClient();
