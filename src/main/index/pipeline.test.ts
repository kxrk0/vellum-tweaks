import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { IndexingPipeline } from './pipeline';
import { VectorStore } from './vector-store';
import type { Chunker } from './chunker';
import type { EmbeddingProvider } from './embedders/types';
import type { WorkspaceService } from '../workspace/service';
import { openMemoryDb, describeIfSqlite } from '../persistence/test-sqlite';

/**
 * A full reindex used to clear the store and re-embed every file on every
 * boot. With a paid embedder that is the whole repository through the API at
 * each launch, for an index that had not changed. The walk is now
 * reconciled by content hash.
 */

function fakeChunker(): Chunker {
  return {
    chunk: vi.fn(async (absPath: string, content: string, language: string) => [
      {
        id: `${path.basename(absPath)}:${content.length}`,
        startLine: 1,
        endLine: content.split('\n').length,
        kind: 'file',
        name: path.basename(absPath),
        content,
        language,
      },
    ]),
  } as unknown as Chunker;
}

function countingEmbedder(modelId = 'fake-1'): EmbeddingProvider & { calls: number } {
  const e = {
    id: 'fake',
    displayName: 'fake',
    modelId,
    dimensions: 3,
    batchSize: 10,
    calls: 0,
    async embed(texts: string[]) {
      e.calls += texts.length;
      return texts.map((t) => Float32Array.from([t.length, 1, 0]));
    },
  };
  return e;
}

function workspaceOver(root: string, files: () => string[]): WorkspaceService {
  return {
    getRoot: () => root,
    getAllFiles: async () => files().map((p) => ({ path: p })),
    resolvePath: (rel: string) => path.join(root, rel),
  } as unknown as WorkspaceService;
}

const stubWindow = { isDestroyed: () => false, webContents: { send: () => {} } } as never;

let root: string;
let db: Database.Database;
let store: VectorStore;
let files: string[];

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vlm-index-'));
  db = openMemoryDb();
  store = new VectorStore(db);
  store.setWorkspace(root);
  files = ['a.ts', 'b.ts'];
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(root, 'b.ts'), 'export const b = 2;\n');
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function pipelineWith(embedder: EmbeddingProvider): IndexingPipeline {
  const p = new IndexingPipeline(fakeChunker(), store, workspaceOver(root, () => files), stubWindow);
  p.setEmbedder(embedder);
  return p;
}

describeIfSqlite('IndexingPipeline.runFullReindex', () => {
  it('embeds every file once, then nothing on an unchanged second walk', async () => {
    const embedder = countingEmbedder();
    const p = pipelineWith(embedder);
    await p.runFullReindex();
    expect(embedder.calls).toBe(2);
    expect(store.count()).toBe(2);

    await p.runFullReindex();
    expect(embedder.calls).toBe(2);
    expect(p.skippedInLastWalk()).toBe(2);
    expect(store.count()).toBe(2);
  });

  it('re-embeds only the file whose content moved', async () => {
    const embedder = countingEmbedder();
    const p = pipelineWith(embedder);
    await p.runFullReindex();

    writeFileSync(path.join(root, 'a.ts'), 'export const a = 100;\n');
    await p.runFullReindex();
    expect(embedder.calls).toBe(3);
    expect(p.skippedInLastWalk()).toBe(1);
    expect(store.chunksForPath('a.ts', 'fake-1')[0]!.content).toContain('100');
  });

  it('drops the chunks of a file that left the workspace', async () => {
    const p = pipelineWith(countingEmbedder());
    await p.runFullReindex();

    unlinkSync(path.join(root, 'b.ts'));
    files = ['a.ts'];
    await p.runFullReindex();
    expect(store.codePaths('fake-1')).toEqual(['a.ts']);
    expect(store.count()).toBe(1);
  });

  it('a new embedder re-embeds everything and drops the old model’s chunks', async () => {
    const first = countingEmbedder('fake-1');
    const p = pipelineWith(first);
    await p.runFullReindex();

    const second = countingEmbedder('fake-2');
    p.setEmbedder(second);
    await p.runFullReindex();
    expect(second.calls).toBe(2);
    expect(store.codePaths('fake-1')).toEqual([]);
    expect(store.codePaths('fake-2').sort()).toEqual(['a.ts', 'b.ts']);
    expect(store.count()).toBe(2);
  });

  it('a store written before hashes existed re-embeds once, then settles', async () => {
    const embedder = countingEmbedder();
    const p = pipelineWith(embedder);
    await p.runFullReindex();
    db.exec(`UPDATE vec_index SET content_hash = NULL`);

    await p.runFullReindex();
    expect(embedder.calls).toBe(4);
    await p.runFullReindex();
    expect(embedder.calls).toBe(4);
  });
});

describeIfSqlite('IndexingPipeline restart', () => {
  /**
   * What `onWorkspaceChanged` does, and what it used to cost.
   *
   *   vecStore.setWorkspace(root);
   *   indexPipeline.cancel();
   *   void indexPipeline.runFullReindex();
   *
   * `cancel()` only raises a flag. The loop notices it at its next iteration
   * boundary — after the current file's read, and after a network round trip
   * when that file is being embedded — so in the same tick the state is still
   * 'running'. The guard `if (this.state === 'running') return` then swallowed
   * the restart, the old run stopped, and nothing started in its place: the
   * project you had just switched to went unindexed, and `search_code`
   * answered from an empty store for the rest of the session.
   */
  it('starts the restart that a cancel in the same tick used to swallow', async () => {
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((r) => { releaseFirst = r; });
    let embeds = 0;
    const slow: EmbeddingProvider = {
      id: 'slow',
      displayName: 'slow',
      modelId: 'slow-1',
      dimensions: 3,
      batchSize: 10,
      async embed(texts: string[]) {
        embeds++;
        if (embeds === 1) await gate; // the first file hangs, as a network call does
        return texts.map((t) => Float32Array.from([t.length, 1, 0]));
      },
    };

    const p = pipelineWith(slow);
    const first = p.runFullReindex();
    // Let the walk reach the hanging embed.
    await new Promise((r) => setTimeout(r, 10));
    expect(p.getProgress().state).toBe('running');

    // The workspace changes. Both calls land in one tick, as main does it.
    p.cancel();
    const second = p.runFullReindex();

    releaseFirst();
    await first;
    await second;

    // The second walk actually ran: both files are in the store, and its own
    // progress says it finished rather than being skipped.
    expect(store.count()).toBe(2);
    expect(p.getProgress().total).toBe(2);
    expect(p.getProgress().current).toBe(2);
    expect(p.getProgress().state).toBe('idle');
  });

  it('never runs two full walks at once', async () => {
    // The guard that used to stand in runFullReindex was load-bearing for
    // this, so the serialisation has to keep it.
    let inside = 0;
    let maxInside = 0;
    const counting: EmbeddingProvider = {
      id: 'c', displayName: 'c', modelId: 'c-1', dimensions: 3, batchSize: 10,
      async embed(texts: string[]) {
        inside++;
        maxInside = Math.max(maxInside, inside);
        await new Promise((r) => setTimeout(r, 1));
        inside--;
        return texts.map((t) => Float32Array.from([t.length, 1, 0]));
      },
    };
    const p = pipelineWith(counting);
    await Promise.all([p.runFullReindex(), p.runFullReindex(), p.runFullReindex()]);
    expect(maxInside).toBe(1);
  });
});
