import { useEffect, useState, useCallback } from 'react';
import { AlertTriangle, Wrench, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import type { WatcherErrorEvent } from '@shared/types';

/* ── single toast entry ───────────────────────────────────────────────────── */

interface ToastEntry extends WatcherErrorEvent {
  toastId: string;
  visible: boolean;
}

let _toastSeq = 0;
function nextToastId(): string {
  return `wt-${++_toastSeq}`;
}

/* ── WatcherToast ─────────────────────────────────────────────────────────── */

/** Renders a fixed bottom-right stack of amber error chips from the build watcher. */
export function WatcherToast() {
  const tt = useT();
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  // Close the watch → fix loop (Cline register): drop the error into the
  // composer as a fix request. Fill, don't send — the user stays in charge
  // of what reaches the agent.
  const fixWithAgent = useCallback((toast: ToastEntry) => {
    const text = [
      'The build watcher caught this error — investigate and fix it:',
      '',
      toast.location ? `Location: ${toast.location}` : null,
      toast.message,
    ].filter((l): l is string => l !== null).join('\n');
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
  }, []);

  useEffect(() => {
    const unsub = window.api.watcher.onErrorDetected((event) => {
      const toastId = nextToastId();
      const entry: ToastEntry = { ...event, toastId, visible: true };

      setToasts((prev) => {
        // Cap at 5 visible toasts; drop oldest.
        const next = [...prev, entry];
        return next.slice(-5);
      });

      // Auto-dismiss after 8 s.
      setTimeout(() => {
        setToasts((prev) =>
          prev.map((t) => (t.toastId === toastId ? { ...t, visible: false } : t))
        );
        // Remove from DOM after fade.
        setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.toastId !== toastId));
        }, 250);
      }, 8000);
    });

    return unsub;
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) =>
      prev.map((t) => (t.toastId === id ? { ...t, visible: false } : t))
    );
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.toastId !== id));
    }, 250);
  }, []);

  if (toasts.length === 0) return null;

  return (
    // Bottom-LEFT: the general ToastOverlay owns bottom-right (z-1100) and
    // was stamping over these chips. Watcher errors are a monitoring family,
    // not action feedback — they get their own corner.
    <div className="fixed bottom-4 left-4 z-50 flex flex-col-reverse items-start gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.toastId}
          className={cn(
            'vlm-watcher-toast',
            'flex max-w-[360px] items-start gap-2 rounded-lg border px-3 py-2.5',
            'border-[rgba(245,166,35,0.28)] bg-[rgba(245,166,35,0.08)]',
            'shadow-[0_4px_16px_-4px_rgba(0,0,0,0.6)]',
            'transition-all duration-200',
            toast.visible ? 'translate-x-0 opacity-100' : 'translate-x-4 opacity-0'
          )}
          role="alert"
        >
          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-[var(--warning)]" />

          <div className="min-w-0 flex-1">
            {toast.location && (
              <p className="mb-0.5 truncate font-mono text-[10.5px] text-[var(--warning)]">
                {toast.location}
              </p>
            )}
            <p className="line-clamp-2 text-[11.5px] leading-snug text-[var(--text-secondary)]">
              {toast.message}
            </p>
          </div>

          <button
            type="button"
            onClick={() => { fixWithAgent(toast); dismiss(toast.toastId); }}
            title={tt('watcher.fixTitle')}
            className={cn(
              'inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5',
              'text-[10.5px] font-medium text-[var(--warning)]',
              'hover:bg-[rgba(245,166,35,0.14)]',
              'transition-colors duration-120 focus-visible:outline-none'
            )}
          >
            <Wrench size={10} />
            {tt('watcher.fix')}
          </button>
          <button
            type="button"
            onClick={() => dismiss(toast.toastId)}
            aria-label="Dismiss"
            className={cn(
              'grid h-5 w-5 shrink-0 place-items-center rounded',
              'text-[var(--text-muted)] hover:text-[var(--text-secondary)]',
              'transition-colors duration-120 focus-visible:outline-none'
            )}
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
