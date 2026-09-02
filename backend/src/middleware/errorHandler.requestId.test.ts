/**
 * errorHandler × request context (Tier 1, item 1 — F7): the envelope and
 * the log line carry the same correlation id when one is in context, and
 * the envelope is unchanged when there is none (schedulers, tests).
 */

import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const mocks = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn() }));

vi.mock('../config/index.js', () => ({
  config: { isDevelopment: false, isProduction: false, isStaging: false },
}));
vi.mock('../utils/logger.js', () => ({
  logger: { error: mocks.error, warn: mocks.warn, info: vi.fn(), debug: vi.fn() },
}));

import { errorHandler, InternalServerError, NotFoundError } from './errorHandler.js';
import { runWithRequestContext } from '../utils/requestContext.js';

function run(err: Error) {
  const req = { method: 'GET', path: '/api/v1/x', user: { id: 'u1' } } as unknown as Request;
  const captured: { status?: number; body?: unknown } = {};
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: unknown) {
      captured.body = body;
      return this;
    },
  } as unknown as Response;
  errorHandler(err, req, res, vi.fn() as unknown as NextFunction);
  return captured;
}

describe('errorHandler request id', () => {
  it('echoes the id from the request context in the envelope and the log line', () => {
    const captured = runWithRequestContext({ requestId: 'req-envelope-1' }, () =>
      run(new InternalServerError('boom'))
    );
    expect(captured.status).toBe(500);
    expect(captured.body).toMatchObject({
      success: false,
      error: { code: 'INTERNAL_ERROR', requestId: 'req-envelope-1' },
    });
    expect(mocks.error).toHaveBeenCalledWith(
      expect.stringContaining('boom'),
      expect.objectContaining({ data: expect.objectContaining({ requestId: 'req-envelope-1' }) })
    );
  });

  it('omits the field outside a request context', () => {
    const captured = run(new NotFoundError('gone'));
    expect(captured.status).toBe(404);
    expect((captured.body as { error: Record<string, unknown> }).error).not.toHaveProperty('requestId');
  });
});
