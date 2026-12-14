/**
 * ToastViewport — renders the ToastProvider's queue (analysis F7).
 *
 * Errors are assertive live regions so screen readers hear them; successes
 * are polite. An error that came from the API shows its request id so a
 * user can quote it to support and it lands on the exact server log line.
 * The legacy per-component ErrorToast/SuccessToast stay for callers that
 * manage their own state; new code should reach for useToast().
 */

import { AlertCircle, CheckCircle2, Copy, X } from 'lucide-react';
import type { Toast } from '../../contexts/ToastContext';
import { ignoreError } from '../../utils/errorHelpers';

interface ToastViewportProps {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}

const STYLES = {
  error: {
    shell: 'bg-red-50 dark:bg-red-900/50 border-red-200 dark:border-red-800',
    text: 'text-red-800 dark:text-red-200',
    icon: 'text-red-500 dark:text-red-400',
    hover: 'hover:bg-red-100 dark:hover:bg-red-800',
  },
  success: {
    shell: 'bg-green-50 dark:bg-green-900/50 border-green-200 dark:border-green-800',
    text: 'text-green-800 dark:text-green-200',
    icon: 'text-green-500 dark:text-green-400',
    hover: 'hover:bg-green-100 dark:hover:bg-green-800',
  },
} as const;

function copyRequestId(requestId: string) {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return;
  navigator.clipboard
    .writeText(requestId)
    .catch((err: unknown) => ignoreError(err, 'clipboard write refused; the id is still visible on screen'));
}

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-4 right-4 z-50 flex w-full max-w-md flex-col gap-2 pointer-events-none"
      data-testid="toast-viewport"
    >
      {toasts.map((toast) => {
        const style = STYLES[toast.kind];
        const Icon = toast.kind === 'error' ? AlertCircle : CheckCircle2;
        return (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
            aria-atomic="true"
            data-testid={`toast-${toast.kind}`}
            className={`pointer-events-auto animate-slide-in-right rounded-xl border p-4 shadow-lg backdrop-blur-sm ${style.shell}`}
          >
            <div className="flex items-start gap-3">
              <Icon className={`mt-0.5 h-5 w-5 flex-shrink-0 ${style.icon}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${style.text}`}>{toast.message}</p>
                {toast.requestId && (
                  <p className={`mt-1 flex items-center gap-1 text-xs opacity-80 ${style.text}`}>
                    <span>Reference</span>
                    <code className="font-mono" data-testid="toast-request-id">
                      {toast.requestId}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyRequestId(toast.requestId!)}
                      className={`rounded p-0.5 transition-colors ${style.hover}`}
                      aria-label="Copy reference id"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className={`flex-shrink-0 rounded-lg p-1 transition-colors ${style.hover}`}
                aria-label="Dismiss notification"
              >
                <X className={`h-4 w-4 ${style.icon}`} aria-hidden="true" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default ToastViewport;
