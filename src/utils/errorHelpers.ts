import { apiLogger } from './logger';

/**
 * Error message extraction helper.
 *
 * Why: the API client (`services/api/client.ts`) throws plain `ApiError`
 * objects, not Error instances. Every `err instanceof Error` check across
 * the app silently fell through to a hardcoded fallback, hiding the real
 * server reason from users. This helper unifies the unwrap.
 */
/**
 * Deliberately swallow an error, with the reason stated.
 *
 * The lint rule for component code (eslint.config.js, analysis F7) forbids an
 * empty catch: a failure must be rethrown, shown to the user, or explicitly
 * ignored here so the decision is greppable and visible in the dev console.
 * Failed API requests are already announced by the API client, so this is
 * for the residue: best-effort side channels, optional indicators, errors a
 * parent component renders.
 */
export function ignoreError(err: unknown, reason: string): void {
  if (import.meta.env.DEV) {
    apiLogger.debug(`Ignored error: ${reason}`, { error: extractErrorMessage(err) });
  }
}

export function extractErrorMessage(
  err: unknown,
  fallback: string = 'An unexpected error occurred'
): string {
  if (err instanceof Error) return err.message || fallback;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message) || fallback;
  }
  if (typeof err === 'string') return err || fallback;
  return fallback;
}
