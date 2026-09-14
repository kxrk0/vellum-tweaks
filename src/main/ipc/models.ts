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
      // The composer's image guard reads this. Dropped here, it had nothing to
      // consult and guessed from the model id.
      supportsVision: m.supportsVision,
      freeTier: m.freeTier
    }));
  });

  ipcMain.handle(
    IPC.Models.ValidateKey,
    async (
      _e,
      providerId: ProviderId,
      key: string,
    ): Promise<{ valid: boolean; error?: string }> => {
      const provider = getProvider(providerId);
      // No probe available → can't disprove the key; treat as acceptable so we
      // never block a legitimately-configured provider behind a missing check.
      if (!provider || !provider.validateKey) return { valid: true };
      try {
        return await provider.validateKey(key);
      } catch (err) {
        logger.warn(`validateKey failed for ${providerId}:`, err);
        return { valid: false, error: err instanceof Error ? err.message : 'Validation failed' };
      }
    },
  );
}
