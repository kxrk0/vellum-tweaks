import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { SecretStore } from '../secrets';
import { logger } from '../core/logger';
import type { ProviderId } from '@shared/types';

export function registerSecretsHandlers(store: SecretStore): void {
  ipcMain.handle(IPC.Secrets.GetKey, async (_e, provider: ProviderId) => {
    try {
      return await store.getApiKey(provider);
    } catch (err) {
      logger.error(`GetKey failed for ${provider}:`, err);
      return null;
    }
  });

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

  ipcMain.handle(IPC.Secrets.GetGeneric, async (_e, key: string) => {
    try {
      return await store.getKey(key);
    } catch (err) {
      logger.error(`GetGeneric failed for ${key}:`, err);
      return null;
    }
  });

  ipcMain.handle(IPC.Secrets.SetGeneric, async (_e, key: string, value: string) => {
    try {
      await store.setKey(key, value);
      return true;
    } catch (err) {
      logger.error(`SetGeneric failed for ${key}:`, err);
      return false;
    }
  });

  ipcMain.handle(IPC.Secrets.DeleteGeneric, async (_e, key: string) => {
    try {
      await store.deleteKey(key);
      return true;
    } catch (err) {
      logger.error(`DeleteGeneric failed for ${key}:`, err);
      return false;
    }
  });
}
