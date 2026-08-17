import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { IndexState, IndexProgress } from '@shared/types';
import type { Chunker } from './chunker';
import type { VectorStore } from './vector-store';
import type { EmbeddingProvider } from './embedders/types';
import type { WorkspaceService } from '../workspace/service';

// Re-export so callers have a single import path.
export type { IndexState, IndexProgress };

// ── Extension allow-list ──────────────────────────────────────────────────────

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx',
  '.py', '.go', '.rs', '.java', '.cs'
]);

function isCodeFile(absPath: string): boolean {
  return CODE_EXTENSIONS.has(path.extname(absPath).toLowerCase());
}

function extToLanguage(absPath: string): string {
  const ext = path.extname(absPath).toLowerCase();
  const map: Record<string, string> = {
    '.ts': 'typescript', '.tsx': 'typescriptreact',
    '.js': 'javascript', '.jsx': 'javascriptreact',
    '.py': 'python', '.go': 'go', '.rs': 'rust',
    '.java': 'java', '.cs': 'csharp'
  };
  return map[ext] ?? 'plaintext';
}

// ── Pipeline ──────────────────────────────────────────────────────────────────

export class IndexingPipeline {
  private embedder: EmbeddingProvider | null = null;
  private state: IndexState = 'idle';
  private current = 0;
  private total = 0;
  private rateHz: number | undefined;
  private cancelled = false;

  constructor(
    private readonly chunker: Chunker,
    private readonly store: VectorStore,
    private readonly workspace: WorkspaceService,
    private readonly mainWindow: BrowserWindow
  ) {}

  setEmbedder(embedder: EmbeddingProvider | null): void {
    this.embedder = embedder;
  }

  getEmbedder(): EmbeddingProvider | undefined {
    return this.embedder ?? undefined;
  }

  getProgress(): IndexProgress {
    return {
      state: this.state,
      current: this.current,
      total: this.total,
      rate: this.rateHz
    };
  }

  cancel(): void {
    this.cancelled = true;
  }

  /** Full re-index — walk workspace, chunk, embed, upsert. Streams progress. */
  async runFullReindex(): Promise<void> {
    if (this.state === 'running') return;
    if (!this.embedder) {
      this.setState('error');
      this.broadcast(IPC.Index.Error, 'No embedder configured.');
      return;
    }

    this.cancelled = false;
    this.store.clear();

    const allFiles = await this.workspace.getAllFiles().catch(() => []);
    const codeFiles = allFiles
      .map((f) => this.workspace.resolvePath(f.path))
      .filter(isCodeFile);

    this.total = codeFiles.length;
    this.current = 0;
    this.setState('running');

    const startTime = Date.now();
    let chunksProcessed = 0;

    for (const absPath of codeFiles) {
      if (this.cancelled) {
        this.setState('idle');
        return;
      }

      try {
        await this.indexOne(absPath);
      } catch (err) {
        // Non-fatal — log and continue.
        const msg = err instanceof Error ? err.message : String(err);
        this.broadcast(IPC.Index.Error, `Failed to index ${absPath}: ${msg}`);
      }

      this.current++;
      chunksProcessed++;
      const elapsed = (Date.now() - startTime) / 1000;
      this.rateHz = elapsed > 0 ? chunksProcessed / elapsed : undefined;

      this.broadcast(IPC.Index.Progress, this.getProgress());
    }

    this.setState('idle');
    this.broadcast(IPC.Index.Progress, this.getProgress());
  }

  // ── External docs sources (@docs) ───────────────────────────────────────
  //
  // A docs source is a URL ingested through Readability→Markdown, split on
  // headings, embedded, and stored in the SAME vector table under a
  // `docs://<url>` path. Semantic search (tool + @codebase mention) then
  // surfaces library documentation next to code hits with zero extra query
  // machinery — the path prefix is the only discriminator.

  /** Fetch + chunk + embed one docs URL. Replaces any prior copy. */
  async indexDocSource(url: string): Promise<{ chunks: number }> {
    if (!this.embedder) throw new Error('No embedder configured.');
    const embedder = this.embedder;

    const { fetchUrlAsMarkdown } = await import('../tools/web-tools');
    const markdown = await fetchUrlAsMarkdown(url);
    const docPath = `docs://${url}`;
    this.store.deleteByPath(docPath);

    const pieces = splitMarkdownForDocs(markdown);
    if (pieces.length === 0) return { chunks: 0 };

    for (let i = 0; i < pieces.length; i += embedder.batchSize) {
      const batch = pieces.slice(i, i + embedder.batchSize);
      const embeddings = await embedder.embed(batch.map((p) => p.content));
      for (let j = 0; j < batch.length; j++) {
        const piece = batch[j];
        const emb = embeddings[j];
        if (!piece || !emb) continue;
        this.store.upsert({
          chunkId: `${docPath}#${i + j}`,
          path: docPath,
          startLine: i + j + 1,
          endLine: i + j + 1,
          kind: 'doc',
          name: piece.name,
          content: piece.content,
          language: 'markdown',
          embedding: Array.from(emb),
          modelId: embedder.modelId,
        });
      }
    }
    return { chunks: pieces.length };
  }

  removeDocSource(url: string): void {
    this.store.deleteByPath(`docs://${url}`);
  }

  /** Re-index a single file (called by IndexWatcher). */
  async reindexFile(absPath: string): Promise<void> {
    if (!this.embedder || !isCodeFile(absPath)) return;

    // Soft delete then re-embed.
    const root = this.workspace.getRoot();
    const relPath = root ? path.relative(root, absPath).replace(/\\/g, '/') : absPath;
    this.store.deleteByPath(relPath);

    try {
      await this.indexOne(absPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.broadcast(IPC.Index.Error, `Failed to re-index ${absPath}: ${msg}`);
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async indexOne(absPath: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const embedder = this.embedder!;
    const root = this.workspace.getRoot();
    const relPath = root ? path.relative(root, absPath).replace(/\\/g, '/') : absPath;
    const language = extToLanguage(absPath);

    let content: string;
    try {
      content = await fs.readFile(absPath, 'utf-8');
    } catch {
      return; // file deleted between listing and indexing
    }

    const chunks = await this.chunker.chunk(absPath, content, language);
    if (chunks.length === 0) return;

    // Process in batches sized to embedder.batchSize.
    for (let i = 0; i < chunks.length; i += embedder.batchSize) {
      if (this.cancelled) return;

      const batch = chunks.slice(i, i + embedder.batchSize);
      const texts = batch.map((c) => c.content);

      let embeddings: Float32Array[];
      try {
        embeddings = await embedder.embed(texts);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Embedding error in ${relPath}: ${msg}`);
      }

      for (let j = 0; j < batch.length; j++) {
        const chunk = batch[j];
        const emb = embeddings[j];
        if (!chunk || !emb) continue;

        this.store.upsert({
          chunkId: chunk.id,
          path: relPath,
          startLine: chunk.startLine,
          endLine: chunk.endLine,
          kind: chunk.kind,
          name: chunk.name,
          content: chunk.content,
          language: chunk.language,
          embedding: Array.from(emb),
          modelId: embedder.modelId
        });
      }
    }
  }

  private setState(s: IndexState): void {
    this.state = s;
  }

  private broadcast(channel: string, payload: unknown): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, payload);
    }
  }
}

// ── Docs markdown splitter ────────────────────────────────────────────────────

const DOC_CHUNK_MAX_CHARS = 1800;

/**
 * Heading-scoped splitter for prose docs — tree-sitter's code chunker has no
 * grammar for markdown. Splits on h1–h3, then hard-wraps oversized sections
 * on paragraph boundaries so each piece stays inside the embedder's sweet
 * spot. Each piece carries its heading as `name` for display in search hits.
 */
export function splitMarkdownForDocs(
  markdown: string,
): Array<{ name: string; content: string }> {
  const out: Array<{ name: string; content: string }> = [];
  const lines = markdown.split('\n');

  let heading = 'Introduction';
  let buf: string[] = [];

  const flush = (): void => {
    const body = buf.join('\n').trim();
    buf = [];
    if (!body) return;
    if (body.length <= DOC_CHUNK_MAX_CHARS) {
      out.push({ name: heading, content: `${heading}\n\n${body}` });
      return;
    }
    // Oversized section — split on paragraph boundaries.
    let piece: string[] = [];
    let len = 0;
    for (const para of body.split(/\n{2,}/)) {
      if (len + para.length > DOC_CHUNK_MAX_CHARS && piece.length > 0) {
        out.push({ name: heading, content: `${heading}\n\n${piece.join('\n\n')}` });
        piece = [];
        len = 0;
      }
      piece.push(para);
      len += para.length + 2;
    }
    if (piece.length > 0) {
      out.push({ name: heading, content: `${heading}\n\n${piece.join('\n\n')}` });
    }
  };

  for (const line of lines) {
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (h) {
      flush();
      heading = h[2]?.trim() ?? heading;
    } else {
      buf.push(line);
    }
  }
  flush();
  return out;
}
