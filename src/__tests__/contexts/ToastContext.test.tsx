/**
 * ToastProvider — the single notification path (analysis F7).
 *
 * A failed API request becomes a toast with the request id, without the
 * calling component doing anything; the same failure reported twice in
 * quick succession shows once; dismiss and auto-dismiss both remove it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToastProvider, useToast } from '../../contexts/ToastContext';
import { apiFetch } from '../../services/api/client';

function Probe() {
  const { notifyError, notifySuccess } = useToast();
  return (
    <div>
      <button onClick={() => notifyError({ message: 'Save failed', status: 500, requestId: 'req-123' })}>
        error
      </button>
      <button onClick={() => notifySuccess('Saved')}>success</button>
      <button
        onClick={() => {
          // The component does nothing with the failure — that is the case
          // the provider exists for.
          void apiFetch('/things', { method: 'POST' }).catch(() => undefined);
        }}
      >
        call api
      </button>
    </div>
  );
}

function renderProbe() {
  return render(
    <ToastProvider>
      <Probe />
    </ToastProvider>
  );
}

describe('ToastProvider', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows an error toast with the request id and dismisses it', () => {
    renderProbe();
    fireEvent.click(screen.getByText('error'));
    expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
    expect(screen.getByTestId('toast-request-id')).toHaveTextContent('req-123');

    fireEvent.click(screen.getByLabelText('Dismiss notification'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a success toast as a polite status', () => {
    renderProbe();
    fireEvent.click(screen.getByText('success'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });

  it('collapses the same failure reported twice within the window', () => {
    renderProbe();
    fireEvent.click(screen.getByText('error'));
    fireEvent.click(screen.getByText('error'));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('a failed API request surfaces without the caller doing anything', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req-api-1' },
      })
    );
    renderProbe();
    await act(async () => {
      fireEvent.click(screen.getByText('call api'));
      await Promise.resolve();
    });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('toast-request-id')).toHaveTextContent('req-api-1');
  });

  it('auto-dismisses', () => {
    vi.useFakeTimers();
    renderProbe();
    fireEvent.click(screen.getByText('success'));
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('useToast outside the provider is a programming error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/within a ToastProvider/);
    spy.mockRestore();
  });
});
