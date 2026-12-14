/**
 * ToastContext — one notification path for the whole app (analysis F7).
 *
 * Before this, a failed request was whatever the calling component chose to
 * do with it — usually a console.error and no UI state, so the QA pass found
 * five flows that showed nothing or showed success on failure. Now the API
 * client emits every failed request through `onApiError`, the provider turns
 * it into a toast that carries the server's request id, and a component only
 * has to do something *extra* when it wants inline rendering.
 *
 * Components can also call `useToast().notifyError(err)` / `notifySuccess()`
 * directly for failures that do not originate in the API client.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onApiError, type ApiError } from '../services/api/client';
import { extractErrorMessage } from '../utils/errorHelpers';
import { ToastViewport } from '../components/common/ToastViewport';

export type ToastKind = 'error' | 'success';

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  /** Server correlation id (X-Request-Id); shown so support can find the log line. */
  requestId?: string;
}

export interface ToastApi {
  toasts: Toast[];
  notifyError: (err: unknown, fallback?: string) => void;
  notifySuccess: (message: string) => void;
  dismiss: (id: number) => void;
}

const AUTO_DISMISS_MS: Record<ToastKind, number> = { error: 8000, success: 4000 };
// The same failure reported twice within this window (client emit + a
// component that also notifies) shows once.
const DEDUPE_WINDOW_MS = 3000;
const DEFAULT_ERROR_MESSAGE = 'Something went wrong. Please try again.';

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const recent = useRef(new Map<string, number>());
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
    const handle = timers.current.get(id);
    if (handle) {
      clearTimeout(handle);
      timers.current.delete(id);
    }
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string, requestId?: string) => {
      // Keyed on the message alone: the same failure reported by the API
      // client (with a request id) and by a component (without one) is one
      // toast — the first, which carries the id.
      const key = `${kind}|${message}`;
      const now = Date.now();
      const last = recent.current.get(key);
      if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return;
      recent.current.set(key, now);

      const id = nextId.current++;
      setToasts((current) => [...current, { id, kind, message, requestId }]);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), AUTO_DISMISS_MS[kind])
      );
    },
    [dismiss]
  );

  const notifyError = useCallback(
    (err: unknown, fallback: string = DEFAULT_ERROR_MESSAGE) => {
      const requestId = (err as Partial<ApiError> | null | undefined)?.requestId;
      push('error', extractErrorMessage(err, fallback), typeof requestId === 'string' ? requestId : undefined);
    },
    [push]
  );

  const notifySuccess = useCallback((message: string) => push('success', message), [push]);

  // Every failed API request lands here unless the call opted out
  // (`notify: false`) or the client's own policy excludes it (401, plan
  // limits, auth forms) — see shouldNotify in services/api/client.ts.
  useEffect(() => onApiError((err) => notifyError(err)), [notifyError]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach((handle) => clearTimeout(handle));
      pending.clear();
    };
  }, []);

  const value = useMemo<ToastApi>(
    () => ({ toasts, notifyError, notifySuccess, dismiss }),
    [toasts, notifyError, notifySuccess, dismiss]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
