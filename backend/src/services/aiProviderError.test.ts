/**
 * aiProviderError — classifier + /health status tracker (Tier 1, item 2).
 *
 * The classifier is exercised with error *shapes* (status / name / message)
 * rather than constructed SDK instances, because that is exactly what the
 * mocked provider in the route/controller tests throws, and the two must
 * agree. The one real-world case that matters most — an exhausted credit
 * balance, which the SDK reports as a 400 invalid_request_error — is pinned
 * verbatim from the 2026-09-01 outage.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  AIProviderError,
  AI_PROVIDER_ERROR_CODES,
  __resetAIProviderStatusForTests,
  classifyAIProviderError,
  getAIProviderStatus,
  recordAIProviderFailure,
  recordAIProviderSuccess,
} from './aiProviderError.js';

const CREDIT_MESSAGE =
  '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}';

function shaped(fields: Record<string, unknown>): Error {
  return Object.assign(new Error(typeof fields.message === 'string' ? fields.message : 'boom'), fields);
}

describe('classifyAIProviderError', () => {
  it('reads an exhausted credit balance as billing even though the SDK sends status 400', () => {
    expect(classifyAIProviderError(shaped({ status: 400, message: CREDIT_MESSAGE }))).toBe('billing');
  });

  it('reads the structured error body when the message is bare', () => {
    const err = shaped({
      status: 400,
      message: '400 invalid request',
      error: { type: 'error', error: { type: 'invalid_request_error', message: 'purchase credits' } },
    });
    expect(classifyAIProviderError(err)).toBe('billing');
  });

  it('classifies by status code', () => {
    expect(classifyAIProviderError(shaped({ status: 401 }))).toBe('auth');
    expect(classifyAIProviderError(shaped({ status: 403 }))).toBe('auth');
    expect(classifyAIProviderError(shaped({ status: 429 }))).toBe('rate_limited');
    expect(classifyAIProviderError(shaped({ status: 529 }))).toBe('overloaded');
    expect(classifyAIProviderError(shaped({ status: 500 }))).toBe('unavailable');
    expect(classifyAIProviderError(shaped({ status: 503 }))).toBe('unavailable');
    expect(classifyAIProviderError(shaped({ status: 400 }))).toBe('invalid_request');
  });

  it('classifies by SDK error name and by message when no status is present', () => {
    expect(classifyAIProviderError(shaped({ name: 'APIConnectionTimeoutError' }))).toBe('timeout');
    expect(classifyAIProviderError(shaped({ message: 'Request timed out.' }))).toBe('timeout');
    expect(classifyAIProviderError(shaped({ name: 'APIConnectionError' }))).toBe('unavailable');
    expect(classifyAIProviderError(shaped({ message: 'invalid x-api-key' }))).toBe('auth');
    expect(classifyAIProviderError(shaped({ message: 'rate_limit_error' }))).toBe('rate_limited');
    expect(classifyAIProviderError(shaped({ message: 'Overloaded' }))).toBe('overloaded');
  });

  it('timeout wins over a status that would otherwise classify differently', () => {
    expect(classifyAIProviderError(shaped({ status: 500, name: 'APIConnectionTimeoutError' }))).toBe('timeout');
  });

  it('falls back to unknown for non-errors and unrecognised shapes', () => {
    expect(classifyAIProviderError('nope')).toBe('unknown');
    expect(classifyAIProviderError(null)).toBe('unknown');
    expect(classifyAIProviderError(new Error('something odd'))).toBe('unknown');
  });
});

describe('AIProviderError', () => {
  it('carries a stable code and HTTP status per class, and never names billing to the user', () => {
    const billing = new AIProviderError('billing', new Error(CREDIT_MESSAGE));
    expect(billing.code).toBe(AI_PROVIDER_ERROR_CODES.billing);
    expect(billing.code).toBe('AI_PROVIDER_BILLING');
    expect(billing.statusCode).toBe(503);
    expect(billing.message).not.toMatch(/credit|billing/i);
    expect((billing as { cause?: unknown }).cause).toBeInstanceOf(Error);

    expect(new AIProviderError('timeout').statusCode).toBe(504);
    expect(new AIProviderError('invalid_request').statusCode).toBe(502);
    expect(new AIProviderError('unknown').statusCode).toBe(502);
    expect(new AIProviderError('rate_limited').statusCode).toBe(503);
  });
});

describe('provider status for /health', () => {
  const T0 = Date.UTC(2026, 8, 2, 12, 0, 0);
  const MIN = 60 * 1000;

  beforeEach(() => {
    __resetAIProviderStatusForTests();
  });

  it('is ok with no history', () => {
    expect(getAIProviderStatus(T0)).toEqual({ status: 'ok' });
  });

  it('a single billing failure is sticky: degraded until a success or 15 minutes pass', () => {
    recordAIProviderFailure('billing', T0);
    const s = getAIProviderStatus(T0 + MIN);
    expect(s.status).toBe('degraded');
    expect(s.lastFailure).toEqual({
      class: 'billing',
      code: 'AI_PROVIDER_BILLING',
      at: new Date(T0).toISOString(),
    });
    expect(getAIProviderStatus(T0 + 14 * MIN).status).toBe('degraded');
    expect(getAIProviderStatus(T0 + 16 * MIN).status).toBe('ok');
  });

  it('a success clears a sticky failure', () => {
    recordAIProviderFailure('auth', T0);
    expect(getAIProviderStatus(T0 + MIN).status).toBe('degraded');
    recordAIProviderSuccess();
    expect(getAIProviderStatus(T0 + MIN)).toEqual({ status: 'ok' });
  });

  it('non-sticky classes degrade only on a burst (3+ in 5 minutes)', () => {
    recordAIProviderFailure('timeout', T0);
    recordAIProviderFailure('unavailable', T0 + MIN);
    expect(getAIProviderStatus(T0 + 2 * MIN).status).toBe('ok');
    recordAIProviderFailure('timeout', T0 + 2 * MIN);
    expect(getAIProviderStatus(T0 + 3 * MIN).status).toBe('degraded');
    // The window slides: once the first two age out, it is a single failure again.
    expect(getAIProviderStatus(T0 + 7 * MIN).status).toBe('ok');
    expect(getAIProviderStatus(T0 + 7 * MIN).lastFailure?.class).toBe('timeout');
  });
});
