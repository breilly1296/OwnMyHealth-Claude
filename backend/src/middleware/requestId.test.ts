/**
 * requestId middleware + request context (Tier 1, item 1 — F7).
 *
 * Pins the contract the client and the logs rely on: every response carries
 * `X-Request-Id`; a well-formed caller id is honoured, a malformed one is
 * replaced; handlers and the error envelope see the same id via
 * AsyncLocalStorage, including after an `await`.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/index.js', () => ({
  config: { isDevelopment: false, isProduction: false, isStaging: false },
}));
vi.mock('../utils/logger.js', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import express from 'express';
import request from 'supertest';
import { REQUEST_ID_HEADER, requestId } from './requestId.js';
import { errorHandler, asyncHandler, NotFoundError } from './errorHandler.js';
import { getRequestId } from '../utils/requestContext.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function buildApp() {
  const app = express();
  app.use(requestId);
  app.get(
    '/echo',
    asyncHandler(async (req, res) => {
      const before = getRequestId();
      await new Promise((resolve) => setTimeout(resolve, 1));
      res.json({ reqProp: req.requestId, before, after: getRequestId() });
    })
  );
  app.get(
    '/fail',
    asyncHandler(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      throw new NotFoundError('nothing here');
    })
  );
  app.use(errorHandler);
  return app;
}

describe('requestId middleware', () => {
  it('mints a UUID, echoes it in the response header, and exposes it to the handler across awaits', async () => {
    const res = await request(buildApp()).get('/echo');
    expect(res.status).toBe(200);
    const id = res.headers['x-request-id'];
    expect(id).toMatch(UUID);
    expect(res.body).toEqual({ reqProp: id, before: id, after: id });
  });

  it('honours a well-formed caller-supplied id', async () => {
    const res = await request(buildApp()).get('/echo').set(REQUEST_ID_HEADER, 'client-abc.123_x');
    expect(res.headers['x-request-id']).toBe('client-abc.123_x');
    expect(res.body.after).toBe('client-abc.123_x');
  });

  it('replaces a malformed caller id rather than echoing it', async () => {
    const res = await request(buildApp()).get('/echo').set(REQUEST_ID_HEADER, 'short');
    expect(res.headers['x-request-id']).toMatch(UUID);
    const res2 = await request(buildApp()).get('/echo').set(REQUEST_ID_HEADER, 'has spaces and <tags>');
    expect(res2.headers['x-request-id']).toMatch(UUID);
  });

  it('is echoed in the error envelope so the user can quote it', async () => {
    const res = await request(buildApp()).get('/fail').set(REQUEST_ID_HEADER, 'trace-0123456789');
    expect(res.status).toBe(404);
    expect(res.headers['x-request-id']).toBe('trace-0123456789');
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBe('trace-0123456789');
  });

  it('concurrent requests do not see each other\'s id', async () => {
    const app = buildApp();
    const [a, b] = await Promise.all([
      request(app).get('/echo').set(REQUEST_ID_HEADER, 'request-aaaaaaaa'),
      request(app).get('/echo').set(REQUEST_ID_HEADER, 'request-bbbbbbbb'),
    ]);
    expect(a.body.after).toBe('request-aaaaaaaa');
    expect(b.body.after).toBe('request-bbbbbbbb');
  });
});

describe('getRequestId outside a request', () => {
  it('is undefined (boot, schedulers)', () => {
    expect(getRequestId()).toBeUndefined();
  });
});
