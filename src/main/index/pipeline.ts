import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { IndexState, IndexProgress } from '@shared/types';
import type { Chunker } from './chunker';
import type { VectorStore } from './vector-store';
import type { EmbeddingProvider } from './embedders/types';
import type { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';
import { isBillingProviderError } from '../providers/retry';

/**
 * How long an embedding account that answered "no credit" is left alone by the
 * automatic walks. An hour: opening chats all afternoon costs one refusal an
 * hour instead of one a click, and a top-up is still picked up without the
 * user having to know there is a Reindex button.
 */
export const REFUSED_ACCOUNT_HOLD_MS = 60 * 60 * 1000;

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

/** The identity of a file's bytes for the incremental walk. */
export function hashContent(content: string): string {
  return createHash('sha1').update(content).digest('hex');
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

/** How long the agent's writes must go quiet before the files they touched are
 *  re-embedded. A turn writes a file several times in a row, and each embed is
 *  a network call; one per settled file is the price, not one per write. */
const REINDEX_SETTLE_MS = 1500;

export class IndexingPipeline {
  private embedder: EmbeddingProvider | null = null;
  private state: IndexState = 'idle';
  private current = 0;
  private total = 0;
  private rateHz: number | undefined;
  private cancelled = false;
  /**
   * The flag ends the LOOP; this ends the request the loop is waiting on.
   *
   * `runFullReindex` below already describes the gap — the flag is read at
   * an iteration boundary, and when the current file is being embedded that
   * boundary is on the far side of a network round trip. With no deadline on
   * that call, a provider that stopped answering meant the flag was never
   * read again: the index sat 'running' for good and the next full walk
   * queued behind it forever.
   */
  private abort = new AbortController();
  /** The run in front of the next one. Serialises full walks — see
   *  runFullReindex. Never rejects: a failed pass must not wedge the chain. */
  private tail: Promise<void> = Promise.resolve();
  /** Files the last full walk left alone because their hash had not moved. */
  private lastSkipped = 0;
  /** Files written since the last settle, and the timer that settles them. */
  private pendingWrites = new Set<string>();
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * The root a full walk last finished over. Writes are followed only there:
   * an index that exists stays fresh, and a project that never built one —
   * `disableIndexing`, or no embedder — is not given one file at a time.
   */
  private walkedRoot: string | null = null;

  constructor(
    private readonly chunker: Chunker,
    private readonly store: VectorStore,
    private readonly workspace: WorkspaceService,
    private readonly mainWindow: BrowserWindow
  ) {}

  /**
   * @param reason why there is none, when the caller knows.
   *
   * `initIndexEmbedder` catches a `createEmbedder` throw — a saved
   * provider whose key has since gone — logged it and called this with
   * `null`. The reason stopped there, so every later pass reported the
   * generic "No embedder configured", which contradicts what Settings
   * shows: the user's saved choice is on screen while the index says
   * nothing is chosen. Nothing chosen and a choice that cannot be built
   * need different fixes from the person reading it.
   */
  setEmbedder(embedder: EmbeddingProvider | null, reason?: string): void {
    this.embedder = embedder;
    this.embedderError = embedder ? null : (reason ?? null);
    // A new embedder, or the same one rebuilt with a new key, deserves a fresh ask.
    this.refusedAccount = null;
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
    this.abort.abort();
  }

  /**
   * Full re-index — walk the workspace and bring the store up to date.
   *
   * Incremental by content hash: a file whose hash matches what its chunks
   * were embedded from is left alone, a changed or new file is re-embedded,
   * a file that is gone loses its chunks, and chunks left by a previous
   * embedder are dropped. This used to `clear()` and re-embed everything on
   * EVERY boot and every workspace switch; with the lexical hash that was a
   * few seconds of CPU, with a paid model it is the whole repository through
   * the API each launch — ~2M tokens here — for an index that had not changed.
   */
  /**
   * Why the last pass could not run, for a reader who was not watching.
   *
   * `IPC.Index.Error` is a broadcast and the panel that renders it is in
   * Settings → General, which nobody has open at boot — so the one
   * message that explains an empty index went to a channel with no
   * listener and was gone. Measured 2026-09-22: neither registered
   * project had a single chunk, and `getStatus` could say the state was
   * `error` and not what the error WAS.
   */
  private lastError: string | null = null;
  /** Why there is no embedder, when whoever cleared it knew. Kept apart
   *  from `lastError`, which every pass resets. */
  private embedderError: string | null = null;
  /**
   * The embedding account answered that it cannot pay. Every other file in
   * the walk would get the same answer: measured 2026-09-25, one walk sent
   * 105 requests to an OpenRouter account with no credit, and the log held
   * 3,776 identical 402 lines in a day, because each write re-asked too.
   * Set on the first such answer, cleared by the next full walk.
   */
  private accountExhausted: string | null = null;
  /**
   * The same refusal, remembered ACROSS walks for the automatic starts. Each
   * pass clears `accountExhausted`, and every session switch starts one: the
   * log held seven identical 402 lines in twenty seconds of opening chats
   * (main.log, 2026-09-30), each after a directory walk. Boot and a folder
   * switch leave an account that said no alone for `REFUSED_ACCOUNT_HOLD_MS`;
   * a reindex the user asks for, and a changed embedder, ask again.
   */
  private refusedAccount: { at: number; modelId: string; why: string } | null = null;

  /** The clock the refusal hold reads; a test moves it instead of waiting an hour. */
  now: () => number = () => Date.now();

  /** An account refusal no walk has got past yet (see `refusedAccount`). */
  isAccountRefused(): boolean {
    return this.refusedAccount !== null;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  async runFullReindex(opts: { automatic?: boolean } = {}): Promise<void> {
    /**
     * A restart must not be swallowed by the run it is replacing.
     *
     * `cancel()` only raises a flag; the loop notices it at its next iteration
     * boundary, which is after the current file's read and — when that file is
     * being embedded — after a network round trip. `onWorkspaceChanged` called
     * `cancel()` and `runFullReindex()` in the SAME tick, so the guard that
     * used to stand here (`if (this.state === 'running') return`) saw a state
     * the old loop had not cleared yet and returned. The old run then noticed
     * the flag and stopped, and nothing started in its place: switching
     * project while the first index was still walking left the new project
     * unindexed, and `search_code` answered from an empty store for the rest
     * of the session.
     *
     * Serialising on a tail promise replaces the guard: a second call raises
     * the flag, waits for the run in front of it to actually exit, and then
     * starts. Two full walks can never overlap, which is what the guard was
     * for.
     */
    this.cancelled = true;
    this.abort.abort();
    const mine = this.tail.then(() => this.fullPass(opts.automatic === true));
    this.tail = mine.catch(() => undefined);
    return mine;
  }

  /** Runs after whatever was in front of it has exited. */
  private async fullPass(automatic: boolean): Promise<void> {
    this.cancelled = false;
    const held = this.refusedAccount;
    if (automatic && held && this.embedder?.modelId === held.modelId && this.now() - held.at < REFUSED_ACCOUNT_HOLD_MS) {
      this.lastError = held.why;
      this.setState('error');
      this.broadcast(IPC.Index.Error, held.why);
      return;
    }
    // A new pass owns the answer: keeping the last one would report a
    // failure the user has already fixed.
    this.lastError = null;
    this.accountExhausted = null;
    // A controller that has fired cannot be reused; this run gets its own.
    this.abort = new AbortController();
    if (!this.embedder) {
      this.setState('error');
      const why = this.embedderError ?? 'No embedder configured.';
      this.lastError = why;
      this.broadcast(IPC.Index.Error, why);
      return;
    }
    const modelId = this.embedder.modelId;

    this.store.dropOtherModels(modelId);

    const allFiles = await this.workspace.getAllFiles().catch(() => []);
    const codeFiles = allFiles
      .map((f) => this.workspace.resolvePath(f.path))
      .filter(isCodeFile);

    this.total = codeFiles.length;
    this.current = 0;
    this.lastSkipped = 0;
    this.setState('running');

    const startTime = Date.now();
    let embedded = 0;
    let failed = 0;
    let firstFailure = '';
    const seen = new Set<string>();

    for (const absPath of codeFiles) {
      if (this.cancelled) {
        this.setState('idle');
        return;
      }

      const relPath = this.relPath(absPath);
      seen.add(relPath);
      try {
        let content: string | null;
        try {
          content = await fs.readFile(absPath, 'utf-8');
        } catch {
          content = null; // deleted between listing and reading
        }
        if (content !== null) {
          const hash = hashContent(content);
          if (this.store.hashForPath(relPath, modelId) === hash) {
            this.lastSkipped++;
          } else {
            this.store.deleteByPath(relPath);
            await this.indexOne(absPath, content, hash);
            embedded++;
          }
        }
      } catch (err) {
        if (this.accountExhausted) {
          const why =
            `The embedding provider has no credit or quota left: ${this.accountExhausted} ` +
            'Indexing stopped; search_code answers by term search until the account is topped up or another embedder is chosen.';
          this.lastError = why;
          this.refusedAccount = { at: this.now(), modelId, why };
          this.setState('error');
          this.broadcast(IPC.Index.Error, why);
          logger.error(`[index] stopped at ${relPath}: ${why}`);
          this.broadcast(IPC.Index.Progress, this.getProgress());
          return;
        }
        // Non-fatal for the walk, but it has to leave a trace. The comment
        // here said "log and continue" and nothing logged: the only report was
        // a broadcast into the settings row, so a walk that failed on every
        // single file was invisible unless someone had that panel open at the
        // time. `vec_index` holds zero rows on this machine.
        const msg = err instanceof Error ? err.message : String(err);
        failed++;
        if (!firstFailure) firstFailure = `${this.relPath(absPath)}: ${msg}`;
        logger.warn(`[index] failed to index ${absPath}: ${msg}`);
        this.lastError = `Failed to index ${absPath}: ${msg}`;
        this.broadcast(IPC.Index.Error, `Failed to index ${absPath}: ${msg}`);
      }

      this.current++;
      const elapsed = (Date.now() - startTime) / 1000;
      this.rateHz = elapsed > 0 && embedded > 0 ? embedded / elapsed : undefined;

      this.broadcast(IPC.Index.Progress, this.getProgress());
    }

    // Files that left the workspace since the last walk.
    for (const stale of this.store.codePaths(modelId)) {
      if (!seen.has(stale)) this.store.deleteByPath(stale);
    }

    /**
     * A walk that indexed nothing did not succeed.
     *
     * Every failure above is caught per file and the pass went on to report
     * `idle` — the same state a clean walk ends in — so an index that could
     * not write a single chunk looked exactly like one that had nothing to do.
     * `search_code` then answers "not built" to a model that stops asking, and
     * the tool goes on costing its definition tokens on every request.
     *
     * Skipping every file IS success: that is the incremental path, and it is
     * what a second walk over an unchanged tree does.
     */
    if (failed > 0 && embedded === 0 && this.lastSkipped === 0) {
      this.setState('error');
      this.broadcast(
        IPC.Index.Error,
        `Indexing failed for all ${failed} file(s). First: ${firstFailure}`
      );
      logger.error(`[index] indexed nothing: ${failed} file(s) failed. First: ${firstFailure}`);
      this.broadcast(IPC.Index.Progress, this.getProgress());
      return;
    }
    if (failed > 0) {
      logger.warn(`[index] ${failed} file(s) failed, ${embedded} embedded, ${this.lastSkipped} skipped.`);
    }

    this.walkedRoot = this.workspace.getRoot();
    // A walk that got through means the account pays again.
    this.refusedAccount = null;
    this.setState('idle');
    this.broadcast(IPC.Index.Progress, this.getProgress());
  }

  /** How many files the last full walk did not need to re-embed. */
  skippedInLastWalk(): number {
    return this.lastSkipped;
  }

  private relPath(absPath: string): string {
    const root = this.workspace.getRoot();
    return root ? path.relative(root, absPath).replace(/\\/g, '/') : absPath;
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

  /**
   * A file inside the workspace was written — by the agent's write tools, or
   * anything else that writes through WorkspaceService. It is re-embedded once
   * the writes go quiet, so `search_code` answers from the file as it is now
   * rather than as it was at the last full walk.
   */
  noteWritten(absPath: string): void {
    if (!isCodeFile(absPath)) return;
    this.pendingWrites.add(absPath);
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => void this.flushWrites(), REINDEX_SETTLE_MS);
  }

  /**
   * Re-embed everything written since the last settle, behind any full walk
   * already queued: the two share the tail, so they never overlap.
   */
  flushWrites(): Promise<void> {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    const paths = [...this.pendingWrites];
    this.pendingWrites.clear();
    if (paths.length === 0) return this.tail;
    const mine = this.tail.then(async () => {
      if (!this.embedder || this.walkedRoot === null || this.walkedRoot !== this.workspace.getRoot()) return;
      // Asking an empty account again per write is the same 402 per write.
      if (this.accountExhausted) return;
      // A cancelled walk leaves its controller fired, and a fired one fails
      // every request made with it.
      if (this.abort.signal.aborted) this.abort = new AbortController();
      for (const absPath of paths) {
        // Written under a folder the workspace has since left: its path would
        // be filed against the new root, under a name that is not in it.
        if (this.relPath(absPath).startsWith('..')) continue;
        await this.reindexFile(absPath);
      }
    });
    this.tail = mine.catch(() => undefined);
    return mine;
  }

  /** Re-index a single file. */
  async reindexFile(absPath: string): Promise<void> {
    if (!this.embedder || !isCodeFile(absPath)) return;

    // Soft delete then re-embed.
    this.store.deleteByPath(this.relPath(absPath));

    try {
      await this.indexOne(absPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = `Failed to re-index ${absPath}: ${msg}`;
      this.broadcast(IPC.Index.Error, `Failed to re-index ${absPath}: ${msg}`);
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async indexOne(absPath: string, known?: string, knownHash?: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const embedder = this.embedder!;
    const relPath = this.relPath(absPath);
    const language = extToLanguage(absPath);

    let content: string;
    if (known !== undefined) {
      content = known;
    } else {
      try {
        content = await fs.readFile(absPath, 'utf-8');
      } catch {
        return; // file deleted between listing and indexing
      }
    }
    const contentHash = knownHash ?? hashContent(content);

    const chunks = await this.chunker.chunk(absPath, content, language);
    if (chunks.length === 0) return;

    // Process in batches sized to embedder.batchSize.
    for (let i = 0; i < chunks.length; i += embedder.batchSize) {
      if (this.cancelled) return;

      const batch = chunks.slice(i, i + embedder.batchSize);
      const texts = batch.map((c) => c.content);

      let embeddings: Float32Array[];
      try {
        embeddings = await embedder.embed(texts, this.abort.signal);
      } catch (err) {
        // A cancelled run is not a failed one. Aborting is how `cancel`
        // reaches a request in flight, so surfacing it as an embedding
        // error would make every workspace switch look like a broken index.
        if (this.cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (isBillingProviderError(err)) this.accountExhausted = msg;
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
          modelId: embedder.modelId,
          contentHash,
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
