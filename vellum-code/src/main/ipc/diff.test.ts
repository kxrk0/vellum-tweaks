import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IPC } from '@shared/ipc-channels';
import type { DiffResponsePayload } from '@shared/types';

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (..._args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
    on: vi.fn(),
  },
}));

// handlers map must be declared before the mock factory runs
const handlers = new Map<string, (..._args: unknown[]) => unknown>();

const _event = {} as Electron.IpcMainInvokeEvent;

describe('registerDiffHandlers', () => {
  let queue: { resolve: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    handlers.clear();
    vi.resetModules();
    queue = { resolve: vi.fn() };
    const { registerDiffHandlers } = await import('./diff');
    registerDiffHandlers(queue as never);
  });

  it('registers IPC.Diff.Response channel', () => {
    expect(handlers.has(IPC.Diff.Response)).toBe(true);
  });

  it('IPC.Diff.Response forwards the full payload to queue.resolve', () => {
    const payload: DiffResponsePayload = { id: 'abc-123', decision: 'apply' };
    handlers.get(IPC.Diff.Response)?.(_event, payload);
    expect(queue.resolve).toHaveBeenCalledOnce();
    expect(queue.resolve).toHaveBeenCalledWith(payload);
  });

  it('payload with decision: reject reaches queue intact', () => {
    const payload: DiffResponsePayload = { id: 'xyz-789', decision: 'reject' };
    handlers.get(IPC.Diff.Response)?.(_event, payload);
    expect(queue.resolve).toHaveBeenCalledWith(payload);
  });

  it('payload with decision: edit and edited text reaches queue intact', () => {
    const payload: DiffResponsePayload = {
      id: 'edit-001',
      decision: 'edit',
      edited: 'const x = 42;',
    };
    handlers.get(IPC.Diff.Response)?.(_event, payload);
    expect(queue.resolve).toHaveBeenCalledWith(payload);
  });

  it('stale id (queue.resolve is a no-op stub) does not throw', () => {
    queue.resolve.mockImplementation(() => { /* no-op — simulates unknown id */ });
    const payload: DiffResponsePayload = { id: 'stale-id', decision: 'reject' };
    expect(() => handlers.get(IPC.Diff.Response)?.(_event, payload)).not.toThrow();
  });

  it('handler returns undefined (renderer needs no response value)', () => {
    const payload: DiffResponsePayload = { id: 'ret-check', decision: 'apply' };
    const result = handlers.get(IPC.Diff.Response)?.(_event, payload);
    expect(result).toBeUndefined();
  });
});
