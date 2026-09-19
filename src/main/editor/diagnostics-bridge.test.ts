import { describe, it, expect, vi } from 'vitest';

const handlers = new Map<string, (e: unknown, payload: unknown) => void>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, cb: (e: unknown, payload: unknown) => void) => {
      handlers.set(channel, cb);
    },
  },
  BrowserWindow: class {},
}));

import { DiagnosticsBridge } from './diagnostics-bridge';
import { IPC } from '@shared/ipc-channels';
import type { BrowserWindow } from 'electron';

/**
 * The timeout resolved `[]`, which reads exactly like "nothing is wrong" —
 * and since nothing in the renderer had ever subscribed to the request, that
 * was the answer every `@problems` got, three seconds late.
 */
function bridgeOverWindow(): DiagnosticsBridge {
  const win = {
    isDestroyed: () => false,
    webContents: { send: () => {} },
    on: () => {},
  } as unknown as BrowserWindow;
  return new DiagnosticsBridge(win);
}

describe('DiagnosticsBridge.collect', () => {
  it('reports an unanswered request as unanswered, not as clean', async () => {
    vi.useFakeTimers();
    try {
      const bridge = bridgeOverWindow();
      const pending = bridge.collect();
      await vi.advanceTimersByTimeAsync(4000);
      await expect(pending).resolves.toEqual({ answered: false, markers: [], inspectedFiles: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes the answer through, scope included', async () => {
    const bridge = bridgeOverWindow();
    const pending = bridge.collect();
    // The renderer answers the one request in flight.
    const respond = handlers.get(IPC.Diagnostics.Response)!;
    const id = [...(bridge as unknown as { pending: Map<string, unknown> }).pending.keys()][0]!;
    respond(null, {
      id,
      markers: [{ path: 'a.ts', line: 1, col: 1, severity: 'error', message: 'boom' }],
      inspectedFiles: 3,
    });

    await expect(pending).resolves.toMatchObject({ answered: true, inspectedFiles: 3 });
  });

  it('a destroyed window is not an answer either', async () => {
    const win = {
      isDestroyed: () => true,
      webContents: { send: () => {} },
      on: () => {},
    } as unknown as BrowserWindow;
    const bridge = new DiagnosticsBridge(win);
    await expect(bridge.collect()).resolves.toEqual({
      answered: false,
      markers: [],
      inspectedFiles: 0,
    });
  });
});
