import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IPC } from '@shared/ipc-channels';
import type { VerifyConfig } from '@shared/types';

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (..._args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
    on: vi.fn(),
  },
}));

const handlers = new Map<string, (..._args: unknown[]) => unknown>();
const _event = {} as Electron.IpcMainInvokeEvent;

function makeRunner() {
  return {
    getConfig: vi.fn((): VerifyConfig => ({
      enabled: true,
      stages: [],
      blockOnFail: false,
    })),
    setConfig: vi.fn(),
    run: vi.fn(async (_paths?: string[]) => []),
    cancel: vi.fn(),
  };
}

describe('registerVerifyHandlers', () => {
  let runner: ReturnType<typeof makeRunner>;

  beforeEach(async () => {
    handlers.clear();
    vi.resetModules();
    runner = makeRunner();
    const { registerVerifyHandlers } = await import('./verify');
    registerVerifyHandlers(runner as never);
  });

  it('registers all four expected channels', () => {
    expect(handlers.has(IPC.Verify.Run)).toBe(true);
    expect(handlers.has(IPC.Verify.Cancel)).toBe(true);
    expect(handlers.has(IPC.Verify.GetConfig)).toBe(true);
    expect(handlers.has(IPC.Verify.SetConfig)).toBe(true);
  });

  it('IPC.Verify.GetConfig returns runner.getConfig()', () => {
    const result = handlers.get(IPC.Verify.GetConfig)?.(_event);
    expect(runner.getConfig).toHaveBeenCalledOnce();
    expect(result).toEqual({ enabled: true, stages: [], blockOnFail: false });
  });

  it('IPC.Verify.SetConfig calls runner.setConfig with the supplied config', () => {
    const cfg: VerifyConfig = { enabled: false, stages: [], blockOnFail: true };
    handlers.get(IPC.Verify.SetConfig)?.(_event, cfg);
    expect(runner.setConfig).toHaveBeenCalledOnce();
    expect(runner.setConfig).toHaveBeenCalledWith(cfg);
  });

  it('IPC.Verify.Run calls runner.run with the provided file paths and returns its result', async () => {
    const paths = ['src/foo.ts', 'src/bar.ts'];
    await handlers.get(IPC.Verify.Run)?.(_event, paths);
    expect(runner.run).toHaveBeenCalledWith(paths);
  });

  it('IPC.Verify.Run passes undefined when no paths arg given', async () => {
    await handlers.get(IPC.Verify.Run)?.(_event);
    expect(runner.run).toHaveBeenCalledWith(undefined);
  });

  it('IPC.Verify.Cancel calls runner.cancel()', () => {
    handlers.get(IPC.Verify.Cancel)?.(_event);
    expect(runner.cancel).toHaveBeenCalledOnce();
  });

  it('IPC.Verify.Cancel returns undefined (fire-and-forget)', () => {
    const result = handlers.get(IPC.Verify.Cancel)?.(_event);
    expect(result).toBeUndefined();
  });
});
