// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { host, type HostMessage } from './host';

/**
 * The version the app reports is a fact about the package that is running, and
 * it has to come from the process that can read it.
 *
 * It did not. `bootstrap()` dispatched the literal `'0.1.0'`, written when
 * that was the truth and never touched again, so Settings → About went on
 * saying v0.1.0 through 0.2, 0.3 and 0.4 (user screenshot 2026-09-15). A
 * hardcoded value is not stale, it is a second source that cannot be updated.
 */

function stubApi(version: () => Promise<string>): void {
  (window as unknown as { api: unknown }).api = {
    app: { version },
    secrets: { listConfigured: async () => [] },
    workspace: { getCurrent: async () => null },
    appSettings: { get: async () => null },
  };
}

function initState(): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const off = host.subscribe((msg: HostMessage) => {
      if (msg.type === 'init') {
        off();
        resolve(msg.state as unknown as Record<string, unknown>);
      }
    });
    host.send({ type: 'request-init' });
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('host bootstrap', () => {
  it('reports the version main gives it, not one compiled into the renderer', async () => {
    stubApi(async () => '9.9.9');
    expect((await initState()).version).toBe('9.9.9');
  });

  it('says nothing rather than a number it made up when main cannot answer', async () => {
    // An empty string renders as plain "Vellum Code" in About. A fallback
    // version would be the same defect again, only harder to notice.
    stubApi(async () => {
      throw new Error('no handler');
    });
    expect((await initState()).version).toBe('');
  });
});
