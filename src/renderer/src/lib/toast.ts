/**
 * Toast dispatch helpers — type-safe wrappers around the `vlm:toast`
 * CustomEvent channel that <ToastOverlay /> listens to.
 *
 * Usage:
 *   import { toast } from '@/lib/toast';
 *   toast.success('Saved.');
 *   toast.error('Network failed.');
 *   toast.info('Reconnecting…');
 *
 * The channel itself stays untyped/framework-agnostic on purpose (any code
 * — including a plugin sandbox — can dispatch a toast without importing
 * this module). These helpers exist so renderer code doesn't repeat the
 * CustomEvent construction at every call site and gets a tone-tone-typed
 * surface.
 */

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastAction {
  /** Label shown on the inline button. Keep short — fits inside the toast. */
  label: string;
  /** Click handler. Receives no args; the toast auto-dismisses afterwards. */
  onClick: () => void;
}

export interface ToastDetail {
  tone: ToastTone;
  message: string;
  /** Optional inline action (e.g. "Undo", "View"). */
  action?: ToastAction;
}

function dispatch(tone: ToastTone, message: string, action?: ToastAction): void {
  if (typeof window === 'undefined') return;
  const detail: ToastDetail = { tone, message };
  if (action) detail.action = action;
  window.dispatchEvent(new CustomEvent('vlm:toast', { detail }));
}

export const toast = {
  success: (message: string, action?: ToastAction): void => dispatch('success', message, action),
  error:   (message: string, action?: ToastAction): void => dispatch('error', message, action),
  info:    (message: string, action?: ToastAction): void => dispatch('info', message, action),
  /**
   * Dispatch with explicit tone — for code that picks the tone at runtime.
   * Prefer the named helpers above where possible.
   */
  dispatch,
};
