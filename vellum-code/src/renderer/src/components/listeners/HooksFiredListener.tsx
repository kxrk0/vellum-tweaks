import { useEffect, useRef } from 'react';
import type { HookEvent } from '@shared/types';

/**
 * HooksFiredListener — side-effect-only component; renders nothing.
 *
 * Subscribes to `window.api.hooks.onFired` on mount and dispatches a
 * `vlm:toast` event so the user gets a subtle in-app notification whenever
 * a hook actually runs.
 *
 * Debounce / aggregation rule:
 *   - An 800 ms idle window is kept per listener lifecycle.
 *   - While hooks fire within that window the count accumulates and the
 *     timer resets.
 *   - When the window closes (800 ms of silence) a single toast is emitted:
 *       • 1 hook  → "Hook fired: <name> (<event>)"
 *       • 2+ hooks → "<n> hooks fired"
 */
export function HooksFiredListener() {
  // Accumulates payloads inside the current debounce window.
  const pendingRef = useRef<Array<{ hookName: string; event: HookEvent }>>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.api?.hooks?.onFired) return;

    function flush() {
      timerRef.current = null;
      const batch = pendingRef.current.splice(0);
      if (batch.length === 0) return;

      let message: string;
      if (batch.length === 1) {
        const { hookName, event } = batch[0]!;
        message = event ? `Hook fired: ${hookName} (${event})` : `Hook fired: ${hookName}`;
      } else {
        message = `${batch.length} hooks fired`;
      }

      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'info', message } })
      );
    }

    const unsub = window.api.hooks.onFired(({ hookName, event }) => {
      pendingRef.current.push({ hookName, event });
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, 800);
    });

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingRef.current = [];
      unsub();
    };
  }, []);

  return null;
}
