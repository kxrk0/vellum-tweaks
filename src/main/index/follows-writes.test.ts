import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { IndexingPipeline } from './pipeline';
import { VectorStore } from './vector-store';
import type { Chunker } from './chunker';
import type { EmbeddingProvider } from './embedders/types';
import { openMemoryDb, describeIfSqlite } from '../persistence/test-sqlite';
import { stripComments } from '@shared/strip-comments';
import { WorkspaceService } from '../workspace/service';

/**
 * The index follows the agent's own edits.
 *
 * It refreshed on boot and on a folder switch, and `reindexFile` — written
 * for exactly this — had no caller. So within a session `search_code`
 * answered from the file as it was before the agent changed it: edit a
 * function, ask where it is used, and get the old body back.
 */

function fakeChunker(): Chunker {
  return {
    chunk: vi.fn(async (absPath: string, content: string, language: string) => [
      { id: `${path.basename(absPath)}:${content.length}`, startLine: 1, endLine: 1, kind: 'file', name: path.basename(absPath), content, language },
    ]),
  } as unknown as Chunker;
}

function countingEmbedder(): EmbeddingProvider & { calls: number } {
  const e = {
    id: 'fake',
    displayName: 'fake',
    modelId: 'fake-1',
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

const stubWindow = { isDestroyed: () => false, webContents: { send: () => {} } } as never;

let root: string;
let db: Database.Database;
let store: VectorStore;
let currentRoot: string;

function workspace(): WorkspaceService {
  return {
    getRoot: () => currentRoot,
    getAllFiles: async () => [{ path: 'a.ts' }, { path: 'b.ts' }],
    resolvePath: (rel: string) => path.join(currentRoot, rel),
  } as unknown as WorkspaceService;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vlm-index-writes-'));
  currentRoot = root;
  db = openMemoryDb();
  store = new VectorStore(db);
  store.setWorkspace(root);
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(root, 'b.ts'), 'export const b = 2;\n');
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describeIfSqlite('the index after the agent writes', () => {
  it('re-embeds a written file, so a search finds what is there now', async () => {
    const embedder = countingEmbedder();
    const p = new IndexingPipeline(fakeChunker(), store, workspace(), stubWindow);
    p.setEmbedder(embedder);
    await p.runFullReindex();
    expect(embedder.calls).toBe(2);

    writeFileSync(path.join(root, 'a.ts'), 'export const a = 100;\n');
    p.noteWritten(path.join(root, 'a.ts'));
    await p.flushWrites();

    expect(embedder.calls).toBe(3);
    expect(store.chunksForPath('a.ts', 'fake-1')[0]!.content).toContain('100');
    expect(store.count()).toBe(2);
  });

  it('turns a burst of writes to one file into one embed', async () => {
    const embedder = countingEmbedder();
    const p = new IndexingPipeline(fakeChunker(), store, workspace(), stubWindow);
    p.setEmbedder(embedder);
    await p.runFullReindex();

    for (let i = 0; i < 5; i++) {
      writeFileSync(path.join(root, 'a.ts'), `export const a = ${i};\n`);
      p.noteWritten(path.join(root, 'a.ts'));
    }
    await p.flushWrites();
    expect(embedder.calls).toBe(3);
    expect(store.chunksForPath('a.ts', 'fake-1')[0]!.content).toContain('= 4');
  });

  it('waits for the writes to settle before it embeds anything', async () => {
    vi.useFakeTimers();
    try {
      const embedder = countingEmbedder();
      const p = new IndexingPipeline(fakeChunker(), store, workspace(), stubWindow);
      p.setEmbedder(embedder);
      await p.runFullReindex();

      writeFileSync(path.join(root, 'a.ts'), 'export const a = 7;\n');
      p.noteWritten(path.join(root, 'a.ts'));
      await vi.advanceTimersByTimeAsync(100);
      expect(embedder.calls).toBe(2);
      await vi.advanceTimersByTimeAsync(5_000);
      await p.flushWrites();
      expect(embedder.calls).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a write from a folder the workspace has since left', async () => {
    const embedder = countingEmbedder();
    const p = new IndexingPipeline(fakeChunker(), store, workspace(), stubWindow);
    p.setEmbedder(embedder);
    await p.runFullReindex();

    p.noteWritten(path.join(root, 'a.ts'));
    currentRoot = mkdtempSync(path.join(tmpdir(), 'vlm-index-other-'));
    try {
      await p.flushWrites();
      expect(embedder.calls).toBe(2);
      expect(store.codePaths('fake-1').filter((f) => f.startsWith('..'))).toEqual([]);
    } finally {
      rmSync(currentRoot, { recursive: true, force: true });
    }
  });

  it('builds nothing for a project that never built an index', async () => {
    // `disableIndexing`, or no walk yet: following writes would hand the
    // project an index one file at a time, and spend on it.
    const embedder = countingEmbedder();
    const p = new IndexingPipeline(fakeChunker(), store, workspace(), stubWindow);
    p.setEmbedder(embedder);
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 9;\n');
    p.noteWritten(path.join(root, 'a.ts'));
    await p.flushWrites();
    expect(embedder.calls).toBe(0);
    expect(store.count()).toBe(0);
  });

  it('ignores what is not code', async () => {
    const embedder = countingEmbedder();
    const p = new IndexingPipeline(fakeChunker(), store, workspace(), stubWindow);
    p.setEmbedder(embedder);
    await p.runFullReindex();
    writeFileSync(path.join(root, 'notes.bin'), 'x');
    p.noteWritten(path.join(root, 'notes.bin'));
    await p.flushWrites();
    expect(embedder.calls).toBe(2);
  });
});

it('the desktop hands every workspace write to the index', () => {
  const src = stripComments(readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8'));
  expect(src).toMatch(/workspace\.onFileWritten\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*indexPipeline\.noteWritten\(\s*\1\s*\)/);
});

it('the workspace reports every write inside its root, and none outside it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vlm-ws-writes-'));
  try {
    const ws = new WorkspaceService();
    ws.setRoot(dir);
    const heard: string[] = [];
    const off = ws.onFileWritten((p) => heard.push(path.relative(dir, p).replace(/\\/g, '/')));
    await ws.writeFile('src/new.ts', 'x');
    await ws.writeFile('src/new.ts', 'y');
    // Targets built by hand: `resolveWriteTarget` asks Electron for the home
    // directory, and the scope is the subject here, not the classification.
    const target = (abs: string, scope: 'inside' | 'scratch') =>
      ({ abs, scope }) as Parameters<WorkspaceService['writeResolved']>[0];
    await ws.writeResolved(target(path.join(dir, 'src', 'other.ts'), 'inside'), 'z');
    await ws.writeResolved(target(path.join(dir, 'scratch', 'x.ts'), 'scratch'), 'z');
    off();
    await ws.writeFile('src/after.ts', 'w');
    expect(heard).toEqual(['src/new.ts', 'src/new.ts', 'src/other.ts']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
