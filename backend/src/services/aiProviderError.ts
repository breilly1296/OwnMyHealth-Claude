/**
 * Legible AI-provider failures (Tier 1, item 2 of the 2026-09-02 analysis).
 *
 * During the 2026-09-01 QA pass every Anthropic call failed upstream with
 * `400 "Your credit balance is too low"`. The app surfaced that as a generic
 * `AI_GUIDANCE_FAILED` 500, an SSE "assistant unavailable", and an insurance
 * panel that spun forever — invisible until a user clicked, indistinguishable
 * from a bug, and only diagnosable by grepping the server log.
 *
 * Every AI call site now funnels its catch through `classifyAIProviderError`.
 * The class becomes the error CODE the client can branch on and the operator
 * can alert on; the user-facing MESSAGE stays generic (billing and auth are
 * operator matters, not something to print on a patient's screen). The last
 * failure is remembered so `/health` can report the provider as degraded
 * without making a paid call.
 */

import Anthropic from '@anthropic-ai/sdk';
import { AppError } from '../middleware/errorHandler.js';

export type AIProviderErrorClass =
  | 'billing'
  | 'auth'
  | 'rate_limited'
  | 'timeout'
  | 'overloaded'
  | 'unavailable'
  | 'invalid_request'
  | 'unknown';

export const AI_PROVIDER_ERROR_CODES: Record<AIProviderErrorClass, string> = {
  billing: 'AI_PROVIDER_BILLING',
  auth: 'AI_PROVIDER_AUTH',
  rate_limited: 'AI_PROVIDER_RATE_LIMITED',
  timeout: 'AI_PROVIDER_TIMEOUT',
  overloaded: 'AI_PROVIDER_OVERLOADED',
  unavailable: 'AI_PROVIDER_UNAVAILABLE',
  invalid_request: 'AI_PROVIDER_INVALID_REQUEST',
  unknown: 'AI_PROVIDER_ERROR',
};

const HTTP_STATUS: Record<AIProviderErrorClass, number> = {
  billing: 503,
  auth: 503,
  rate_limited: 503,
  timeout: 504,
  overloaded: 503,
  unavailable: 503,
  invalid_request: 502,
  unknown: 502,
};

// Never names billing or auth to the end user; the code carries the cause.
const USER_MESSAGE: Record<AIProviderErrorClass, string> = {
  billing: 'AI features are temporarily unavailable. Please try again later.',
  auth: 'AI features are temporarily unavailable. Please try again later.',
  rate_limited: 'The AI service is busy right now. Please try again in a moment.',
  timeout: 'The AI service timed out. Please try again.',
  overloaded: 'The AI service is busy right now. Please try again in a moment.',
  unavailable: 'AI features are temporarily unavailable. Please try again later.',
  invalid_request: 'The AI service could not process this request.',
  unknown: 'AI features are temporarily unavailable. Please try again later.',
};

/** A thrown provider failure carrying its class as a stable error code. */
export class AIProviderError extends AppError {
  public readonly providerClass: AIProviderErrorClass;

  constructor(providerClass: AIProviderErrorClass, cause?: unknown) {
    super(USER_MESSAGE[providerClass], HTTP_STATUS[providerClass], AI_PROVIDER_ERROR_CODES[providerClass]);
    this.name = 'AIProviderError';
    this.providerClass = providerClass;
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

type ErrorShape = {
  status?: unknown;
  name?: unknown;
  message?: unknown;
  error?: { type?: unknown; error?: { type?: unknown; message?: unknown } };
};

const is = (err: unknown, cls: unknown): boolean =>
  typeof cls === 'function' && err instanceof (cls as new (...a: never[]) => object);

/**
 * Sort an Anthropic SDK failure into a class. Works on real SDK error
 * instances (by type) and on anything error-shaped (by status, name and
 * message), so mocked failures in tests classify the same way real ones do.
 */
export function classifyAIProviderError(err: unknown): AIProviderErrorClass {
  if (!err || typeof err !== 'object') return 'unknown';
  const e = err as ErrorShape;
  const status = typeof e.status === 'number' ? e.status : undefined;
  const name = typeof e.name === 'string' ? e.name : '';
  const message = typeof e.message === 'string' ? e.message : '';
  const type = [e.error?.type, e.error?.error?.type].filter((t) => typeof t === 'string').join(' ');
  const bodyMessage = typeof e.error?.error?.message === 'string' ? e.error.error.message : '';
  const text = `${message} ${type} ${bodyMessage}`;

  if (is(err, Anthropic.APIConnectionTimeoutError) || name === 'APIConnectionTimeoutError' || /timed out/i.test(message)) {
    return 'timeout';
  }
  // The SDK reports an exhausted balance as a 400 invalid_request_error whose
  // message is the only signal — so this must run before the generic 400 rule.
  if (/credit balance|billing|purchase credits|insufficient funds/i.test(text)) return 'billing';
  if (
    is(err, Anthropic.AuthenticationError) ||
    is(err, Anthropic.PermissionDeniedError) ||
    status === 401 ||
    status === 403 ||
    /authentication_error|permission_error|invalid x-api-key/i.test(text)
  ) {
    return 'auth';
  }
  if (is(err, Anthropic.RateLimitError) || status === 429 || /rate_limit/i.test(text)) return 'rate_limited';
  if (status === 529 || /overloaded/i.test(text)) return 'overloaded';
  if (is(err, Anthropic.APIConnectionError) || name === 'APIConnectionError' || (status !== undefined && status >= 500)) {
    return 'unavailable';
  }
  if (is(err, Anthropic.BadRequestError) || status === 400 || /invalid_request/i.test(type)) return 'invalid_request';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Provider status for /health — remembered, never probed (a probe is a paid call)
// ---------------------------------------------------------------------------

const STICKY_CLASSES: ReadonlySet<AIProviderErrorClass> = new Set(['billing', 'auth']);
const RECENT_WINDOW_MS = 5 * 60 * 1000;
const RECENT_THRESHOLD = 3;
const STICKY_WINDOW_MS = 15 * 60 * 1000;

let lastFailure: { providerClass: AIProviderErrorClass; at: number } | null = null;
let recentFailures: number[] = [];

export function recordAIProviderFailure(providerClass: AIProviderErrorClass, now: number = Date.now()): void {
  lastFailure = { providerClass, at: now };
  recentFailures = recentFailures.filter((t) => now - t < RECENT_WINDOW_MS);
  recentFailures.push(now);
}

/** A successful provider call clears a sticky (billing/auth) failure. */
export function recordAIProviderSuccess(): void {
  lastFailure = null;
  recentFailures = [];
}

export interface AIProviderStatus {
  status: 'ok' | 'degraded';
  lastFailure?: { class: AIProviderErrorClass; code: string; at: string };
}

/**
 * `degraded` when a billing/auth failure was seen in the last 15 minutes and
 * no call has succeeded since (those do not fix themselves), or when three or
 * more failures of any class landed in the last five minutes.
 */
export function getAIProviderStatus(now: number = Date.now()): AIProviderStatus {
  recentFailures = recentFailures.filter((t) => now - t < RECENT_WINDOW_MS);
  const sticky =
    lastFailure !== null && STICKY_CLASSES.has(lastFailure.providerClass) && now - lastFailure.at < STICKY_WINDOW_MS;
  const bursting = recentFailures.length >= RECENT_THRESHOLD;
  const status: AIProviderStatus = { status: sticky || bursting ? 'degraded' : 'ok' };
  if (lastFailure) {
    status.lastFailure = {
      class: lastFailure.providerClass,
      code: AI_PROVIDER_ERROR_CODES[lastFailure.providerClass],
      at: new Date(lastFailure.at).toISOString(),
    };
  }
  return status;
}

export function __resetAIProviderStatusForTests(): void {
  lastFailure = null;
  recentFailures = [];
}
