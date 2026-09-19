import type { BrowserWindow } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import type { Chunker } from './chunker';
import type { VectorStore, VectorEntry } from './vector-store';
import type { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';
import { sendIfAlive } from '../core/send-if-alive';
import { IPC } from '@shared/ipc-channels';
import type { IndexProgress } from '@shared/types';

// ─── EmbeddingProvider stub ───────────────────────────────────────────────────
// Phase 13B will supply the real implementation. The interface is defined here
// so this module compiles independently and callers can inject a real provider
// once Phase 13B lands.

export interface EmbeddingProvider {
  /** Model identifier stored alongside every vector entry. */
  readonly modelId: string;
  /** Embed a batch of texts. Returns one float32 array per text. */
  embedBatch(texts: string[]): Promise<number[][]>;
}

/**
 * Null-safe stub — stores empty embeddings so the index can be built
 * (and chunks stored) before an embedding backend is wired up.
 */
export class NullEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = 'none';
  async embedBatch(texts: string[]): Promise<number[][]> {
    return texts.map(() => []);
  }
}

// ─── Progress broadcast ───────────────────────────────────────────────────────
//
// The shared `IndexProgress` and nothing else. This module used to export its
// own interface of the same name — `{phase, indexed, total}` — and send it on
// the same channel `IndexingPipeline` uses for `{state, current, total}`. The
// settings row branches on `progress.state`, so every watcher tick arrived
// with it undefined: the row reported the index idle while it ran, and
// `state !== 'running'` triggered a full status re-read once per batch.

// ─── Language detection ───────────────────────────────────────────────────────

const EXT_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.rb': 'ruby',
  '.java': 'java',
  '.c': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.h': 'c',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.md': 'markdown',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.sql': 'sql',
  '.html': 'html',
  '.css': 'css',
  '.scss': 'scss'
};

function detectLanguage(absPath: string): string {
  const ext = path.extname(absPath).toLowerCase();
  return EXT_LANG[ext] ?? 'text';
}

// ─── IndexWatcher ─────────────────────────────────────────────────────────────

const EMBED_BATCH_SIZE = 50;

export class IndexWatcher {
  private watcher: FSWatcher | null = null;
  private workspaceRoot: string | null = null;
  /** Debounce map: path → timer */
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly chunker: Chunker,
    private readonly store: VectorStore,
    private readonly embedder: EmbeddingProvider,
    private readonly workspace: WorkspaceService,
    private readonly mainWindow: BrowserWindow | null = null
  ) {}

  // ── Public API ──────────────────────────────────────────────────────────────

  async startWatching(workspaceRoot: string): Promise<void> {
    this.stop();
    this.workspaceRoot = workspaceRoot;
    this.store.setWorkspace(workspaceRoot);

    this.watcher = chokidar.watch(workspaceRoot, {
      ignored: [
        /(^|[/\\])\../,           // dotfiles / dotdirs
        /node_modules/,
        /\.git/,
        /dist/,
        /out/,
        /build/
      ],
      persistent: true,
      ignoreInitial: true,        // fullReindex handles the initial pass
      awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 }
    });

    this.watcher.on('add', (p) => this.scheduleIndex(p));
    this.watcher.on('change', (p) => this.scheduleIndex(p));
    this.watcher.on('unlink', (p) => {
      const rel = this.relPath(p);
      this.store.deleteByPath(rel);
      logger.info(`[IndexWatcher] deleted ${rel}`);
    });
    this.watcher.on('error', (err) => {
      logger.error('[IndexWatcher] watcher error', err);
    });

    logger.info(`[IndexWatcher] watching ${workspaceRoot}`);
  }

  async fullReindex(): Promise<void> {
    const root = this.workspaceRoot;
    if (!root) return;

    this.broadcast({ state: 'running', current: 0, total: 0 });

    const allFiles = await this.workspace.getAllFiles();
    const total = allFiles.length;

    this.broadcast({ state: 'running', current: 0, total });
    this.store.clear();

    let indexed = 0;
    for (let i = 0; i < allFiles.length; i += EMBED_BATCH_SIZE) {
      const batch = allFiles.slice(i, i + EMBED_BATCH_SIZE);
      await Promise.all(
        batch.map(async (f) => {
          const absPath = path.isAbsolute(f.path) ? f.path : path.join(root, f.path);
          try {
            await this.indexFileInternal(absPath, f.path);
          } catch (err) {
            logger.warn(`[IndexWatcher] failed to index ${f.path}`, err);
          }
        })
      );
      indexed += batch.length;
      this.broadcast({ state: 'running', current: indexed, total });
    }

    this.broadcast({ state: 'idle', current: indexed, total });
    logger.info(`[IndexWatcher] full re-index complete: ${indexed} files`);
  }

  async indexFile(absPath: string): Promise<void> {
    const root = this.workspaceRoot;
    const rel = root ? path.relative(root, absPath).replace(/\\/g, '/') : absPath;
    this.store.deleteByPath(rel);
    await this.indexFileInternal(absPath, rel);
  }

  stop(): void {
    if (this.watcher) {
      void this.watcher.close();
      this.watcher = null;
    }
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    logger.info('[IndexWatcher] stopped');
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private scheduleIndex(absPath: string): void {
    const existing = this.debounceTimers.get(absPath);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.debounceTimers.delete(absPath);
      this.indexFile(absPath).catch((err) => {
        logger.warn(`[IndexWatcher] debounced index failed for ${absPath}`, err);
      });
    }, 500);
    this.debounceTimers.set(absPath, timer);
  }

  private async indexFileInternal(absPath: string, relPath: string): Promise<void> {
    let content: string;
    try {
      content = await fs.readFile(absPath, 'utf-8');
    } catch {
      // File may have been deleted between scheduling and execution.
      return;
    }

    const language = detectLanguage(absPath);
    const chunks = await this.chunker.chunk(absPath, content, language);
    if (chunks.length === 0) return;

    // Embed all chunks in one shot (or stub returns []).
    const texts = chunks.map((c) => c.content);
    let embeddings: number[][];
    try {
      embeddings = await this.embedder.embedBatch(texts);
    } catch (err) {
      logger.warn(`[IndexWatcher] embedBatch failed for ${relPath}`, err);
      embeddings = texts.map(() => []);
    }

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (!chunk) continue;
      const entry: VectorEntry = {
        chunkId: chunk.id,
        path: relPath,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        kind: chunk.kind,
        name: chunk.name,
        content: chunk.content,
        language: chunk.language,
        embedding: embeddings[i] ?? [],
        modelId: this.embedder.modelId
      };
      this.store.upsert(entry);
    }
  }

  private relPath(absPath: string): string {
    const root = this.workspaceRoot;
    if (!root) return absPath;
    return path.relative(root, absPath).replace(/\\/g, '/');
  }

  private broadcast(progress: IndexProgress): void {
    try {
      sendIfAlive(this.mainWindow, IPC.Index.Progress, progress);
    } catch {
      // Window may be destroyed; ignore.
    }
  }
}
