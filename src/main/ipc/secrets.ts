import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { SecretStore } from '../secrets';
import { logger } from '../core/logger';
import type { ProviderId } from '@shared/types';

/**
 * Never hand a decrypted key to the renderer.
 *
 * A renderer XSS — malicious markdown, a compromised extension or webview —
 * could otherwise read every provider key through this namespace. So no
 * handler here returns key material: writes answer a boolean, reads answer
 * WHICH providers are configured, and the agent and stream code take the real
 * key from `SecretStore` in the main process. `secrets.test.ts` holds that by
 * calling every registered handler and looking for the key in what comes
 * back, including its last four characters.
 *
 * This header used to describe a `maskKey` helper returning "a masked hint the
 * UI can show (configured, ends in 1234)". The helper was declared here and
 * called from nowhere, and no channel provides such a hint — the desktop's
 * reveal toggle flips an input the user is TYPING into between `password` and
 * `text`, which is their own keystrokes rather than a stored secret. It is
 * gone; the CLI's `maskKey` in `bridge/secret-store.ts` is the live one, and
 * it prints to a terminal instead of crossing a bridge.
 */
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
