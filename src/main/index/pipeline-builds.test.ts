import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IndexingPipeline } from './pipeline';
import { Chunker } from './chunker';
import type { VectorEntry } from './vector-store';
import { LocalHashEmbedder } from './embedders/local';
import type { WorkspaceService } from '../workspace/service';

/**
 * The index has to actually fill.
 *
 * On this machine `vec_index` holds ZERO rows, for every workspace, while
 * `search_code` costs ~197 tokens of definition on every single request and is
 * named as the recovery on three other failure paths. Nothing in the suite
 * asserted that a full pass puts anything in the store, which is how an empty
 * index goes unnoticed: every unit below it passes, and the tool politely
 * reports "not built" to a model that then stops asking.
 *
 * The embedder is the keyless `local` one — the floor `resolveDefaultEmbedder`
 * always returns — so this proves the path that needs no key and no network.
 */

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vellum-index-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * The store's surface, in memory.
 *
 * `better-sqlite3` here is built for Electron's ABI and will not load in the
 * node runner — which is why the rest of the suite guards on it — and the
 * question is about the WALK, not about SQL.
 */
class FakeStore {
  rows = new Map<string, VectorEntry[]>();
  setWorkspace(): void {}
  dropOtherModels(): void {}
  deleteByPath(p: string): void {
    this.rows.delete(p);
  }
  codePaths(): string[] {
    return [...this.rows.keys()];
  }
  hashForPath(p: string): string | null {
    return this.rows.get(p)?.[0]?.contentHash ?? null;
  }
  upsert(entry: VectorEntry): void {
    const list = this.rows.get(entry.path) ?? [];
    list.push(entry);
    this.rows.set(entry.path, list);
  }
  count(): number {
    let n = 0;
    for (const list of this.rows.values()) n += list.length;
    return n;
  }
  searchLexical(q: string, limit: number): VectorEntry[] {
    const needle = q.toLowerCase();
    return [...this.rows.values()]
      .flat()
      .filter((e) => e.content.toLowerCase().includes(needle))
      .slice(0, limit);
  }
}

function workspaceOver(files: Record<string, string>): WorkspaceService {
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body, 'utf-8');
  }
  return {
    getRoot: () => dir,
    resolvePath: (p: string) => (path.isAbsolute(p) ? p : path.join(dir, p)),
    getAllFiles: async () => Object.keys(files).map((p) => ({ path: p }))
  } as unknown as WorkspaceService;
}

const noWindow = { isDestroyed: () => true, webContents: { send: () => {} } } as never;

function pipelineOver(files: Record<string, string>): {
  pipeline: IndexingPipeline;
  store: FakeStore;
} {
  const store = new FakeStore();
  const pipeline = new IndexingPipeline(
    new Chunker(),
    store as never,
    workspaceOver(files),
    noWindow
  );
  pipeline.setEmbedder(new LocalHashEmbedder());
  return { pipeline, store };
}

describe('a full pass', () => {
  it('puts the workspace in the store', async () => {
    const { pipeline, store } = pipelineOver({
      'src/math.ts': 'export function add(a: number, b: number) {\n  return a + b;\n}\n',
      'src/util.ts': 'export const slug = (s: string) => s.toLowerCase();\n'
    });
    await pipeline.runFullReindex();
    expect(store.count()).toBeGreaterThan(0);
    expect(pipeline.getProgress().state).not.toBe('error');
  });

  it('reports the state it ends in', async () => {
    const { pipeline } = pipelineOver({ 'src/a.ts': 'export const a = 1;\n' });
    await pipeline.runFullReindex();
    expect(pipeline.getProgress().state).toBe('idle');
  });

  it('finds what it indexed', async () => {
    const { pipeline, store } = pipelineOver({
      'src/math.ts': 'export function addNumbers(a: number, b: number) {\n  return a + b;\n}\n'
    });
    await pipeline.runFullReindex();
    // The lexical floor matches terms, which is what it promises to do.
    expect(store.searchLexical('addNumbers', 5).length).toBeGreaterThan(0);
  });

  it('skips a file whose bytes have not moved, and still holds it', async () => {
    const { pipeline, store } = pipelineOver({ 'src/a.ts': 'export const a = 1;\n' });
    await pipeline.runFullReindex();
    const first = store.count();
    await pipeline.runFullReindex();
    expect(store.count()).toBe(first);
  });

  it('says so rather than emptying the store when there is no embedder', async () => {
    const { pipeline, store } = pipelineOver({ 'src/a.ts': 'export const a = 1;\n' });
    await pipeline.runFullReindex();
    expect(store.count()).toBeGreaterThan(0);
    pipeline.setEmbedder(null);
    await pipeline.runFullReindex();
    expect(pipeline.getProgress().state).toBe('error');
    // An index that exists is worth more than a tidy one: the previous pass's
    // chunks must survive a boot that could not build an embedder.
    expect(store.count()).toBeGreaterThan(0);
  });
});

describe('a walk that indexed nothing', () => {
  it('ends in error rather than idle', async () => {
    // Every failure is caught per file and the pass went on to report `idle` —
    // the same state a clean walk ends in. `search_code` then answers "not
    // built" to a model that stops asking, and nothing anywhere says why.
    const { pipeline, store } = pipelineOver({ 'src/a.ts': 'export const a = 1;\n' });
    store.upsert = () => {
      throw new Error('disk on fire');
    };
    await pipeline.runFullReindex();
    expect(pipeline.getProgress().state).toBe('error');
    expect(store.count()).toBe(0);
  });

  it('calls a walk that skipped everything a success', async () => {
    // The incremental path: a second walk over an unchanged tree embeds
    // nothing and that is exactly right.
    const { pipeline } = pipelineOver({ 'src/a.ts': 'export const a = 1;\n' });
    await pipeline.runFullReindex();
    await pipeline.runFullReindex();
    expect(pipeline.getProgress().state).toBe('idle');
  });

  it('is still idle when only some files failed', async () => {
    const { pipeline, store } = pipelineOver({
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export const b = 2;\n'
    });
    const real = store.upsert.bind(store);
    let first = true;
    store.upsert = (e) => {
      if (first) {
        first = false;
        throw new Error('one bad file');
      }
      real(e);
    };
    await pipeline.runFullReindex();
    expect(pipeline.getProgress().state).toBe('idle');
    expect(store.count()).toBeGreaterThan(0);
  });
});
