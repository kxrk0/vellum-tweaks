import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * A comment must not send a reader to a test that does not exist.
 *
 * This codebase explains itself by NAMING the gate that holds a rule —
 * "`eol.test.ts` locks both", "`guard-refusal.test.ts` holds the line by
 * calling the tools" — so the name IS the documentation, and a wrong one
 * costs a reader the search before they conclude the guarantee was never
 * written. `agent-bridge.ts` said "`spend-shape.test.ts` now holds this type
 * against the real class" and `CLAUDE.md` repeated it; the file is
 * `bridge-shapes.test.ts`, and that is the only stale name in the tree.
 *
 * A test-file name is the right thing to check and a source path is not: the
 * same sweep over backticked `*.ts` references turns up 31 hits, and almost
 * all are example paths in prose (`src/foo.ts`, `hot.ts`, `one/a.ts`) or
 * deliberate references to something removed — `hooks/useDialogFocus.ts` in
 * `DialogFocusGuard.tsx` names the hook it replaced, on purpose. Nobody
 * writes `foo.test.ts` as an example, so this one needs no exemption list.
 *
 * Measured when it landed: 401 test files, one bad name.
 *
 * THIS file is the one place allowed to name a missing one, because
 * explaining the rule means quoting what broke it. It excludes itself, the
 * way `quoted-literals.test.ts` leaves itself out of its own importer count.
 */

const ROOT = process.cwd();
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'release', 'dist', 'coverage']);

/** Every test file's basename, anywhere in the repository. */
function testFileNames(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name));
      } else if (e.name.includes('.test.') || e.name.includes('.spec.')) {
        out.add(e.name);
      }
    }
  };
  walk(ROOT);
  return out;
}

/** Every file whose prose a reader follows: the source, the scripts, the docs. */
function proseFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(p);
      } else if (/\.(tsx?|mjs)$/.test(e.name) && e.name !== 'test-names.test.ts') {
        out.push(p);
      }
    }
  };
  walk(join(ROOT, 'src'));
  if (existsSync(join(ROOT, 'scripts'))) walk(join(ROOT, 'scripts'));
  for (const doc of ['CLAUDE.md', 'AGENTS.md', 'README.md']) {
    const p = join(ROOT, doc);
    if (existsSync(p)) out.push(p);
  }
  return out;
}

const REF = /`([A-Za-z0-9_./-]*\.(?:test|spec)\.(?:ts|tsx|mjs))`/g;

describe('every test file a comment names exists', () => {
  const names = testFileNames();
  const files = proseFiles();

  it('read enough of both sides to mean anything', () => {
    // The guard on the guard: a walk that stopped finding files would pass
    // the check below with nothing to check.
    expect(names.size).toBeGreaterThan(300);
    expect(files.length).toBeGreaterThan(900);

    // The DOCS by name, because `src` alone satisfies the count above — a
    // mutant that dropped them stayed green, which is how this line exists.
    // CLAUDE.md is read into the system prompt every turn, so a stale gate
    // name there is a wrong fact handed to the model, not a browsing
    // inconvenience.
    const docs = files.map((p) => p.split(sep).pop());
    expect(docs).toContain('CLAUDE.md');
    expect(docs).toContain('AGENTS.md');
    expect(docs).toContain('README.md');
  });

  it('finds no name that resolves to nothing', () => {
    const bad: string[] = [];
    for (const p of files) {
      const text = readFileSync(p, 'utf8');
      for (const m of text.matchAll(REF)) {
        const ref = m[1]!;
        const base = ref.split('/').pop()!;
        if (names.has(base)) continue;
        const where = relative(ROOT, p).split(sep).join('/');
        bad.push(`${ref} — ${where}:${text.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(
      bad,
      `these name a test file that does not exist:\n${bad.join('\n')}`
    ).toEqual([]);
  });

  it('matches a real name when one is there', () => {
    // A regex that stopped matching would pass the check above in silence,
    // so it is asked directly rather than trusted.
    const hits = [...'see `eol.test.ts` and `run-fold.test.mjs`'.matchAll(REF)].map((m) => m[1]);
    expect(hits).toEqual(['eol.test.ts', 'run-fold.test.mjs']);
  });
});
