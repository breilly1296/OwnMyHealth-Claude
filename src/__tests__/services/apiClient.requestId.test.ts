/**
 * apiFetch — request ids and the default error notification (analysis F7).
 *
 * Every failed request carries the server's X-Request-Id and is emitted once
 * through onApiError — once even when the client retried — unless the call
 * opted out or the failure belongs to a flow that renders its own error
 * (401 recovery, plan limits, auth forms).
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { apiFetch, onApiError, type ApiError, type ApiErrorContext } from '../../services/api/client';

type Listener = (err: ApiError, context: ApiErrorContext) => void;

/** Resolve to the ApiError a call rejected with; fail the test if it resolved. */
const rejection = (p: Promise<unknown>): Promise<ApiError> =>
  p.then(
    () => {
      throw new Error('expected the request to reject');
    },
    (e: ApiError) => e
  );

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const failed = (status: number, code: string, headers: Record<string, string> = {}) =>
  json(status, { success: false, error: { code, message: 'nope' } }, headers);

describe('apiFetch — request ids and error notification', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let listener: Mock<Listener>;
  let unsubscribe: () => void;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    listener = vi.fn<Listener>();
    unsubscribe = onApiError(listener);
  });

  afterEach(() => {
    unsubscribe();
    vi.unstubAllGlobals();
  });

  it('attaches the X-Request-Id header to the thrown ApiError', async () => {
    fetchMock.mockResolvedValueOnce(failed(500, 'INTERNAL_ERROR', { 'X-Request-Id': 'req-500-abc' }));
    const err = await rejection(apiFetch('/things', { method: 'POST' }));
    expect(err.status).toBe(500);
    expect(err.code).toBe('INTERNAL_ERROR');
    expect(err.requestId).toBe('req-500-abc');
  });

  it('falls back to the id in the error body when the header is absent', async () => {
    fetchMock.mockResolvedValueOnce(
      json(502, { success: false, error: { code: 'AI_PROVIDER_ERROR', message: 'x', requestId: 'req-body-1' } })
    );
    const err = await rejection(apiFetch('/things'));
    expect(err.requestId).toBe('req-body-1');
  });

  it('keeps the id when the error body is not JSON', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('<html>bad gateway</html>', { status: 502, headers: { 'X-Request-Id': 'req-html-1' } })
    );
    const err = await rejection(apiFetch('/things'));
    expect(err.code).toBe('PARSE_ERROR');
    expect(err.requestId).toBe('req-html-1');
  });

  it('emits a failed request once to onApiError, with the ApiError and the endpoint', async () => {
    fetchMock.mockResolvedValueOnce(failed(500, 'INTERNAL_ERROR', { 'X-Request-Id': 'req-emit-1' }));
    await expect(apiFetch('/things', { method: 'DELETE' })).rejects.toMatchObject({ requestId: 'req-emit-1' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ status: 500, requestId: 'req-emit-1' }),
      expect.objectContaining({ endpoint: '/things', method: 'DELETE' })
    );
  });

  it('emits once even when the client retried a short Retry-After 429 first', async () => {
    fetchMock
      .mockResolvedValueOnce(failed(429, 'RATE_LIMIT', { 'Retry-After': '0' }))
      .mockResolvedValueOnce(failed(500, 'INTERNAL_ERROR'));
    await expect(apiFetch('/things')).rejects.toMatchObject({ status: 500 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not emit for a successful request', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, data: { ok: true } }));
    await apiFetch('/things');
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not emit when the call opts out with notify: false', async () => {
    fetchMock.mockResolvedValueOnce(failed(500, 'INTERNAL_ERROR'));
    await expect(apiFetch('/things', { notify: false })).rejects.toMatchObject({ status: 500 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves 401s to the auth recovery path', async () => {
    // Original request 401s, the refresh attempt 401s too → terminal 401.
    fetchMock.mockResolvedValue(failed(401, 'UNAUTHORIZED'));
    await expect(apiFetch('/things')).rejects.toMatchObject({ status: 401 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves plan-limit 403s to the upgrade UI', async () => {
    fetchMock.mockResolvedValueOnce(
      json(403, {
        success: false,
        error: { code: 'PLAN_LIMIT_EXCEEDED', message: 'limit', limit: 5, current: 5, feature: 'x', upgradeRequired: true },
      })
    );
    await expect(apiFetch('/things')).rejects.toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves auth-form failures inline, but a failed logout is announced', async () => {
    fetchMock.mockResolvedValueOnce(failed(400, 'BAD_REQUEST'));
    await expect(apiFetch('/auth/login', { method: 'POST' })).rejects.toMatchObject({ status: 400 });
    expect(listener).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(failed(500, 'INTERNAL_ERROR', { 'X-Request-Id': 'req-logout-1' }));
    await expect(apiFetch('/auth/logout', { method: 'POST' })).rejects.toMatchObject({ status: 500 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ requestId: 'req-logout-1' });
  });

  it('announces network failures and timeouts too', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiFetch('/things')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('unsubscribing stops delivery', async () => {
    unsubscribe();
    fetchMock.mockResolvedValueOnce(failed(500, 'INTERNAL_ERROR'));
    await expect(apiFetch('/things')).rejects.toMatchObject({ status: 500 });
    expect(listener).not.toHaveBeenCalled();
    unsubscribe = () => undefined;
  });
});
