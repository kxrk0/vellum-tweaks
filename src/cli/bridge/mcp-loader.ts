/**
 * mcp-loader — headless `MCPManager` boot for the CLI. The manager
 * accepts a BrowserWindow in the Electron app for broadcasting status
 * updates; here we pass our electron-stub's no-op window so the
 * existing code paths work unchanged.
 *
 * Config priority (mirrors the renderer):
 *   1. `<workspace>/.vellum/mcp.json`  — preferred (per-project)
 *   2. `<userData>/mcp.json`           — global fallback (our stub
 *                                        returns os.tmpdir for userData;
 *                                        callers can still wire one up
 *                                        explicitly via env var)
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';

export interface CliMcpSummary {
  serverCount: number;
  connectedCount: number;
  toolCount: number;
  manager: unknown | null;
}

export async function loadMcpHeadless(workspace: string): Promise<CliMcpSummary> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const mainDir = path.resolve(__dirname, '..', '..', 'main');

  function urlFor(rel: string): string {
    return new URL(
      'file:///' + path.join(mainDir, rel).replace(/\\/g, '/')
    ).href;
  }

  try {
    const { MCPManager } = (await import(urlFor('mcp/manager.ts'))) as {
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
    };
  } catch {
    return { serverCount: 0, connectedCount: 0, toolCount: 0, manager: null };
  }
}
