import { it, expect } from 'vitest';
import { VectorStore, migrateVecIndex } from './vector-store';
import { openMemoryDb, describeIfSqlite } from '../persistence/test-sqlite';

function entry(path: string, modelId: string, contentHash?: string) {
  return {
    chunkId: `${path}#${modelId}`,
    path,
    startLine: 1,
    endLine: 2,
    kind: 'file',
    name: path,
    content: 'x',
    language: 'typescript',
    embedding: [1, 0, 0],
    modelId,
    contentHash,
  };
}

describeIfSqlite('VectorStore incremental helpers', () => {
  it('adds content_hash to a table created before the column existed', () => {
    const db = openMemoryDb();
    db.exec(`
      CREATE TABLE vec_index (
        chunk_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, path TEXT NOT NULL,
        start_line INTEGER, end_line INTEGER, kind TEXT, name TEXT, content TEXT,
        language TEXT, embedding BLOB, model_id TEXT, updated INTEGER
      );
    `);
    migrateVecIndex(db);
    migrateVecIndex(db);
    const cols = (db.prepare(`PRAGMA table_info(vec_index)`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).toContain('content_hash');
    db.close();
  });

  it('answers the hash a path was embedded from, per model', () => {
    const store = new VectorStore(openMemoryDb());
    store.setWorkspace('C:/w');
    store.upsert(entry('a.ts', 'm1', 'h1'));
    store.upsert(entry('a.ts', 'm2', 'h2'));
    expect(store.hashForPath('a.ts', 'm1')).toBe('h1');
    expect(store.hashForPath('a.ts', 'm2')).toBe('h2');
    expect(store.hashForPath('missing.ts', 'm1')).toBeNull();
  });

  it('lists code paths but not docs, and drops other models without touching docs', () => {
    const store = new VectorStore(openMemoryDb());
    store.setWorkspace('C:/w');
    store.upsert(entry('a.ts', 'm1', 'h'));
    store.upsert(entry('b.ts', 'm2', 'h'));
    store.upsert(entry('docs://https://x', 'm2', 'h'));
    expect(store.codePaths('m2')).toEqual(['b.ts']);

    expect(store.dropOtherModels('m1')).toBe(1);
    expect(store.codePaths('m2')).toEqual([]);
    expect(store.listDocSources()).toEqual([{ url: 'https://x', chunks: 1 }]);
  });
});
