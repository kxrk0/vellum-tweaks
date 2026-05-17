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

interface ToastDetail {
  tone: ToastTone;
  message: string;
}

function dispatch(tone: ToastTone, message: string): void {
  if (typeof window === 'undefined') return;
  const detail: ToastDetail = { tone, message };
  window.dispatchEvent(new CustomEvent('vlm:toast', { detail }));
}

export const toast = {
  success: (message: string): void => dispatch('success', message),
  error: (message: string): void => dispatch('error', message),
  info: (message: string): void => dispatch('info', message),
  /**
   * Dispatch with explicit tone — for code that picks the tone at runtime.
   * Prefer the named helpers above where possible.
   */
  dispatch,
};
