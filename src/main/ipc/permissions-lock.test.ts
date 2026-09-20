import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IPC } from '@shared/ipc-channels';
import type { PermissionMode } from '@shared/types';

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (..._args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
    on: vi.fn(),
  },
}));

// Declared before the mock factory runs.
const handlers = new Map<string, (..._args: unknown[]) => unknown>();
const _event = {} as Electron.IpcMainInvokeEvent;

/**
 * What the window is told after a mode change that did not happen.
 *
 * `PermissionEngine.setMode` is a deliberate silent no-op while an org policy
 * forces a mode — "Silently ignore when org policy has locked the mode", in
 * its own comment — and the engine is right to refuse. The handler then
 * broadcast the mode it had been ASKED for rather than the one the engine
 * holds, so the renderer was told the change succeeded.
 *
 * That is not the springs-back toggle CLAUDE.md describes for the Privacy
 * rows, where the merged value re-renders and the switch returns. The
 * permissions store takes the broadcast as authoritative, writes it to
 * `localStorage` and sets `mode` — so every surface reading it disagreed with
 * the engine until the next launch, when `init()` re-reads from main.
 *
 * Both directions are live and both are wrong in a way that matters. A policy
 * forcing `ask` with a user who typed `/plan` shows `plan` while the engine
 * still prompts; a policy forcing `plan` shows whatever the user last picked
 * while every write is denied. The user believes the opposite of what the
 * engine will do.
 *
 * The fix is the same line either way: broadcast what the engine HOLDS. With
 * no policy the two are identical, so nothing changes for anybody else.
 */
describe('a locked permission mode is reported as locked', () => {
  let engine: {
    mode: PermissionMode;
    locked: PermissionMode | null;
    getMode(): PermissionMode;
    setMode(m: PermissionMode): void;
  };
  let sent: Array<[string, unknown]>;

  function windowThatRecords(): unknown {
    return {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) => {
          sent.push([channel, payload]);
        },
      },
    };
  }

  beforeEach(async () => {
    handlers.clear();
    sent = [];
    vi.resetModules();
    engine = {
      mode: 'bypass-permissions',
      locked: null,
      getMode() {
        return this.mode;
      },
      setMode(m: PermissionMode) {
        // The real engine's rule, verbatim: ignore while locked.
        if (this.locked !== null) return;
        this.mode = m;
      },
    };
    const { registerPermissionHandlers } = await import('./permissions');
    registerPermissionHandlers(engine as never, () => windowThatRecords() as never);
  });

  it('broadcasts the change when nothing is forcing a mode', async () => {
    await handlers.get(IPC.Permissions.SetMode)!(_event, 'plan');
    expect(engine.getMode()).toBe('plan');
    expect(sent).toEqual([[IPC.Permissions.ModeChanged, 'plan']]);
  });

  it('broadcasts the FORCED mode when the change was refused', async () => {
    engine.locked = 'ask';
    engine.mode = 'ask';
    await handlers.get(IPC.Permissions.SetMode)!(_event, 'plan');
    expect(engine.getMode(), 'the engine changed under a lock').toBe('ask');
    expect(sent, 'the window was told a change that did not happen').toEqual([
      [IPC.Permissions.ModeChanged, 'ask'],
    ]);
  });

  it('ANSWERS the caller with the mode in force, not the one asked for', async () => {
    // The broadcast is a round trip away. `/plan` announced plan mode
    // before one could arrive, so the caller needs the answer AT THE CALL.
    engine.locked = 'ask';
    engine.mode = 'ask';
    const answered = await handlers.get(IPC.Permissions.SetMode)!(_event, 'plan');
    expect(answered, 'the caller was told its request succeeded').toBe('ask');
  });

  it('answers the new mode when the change took', async () => {
    const answered = await handlers.get(IPC.Permissions.SetMode)!(_event, 'plan');
    expect(answered).toBe('plan');
  });

  it('still answers GetMode with what the engine holds', async () => {
    engine.locked = 'plan';
    engine.mode = 'plan';
    await handlers.get(IPC.Permissions.SetMode)!(_event, 'bypass-permissions');
    expect(await handlers.get(IPC.Permissions.GetMode)!(_event)).toBe('plan');
  });

  it('says nothing when the window is gone', async () => {
    handlers.clear();
    vi.resetModules();
    const { registerPermissionHandlers } = await import('./permissions');
    registerPermissionHandlers(engine as never, () => null);
    expect(() => handlers.get(IPC.Permissions.SetMode)!(_event, 'plan')).not.toThrow();
    expect(sent).toEqual([]);
  });
});
