import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ipcMain, app } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { EmbedderConfig, IndexStatus } from '@shared/types';
import type { IndexingPipeline } from '../index/pipeline';
import type { VectorStore } from '../index/vector-store';
import { createEmbedder, DEFAULT_EMBEDDER } from '../index/embedders/registry';
import { resolveDefaultEmbedder, withResolvedKey } from '../index/embedders/auto';
import type { SecretStore } from '../secrets';
import { logger } from '../core/logger';

const SETTINGS_FILENAME = 'index-settings.json';

function settingsPath(): string {
  return path.join(app.getPath('userData'), SETTINGS_FILENAME);
}

/** The saved config, or null when the user has never chosen one. The old
 *  version returned the OpenAI default here, which made "unset" and "the user
 *  picked OpenAI" the same value and left nothing to fall back from. */
async function loadSettings(): Promise<EmbedderConfig | null> {
  try {
    const raw = await fs.readFile(settingsPath(), 'utf-8');
    return JSON.parse(raw) as EmbedderConfig;
  } catch {
    return null;
  }
}

/**
 * Persist the CHOICE, never the credential.
 *
 * `createEmbedder` takes the key inline, so `EmbedderConfig` carries one — and
 * this used to write the object it was handed straight to
 * `userData/index-settings.json`. An app that keeps every other provider key
 * behind DPAPI in `SecretStore` would have left this one in plain text beside
 * it. Nothing in the renderer had ever called SetSettings, which is the only
 * reason no key was ever written; the key is resolved at construction now
 * (`withResolvedKey`), so adding a door cannot reintroduce it.
 */
async function saveSettings(config: EmbedderConfig): Promise<void> {
  const { apiKey: _dropped, ...choice } = config;
  await fs.writeFile(settingsPath(), JSON.stringify(choice, null, 2), 'utf-8');
}

export function registerIndexHandlers(
  pipeline: IndexingPipeline,
  store: VectorStore,
  secrets?: SecretStore
): void {
  ipcMain.handle(IPC.Index.Status, (): IndexStatus => {
    const embedder = pipeline.getEmbedder();
    return {
      count: store.count(),
      progress: pipeline.getProgress(),
      lastError: pipeline.getLastError(),
      accountRefused: pipeline.isAccountRefused(),
      embedder: embedder ? { name: embedder.displayName, model: embedder.modelId } : null,
    };
  });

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

  ipcMain.handle(IPC.Index.GetSettings, async () => (await loadSettings()) ?? { ...DEFAULT_EMBEDDER });

  /**
   * Choose the embedder, or hand the choice back.
   *
   * `null` DELETES the saved file, which is the only way back to automatic:
   * `loadSettings` answers null for "never chosen" and `initIndexEmbedder`
   * then derives the embedder from the provider keys that exist. Without this
   * the first pick would be a one-way door — a user who tried OpenAI once
   * could never return to "follow my keys" short of editing userData by hand.
   */
  ipcMain.handle(IPC.Index.SetSettings, async (_e, config: EmbedderConfig | null) => {
    if (config === null) {
      await fs.rm(settingsPath(), { force: true }).catch(() => undefined);
      await initIndexEmbedder(pipeline, secrets);
      void pipeline.runFullReindex();
      return;
    }
    await saveSettings(config);

    // Re-create embedder with new config; null it out on failure so the user
    // is not left with a stale embedder from a previous config.
    try {
      const resolved = secrets ? await withResolvedKey(config, secrets) : config;
      pipeline.setEmbedder(createEmbedder(resolved));
    } catch (err) {
      pipeline.setEmbedder(null);
      // Name the provider and the reason, not the config object — it is what
      // the user has to act on, and the object may hold a key.
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`Cannot use the ${config.provider} embedder: ${why}`);
    }

    // Kick off a full re-index with the new embedder.
    void pipeline.runFullReindex();
  });
}

/**
 * Initialise the pipeline's embedder.
 *
 * A saved setting is the user's decision and always wins. With nothing saved,
 * the embedder is derived from the providers they already configured rather
 * than defaulting to OpenAI — which is what left `search_code` permanently
 * unavailable on a machine that had never touched OpenAI, while the tool went
 * on costing its definition tokens on every request and every failure path
 * went on recommending it.
 */
export async function initIndexEmbedder(
  pipeline: IndexingPipeline,
  secrets?: SecretStore
): Promise<void> {
  const saved = await loadSettings();
  const config = saved ?? (secrets ? await resolveDefaultEmbedder(secrets) : null);
  if (!config) {
    pipeline.setEmbedder(null);
    return;
  }
  try {
    // A saved choice carries no key — it is looked up here, from the store.
    const resolved = secrets ? await withResolvedKey(config, secrets) : config;
    pipeline.setEmbedder(createEmbedder(resolved));
  } catch (err) {
    // A stored config that cannot be built (a key was removed, say) is not the
    // same as none at all, and silence here is what made this invisible.
    // The same sentence `SetSettings` throws, because it is the same
    // failure — and handing it over is what stops the next pass from
    // reporting "nothing configured" about a choice the user can see.
    const why = err instanceof Error ? err.message : String(err);
    logger.warn('[index] embedder unavailable:', err);
    pipeline.setEmbedder(null, `Cannot use the ${config.provider} embedder: ${why}`);
  }
}
