/**
 * authRoutes — which routes sit behind the 20-per-15-minute auth limiter (OF-38).
 *
 * The limiter used to be `router.use(authLimiter)` — every /auth/* route,
 * including /refresh (called on every full page load), /me (called right
 * after it) and /logout (the idle timer). Ten reloads inside one window
 * locked the real user out of login, and a rate-limited /logout left the
 * refresh cookie alive so "Sign out" silently failed (QA 2026-09-01 D-1, D-3).
 * Session-maintenance routes are not brute-forceable and are exempt; the
 * credential-bearing routes are not.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const mocks = vi.hoisted(() => ({
  authLimiter: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  strictAuthLimiter: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  emailActionLimiter: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));

vi.mock('../middleware/rateLimiter.js', () => ({
  authLimiter: mocks.authLimiter,
  strictAuthLimiter: mocks.strictAuthLimiter,
  emailActionLimiter: mocks.emailActionLimiter,
}));

// Every controller handler just answers 200 — this file tests route wiring,
// not behaviour. A Proxy covers whichever named exports the router imports.
vi.mock('../controllers/authController.js', () => {
  const ok = (_req: express.Request, res: express.Response) => res.json({ success: true });
  // Only answer for real named-export lookups. Vitest probes `then` on a mocked
  // module (thenable check) and `default`/`__esModule`; answering those with the
  // handler makes the module "thenable" and it gets CALLED with (resolve, reject).
  const isExportName = (prop: string | symbol): prop is string =>
    typeof prop === 'string' && !['then', 'default', '__esModule'].includes(prop);
  // vitest validates each named import with `prop in module`, so the `has`
  // trap must agree with `get`.
  return new Proxy(
    {},
    {
      has: (_target, prop) => isExportName(prop),
      get: (_target, prop) => (isExportName(prop) ? ok : undefined),
    },
  );
});

vi.mock('../middleware/auth.js', () => ({
  authenticate: (_req: unknown, _res: unknown, next: () => void) => next(),
  optionalAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock('../middleware/validation.js', () => ({
  validate: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  schemas: {
    auth: new Proxy({}, { get: (_target, prop) => (typeof prop === 'string' && prop !== 'then' ? {} : undefined) }),
  },
}));

vi.mock('../middleware/errorHandler.js', () => ({
  asyncHandler: (fn: express.RequestHandler) => fn,
}));

import authRouter from './authRoutes.js';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  return app;
}

describe('authRoutes — auth limiter scope', () => {
  beforeEach(() => {
    mocks.authLimiter.mockClear();
    mocks.strictAuthLimiter.mockClear();
    mocks.emailActionLimiter.mockClear();
  });

  // The strict limiter counts only FAILED requests, and these two handlers
  // always answer 200 (so they cannot be used to probe for accounts) — behind
  // it they were never limited at all. They need the limiter that counts every
  // request, in a bucket failed sign-ins do not share.
  it.each([
    ['/auth/forgot-password'],
    ['/auth/resend-verification'],
  ])('post %s — sends an email — is behind the every-request email limiter', async (path) => {
    const app = buildApp();
    const res = await request(app).post(path).send({ email: 'someone@example.com' });

    expect(res.status).toBe(200);
    expect(mocks.emailActionLimiter).toHaveBeenCalledTimes(1);
    expect(mocks.strictAuthLimiter).not.toHaveBeenCalled();
  });

  it.each([
    ['post', '/auth/refresh'],
    ['get', '/auth/me'],
    ['post', '/auth/logout'],
    ['post', '/auth/logout-all'],
  ])('%s %s — session maintenance — does NOT consume the auth-limiter budget', async (method, path) => {
    const app = buildApp();
    const res = await (method === 'get' ? request(app).get(path) : request(app).post(path).send({}));

    expect(res.status).toBe(200);
    expect(mocks.authLimiter).not.toHaveBeenCalled();
  });

  it.each([
    ['/auth/login'],
    ['/auth/register'],
    ['/auth/forgot-password'],
    ['/auth/reset-password'],
  ])('post %s — credential-bearing — IS behind the auth limiter', async (path) => {
    const app = buildApp();
    const res = await request(app).post(path).send({});

    expect(res.status).toBe(200);
    expect(mocks.authLimiter).toHaveBeenCalledTimes(1);
  });

  it('keeps the strict (failed-only) limiter on login', async () => {
    const app = buildApp();
    await request(app).post('/auth/login').send({});

    expect(mocks.strictAuthLimiter).toHaveBeenCalledTimes(1);
  });
});
