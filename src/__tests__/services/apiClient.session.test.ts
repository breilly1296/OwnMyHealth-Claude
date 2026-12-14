/**
 * API client — session handling around sign-in and restore.
 *
 * Two behaviours are pinned here:
 *
 * 1. A 401 from a credential endpoint is that endpoint's ANSWER ("wrong
 *    password"), not an expired session. It used to take the session-recovery
 *    path: POST /auth/refresh, then the app's whole sign-out routine, before
 *    the error reached the form — and where a refresh cookie was still valid,
 *    the wrong password was sent a second time.
 * 2. The refresh response carries the signed-in user, so restoring a session
 *    on page load is one request, and a failure to REACH the server is
 *    distinguishable from having no session.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  apiFetch,
  attemptTokenRefresh,
  getAuthToken,
  hasSessionHint,
  refreshSession,
  setOnAuthFailure,
} from '../../services/api/client';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const unauthorized = (message = 'Invalid email or password') =>
  json(401, { success: false, error: { code: 'UNAUTHORIZED', message } });

const urlsOf = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map((call) => String(call[0]));

describe('API client — session handling', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let onAuthFailure: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    onAuthFailure = vi.fn<() => void>();
    setOnAuthFailure(onAuthFailure);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setOnAuthFailure(() => {});
    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  });

  describe('credential endpoints', () => {
    it.each([
      ['/auth/login'],
      ['/auth/register'],
      ['/auth/forgot-password'],
      ['/auth/reset-password'],
      ['/auth/resend-verification'],
    ])('a 401 from %s is returned as it is: one request, no refresh, no sign-out', async (endpoint) => {
      fetchMock.mockResolvedValue(unauthorized());

      await expect(
        apiFetch(endpoint, { method: 'POST', body: '{}' }),
      ).rejects.toMatchObject({ status: 401, message: 'Invalid email or password' });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(onAuthFailure).not.toHaveBeenCalled();
    });

    it('still recovers a 401 on an ordinary endpoint with one refresh and one retry', async () => {
      fetchMock
        .mockResolvedValueOnce(unauthorized('Token expired'))
        .mockResolvedValueOnce(json(200, { success: true, data: { token: 'fresh' } }))
        .mockResolvedValueOnce(json(200, { success: true, data: { items: [] } }));

      await expect(apiFetch('/biomarkers')).resolves.toMatchObject({ success: true });

      const urls = urlsOf(fetchMock);
      expect(urls).toHaveLength(3);
      expect(urls[1]).toMatch(/\/auth\/refresh$/);
      expect(onAuthFailure).not.toHaveBeenCalled();
    });

    it('signs the user out when an ordinary 401 cannot be recovered', async () => {
      fetchMock
        .mockResolvedValueOnce(unauthorized('Token expired'))
        .mockResolvedValueOnce(unauthorized('Invalid or expired refresh token'));

      await expect(apiFetch('/biomarkers')).rejects.toMatchObject({ status: 401 });

      expect(onAuthFailure).toHaveBeenCalledTimes(1);
    });
  });

  describe('refreshSession', () => {
    it('returns the signed-in user from the refresh response and stores the token', async () => {
      const user = { id: 'u1', email: 'someone@example.com', role: 'PATIENT' };
      fetchMock.mockResolvedValue(json(200, { success: true, data: { token: 'fresh-token', user } }));

      await expect(refreshSession()).resolves.toEqual({ ok: true, user });
      expect(getAuthToken()).toBe('fresh-token');
    });

    it('copes with an API that does not send the user', async () => {
      fetchMock.mockResolvedValue(json(200, { success: true, data: { token: 'fresh-token' } }));

      await expect(refreshSession()).resolves.toEqual({ ok: true, user: undefined });
    });

    it('reports "no session" for a rejected refresh', async () => {
      fetchMock.mockResolvedValue(unauthorized('Refresh token not provided'));

      await expect(refreshSession()).resolves.toEqual({ ok: false, unreachable: false });
      expect(getAuthToken()).toBeNull();
    });

    it.each([
      ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['a server error', () => Promise.resolve(json(503, { success: false }))],
    ])('reports "unreachable" for %s', async (_label, respond) => {
      fetchMock.mockImplementation(respond);

      await expect(refreshSession()).resolves.toEqual({ ok: false, unreachable: true });
    });

    it('is bounded: the request carries an abort signal', async () => {
      fetchMock.mockResolvedValue(json(200, { success: true, data: { token: 't' } }));

      await refreshSession();

      // It gates the first paint and used to have no limit at all.
      expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    });

    it('shares one request between concurrent callers (the token is single-use)', async () => {
      fetchMock.mockResolvedValue(json(200, { success: true, data: { token: 't' } }));

      const [a, b] = await Promise.all([refreshSession(), attemptTokenRefresh()]);

      expect(a.ok).toBe(true);
      expect(b).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('hasSessionHint', () => {
    it('is false without the csrf cookie and true with it', () => {
      expect(hasSessionHint()).toBe(false);

      document.cookie = 'csrf_token=abc123; path=/';
      expect(hasSessionHint()).toBe(true);
    });

    it('is not fooled by a cookie whose name merely ends the same way', () => {
      document.cookie = 'notcsrf_token=abc123; path=/';

      expect(hasSessionHint()).toBe(false);

      document.cookie = 'notcsrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });
  });
});
