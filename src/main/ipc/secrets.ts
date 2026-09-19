import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { SecretStore } from '../secrets';
import { logger } from '../core/logger';
import type { ProviderId } from '@shared/types';

/**
 * Never hand a decrypted key to the renderer — a renderer XSS (malicious
 * markdown, a compromised extension/webview) could otherwise read every
 * provider key via this channel. Return only a masked hint the UI can show
 * ("configured, ends in 1234"); the agent/stream code reads the real key
 * from SecretStore directly in the main process.
 */
function maskKey(key: string | null): string | null {
  if (!key) return null;
  const tail = key.slice(-4);
  return `${'•'.repeat(Math.min(20, Math.max(4, key.length - 4)))}${tail}`;
}

export function registerSecretsHandlers(store: SecretStore): void {

  ipcMain.handle(IPC.Secrets.SetKey, async (_e, provider: ProviderId, key: string) => {
    try {
      await store.setApiKey(provider, key);
      return true;
    } catch (err) {
      logger.error(`SetKey failed for ${provider}:`, err);
      return false;
    }
  });

  ipcMain.handle(IPC.Secrets.DeleteKey, async (_e, provider: ProviderId) => {
    try {
      await store.deleteApiKey(provider);
      return true;
    } catch (err) {
      logger.error(`DeleteKey failed for ${provider}:`, err);
      return false;
    }
  });

  ipcMain.handle(IPC.Secrets.ListConfigured, async () => {
    try {
      return await store.listConfiguredProviders();
    } catch (err) {
      logger.error('ListConfigured failed:', err);
      return [];
    }
  });




  // ── Workspace-scoped key variants ─────────────────────────────────────────


  ipcMain.handle(
    IPC.Secrets.SetWorkspaceKey,
    async (_e, provider: ProviderId, key: string, workspacePath: string) => {
      try {
        await store.setApiKey(provider, key, workspacePath);
        return true;
      } catch (err) {
        logger.error(`SetWorkspaceKey failed for ${provider}:`, err);
        return false;
      }
    }
  );

  ipcMain.handle(
    IPC.Secrets.DeleteWorkspaceKey,
    async (_e, provider: ProviderId, workspacePath: string) => {
      try {
        await store.deleteApiKey(provider, workspacePath);
        return true;
      } catch (err) {
        logger.error(`DeleteWorkspaceKey failed for ${provider}:`, err);
        return false;
      }
    }
  );

  ipcMain.handle(
    IPC.Secrets.ListWorkspaceKeys,
    async (_e, workspacePath: string) => {
      try {
        return await store.listWorkspaceScopedProviders(workspacePath);
      } catch (err) {
        logger.error('ListWorkspaceKeys failed:', err);
        return [];
      }
    }
  );
}
