import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ApiServerStatus } from '@shared/types';
import type { ApiServer } from '../api-server/server';
import { logger } from '../core/logger';

const DEFAULT_PORT = 3839;

export function registerApiServerHandlers(server: ApiServer): void {
  ipcMain.handle(IPC.ApiServer.Status, (): ApiServerStatus => {
    return server.status();
  });

  ipcMain.handle(IPC.ApiServer.Start, async (_e, port?: number): Promise<ApiServerStatus> => {
    const targetPort = Number.isFinite(port) && (port as number) > 0 ? (port as number) : DEFAULT_PORT;
    try {
      return await server.start(targetPort);
    } catch (err) {
      logger.error('[api-server] start failed:', err);
      const raw = err instanceof Error ? err.message : String(err);
      // Surface a friendlier hint for the common EADDRINUSE case.
      const friendly = /EADDRINUSE|address already in use/i.test(raw)
        ? `Port ${targetPort} is already in use. Try /serve <other-port>, or stop the conflicting process.`
        : `Failed to start API server on port ${targetPort}: ${raw}`;
      throw new Error(friendly);
    }
  });

  ipcMain.handle(IPC.ApiServer.Stop, async (): Promise<ApiServerStatus> => {
    return server.stop();
  });
}
