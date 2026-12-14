/**
 * Per-request context carried on AsyncLocalStorage (Tier 1, item 1 of the
 * 2026-09-02 analysis, F7).
 *
 * The request id is set once by `middleware/requestId.ts` and read by the
 * logger and the error handler, so a failed click, its log lines and the
 * error envelope the user sees all share one id — without threading `req`
 * through every service call. This module has no imports on purpose: the
 * logger depends on it, and the logger must not pull in Express.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Run `fn` (and every async continuation it starts) with `context` attached. */
export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** The current request's id, or undefined outside a request (boot, schedulers, tests). */
export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
