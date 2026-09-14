import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { MCPManager } from '../mcp/manager';
import type { MCPServerConfig, McpToolSummary } from '@shared/types';

/**
 * Register IPC handlers for MCP server management.
 * All mutations persist via MCPManager.saveConfig so the config survives
 * across app restarts.
 */
export function registerMcpHandlers(manager: MCPManager): void {
  ipcMain.handle(IPC.Mcp.ListServers, () => manager.getConfigs());

  ipcMain.handle(IPC.Mcp.SaveServer, async (_e, config: MCPServerConfig) => {
    manager.upsertServer(config);
    await manager.saveConfig(manager.getConfigs());
    if (config.enabled) {
      await manager.restart(config.name);
    } else {
      await manager.stop(config.name);
    }
  });

  ipcMain.handle(IPC.Mcp.DeleteServer, async (_e, name: string) => {
    manager.deleteServer(name);
    await manager.saveConfig(manager.getConfigs());
  });

  ipcMain.handle(IPC.Mcp.StartServer, async (_e, name: string) => {
    await manager.start(name);
  });

  ipcMain.handle(IPC.Mcp.StopServer, async (_e, name: string) => {
    await manager.stop(name);
  });

  ipcMain.handle(IPC.Mcp.RestartServer, async (_e, name: string) => {
    await manager.restart(name);
  });

  ipcMain.handle(IPC.Mcp.Statuses, () => manager.getStatuses());

  ipcMain.handle(IPC.Mcp.ListTools, (): McpToolSummary[] =>
    manager.listTools().map((t) => ({
      serverName: t.serverName,
      toolName: t.toolName,
      description: t.description,
      readOnlyHint: t.readOnlyHint
    }))
  );
}
