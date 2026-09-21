/**
 * mcp-loader — headless `MCPManager` boot for the CLI. The manager
 * accepts a BrowserWindow in the Electron app for broadcasting status
 * updates; here we pass our electron-stub's no-op window so the
 * existing code paths work unchanged.
 *
 * Both config files, MERGED, the project winning a name clash — that is
 * `MCPManager.loadConfig`'s own rule since 2026-09-14, and this header
 * described the priority it replaced ("workspace preferred, userData as a
 * fallback") for a week after. `<userData>` is `~/.vellum/cli` under the
 * electron stub, never `os.tmpdir`, which the same header also claimed.
 *
 * A failure is REPORTED rather than zeroed: `vellum doctor` is the one
 * command whose job is to say what is wrong, and `mcp 0/0` read as a clean
 * machine on every published install until the bundling fix landed.
 */

import { loadMain } from './main-modules';

export interface CliMcpSummary {
  serverCount: number;
  connectedCount: number;
  toolCount: number;
  manager: unknown | null;
  /** Why nothing was measured, or null when it was. */
  failure: string | null;
}

export async function loadMcpHeadless(workspace: string): Promise<CliMcpSummary> {
  try {
    const { MCPManager } = (await loadMain('mcp/manager.ts')) as {
      MCPManager: new (mainWindow: unknown) => {
        loadConfig(root?: string | null): Promise<void>;
        startAll(): Promise<void>;
        getStatuses(): Array<{ name: string; state: string; toolCount: number }>;
      };
    };

    // BrowserWindow stub — we already provide a class in electron-stub
    // but constructing it via `import('electron')` here would be brittle
    // (mocks aren't always wired). A bare object with the few methods
    // MCPManager touches is enough.
    const stubWindow = {
      isDestroyed: () => false,
      webContents: { send: () => {} },
      on: () => stubWindow,
    } as unknown;

    const manager = new MCPManager(stubWindow);
    await manager.loadConfig(workspace);
    await manager.startAll();

    const statuses = manager.getStatuses();
    return {
      serverCount: statuses.length,
      connectedCount: statuses.filter((s) => s.state === 'connected').length,
      toolCount: statuses.reduce((sum, s) => sum + s.toolCount, 0),
      manager,
      failure: null,
    };
  } catch (err) {
    return {
      serverCount: 0,
      connectedCount: 0,
      toolCount: 0,
      manager: null,
      failure: err instanceof Error ? err.message : String(err),
    };
  }
}
