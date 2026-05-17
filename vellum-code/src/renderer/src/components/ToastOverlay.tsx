/**
 * ToastOverlay — bottom-right stack of transient notifications.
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

import { useEffect, useState, useCallback } from 'react';
import { Check, AlertCircle, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';

type Tone = 'success' | 'error' | 'info';

interface Toast {
  id: number;
  tone: Tone;
  message: string;
  /** True while the leaving animation plays; component is removed when it
   *  finishes so the user perceives a slide-out instead of a snap. */
  leaving?: boolean;
}

const LEAVE_MS = 180;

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

const AUTODISMISS_MS = 4000;

export function ToastOverlay() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  // Two-phase dismiss: first flag the toast as leaving so its CSS animation
  // can run, then remove it after LEAVE_MS. Snap-removal looked jarring.
  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => {
      setToasts((list) => list.filter((t) => t.id !== id));
    }, LEAVE_MS);
  }, []);

  useEffect(() => {
    let counter = 0;
    function onToast(e: Event): void {
      const detail = (e as CustomEvent<{ tone?: Tone; message?: string }>).detail;
      if (!detail?.message) return;
      const tone: Tone = detail.tone ?? 'info';
      const id = ++counter;
      setToasts((list) => [{ id, tone, message: detail.message! }, ...list]);
      setTimeout(() => dismiss(id), AUTODISMISS_MS);
    }
    window.addEventListener('vlm:toast', onToast);
    return () => window.removeEventListener('vlm:toast', onToast);
  }, [dismiss]);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[1100] flex flex-col gap-2 pointer-events-none"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((t) => {
        const Icon = ICONS[t.tone];
        return (
          <button
            key={t.id}
            type="button"
            role={t.tone === 'error' ? 'alert' : 'status'}
            aria-live={t.tone === 'error' ? 'assertive' : 'polite'}
            onClick={() => dismiss(t.id)}
            className={cn(
              'vlm-toast vlm-focus-ring pointer-events-auto group flex items-start gap-2 px-3.5 py-2.5 max-w-[420px] text-left',
              TONE_CLASSES[t.tone],
              t.leaving ? 'vlm-toast-leaving' : 'vlm-toast-entering',
            )}
            title="Click to dismiss"
          >
            <Icon size={13} className="mt-px shrink-0" aria-hidden />
            <span className="flex-1 text-[12px] leading-snug text-text-primary">
              {t.message}
            </span>
            <X
              size={11}
              aria-hidden
              className="mt-px shrink-0 opacity-0 transition-opacity duration-150 group-hover:opacity-60"
            />
          </button>
        );
      })}
    </div>
  );
}
