/**
 * apiFetch 429 policy (OF-38).
 *
 * A blind retry against a fixed-window limiter can never succeed — it only
 * multiplies every click into 3-4 counted attempts and holds the UI for
 * seconds. The rule is: retry only on a server-supplied, SHORT Retry-After;
 * never on an /auth/* route, where each retry is one more attempt against the
 * limiter that just refused it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiFetch } from '../../services/api/client';

const limited = (headers: Record<string, string> = {}) =>
  new Response(
    JSON.stringify({
      success: false,
      error: { code: 'AUTH_RATE_LIMIT_EXCEEDED', message: 'Too many attempts' },
    }),
    { status: 429, headers: { 'Content-Type': 'application/json', ...headers } },
  );

const ok = () =>
  new Response(JSON.stringify({ success: true, data: { items: [] } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

describe('apiFetch — 429 handling', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never retries a 429 from an /auth/* route, even with a short Retry-After', async () => {
    fetchMock.mockResolvedValue(limited({ 'Retry-After': '0' }));

    await expect(
      apiFetch('/auth/login', { method: 'POST', body: '{}' }),
    ).rejects.toMatchObject({ status: 429 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a non-auth 429 when the server supplies a short Retry-After', async () => {
    fetchMock.mockResolvedValueOnce(limited({ 'Retry-After': '0' })).mockResolvedValueOnce(ok());

    const result = await apiFetch('/biomarkers');

    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry when Retry-After is long — surfaces the 429 immediately', async () => {
    fetchMock.mockResolvedValue(limited({ 'Retry-After': '900' }));

    await expect(apiFetch('/biomarkers')).rejects.toMatchObject({ status: 429 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does NOT retry blindly when there is no Retry-After at all', async () => {
    fetchMock.mockResolvedValue(limited());

    await expect(apiFetch('/settings/export-data')).rejects.toMatchObject({ status: 429 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('caps short-Retry-After retries at three', async () => {
    fetchMock.mockResolvedValue(limited({ 'Retry-After': '0' }));

    await expect(apiFetch('/biomarkers')).rejects.toMatchObject({ status: 429 });

    // 1 original + 3 retries
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
