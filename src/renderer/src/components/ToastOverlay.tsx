/**
 * ToastOverlay — transient notifications, stacked centred just above the
 * composer (mock v4, 2026-09-05): a toast answers something the reader did
 * at the composer — undo, copy, a queued message — so it appears where their
 * eyes already are, not in the far corner of a 1480px window.
 *
 * Listens for `vlm:toast` CustomEvents anywhere in the renderer:
 *   window.dispatchEvent(
 *     new CustomEvent('vlm:toast', {
 *       detail: { tone: 'success' | 'error' | 'info', message: 'Saved.' }
 *     })
 *   );
 *
 * Each toast auto-dismisses after 4 s. Click anywhere on a toast to dismiss
 * it early. Multiple toasts stack vertically newest-on-top.
 *
 * Intentionally framework-agnostic — no toaster lib, no zustand store, no
 * cross-component coupling. The CustomEvent channel is the only contract.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { Check, AlertCircle, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';

type Tone = 'success' | 'error' | 'info';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: number;
  tone: Tone;
  message: string;
  /** Optional inline action button (Undo, View, etc.). */
  action?: ToastAction;
  /** True while the leaving animation plays; component is removed when it
   *  finishes so the user perceives a slide-out instead of a snap. */
  leaving?: boolean;
}

const LEAVE_MS = 180;
// Hard ceiling on visible (non-leaving) toasts. A misbehaving agent — or a
// burst of tool errors — used to stack 10+ toasts that covered most of the
// chat surface. 5 is enough headroom that legitimate paired toasts (success
// + a follow-up info, etc.) coexist without auto-trimming.
const MAX_VISIBLE = 5;

const ICONS: Record<Tone, typeof Check> = {
  success: Check,
  error: AlertCircle,
  info: Info,
};

const TONE_CLASSES: Record<Tone, string> = {
  success: 'vlm-toast-success',
  error: 'vlm-toast-error',
  info: 'vlm-toast-info',
};

// Per-tone dwell times. Errors get a longer window because users almost
// always need a beat to read them; errors with an action chip stay even
// longer so the action stays clickable. Success / info stay short because
// they're confirmations the user already expected.
const AUTODISMISS_MS = {
  success: 4000,
  info: 4000,
  error: 8000,
  errorWithAction: 12000,
} as const;

function dwellFor(tone: Tone, hasAction: boolean): number {
  if (tone === 'error') return hasAction ? AUTODISMISS_MS.errorWithAction : AUTODISMISS_MS.error;
  return AUTODISMISS_MS[tone];
}

export function ToastOverlay() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  // Counter lives in a ref so React-strict-mode double-mount doesn't reset
  // it (the previous useEffect-local closure restarted from 0 every effect
  // re-run, which produced colliding ids when two toasts queued before the
  // second effect run). Tracked timers are cleared on unmount so dangling
  // setTimeouts can't setState into a torn-down component.
  const counterRef = useRef(0);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const trackTimer = useCallback((cb: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      cb();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  // Two-phase dismiss: first flag the toast as leaving so its CSS animation
  // can run, then remove it after LEAVE_MS. Snap-removal looked jarring.
  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    trackTimer(() => {
      setToasts((list) => list.filter((t) => t.id !== id));
    }, LEAVE_MS);
  }, [trackTimer]);

  useEffect(() => {
    function onToast(e: Event): void {
      const detail = (e as CustomEvent<{ tone?: Tone; message?: string; action?: ToastAction }>).detail;
      if (!detail?.message) return;
      const tone: Tone = detail.tone ?? 'info';
      const id = ++counterRef.current;
      const next: Toast = { id, tone, message: detail.message };
      if (detail.action) next.action = detail.action;
      setToasts((list) => [next, ...list]);
      trackTimer(() => dismiss(id), dwellFor(tone, Boolean(detail.action)));
    }
    function onClearAll(): void {
      // Drop every non-leaving toast in one pass. The standard two-phase
      // dismiss path still animates each out — without it the cluster
      // snap-disappears, which feels jumpy when 4-5 are visible.
      setToasts((list) =>
        list.map((t) => (t.leaving ? t : { ...t, leaving: true }))
      );
      trackTimer(() => setToasts([]), LEAVE_MS);
    }
    window.addEventListener('vlm:toast', onToast);
    window.addEventListener('vlm:clear-toasts', onClearAll);
    return () => {
      window.removeEventListener('vlm:toast', onToast);
      window.removeEventListener('vlm:clear-toasts', onClearAll);
    };
  }, [dismiss, trackTimer]);

  // Cancel every pending timer on unmount — protects against setState-on-
  // unmounted-component warnings if the renderer is torn down with active
  // toasts (route change, soft-reload).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    };
  }, []);

  // Overflow trim: if more than MAX_VISIBLE non-leaving toasts exist, eagerly
  // dismiss the oldest ones (tail of the array — newest is at index 0). The
  // dismissed toasts still slide out gracefully via the standard two-phase
  // dismiss path.
  useEffect(() => {
    const live = toasts.filter((t) => !t.leaving);
    if (live.length <= MAX_VISIBLE) return;
    const excess = live.slice(MAX_VISIBLE);
    for (const t of excess) dismiss(t.id);
  }, [toasts, dismiss]);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-[104px] left-1/2 z-[1100] flex -translate-x-1/2 flex-col items-center gap-2 pointer-events-none"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((t) => {
        const Icon = ICONS[t.tone];
        return (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            aria-live={t.tone === 'error' ? 'assertive' : 'polite'}
            className={cn(
              'vlm-toast pointer-events-auto group flex items-start gap-2 px-3.5 py-2.5 max-w-[420px]',
              TONE_CLASSES[t.tone],
              t.leaving ? 'vlm-toast-leaving' : 'vlm-toast-entering',
            )}
          >
            <Icon size={13} className="mt-px shrink-0" aria-hidden />
            <span className="flex-1 text-[12px] leading-snug text-text-primary">
              {t.message}
            </span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  try { t.action!.onClick(); } catch { /* swallow action errors so the toast still dismisses */ }
                  dismiss(t.id);
                }}
                className="vlm-focus-ring shrink-0 rounded border border-border-faint px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-secondary hover:border-border hover:text-text-primary"
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
              title="Dismiss"
              className="vlm-focus-ring mt-px grid h-4 w-4 shrink-0 place-items-center rounded text-text-muted opacity-0 transition-opacity duration-150 group-hover:opacity-60 hover:bg-bg-overlay hover:text-text-primary hover:opacity-100"
            >
              <X size={11} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
