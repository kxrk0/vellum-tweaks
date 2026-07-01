import { describe, it, expect } from 'vitest';
import { DependencyGraphStore } from './store';
import type { DependencyGraph, DependencyGraphParser, GraphNode, GraphEdge } from './parser';

function node(id: string): GraphNode {
  return { id, size: 1, language: 'typescript', exports: [] };
}
function edge(from: string, to: string): GraphEdge {
  return { from, to, kind: 'static' };
}

// a → b → c → a  (a circular import — common in real codebases)
const cyclicGraph: DependencyGraph = {
  workspaceRoot: '/r',
  builtAt: 0,
  nodes: [node('a.ts'), node('b.ts'), node('c.ts')],
  edges: [edge('a.ts', 'b.ts'), edge('b.ts', 'c.ts'), edge('c.ts', 'a.ts')],
};

function makeStore(): DependencyGraphStore {
  const parser = { build: async () => cyclicGraph } as unknown as DependencyGraphParser;
  const win = {
    isDestroyed: () => false,
    webContents: { send: () => undefined },
  } as unknown as import('electron').BrowserWindow;
  return new DependencyGraphStore(parser, win);
}

describe('DependencyGraphStore queries are cycle-safe', () => {
  it('dependencies() walks transitively through a cycle without hanging', async () => {
    const store = makeStore();
    await store.build('/r');
    // If the BFS lacked the visited-set guard this would infinite-loop on a→b→c→a.
    const deps = store.dependencies('a.ts');
    expect(deps).toContain('b.ts');
    expect(deps).toContain('c.ts');
  });

  it('dependents() walks backwards through a cycle without hanging', async () => {
    const store = makeStore();
    await store.build('/r');
    const dependents = store.dependents('b.ts');
    expect(dependents).toContain('a.ts');
    expect(dependents).toContain('c.ts');
  });

  it('non-transitive query returns only direct edges', async () => {
    const store = makeStore();
    await store.build('/r');
    expect(store.dependencies('a.ts', false)).toEqual(['b.ts']);
    expect(store.dependents('b.ts', false)).toEqual(['a.ts']);
  });
});
