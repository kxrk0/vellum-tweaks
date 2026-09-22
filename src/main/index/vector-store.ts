import Database from 'better-sqlite3';
import * as crypto from 'node:crypto';

export interface VectorEntry {
  chunkId: string;
  path: string;
  startLine: number;
  endLine: number;
  kind: string;
  name: string;
  content: string;
  language: string;
  embedding: number[]; // float32 array
  modelId: string;
  /** Hash of the whole file the chunk came from; every chunk of a file
   *  carries the same one, so one row answers "is this file current". */
  contentHash?: string;
}

// ─── SQL row shape ────────────────────────────────────────────────────────────

interface VecRow {
  chunk_id: string;
  workspace_id: string;
  path: string;
  start_line: number;
  end_line: number;
  kind: string;
  name: string;
  content: string;
  language: string;
  embedding: Buffer | null;
  model_id: string;
  updated: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function packEmbedding(v: number[]): Buffer {
  const buf = Buffer.allocUnsafe(v.length * 4);
  for (let i = 0; i < v.length; i++) buf.writeFloatLE(v[i] ?? 0, i * 4);
  return buf;
}

function unpackEmbedding(buf: Buffer): Float32Array {
  const arr = new Float32Array(buf.length / 4);
  for (let i = 0; i < arr.length; i++) arr[i] = buf.readFloatLE(i * 4);
  return arr;
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    na += (a[i] ?? 0) * (a[i] ?? 0);
    nb += (b[i] ?? 0) * (b[i] ?? 0);
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-9);
}

function rowToEntry(row: VecRow): VectorEntry {
  const embedding =
    row.embedding !== null ? Array.from(unpackEmbedding(row.embedding)) : [];
  return {
    chunkId: row.chunk_id,
    path: row.path,
    startLine: row.start_line,
    endLine: row.end_line,
    kind: row.kind,
    name: row.name,
    content: row.content,
    language: row.language,
    embedding,
    modelId: row.model_id
  };
}

// ─── Migration (called once at startup via getDb / migrate) ──────────────────

export function migrateVecIndex(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vec_index (
      chunk_id    TEXT    PRIMARY KEY,
      workspace_id TEXT   NOT NULL,
      path        TEXT    NOT NULL,
      start_line  INTEGER,
      end_line    INTEGER,
      kind        TEXT,
      name        TEXT,
      content     TEXT,
      language    TEXT,
      embedding   BLOB,
      model_id    TEXT,
      updated     INTEGER
    );
    CREATE INDEX IF NOT EXISTS vec_workspace_path ON vec_index(workspace_id, path);
    CREATE INDEX IF NOT EXISTS vec_workspace_model ON vec_index(workspace_id, model_id);
  `);
  // Added 2026-09-02 for the incremental reindex. A store written before it
  // has the column but no hashes, so its first walk re-embeds everything once.
  const cols = db.prepare(`PRAGMA table_info(vec_index)`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'content_hash')) {
    db.exec(`ALTER TABLE vec_index ADD COLUMN content_hash TEXT`);
  }
}

// ─── VectorStore ──────────────────────────────────────────────────────────────

export class VectorStore {
  private workspaceId: string | null = null;

  private readonly stmtUpsert: Database.Statement;
  private readonly stmtDeleteByPath: Database.Statement;
  private readonly stmtCount: Database.Statement;
  private readonly stmtClear: Database.Statement;
  private readonly stmtLoadForSearch: Database.Statement;
  private readonly stmtForPath: Database.Statement;
  private readonly stmtHashForPath: Database.Statement;
  private readonly stmtCodePaths: Database.Statement;
  private readonly stmtDropOtherModels: Database.Statement;

  constructor(private readonly db: Database.Database) {
    migrateVecIndex(db);

    this.stmtUpsert = db.prepare(`
      INSERT INTO vec_index
        (chunk_id, workspace_id, path, start_line, end_line, kind, name, content, language, embedding, model_id, updated, content_hash)
      VALUES
        (@chunkId, @workspaceId, @path, @startLine, @endLine, @kind, @name, @content, @language, @embedding, @modelId, @updated, @contentHash)
      ON CONFLICT(chunk_id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        path         = excluded.path,
        start_line   = excluded.start_line,
        end_line     = excluded.end_line,
        kind         = excluded.kind,
        name         = excluded.name,
        content      = excluded.content,
        language     = excluded.language,
        embedding    = excluded.embedding,
        model_id     = excluded.model_id,
        updated      = excluded.updated,
        content_hash = excluded.content_hash
    `);

    this.stmtHashForPath = db.prepare(`
      SELECT content_hash FROM vec_index
      WHERE workspace_id = ? AND path = ? AND model_id = ? LIMIT 1
    `);
    this.stmtCodePaths = db.prepare(`
      SELECT DISTINCT path FROM vec_index
      WHERE workspace_id = ? AND model_id = ? AND path NOT LIKE 'docs://%'
    `);
    // Chunks embedded by a model that is no longer the one searching are
    // unreachable, and a full walk never touches them: they would sit in the
    // file forever after every embedder change.
    this.stmtDropOtherModels = db.prepare(`
      DELETE FROM vec_index WHERE workspace_id = ? AND model_id <> ? AND path NOT LIKE 'docs://%'
    `);

    this.stmtDeleteByPath = db.prepare(`
      DELETE FROM vec_index WHERE workspace_id = ? AND path = ?
    `);

    this.stmtCount = db.prepare(`
      SELECT COUNT(*) AS cnt FROM vec_index WHERE workspace_id = ?
    `);

    // Docs sources (docs://…) survive a code re-index — they are ingested
    // independently and a workspace walk knowing nothing about them must
    // not wipe them.
    this.stmtClear = db.prepare(`
      DELETE FROM vec_index WHERE workspace_id = ? AND path NOT LIKE 'docs://%'
    `);

    this.stmtLoadForSearch = db.prepare(`
      SELECT * FROM vec_index WHERE workspace_id = ? AND model_id = ? AND embedding IS NOT NULL
    `);

    this.stmtForPath = db.prepare(`
      SELECT * FROM vec_index WHERE workspace_id = ? AND path = ? AND model_id = ?
      ORDER BY start_line ASC
    `);
  }

  setWorkspace(root: string | null): void {
    if (root === null) {
      this.workspaceId = null;
      return;
    }
    // Mirror workspaceIdFromPath pattern used by ChatPersistence — which
    // imports `node:crypto` statically, as this now does.
    this.workspaceId = crypto.createHash('sha1').update(root).digest('hex').slice(0, 12);
  }

  /** Upsert chunk + embedding. Replaces existing entry with same chunkId. */
  upsert(entry: VectorEntry): void {
    const wsId = this.workspaceId ?? '';
    this.stmtUpsert.run({
      chunkId: entry.chunkId,
      workspaceId: wsId,
      path: entry.path,
      startLine: entry.startLine,
      endLine: entry.endLine,
      kind: entry.kind,
      name: entry.name,
      content: entry.content,
      language: entry.language,
      embedding: entry.embedding.length > 0 ? packEmbedding(entry.embedding) : null,
      modelId: entry.modelId,
      contentHash: entry.contentHash ?? null,
      updated: Date.now()
    });
  }

  /** Delete all entries for a path (used on file delete or re-index). */
  deleteByPath(path: string): void {
    this.stmtDeleteByPath.run(this.workspaceId ?? '', path);
  }

  /** The hash the stored chunks of `path` were embedded from, under `modelId`. */
  hashForPath(path: string, modelId: string): string | null {
    const row = this.stmtHashForPath.get(this.workspaceId ?? '', path, modelId) as
      | { content_hash: string | null }
      | undefined;
    return row?.content_hash ?? null;
  }

  /** Every code path with chunks under `modelId` — the set a walk reconciles against. */
  codePaths(modelId: string): string[] {
    const rows = this.stmtCodePaths.all(this.workspaceId ?? '', modelId) as Array<{ path: string }>;
    return rows.map((r) => r.path);
  }

  /** Remove code chunks embedded by any model other than `modelId`. Returns the count. */
  dropOtherModels(modelId: string): number {
    return Number(this.stmtDropOtherModels.run(this.workspaceId ?? '', modelId).changes);
  }

  /**
   * Cosine similarity search.
   * Loads all entries for workspace + modelId, computes similarity in JS, returns top K.
   * Acceptable for < 50 K chunks.
   */
  async search(queryEmbedding: number[], k: number, modelId: string): Promise<VectorEntry[]> {
    return (await this.searchScored(queryEmbedding, k, modelId)).map((s) => s.entry);
  }

  /** Like search(), but keeps the cosine score — callers that need a
   *  relevance threshold (auto-context) filter on it instead of trusting
   *  top-K blindly. */
  async searchScored(
    queryEmbedding: number[],
    k: number,
    modelId: string
  ): Promise<Array<{ entry: VectorEntry; score: number }>> {
    const wsId = this.workspaceId ?? '';
    const rows = this.stmtLoadForSearch.all(wsId, modelId) as VecRow[];

    if (rows.length === 0) return [];

    const query = new Float32Array(queryEmbedding);
    const scored: Array<{ score: number; row: VecRow }> = rows.map((row) => ({
      score: row.embedding ? cosine(query, unpackEmbedding(row.embedding)) : -1,
      row
    }));

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k).map(({ row, score }) => ({ entry: rowToEntry(row), score }));
  }

  /**
   * Text search over the chunks the index already holds — no embedder, no
   * network, no key.
   *
   * `search_code` used to die with the embedding provider: a 402 from the
   * embedder and the one tool for finding code by description was gone, on a
   * machine whose index was already built and sitting right here (user call
   * 2026-09-14: "kodlarda kod aramak bizim toolumuzun bir yeteneği değil mi").
   * It is. This is the floor under it.
   *
   * Scoring is deliberately simple and explainable: every term of the query
   * that appears in a chunk scores, a hit in the chunk's NAME scores triple
   * (a function called `verifySession` is what someone asking about sessions
   * wants), and a chunk matching more distinct terms outranks one repeating
   * a single term. Chunks matching nothing are dropped rather than ranked
   * last — a result with no term in it is not a result.
   */
  searchLexical(query: string, k: number): VectorEntry[] {
    const terms = query
      .toLowerCase()
      .split(/[^a-z0-9_]+/i)
      .filter((t) => t.length > 2);
    if (terms.length === 0) return [];
    const wsId = this.workspaceId ?? '';
    const rows = this.db
      .prepare(`SELECT * FROM vec_index WHERE workspace_id = ?`)
      .all(wsId) as VecRow[];

    const scored: Array<{ score: number; row: VecRow }> = [];
    for (const row of rows) {
      const haystack = String(row.content ?? '').toLowerCase();
      const name = String(row.name ?? '').toLowerCase();
      let score = 0;
      let distinct = 0;
      for (const term of terms) {
        let hits = 0;
        let at = haystack.indexOf(term);
        while (at !== -1 && hits < 8) {
          hits += 1;
          at = haystack.indexOf(term, at + term.length);
        }
        if (name.includes(term)) score += 3;
        if (hits > 0) {
          distinct += 1;
          score += 1 + Math.log2(hits);
        }
      }
      if (score <= 0) continue;
      scored.push({ score: score * (1 + distinct / terms.length), row });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k).map(({ row }) => rowToEntry(row));
  }

  /**
   * All indexed chunks for one file path, ordered by start line. A direct
   * metadata lookup (uses the `vec_workspace_path` index) — NOT a similarity
   * search, so callers can reliably resolve a chunk by location regardless of
   * how many chunks the index holds.
   */
  chunksForPath(path: string, modelId: string): VectorEntry[] {
    const wsId = this.workspaceId ?? '';
    const rows = this.stmtForPath.all(wsId, path, modelId) as VecRow[];
    return rows.map(rowToEntry);
  }

  /** Total entries indexed for current workspace. */
  count(): number {
    const wsId = this.workspaceId ?? '';
    const result = this.stmtCount.get(wsId) as { cnt: number };
    return result.cnt;
  }

  /** Clear all CODE entries for current workspace (docs sources survive). */
  clear(): void {
    this.stmtClear.run(this.workspaceId ?? '');
  }

  /** Ingested @docs sources for the current workspace, with chunk counts. */
  listDocSources(): Array<{ url: string; chunks: number }> {
    const rows = this.db
      .prepare(
        `SELECT path, COUNT(*) AS cnt FROM vec_index
         WHERE workspace_id = ? AND path LIKE 'docs://%'
         GROUP BY path ORDER BY path`,
      )
      .all(this.workspaceId ?? '') as Array<{ path: string; cnt: number }>;
    return rows.map((r) => ({ url: r.path.slice('docs://'.length), chunks: r.cnt }));
  }
}
