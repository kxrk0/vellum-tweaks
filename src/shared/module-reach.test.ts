import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * A module nothing can reach.
 *
 * This app has shed whole surfaces — the Monaco IDE, the Pulse dashboard,
 * three zustand stores, `recent-workspaces.ts`, `useDialogFocus.ts` — and each
 * time the last importer went before the file did. A module with no importer
 * is not merely unused: it is READ as live, usually because it describes its
 * own call sites in the present tense.
 *
 * Three found so far. `TokenMeter.tsx` carried a compaction subscription while
 * its replacement's header said it "was mounted nowhere";
 * `chat/GitDiffText.tsx` opened "shared by the git_diff/git_show tool cards",
 * tools the registry lost going from 118 to 17; and
 * `extensions/grammar-applier.ts` was a stub for `monaco-textmate`, a package
 * that is not installed, whose one real job — reading grammar contributions
 * off a manifest — `vsix-loader.ts` already does.
 *
 * It covers the whole of `src` since 2026-09-22, not the renderer alone: main
 * reaches most of its modules through `main/index.ts` and the rest through
 * `cli/bridge/main-modules.ts`, whose entries are literal `import('...')`
 * specifiers, so the same rule reads both.
 *
 * Lazy imports COUNT. `OnboardingWizard` and `ConversationGraph` are reached
 * only through `React.lazy(() => import(...))` in `App.tsx`, and the first
 * sweep written for this called them dead. That is the way this check is most
 * likely to be wrong, so it is the case it is written around.
 */

const SRC = path.resolve(__dirname, '..');

/** Reached by the bundler, the bin shim or a config — never by an import.
 *  By PATH, not by basename: `main/ipc/index.ts` and `renderer/src/i18n/index.ts`
 *  are ordinary barrels and stay under the sweep. */
export const ENTRIES = new Set([
  // `tsconfig.contract.json` includes this one by path; it is what
  // `npm run check:contract` type-checks, and nothing imports it.
  'api-contract.ts',
  'main/index.ts',
  'preload/index.ts',
  'cli/index.ts',
  'renderer/src/main.tsx',
  'renderer/src/App.tsx',
  'renderer/src/test-setup.ts',
]);

/** Reached by a static `from './x'` or a lazy `import('./x')`, and not by a
 *  longer name that merely ends in it. */
export function reachedBy(source: string, base: string): boolean {
  return new RegExp(`(?:from|import\\(?)\\s*['"][^'"]*\\b${base}['"]`).test(source);
}

/**
 * The modules in `sources` that nothing else imports. Keys are paths relative
 * to `src`, in one spelling.
 *
 * Pure and exported for the reason `classify` is in `node-env-coverage`: a
 * sweep over a tree that is already correct cannot tell a working rule from
 * one that answers "reached" to everything, so the rule is asked with input
 * of its own.
 */
export function orphansIn(sources: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [file] of sources) {
    const name = path.basename(file);
    if (name.includes('.test.') || name.includes('.bench.')) continue;
    // Ambient declarations are pulled in by tsconfig's `include`, not by an
    // import, so nothing ever names them.
    if (name.endsWith('.d.ts')) continue;
    if (ENTRIES.has(file)) continue;
    const base = name.replace(/\.tsx?$/, '');
    let reached = false;
    for (const [other, text] of sources) {
      if (other !== file && reachedBy(text, base)) {
        reached = true;
        break;
      }
    }
    if (!reached) out.push(file);
  }
  return out.sort();
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('orphansIn', () => {
  const map = (o: Record<string, string>): Map<string, string> => new Map(Object.entries(o));

  it('names a module nothing imports', () => {
    expect(
      orphansIn(map({ 'a/Widget.tsx': 'export const Widget = 1;', 'main/index.ts': 'nothing' }))
    ).toEqual(['a/Widget.tsx']);
  });

  it('counts a static import', () => {
    expect(
      orphansIn(
        map({ 'a/Widget.tsx': 'x', 'main/index.ts': "import { Widget } from './a/Widget';" })
      )
    ).toEqual([]);
  });

  it('counts a lazy import, which the first sweep did not', () => {
    expect(
      orphansIn(
        map({
          'a/Widget.tsx': 'x',
          'main/index.ts': "const W = lazy(() => import('./a/Widget'));",
        })
      )
    ).toEqual([]);
  });

  it('counts a double-quoted specifier', () => {
    expect(
      orphansIn(map({ 'a/Widget.tsx': 'x', 'main/index.ts': 'import "./a/Widget";' }))
    ).toEqual([]);
  });

  it('does not count a longer name that ends in this one', () => {
    expect(
      orphansIn(map({ 'a/Bar.tsx': 'x', 'main/index.ts': "import { FooBar } from './a/FooBar';" }))
    ).toEqual(['a/Bar.tsx']);
  });

  it('does not count a mention in prose', () => {
    // `ContextGauge` names `TokenMeter` in a comment explaining that it
    // replaced it. A sweep that read that as a reference would have kept the
    // file alive for ever.
    expect(
      orphansIn(map({ 'a/Widget.tsx': 'x', 'main/index.ts': '// Widget was replaced by Gauge' }))
    ).toEqual(['a/Widget.tsx']);
  });

  it('does not count a file importing itself', () => {
    expect(orphansIn(map({ 'a/Widget.tsx': "from './Widget'" }))).toEqual(['a/Widget.tsx']);
  });

  it('leaves the entry points, the tests and the ambient declarations alone', () => {
    expect(
      orphansIn(
        map({
          'main/index.ts': 'x',
          'preload/index.ts': 'x',
          'cli/index.ts': 'x',
          'renderer/src/App.tsx': 'x',
          'a/x.test.ts': 'x',
          'a/vendor.d.ts': 'x',
        })
      )
    ).toEqual([]);
  });

  it('still sweeps a barrel called index.ts that is not an entry point', () => {
    // Exempting the BASENAME would have skipped `main/ipc/index.ts` and
    // `renderer/src/i18n/index.ts`, which are ordinary modules.
    expect(orphansIn(map({ 'main/ipc/index.ts': 'x' }))).toEqual(['main/ipc/index.ts']);
  });
});

describe('every module in src is reachable', () => {
  it('has none that nothing imports', () => {
    const files = walk(SRC);
    const sources = new Map(
      files.map((f) => [path.relative(SRC, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')])
    );
    expect(orphansIn(sources), 'nothing can reach these').toEqual([]);
  });
});
