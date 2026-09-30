import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { BrainStore, type BrainDeps } from './brain-store';
import type { DependencyGraph } from '../dependency-graph/parser';

let root: string;

const SOURCE = [
  'import { safe } from "./safe";',
  'export function resolvePath(p: string) {',
  '  return safe(p);',
  '}',
].join('\n');

function graph(): DependencyGraph {
  return {
    nodes: [
      { id: 'src/a.ts', size: 100, language: 'ts', exports: ['resolvePath'] },
      { id: 'src/b.ts', size: 80, language: 'ts', exports: [] },
    ],
    edges: [{ from: 'src/b.ts', to: 'src/a.ts', kind: 'static' }],
    workspaceRoot: root,
    builtAt: 0,
  };
}

function deps(over: Partial<BrainDeps> = {}): BrainDeps {
  return {
    root: () => root,
    graph: () => graph(),
    churn: async () => new Map([['src/a.ts', 12], ['src/b.ts', 3]]),
    manifest: async () => ({ scripts: { typecheck: 'tsc --noEmit' }, packageManager: 'npm' }),
    activeModel: () => ({ model: 'gpt-oss:120b', family: 'generic' }),
    callModel: async () =>
      'CLAIM: Paths go through resolvePath.\nFILE: src/a.ts\nLINE: 2\nQUOTE: export function resolvePath(p: string) {',
    sourceFiles: async () => ['src/a.ts', 'src/b.ts'],
    now: () => 1000,
    ...over,
  };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-brain-'));
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'a.ts'), SOURCE, 'utf-8');
  await fs.writeFile(path.join(root, 'src', 'b.ts'), 'import "./a";\n', 'utf-8');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('BrainStore.build', () => {
  it('writes every section into .vellum/brain', async () => {
    await new BrainStore(deps()).build();
    const files = await fs.readdir(path.join(root, '.vellum', 'brain'));
    expect(files.sort()).toEqual(['decisions.md', 'map.md', 'pitfalls.md', 'seams.md', 'symbols.md']);
  });

  it('keeps the model claim that survived the gate, and records which model made it', async () => {
    const report = await new BrainStore(deps()).build();
    expect(report.kept).toBe(2); // one per distilled section, same target file
    const seams = await fs.readFile(path.join(root, '.vellum', 'brain', 'seams.md'), 'utf-8');
    expect(seams).toContain('Paths go through resolvePath.');
    expect(seams).toContain('`src/a.ts:2`');
    expect(seams).toContain('model: gpt-oss:120b');
  });

  it('drops an invented claim rather than writing it', async () => {
    const report = await new BrainStore(
      deps({
        callModel: async () =>
          'CLAIM: Everything runs through a middleware.\nFILE: src/a.ts\nLINE: 2\nQUOTE: export function middleware() {',
      })
    ).build();
    expect(report.offered).toBeGreaterThan(0);
    expect(report.kept).toBe(0);
    const seams = await fs.readFile(path.join(root, '.vellum', 'brain', 'seams.md'), 'utf-8');
    expect(seams).not.toContain('middleware');
  });

  it('still produces the deterministic half with no model configured', async () => {
    const callModel = vi.fn();
    const report = await new BrainStore(deps({ activeModel: () => null, callModel })).build();
    expect(callModel).not.toHaveBeenCalled();
    expect(report.deterministicOnly).toBe(true);
    const map = await fs.readFile(path.join(root, '.vellum', 'brain', 'map.md'), 'utf-8');
    expect(map).toContain('src — 2 files');
    const seams = await fs.readFile(path.join(root, '.vellum', 'brain', 'seams.md'), 'utf-8');
    expect(seams).toContain('no model configured');
  });

  it('refuses to build without a workspace, instead of writing somewhere', async () => {
    await expect(new BrainStore(deps({ root: () => null })).build()).rejects.toThrow('No workspace');
  });
});

describe('BrainStore.refresh', () => {
  it('re-anchors a claim whose line only moved', async () => {
    const store = new BrainStore(deps());
    await store.build();
    await fs.writeFile(path.join(root, 'src', 'a.ts'), `// a new first line\n${SOURCE}`, 'utf-8');
    const result = await store.refresh();
    expect(result.reanchored).toBeGreaterThan(0);
    expect(result.stale).toBe(0);
    const seams = await fs.readFile(path.join(root, '.vellum', 'brain', 'seams.md'), 'utf-8');
    expect(seams).toContain('`src/a.ts:3`');
    expect(seams).not.toContain('STALE');
  });

  it('marks a claim stale when its line changed, and keeps the text', async () => {
    const store = new BrainStore(deps());
    await store.build();
    await fs.writeFile(path.join(root, 'src', 'a.ts'), 'export function somethingElse() {}\n', 'utf-8');
    const result = await store.refresh();
    expect(result.stale).toBeGreaterThan(0);
    const seams = await fs.readFile(path.join(root, '.vellum', 'brain', 'seams.md'), 'utf-8');
    expect(seams).toContain('STALE');
    expect(seams).toContain('Paths go through resolvePath.');
  });

  it('clears the mark when the code comes back', async () => {
    const store = new BrainStore(deps());
    await store.build();
    await fs.writeFile(path.join(root, 'src', 'a.ts'), 'gone\n', 'utf-8');
    await store.refresh();
    await fs.writeFile(path.join(root, 'src', 'a.ts'), SOURCE, 'utf-8');
    const result = await store.refresh();
    expect(result.cleared).toBeGreaterThan(0);
  });
});

describe('BrainStore.status and estimate', () => {
  it('reports nothing before a build', async () => {
    expect(await new BrainStore(deps()).status()).toEqual({ exists: false, sections: [], staleTotal: 0 });
  });

  it('counts stale claims across sections', async () => {
    const store = new BrainStore(deps());
    await store.build();
    await fs.writeFile(path.join(root, 'src', 'a.ts'), 'gone\n', 'utf-8');
    await store.refresh();
    const status = await store.status();
    expect(status.exists).toBe(true);
    // Seams, decisions AND the symbol index all anchor into that file, so the
    // count rises with the sections rather than being pinned to two.
    expect(status.staleTotal).toBeGreaterThanOrEqual(2);
  });

  it('names what a build would read, and what it would cost', async () => {
    const estimate = await new BrainStore(deps()).estimate();
    expect(estimate.targets).toContain('src/a.ts');
    expect(estimate.approxInputTokens).toBeGreaterThan(0);
    expect(estimate.model).toBe('gpt-oss:120b');
    expect(estimate.deterministicOnly).toBe(false);
  });

  it('says the build would be deterministic when no model is configured', async () => {
    const estimate = await new BrainStore(deps({ activeModel: () => null })).estimate();
    expect(estimate.deterministicOnly).toBe(true);
    expect(estimate.model).toBeNull();
  });
});

describe('BrainStore.promptMap', () => {
  it('renders the map as plain lines for the system prompt', async () => {
    const store = new BrainStore(deps());
    await store.build();
    const rendered = await store.promptMap();
    expect(rendered).toContain('src — 2 files · entry a.ts · resolvePath');
    expect(rendered).not.toContain('---');
  });

  it('is empty before a build, so the prompt gains nothing to explain', async () => {
    expect(await new BrainStore(deps()).promptMap()).toBe('');
  });
});

describe('a project with no git and no dependency graph', () => {
  /**
   * The state a new user meets first: a per-session sandbox, or any repo the
   * TS/JS import parser cannot read. Every section used to key off the graph
   * or the churn, so the build wrote zero claims and the estimate offered to
   * read zero files — a button that looked broken (user screenshot
   * 2026-09-15).
   */
  const bare = () =>
    deps({
      graph: () => null,
      churn: async () => new Map(),
      manifest: async () => ({ scripts: {}, packageManager: 'npm' }),
      sourceFiles: async () => [
        'test-data/sample1.json',
        'test-data/sample2.json',
        'test-data/README.md',
      ],
    });

  beforeEach(async () => {
    await fs.mkdir(path.join(root, 'test-data'), { recursive: true });
    await fs.writeFile(path.join(root, 'test-data', 'README.md'), '# Samples\n\nEvery sample carries an id, a name and a description.\n', 'utf-8');
    await fs.writeFile(path.join(root, 'test-data', 'sample1.json'), '{"id":1}\n', 'utf-8');
    await fs.writeFile(path.join(root, 'test-data', 'sample2.json'), '{"id":2}\n', 'utf-8');
  });

  it('still maps the project', async () => {
    await new BrainStore(bare()).build();
    const map = await fs.readFile(path.join(root, '.vellum', 'brain', 'map.md'), 'utf-8');
    expect(map).toContain('test-data');
    expect(map).toContain('3 files');
  });

  it('offers the model the files that can carry a rule, and not the fixtures', async () => {
    const estimate = await new BrainStore(bare()).estimate();
    expect(estimate.targets).toContain('test-data/README.md');
    expect(estimate.targets).not.toContain('test-data/sample1.json');
    expect(estimate.approxInputTokens).toBeGreaterThan(0);
  });

  it('reports how many files the deterministic half will survey', async () => {
    // `files: 0` is what lets the button say "nothing to read here" instead of
    // offering a build that cannot do anything.
    expect((await new BrainStore(bare()).estimate()).files).toBe(3);
    expect((await new BrainStore(deps({ sourceFiles: async () => [] })).estimate()).files).toBe(0);
  });
});

describe('BrainStore.appendClaims', () => {
  it('adds an accepted lesson to its section once, keeping what was there', async () => {
    const store = new BrainStore(deps());
    await store.build();
    const claim = { text: 'Amounts stay in minor units.', anchor: { path: 'src/a.ts', line: 2, hash: 'abcdef' }, stale: false };
    expect(await store.appendClaims('pitfalls', [claim])).toBe(1);
    expect(await store.appendClaims('pitfalls', [claim])).toBe(0);
    const pitfalls = await fs.readFile(path.join(root, '.vellum', 'brain', 'pitfalls.md'), 'utf-8');
    expect(pitfalls.match(/Amounts stay in minor units\./g)).toHaveLength(1);
    expect(pitfalls).toContain('`src/a.ts:2` @abcdef');
  });
});

describe('BrainStore.read', () => {
  it('gives the panel every section with each claim and the line it came from', async () => {
    const store = new BrainStore(deps());
    expect(await store.read()).toEqual([]);
    await store.build();
    await store.appendClaims('pitfalls', [{ text: 'Amounts stay in minor units.', anchor: { path: 'src/a.ts', line: 2, hash: 'abcdef' }, stale: true }]);
    const read = await store.read();
    expect(read.map((s) => s.section)).toEqual((await store.status()).sections.map((s) => s.section));
    expect(read.find((s) => s.section === 'pitfalls')?.claims).toContainEqual({ text: 'Amounts stay in minor units.', path: 'src/a.ts', line: 2, stale: true });
  });
});

describe('the user editing Marginalia', () => {
  it('takes out a claim the user says is wrong, and adds their own anchored to a line', async () => {
    const store = new BrainStore(deps());
    await store.build();
    await store.appendClaims('pitfalls', [{ text: 'Wrong: amounts are floats.', anchor: null, stale: false }]);
    expect(await store.removeClaim('pitfalls', 'Wrong: amounts are floats.')).toBe(true);
    expect(await store.removeClaim('pitfalls', 'Wrong: amounts are floats.')).toBe(false);

    const [first] = await fs.readdir(root).then((names) => names.filter((n) => n.endsWith('.ts')));
    const rel = first ?? 'src/a.ts';
    expect(await store.addNote('decisions', '  Amounts stay in   minor units. ', { path: rel, line: 1 })).toBe(1);
    const decisions = (await store.read()).find((s) => s.section === 'decisions')!;
    expect(decisions.claims).toContainEqual({ text: 'Amounts stay in minor units.', path: rel, line: 1, stale: false });
  });

  it('refuses a note outside the project, past the end of its file, or empty', async () => {
    const store = new BrainStore(deps());
    await expect(store.addNote('pitfalls', 'x', { path: '../outside.ts', line: 1 })).rejects.toThrow(/outside this project/);
    await expect(store.addNote('pitfalls', 'x', { path: 'no/such.ts', line: 1 })).rejects.toThrow(/could not be read/);
    await expect(store.addNote('pitfalls', '   ')).rejects.toThrow(/Write the note/);
  });
});
