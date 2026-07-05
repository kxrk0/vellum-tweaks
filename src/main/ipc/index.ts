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

  // Semantic file search for the composer's @-mention dropdown. Embeds the
  // query with the configured embedder and returns the most relevant file
  // paths (deduped — one file may own several chunks). Fails soft to [] so the
  // dropdown silently falls back to filename matching when indexing is off or
  // the index is empty; never throws into the renderer.
  ipcMain.handle(IPC.Index.Search, async (_e, query: unknown, k: unknown): Promise<string[]> => {
    const embedder = pipeline.getEmbedder();
    if (!embedder || store.count() === 0) return [];
    const q = typeof query === 'string' ? query.trim() : '';
    if (!q) return [];
    const limit = typeof k === 'number' && k > 0 ? Math.min(Math.floor(k), 30) : 12;

    try {
      const embeddings = await embedder.embed([q]);
      const embedding = embeddings[0];
      if (!embedding || embedding.length === 0) return [];
      // Over-fetch chunks so post-dedup we still have `limit` distinct files.
      const results = await store.search(Array.from(embedding), limit * 4, embedder.modelId);
      const seen = new Set<string>();
      const paths: string[] = [];
      for (const r of results) {
        // Docs sources are not files — surfacing docs:// in the file-mention
        // dropdown would produce an unreadable @path. The agent still reaches
        // them through the semantic_search tool.
        if (r.path.startsWith('docs://')) continue;
        if (seen.has(r.path)) continue;
        seen.add(r.path);
        paths.push(r.path);
        if (paths.length >= limit) break;
      }
      return paths;
    } catch {
      return [];
    }
  });

  ipcMain.handle(IPC.Index.Reindex, () => {
    // Fire and forget — returns immediately; progress arrives via broadcasts.
    void pipeline.runFullReindex();
  });

  ipcMain.handle(IPC.Index.Cancel, () => {
    pipeline.cancel();
  });

  // @docs sources — ingest / list / remove library documentation URLs.
  ipcMain.handle(IPC.Index.AddDocs, async (_e, url: unknown): Promise<{ chunks: number }> => {
    const u = typeof url === 'string' ? url.trim() : '';
    if (!/^https?:\/\//i.test(u)) throw new Error('Docs source must be an http(s) URL.');
    return pipeline.indexDocSource(u);
  });

  ipcMain.handle(IPC.Index.ListDocs, () => store.listDocSources());

  ipcMain.handle(IPC.Index.RemoveDocs, (_e, url: unknown) => {
    const u = typeof url === 'string' ? url.trim() : '';
    if (u) pipeline.removeDocSource(u);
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
