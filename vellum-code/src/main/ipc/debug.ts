/**
 * debug.ts — IPC handlers for the DAP debugger.
 *
 * Single session in v1 — only one DebugSession active at a time.
 * All handlers are registered at app startup via registerDebugHandlers().
 */

import { ipcMain, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type {
  LaunchConfig,
  Breakpoint,
  DebugAdapterHint,
} from '@shared/types';
import { DebugSession } from '../debug/debug-session';
import { BreakpointStore } from '../debug/breakpoint-store';
import { resolveAdapter } from '../debug/adapter-registry';
import { listLaunchConfigs, saveLaunchConfig } from '../debug/launch-configs';
import { logger } from '../core/logger';

let activeSession: DebugSession | null = null;
const bpStore = new BreakpointStore();

function broadcast(win: BrowserWindow, channel: string, payload?: unknown): void {
  try {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  } catch {
    // window gone — discard
  }
}

export function registerDebugHandlers(win: BrowserWindow, workspaceRoot: string | null): void {
  // ── Workspace change — reload breakpoints ─────────────────────────────────

  if (workspaceRoot) {
    bpStore.load(workspaceRoot);
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.Debug.Start, async (_event, config: LaunchConfig): Promise<void> => {
    if (activeSession) {
      try { await activeSession.stop(); } catch { /* already dead */ }
      activeSession = null;
    }

    // Check adapter availability before creating session.
    const adapterInfo = resolveAdapter(config);
    if (!adapterInfo.available) {
      const hint: DebugAdapterHint = {
        type: config.type as 'node' | 'python',
        missing: 'adapter',
        installHint: adapterInfo.installHint ?? `Install a debug adapter for ${config.type}`,
      };
      broadcast(win, IPC.Debug.AdapterMissing, hint);
      return;
    }

    const session = new DebugSession(config, bpStore, {
      onState: (state) => broadcast(win, IPC.Debug.StateChanged, state),
      onStopped: (threadId, reason, filePath, line) =>
        broadcast(win, IPC.Debug.Stopped, { threadId, reason, filePath, line }),
      onOutput: (event) => broadcast(win, IPC.Debug.Output, event),
      onBreakpointChanged: (event) => broadcast(win, IPC.Debug.BreakpointChanged, event),
    });

    activeSession = session;

    try {
      await session.start();
    } catch (err) {
      logger.error('[debug] session start failed:', err);
      broadcast(win, IPC.Debug.StateChanged, {
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      activeSession = null;
    }
  });

  // ── Stop ──────────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.Debug.Stop, async (): Promise<void> => {
    if (!activeSession) return;
    try {
      await activeSession.stop();
    } catch (err) {
      logger.warn('[debug] stop failed:', err);
    } finally {
      activeSession = null;
    }
  });

  // ── Step controls ─────────────────────────────────────────────────────────

  ipcMain.handle(IPC.Debug.Continue, async (): Promise<void> => {
    await activeSession?.continue();
  });

  ipcMain.handle(IPC.Debug.StepOver, async (): Promise<void> => {
    await activeSession?.stepOver();
  });

  ipcMain.handle(IPC.Debug.StepIn, async (): Promise<void> => {
    await activeSession?.stepIn();
  });

  ipcMain.handle(IPC.Debug.StepOut, async (): Promise<void> => {
    await activeSession?.stepOut();
  });

  ipcMain.handle(IPC.Debug.Pause, async (): Promise<void> => {
    await activeSession?.pause();
  });

  // ── Breakpoints ───────────────────────────────────────────────────────────

  ipcMain.handle(
    IPC.Debug.SetBreakpoints,
    async (_event, filePath: string, breakpoints: Breakpoint[]): Promise<Breakpoint[]> => {
      if (activeSession) {
        return activeSession.setBreakpoints(filePath, breakpoints);
      }
      // No active session — just persist, return unverified.
      bpStore.setForFile(filePath, breakpoints);
      return breakpoints;
    }
  );

  // ── Inspection ────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.Debug.GetThreads, async () => {
    if (!activeSession) return [];
    try {
      return await activeSession.getThreads();
    } catch (err) {
      logger.warn('[debug] getThreads failed:', err);
      return [];
    }
  });

  ipcMain.handle(IPC.Debug.GetStackTrace, async (_event, threadId: number) => {
    if (!activeSession) return [];
    try {
      return await activeSession.getStackTrace(threadId);
    } catch (err) {
      logger.warn('[debug] getStackTrace failed:', err);
      return [];
    }
  });

  ipcMain.handle(IPC.Debug.GetScopes, async (_event, frameId: number) => {
    if (!activeSession) return [];
    try {
      return await activeSession.getScopes(frameId);
    } catch (err) {
      logger.warn('[debug] getScopes failed:', err);
      return [];
    }
  });

  ipcMain.handle(IPC.Debug.GetVariables, async (_event, reference: number) => {
    if (!activeSession) return [];
    try {
      return await activeSession.getVariables(reference);
    } catch (err) {
      logger.warn('[debug] getVariables failed:', err);
      return [];
    }
  });

  ipcMain.handle(
    IPC.Debug.Evaluate,
    async (_event, expression: string, frameId?: number) => {
      if (!activeSession) {
        return { name: expression, value: 'No active debug session', variablesReference: 0 };
      }
      try {
        return await activeSession.evaluate(expression, frameId);
      } catch (err) {
        return {
          name: expression,
          value: err instanceof Error ? err.message : String(err),
          variablesReference: 0,
        };
      }
    }
  );

  // ── Config management ─────────────────────────────────────────────────────

  ipcMain.handle(IPC.Debug.ListConfigs, (_event, root: string): LaunchConfig[] => {
    try {
      return listLaunchConfigs(root);
    } catch (err) {
      logger.warn('[debug] listConfigs failed:', err);
      return [];
    }
  });

  ipcMain.handle(
    IPC.Debug.SaveConfig,
    (_event, root: string, config: LaunchConfig): void => {
      saveLaunchConfig(root, config);
    }
  );
}

/**
 * Called by the workspace change handler in main/index.ts when the user
 * opens a new folder. Reloads the breakpoint store for the new root.
 */
export function onWorkspaceChanged(newRoot: string): void {
  bpStore.load(newRoot);
}

/**
 * Returns all persisted breakpoints for the current workspace — used by
 * the renderer's initial state hydration on page load.
 */
export function getPersistedBreakpoints(): import('@shared/types').Breakpoint[] {
  return bpStore.getAll();
}
