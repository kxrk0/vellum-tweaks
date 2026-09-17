import { describe, expect, it } from 'vitest';
import { buildFileMap } from './file-map';

describe('buildFileMap', () => {
  it('returns empty string for no files', () => {
    expect(buildFileMap([])).toBe('');
  });

  it('lists root files on a ./ line', () => {
    const map = buildFileMap(['package.json', 'README.md']);
    expect(map).toContain('./ — package.json, README.md');
  });

  it('summarises a directory with subdir counts and file samples', () => {
    const map = buildFileMap([
      'src/index.ts',
      'src/util.ts',
      'src/lib/a.ts',
      'src/lib/b.ts',
      'src/lib/c.ts',
    ]);
    expect(map).toContain('src/ — 5 files:');
    expect(map).toContain('lib/ (3)');
    expect(map).toContain('index.ts');
  });

  it('sorts directories by size, biggest first', () => {
    const paths = [
      'small/one.ts',
      ...Array.from({ length: 10 }, (_, i) => `big/f${i}.ts`),
    ];
    const map = buildFileMap(paths);
    const bigIdx = map.indexOf('big/');
    const smallIdx = map.indexOf('small/');
    expect(bigIdx).toBeGreaterThanOrEqual(0);
    expect(bigIdx).toBeLessThan(smallIdx);
  });

  it('caps output lines and notes the overflow', () => {
    const paths: string[] = [];
    for (let d = 0; d < 60; d++) paths.push(`dir${d}/file.ts`);
    const map = buildFileMap(paths);
    expect(map.split('\n').length).toBeLessThanOrEqual(42);
    expect(map).toMatch(/\+\d+ more directories/);
  });

  it('normalises backslash paths', () => {
    const map = buildFileMap(['src\\main\\index.ts']);
    expect(map).toContain('src/ — 1 files: main/ (1)');
  });
});

/**
 * What the map is FOR is grounding paths, so the thing to measure is reach:
 * the share of the repository that sits under a directory the map actually
 * names. A line names its own path and, inside it, its biggest children.
 *
 * The old one-line-per-top-level-directory rule scored badly on any repo whose
 * code lives under a single root — the normal shape — because `src/` got one
 * line whatever it held, while a directory with one file in it got a line too.
 */
function namedDirs(map: string): Set<string> {
  const named = new Set<string>();
  for (const line of map.split('\n')) {
    const m = /^(\S+)\/ — /.exec(line);
    if (!m) continue;
    const base = m[1] === '.' ? '' : m[1]!;
    named.add(base);
    // Children named inside the line, e.g. `tools/ (30)`.
    for (const c of line.matchAll(/(?:^|,\s)([A-Za-z0-9._-]+)\/ \(\d+\)/g)) {
      named.add(base ? `${base}/${c[1]}` : c[1]!);
    }
  }
  return named;
}

/** Depth of the most specific named directory containing `file`, else 0. */
function reachDepth(named: Set<string>, file: string): number {
  const segs = file.split('/');
  for (let i = segs.length - 1; i > 0; i--) {
    const prefix = segs.slice(0, i).join('/');
    if (named.has(prefix)) return i;
  }
  return 0;
}

describe('file map reach', () => {
  // The shape this repository actually has: almost everything under one root,
  // plus a scatter of small top-level directories.
  const repo: string[] = [
    ...['package.json', 'README.md', 'CLAUDE.md', 'tsconfig.json'],
    ...Array.from({ length: 60 }, (_, i) => `src/main/tools/tool-${i}.ts`),
    ...Array.from({ length: 55 }, (_, i) => `src/main/agent/agent-${i}.ts`),
    ...Array.from({ length: 50 }, (_, i) => `src/main/ipc/ipc-${i}.ts`),
    ...Array.from({ length: 40 }, (_, i) => `src/main/providers/p-${i}.ts`),
    ...Array.from({ length: 70 }, (_, i) => `src/renderer/src/components/c-${i}.tsx`),
    ...Array.from({ length: 30 }, (_, i) => `src/renderer/src/stores/s-${i}.ts`),
    ...Array.from({ length: 20 }, (_, i) => `src/cli/bridge/b-${i}.ts`),
    ...Array.from({ length: 9 }, (_, i) => `src/shared/sh-${i}.ts`),
    'bin/vellum-cli.mjs',
    'media/icon.svg',
    ...Array.from({ length: 8 }, (_, i) => `build/icons/i-${i}.png`),
    ...Array.from({ length: 4 }, (_, i) => `docs/d-${i}.md`),
  ];

  it('names directories deep enough to reach most of the repository', () => {
    const map = buildFileMap(repo);
    const named = namedDirs(map);
    const files = repo.filter((f) => f.includes('/'));
    const depths = files.map((f) => reachDepth(named, f));
    const deep = depths.filter((d) => d >= 3).length / files.length;
    const mean = depths.reduce((a, b) => a + b, 0) / files.length;

    console.info(
      `[file-map] ${map.split('\n').length} lines, ${map.length} chars; ` +
        `mean named depth ${mean.toFixed(2)}, ${(deep * 100).toFixed(0)}% of files under a depth>=3 directory`
    );

    // Under the old rule `src/` was the only line for all of it: every file
    // under src scored depth 2 at best, so this was 0%.
    expect(deep).toBeGreaterThan(0.6);
    // Every file is under SOMETHING named — no file is invisible.
    expect(depths.every((d) => d > 0)).toBe(true);
  });

  it('spends its budget where the files are, not per top-level directory', () => {
    const map = buildFileMap(repo);
    // The big root is expanded…
    expect(map).toContain('src/main/ —');
    expect(map).toContain('src/renderer/ —');
    // …and a one-file directory does not get the same billing as 205 files.
    const mediaLine = map.split('\n').find((l) => l.startsWith('media/'));
    const mainLine = map.split('\n').find((l) => l.startsWith('src/main/'));
    expect(mainLine).toBeDefined();
    if (mediaLine) expect(map.indexOf('src/main/')).toBeLessThan(map.indexOf('media/'));
  });

  it('stays inside the character budget it is allowed', () => {
    // A pathological tree: deep, wide, and far more directories than lines.
    const wide: string[] = [];
    for (let a = 0; a < 12; a++)
      for (let b = 0; b < 12; b++)
        for (let c = 0; c < 6; c++) wide.push(`top${a}/mid${b}/leaf${c}/file.ts`);

    const map = buildFileMap(wide);
    expect(map.length).toBeLessThanOrEqual(1500);
    expect(map.split('\n').length).toBeLessThanOrEqual(41);
    expect(map).toMatch(/\+\d+ more directories/);
  });

  it('never names a directory before the one that contains it', () => {
    const map = buildFileMap(repo);
    const lines = map.split('\n').filter((l) => /^\S+\/ — /.test(l) && !l.startsWith('./'));
    const seen = new Set<string>();
    for (const line of lines) {
      const p = /^(\S+)\/ — /.exec(line)![1]!;
      const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : null;
      if (parent) expect(seen.has(parent), `${p} listed before ${parent}`).toBe(true);
      seen.add(p);
    }
  });
});
