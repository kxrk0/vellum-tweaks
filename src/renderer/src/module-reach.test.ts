// @vitest-environment node
// Reads source text and never touches the DOM. See `node-env-coverage.test.ts`
// for why that matters and what holds it.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * A renderer module nothing can reach.
 *
 * The desktop has shed whole surfaces — the Monaco IDE, the Pulse dashboard,
 * three zustand stores, `recent-workspaces.ts`, `useDialogFocus.ts` — and each
 * time the last importer went before the file did. A component with no
 * importer is not merely unused: it is READ as live. `TokenMeter.tsx` carried
 * a compaction subscription and a colour scale that `ContextInspectorOverlay`
 * still cites as the palette to mirror, while `ContextGauge`'s own header says
 * it "was mounted nowhere". `GitDiffText.tsx` opened by describing itself as
 * "shared by the git_diff/git_show tool cards" — tools the registry lost when
 * it went from 118 to 17. Both were deleted on 2026-09-22; this is what
 * catches the next one.
 *
 * Lazy imports count. `OnboardingWizard` and `ConversationGraph` are reached
 * only through `React.lazy(() => import(...))` in `App.tsx`, and the first
 * sweep written for this called them dead. That is the way this check is most
 * likely to be wrong, so it is the case it is written around.
 */

const ROOT = path.resolve(__dirname);

/** Entry points: reached by the bundler or a config, never by an import. */
export const ENTRIES = new Set(['main.tsx', 'App.tsx', 'test-setup.ts']);

/** Reached by a static `from './x'` or a lazy `import('./x')`, and not by a
 *  longer name that merely ends in it. */
export function reachedBy(source: string, base: string): boolean {
  return new RegExp(`(?:from|import\\()\\s*'[^']*\\b${base}'`).test(source);
}

/**
 * The modules in `sources` that nothing else imports.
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
    if (ENTRIES.has(name)) continue;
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
      orphansIn(map({ 'a/Widget.tsx': 'export const Widget = 1;', 'App.tsx': 'nothing' }))
    ).toEqual(['a/Widget.tsx']);
  });

  it('counts a static import', () => {
    expect(
      orphansIn(map({ 'a/Widget.tsx': 'x', 'App.tsx': "import { Widget } from './a/Widget';" }))
    ).toEqual([]);
  });

  it('counts a lazy import, which the first sweep did not', () => {
    expect(
      orphansIn(
        map({ 'a/Widget.tsx': 'x', 'App.tsx': "const W = lazy(() => import('./a/Widget'));" })
      )
    ).toEqual([]);
  });

  it('does not count a longer name that ends in this one', () => {
    expect(
      orphansIn(map({ 'a/Bar.tsx': 'x', 'App.tsx': "import { FooBar } from './a/FooBar';" }))
    ).toEqual(['a/Bar.tsx']);
  });

  it('does not count a mention in prose', () => {
    // `ContextGauge` names `TokenMeter` in a comment explaining that it
    // replaced it. A sweep that read that as a reference would have kept the
    // file alive for ever.
    expect(
      orphansIn(map({ 'a/Widget.tsx': 'x', 'App.tsx': '// Widget was replaced by Gauge' }))
    ).toEqual(['a/Widget.tsx']);
  });

  it('does not count a file importing itself', () => {
    expect(orphansIn(map({ 'a/Widget.tsx': "from './Widget'" }))).toEqual(['a/Widget.tsx']);
  });

  it('leaves the entry points and the tests alone', () => {
    expect(
      orphansIn(
        map({ 'App.tsx': 'x', 'main.tsx': 'x', 'test-setup.ts': 'x', 'a/x.test.ts': 'x' })
      )
    ).toEqual([]);
  });
});

describe('every renderer module is reachable', () => {
  it('has no module that nothing imports', () => {
    const files = walk(ROOT);
    const sources = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
    const orphans = orphansIn(sources).map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
    expect(orphans, 'nothing can reach these').toEqual([]);
  });
});
