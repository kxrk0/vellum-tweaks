import { describe, it, expect } from 'vitest';
import { buildMap, buildDanger, buildCommands, entryRank, renderMapForPrompt, MAP_TOKEN_BUDGET, type SurveyInput } from './survey';
import type { DependencyGraph } from '../dependency-graph/parser';

function graphOf(files: Array<{ id: string; exports?: string[]; size?: number }>, edges: Array<[string, string]>): DependencyGraph {
  return {
    nodes: files.map((f) => ({ id: f.id, size: f.size ?? 100, language: 'ts', exports: f.exports ?? [] })),
    edges: edges.map(([from, to]) => ({ from, to, kind: 'static' as const })),
    workspaceRoot: '/repo',
    builtAt: 0,
  };
}

const base: SurveyInput = { graph: null, churn: new Map(), scripts: {}, packageManager: 'npm', now: 42 };

describe('buildMap', () => {
  it('names each subsystem by the file the rest of it points at', () => {
    const graph = graphOf(
      [
        { id: 'src/main/agent/agent.ts', exports: ['Agent', 'AgentDeps'] },
        { id: 'src/main/agent/modes.ts' },
        { id: 'src/main/agent/compactor.ts' },
      ],
      [
        ['src/main/agent/modes.ts', 'src/main/agent/agent.ts'],
        ['src/main/agent/compactor.ts', 'src/main/agent/agent.ts'],
      ]
    );
    const map = buildMap({ ...base, graph });
    expect(map.claims).toHaveLength(1);
    expect(map.claims[0]!.text).toBe('src/main/agent — 3 files · entry agent.ts · Agent, AgentDeps');
  });

  it('drops a directory too small to be a subsystem', () => {
    const graph = graphOf([{ id: 'scripts/one.ts' }], []);
    expect(buildMap({ ...base, graph }).claims).toHaveLength(0);
  });

  it('ranks the subsystem the most things import first', () => {
    const graph = graphOf(
      [
        { id: 'src/a/one.ts' }, { id: 'src/a/two.ts' },
        { id: 'src/b/one.ts' }, { id: 'src/b/two.ts' },
        { id: 'src/c/one.ts' },
      ],
      [
        ['src/c/one.ts', 'src/b/one.ts'],
        ['src/a/one.ts', 'src/b/one.ts'],
        ['src/a/two.ts', 'src/b/two.ts'],
        ['src/b/one.ts', 'src/a/one.ts'],
      ]
    );
    const map = buildMap({ ...base, graph });
    expect(map.claims[0]!.text.startsWith('src/b')).toBe(true);
  });

  it('stays inside the prompt budget however big the repo is', () => {
    const files = Array.from({ length: 400 }, (_, i) => ({
      id: `src/area${i % 80}/file${i}.ts`,
      exports: ['SomeRatherLongExportedSymbolName', 'AnotherOne', 'AndAThird'],
    }));
    const map = buildMap({ ...base, graph: graphOf(files, []) });
    const rendered = renderMapForPrompt(map);
    expect(Math.ceil(rendered.length / 4)).toBeLessThanOrEqual(MAP_TOKEN_BUDGET);
    expect(map.claims.length).toBeGreaterThan(0);
  });

  it('maps a project the import parser cannot read, from the file list alone', () => {
    // No git, no parsable imports: a Python repo, a folder of documents, a
    // fresh sandbox. The map used to come back empty and the whole brain with
    // it, so the button did nothing at all (user screenshot 2026-09-15).
    const map = buildMap({
      ...base,
      files: ['api/server.py', 'api/models.py', 'docs/guide.md', 'docs/setup.md'],
    });
    const text = map.claims.map((c) => c.text).join(' | ');
    expect(text).toContain('api — 2 files · entry server.py');
    expect(text).toContain('docs — 2 files');
  });

  it('prefers the graph when there is one — the file list only stands in', () => {
    const map = buildMap({
      ...base,
      graph: graphOf([{ id: 'src/real.ts' }, { id: 'src/other.ts' }], []),
      files: ['nowhere/ignored.py', 'nowhere/also.py'],
    });
    expect(map.claims.map((c) => c.text).join(' | ')).toContain('src — 2 files');
  });

  it('says so only when there is genuinely nothing', () => {
    const map = buildMap(base);
    expect(map.claims).toHaveLength(0);
    expect(map.note).toContain('no files to map');
  });
});

describe('entryRank', () => {
  it('puts the file a reader opens first at the front', () => {
    expect(entryRank('api/index.ts')).toBeLessThan(entryRank('api/helpers.ts'));
    expect(entryRank('pkg/__init__.py')).toBeLessThan(entryRank('pkg/thing.py'));
  });

  it('is the LAST tie-break, so it never outranks a real signal', () => {
    // Two files, one of them an entry name, but the other is bigger: size wins.
    const map = buildMap({
      ...base,
      files: [],
      graph: graphOf([{ id: 'a/index.ts', size: 10 }, { id: 'a/big.ts', size: 900 }], []),
    });
    expect(map.claims[0]!.text).toContain('entry big.ts');
  });
});

describe('buildDanger', () => {
  it('ranks by churn crossed with blast radius, not by churn alone', () => {
    const graph = graphOf(
      [{ id: 'hub.ts' }, { id: 'leaf.ts' }, { id: 'a.ts' }, { id: 'b.ts' }, { id: 'c.ts' }],
      [['a.ts', 'hub.ts'], ['b.ts', 'hub.ts'], ['c.ts', 'hub.ts']]
    );
    const churn = new Map([['leaf.ts', 30], ['hub.ts', 12]]);
    const danger = buildDanger({ ...base, graph, churn });
    // leaf changes more often, but hub carries three importers: 12×4 > 30×1.
    expect(danger.claims[0]!.text).toContain('hub.ts');
    expect(danger.claims[0]!.text).toBe('hub.ts — 12 commits, 3 importers');
  });

  it('records the absence of history rather than an empty list', () => {
    expect(buildDanger(base).note).toContain('no git history');
  });
});

describe('buildCommands', () => {
  it('writes the command the way the project is actually run, and says what it is for', () => {
    const doc = buildCommands({ ...base, scripts: { typecheck: 'tsc --noEmit' }, packageManager: 'pnpm' });
    expect(doc.claims[0]!.text).toBe('pnpm run typecheck [typecheck] — tsc --noEmit');
  });

  it('puts the labelled commands first — an unlabelled one is a script, not an answer', () => {
    const doc = buildCommands({
      ...base,
      scripts: { release: 'node scripts/publish.mjs', test: 'vitest run' },
    });
    expect(doc.claims[0]!.text).toContain('[test]');
  });

  it('marks the section declared, because this tier never ran anything', () => {
    const doc = buildCommands({ ...base, scripts: { test: 'vitest' } });
    expect(doc.note).toContain('not verified');
  });
});
