import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { getProvider } from '../providers/registry';
import { SecretStore } from '../secrets';
import { logger } from '../core/logger';
import type { ProviderId } from '@shared/types';

export function registerModelsHandlers(store: SecretStore): void {
  ipcMain.handle(IPC.Models.List, async (_e, providerId: ProviderId) => {
    const provider = getProvider(providerId);
    if (!provider) return [];

    const apiKey = (await store.getApiKey(providerId)) ?? '';
    let models = provider.models;

    if (provider.fetchAvailableModels) {
      try {
        const live = await provider.fetchAvailableModels(apiKey);
        if (live.length > 0) models = live;
      } catch (err) {
        logger.warn(`fetchAvailableModels failed for ${providerId}:`, err);
      }
    }

    return models.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      contextWindow: m.contextWindow,
      inputCostPerMTok: m.inputCostPerMTok,
      outputCostPerMTok: m.outputCostPerMTok,
      supportsFunctionCalling: m.supportsFunctionCalling,
      supportsParallelToolUse: m.supportsParallelToolUse,
      freeTier: m.freeTier
    }));
  });
}
