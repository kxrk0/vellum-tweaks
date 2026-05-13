import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ipcMain, app } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { EmbedderConfig, IndexStatus } from '@shared/types';
import type { IndexingPipeline } from '../index/pipeline';
import type { VectorStore } from '../index/vector-store';
import { createEmbedder, DEFAULT_EMBEDDER } from '../index/embedders/registry';

const SETTINGS_FILENAME = 'index-settings.json';

function settingsPath(): string {
  return path.join(app.getPath('userData'), SETTINGS_FILENAME);
}

async function loadSettings(): Promise<EmbedderConfig> {
  try {
    const raw = await fs.readFile(settingsPath(), 'utf-8');
    return JSON.parse(raw) as EmbedderConfig;
  } catch {
    return { ...DEFAULT_EMBEDDER };
  }
}

async function saveSettings(config: EmbedderConfig): Promise<void> {
  await fs.writeFile(settingsPath(), JSON.stringify(config, null, 2), 'utf-8');
}

export function registerIndexHandlers(
  pipeline: IndexingPipeline,
  store: VectorStore
): void {
  ipcMain.handle(IPC.Index.Status, (): IndexStatus => ({
    count: store.count(),
    progress: pipeline.getProgress()
  }));

  ipcMain.handle(IPC.Index.Reindex, () => {
    // Fire and forget — returns immediately; progress arrives via broadcasts.
    void pipeline.runFullReindex();
  });

  ipcMain.handle(IPC.Index.Cancel, () => {
    pipeline.cancel();
  });

  ipcMain.handle(IPC.Index.GetSettings, () => loadSettings());

  ipcMain.handle(IPC.Index.SetSettings, async (_e, config: EmbedderConfig) => {
    await saveSettings(config);

    // Re-create embedder with new config; null it out on failure so the user
    // is not left with a stale embedder from a previous config.
    try {
      const embedder = createEmbedder(config);
      pipeline.setEmbedder(embedder);
    } catch {
      pipeline.setEmbedder(null);
      throw new Error(`Invalid embedder config: ${JSON.stringify(config)}`);
    }

    // Kick off a full re-index with the new embedder.
    void pipeline.runFullReindex();
  });
}

/**
 * Initialise the pipeline's embedder from persisted settings.
 * Call this once after creating the pipeline, before the first reindex.
 */
export async function initIndexEmbedder(pipeline: IndexingPipeline): Promise<void> {
  const config = await loadSettings();
  try {
    pipeline.setEmbedder(createEmbedder(config));
  } catch {
    // No API key stored yet — pipeline stays in no-embedder state.
    pipeline.setEmbedder(null);
  }
}
