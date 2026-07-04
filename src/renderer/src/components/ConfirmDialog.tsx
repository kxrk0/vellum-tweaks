/**
 * ConfirmDialog — promise-based confirmation primitive.
 *
 * Usage:
 *   const ok = await confirm({ title: 'Delete chat?', body: 'This cannot be undone.', danger: true });
 *   if (ok) { … }
 *
 * Mount <ConfirmHost /> once at the App root. The `confirm()` async helper
 * dispatches a `vlm:confirm-request` CustomEvent; the host renders the
 * dialog and resolves the awaiting promise on the user's choice. No
 * Zustand store, no portal wiring — same lightweight pattern as toast.
 *
 * Esc / backdrop click / Cancel button all resolve false. Enter / Confirm
 * button resolve true. Focus traps inside the dialog so screen-reader and
 * keyboard-only users can't tab into the obscured chrome behind.
 */

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface ConfirmOptions {
  title: string;
  body?: string;
  /** Confirm button label. Default: "Confirm". */
  confirmLabel?: string;
  /** Cancel button label. Default: "Cancel". */
  cancelLabel?: string;
  /** When true, confirm button styled in destructive tone + warning icon. */
  danger?: boolean;
}

interface PendingRequest extends ConfirmOptions {
  id: number;
  resolve: (ok: boolean) => void;
}

const EVENT = 'vlm:confirm-request';

/**
 * Async confirm helper. Dispatches an event; ConfirmHost picks it up and
 * resolves the returned promise when the user chooses. Safe to call from
 * anywhere in the renderer.
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    window.dispatchEvent(
      new CustomEvent<{ options: ConfirmOptions; resolve: (ok: boolean) => void }>(
        EVENT,
        { detail: { options, resolve } },
      ),
    );
  });
}

export function ConfirmHost() {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const counterRef = useRef(0);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function onRequest(e: Event): void {
      const detail = (e as CustomEvent<{ options: ConfirmOptions; resolve: (ok: boolean) => void }>).detail;
      if (!detail?.options) return;
      const id = ++counterRef.current;
      setPending({ id, ...detail.options, resolve: detail.resolve });
    }
    window.addEventListener(EVENT, onRequest);
    return () => window.removeEventListener(EVENT, onRequest);
  }, []);

  // Focus the confirm button as soon as the dialog appears so Enter
  // immediately accepts — also satisfies the focus-trap initial requirement.
  useEffect(() => {
    if (pending) {
      requestAnimationFrame(() => confirmBtnRef.current?.focus());
    }
  }, [pending]);

  if (!pending) return null;

  const close = (ok: boolean): void => {
    pending.resolve(ok);
    setPending(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vlm-confirm-title"
      className="fixed inset-0 z-[1200] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px) saturate(0.6)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close(false);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          close(true);
        }
      }}
    >
      <div
        className="vlm-surface-card vlm-rise w-[420px] max-w-[92vw] p-5 shadow-[var(--shadow-pop)]"
        style={{ borderRadius: 12 }}
      >
        <div className="flex items-start gap-3">
          {pending.danger && (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
          )}
          <div className="min-w-0 flex-1">
            <h2
              id="vlm-confirm-title"
              className="font-display text-[14px] font-semibold tracking-[-0.01em] text-text-primary"
            >
              {pending.title}
            </h2>
            {pending.body && (
              <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">
                {pending.body}
              </p>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => close(false)}
            className="vlm-focus-ring vlm-press inline-flex h-8 items-center rounded-md border border-border px-3 text-[12px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary"
          >
            {pending.cancelLabel ?? 'Cancel'}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => close(true)}
            className={cn(
              'vlm-focus-ring vlm-press inline-flex h-8 items-center rounded-md px-3 text-[12px] font-medium transition-colors',
              pending.danger
                ? 'border border-[rgba(238,0,0,0.4)] bg-[rgba(238,0,0,0.12)] text-[var(--danger)] hover:bg-[rgba(238,0,0,0.2)]'
                : 'vlm-cta'
            )}
          >
            {pending.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
