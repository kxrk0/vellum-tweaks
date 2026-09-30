import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../../shared/strip-comments';

/**
 * Every workspace-scoped subsystem follows the folder the user opened.
 *
 * `workspace.setRoot` is overridden in `main/index.ts` and rebinds ten
 * subsystems; the rest ride a chain of `onWorkspaceChanged` decorators the
 * override calls last. Nothing held either together, and on 2026-09-22 the
 * language server was the one line on that list that did NOT take the new
 * path — it got `lsp.restart()`, which comes back on the root it was ALREADY
 * on, so opening a folder from the welcome screen started no server for the
 * whole session and neither reader said a word about it.
 *
 * Two properties, because they break differently:
 *
 *   COVERAGE   a subsystem that holds a workspace must be rebound when the
 *              workspace moves, or it answers about the folder the session
 *              left — silently, since every one of them degrades to "nothing
 *              here" rather than to an error.
 *   CHAIN      each `onWorkspaceChanged` link calls the one it captured.
 *              Forgetting that in ONE link stops the rebinding of everything
 *              registered before it, which is the same failure multiplied by
 *              eight, and the decorators are hand-written nine times over.
 *
 * Both pass today. That is exactly when to lock them: this file exists so the
 * tenth decorator, and the next subsystem with a `setWorkspace`, cannot be
 * the one that quietly is not wired.
 */

const MAIN = join(process.cwd(), 'src', 'main');
const index = stripComments(readFileSync(join(MAIN, 'index.ts'), 'utf-8').replace(/\r\n/g, '\n'));

/**
 * Classes whose binder is called by something OTHER than `index.ts`, with the
 * reason. An exemption is a claim, so it names who does the binding.
 */
const BOUND_ELSEWHERE: Record<string, string> = {
  // `LspHost` constructs it and `start(root)` points it at the folder, so it
  // follows `lsp.rebind(absolutePath)` in the override.
  ServerRegistry: 'LspHost.start',
};

function mainFiles(dir = MAIN): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...mainFiles(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** Every exported class in `src/main` that takes a workspace root. */
function classesWithBinder(): string[] {
  const found: string[] = [];
  for (const file of mainFiles()) {
    const src = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
    for (const m of src.matchAll(/export class (\w+)/g)) {
      const rest = src.slice(m.index!);
      const next = rest.indexOf('\nexport class ', 1);
      const body = next > 0 ? rest.slice(0, next) : rest;
      // `rebind` counts: `LspHost` names its binder that, and a sweep that
      // did not look for it left out the very subsystem this file was
      // written for — mutation said so, the one survivor being today's bug
      // put back.
      if (/^ {2}(?:async\s+)?(setWorkspace|setWorkspaceRoot|loadWorkspace|rebind)\s*\(/m.test(body)) {
        found.push(m[1]!);
      }
    }
  }
  return [...new Set(found)];
}

/** The `{ … }` starting at the first brace on or after `from`. */
function block(src: string, from: number): string {
  const open = src.indexOf('{', from);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  return '';
}

/** The setRoot override plus every link of the onWorkspaceChanged chain. */
function rebindRegions(): string[] {
  const regions: string[] = [];
  const at = index.indexOf('workspace.setRoot = (requested');
  expect(at, 'the setRoot override moved').toBeGreaterThan(-1);
  regions.push(block(index, at));
  for (const m of index.matchAll(/onWorkspaceChanged = \(/g)) regions.push(block(index, m.index!));
  return regions;
}

/**
 * What `index.ts` calls an instance of `cls` — a local `new`, a deferred
 * assignment to a hoisted `let`, or an imported module singleton.
 */
function instanceNames(cls: string): string[] {
  const names: string[] = [];
  for (const m of index.matchAll(new RegExp('(?:const|let)\\s+(\\w+)[^=\\n]*=\\s*new ' + cls + '\\b', 'g'))) {
    names.push(m[1]!);
  }
  for (const m of index.matchAll(new RegExp('^\\s*(\\w+)\\s*=\\s*new ' + cls + '\\b', 'gm'))) {
    names.push(m[1]!);
  }
  // A module singleton: `import { recipeStore } from './recipes/store'`.
  const lower = cls.charAt(0).toLowerCase() + cls.slice(1);
  if (new RegExp('import \\{[^}]*\\b' + lower + '\\b[^}]*\\}').test(index)) names.push(lower);
  return [...new Set(names)];
}

describe('a folder switch reaches every subsystem that holds a folder', () => {
  const regions = rebindRegions();
  const region = regions.join('\n');
  const classes = classesWithBinder();

  it('finds the subsystems and the rebind sites', () => {
    // A sweep that finds nothing passes every case below.
    expect(classes.length, 'no classes with a workspace binder — did src/main move?').toBeGreaterThan(8);
    expect(regions.length, 'no rebind region — did the override move?').toBeGreaterThan(5);
  });

  for (const cls of classesWithBinder()) {
    it(`${cls} is rebound`, () => {
      if (BOUND_ELSEWHERE[cls]) {
        // The exemption is a claim about another module, so it is checked.
        expect(
          readFileSync(join(MAIN, 'lsp', 'lsp-host.ts'), 'utf-8'),
          `${cls} claims to be bound by ${BOUND_ELSEWHERE[cls]}`
        ).toMatch(/registry\.setWorkspace\(/);
        return;
      }
      const names = instanceNames(cls);
      expect(names.length, `index.ts never builds a ${cls}`).toBeGreaterThan(0);
      const bound = names.some((n) =>
        new RegExp('\\b' + n + '[?.]*\\.(setWorkspace|setWorkspaceRoot|loadWorkspace|rebind)\\s*\\(').test(region)
      );
      expect(
        bound,
        `${cls} (as ${names.join(' / ')}) keeps the folder the session started in`
      ).toBe(true);
    });
  }
});

describe('the onWorkspaceChanged chain', () => {
  it('every link calls the one it captured', () => {
    // Nine hand-written decorators, each `const _prevX = onWorkspaceChanged`
    // followed by a reassignment. A link that forgets its `_prevX(root)` call
    // silently stops the rebinding of EVERYTHING registered before it.
    const links = [...index.matchAll(/const (_prev\w*)\s*=\s*onWorkspaceChanged;/g)].map(
      (m) => m[1]!
    );
    expect(links.length, 'no chain links — did the pattern change?').toBeGreaterThan(5);

    const unlinked: string[] = [];
    for (const prev of links) {
      const at = index.indexOf('const ' + prev + ' = onWorkspaceChanged;');
      const body = block(index, index.indexOf('onWorkspaceChanged = (', at));
      if (!new RegExp('\\b' + prev + '\\s*\\(').test(body)) unlinked.push(prev);
    }
    expect(unlinked, `chain links that drop their predecessor: ${unlinked.join(', ')}`).toEqual([]);
  });

  it('the override runs the chain at all', () => {
    const at = index.indexOf('workspace.setRoot = (requested');
    expect(block(index, at)).toMatch(/onWorkspaceChanged\(\s*absolutePath\s*\)/);
  });
});

describe('the override follows only a root the service bound', () => {
  // A chat whose folder was deleted asked for it, the service refused and kept
  // the old root, and the override rebound tsserver, rules, memory, hooks, git,
  // the index and MCP onto the missing path anyway (main.log, 2026-09-30).
  it('asks setRoot first and stops on a refusal, before any rebind', () => {
    const start = index.indexOf('workspace.setRoot = (');
    expect(start).toBeGreaterThan(-1);
    const body = index.slice(start, index.indexOf('\n    };', start));
    const guard = body.search(/if \(!_origSetRoot\([^)]*\)\) return false;/);
    expect(guard).toBeGreaterThan(-1);
    expect(body.indexOf('claudeMdLoader.watch(')).toBeGreaterThan(guard);
    expect(body.indexOf('lsp.rebind(')).toBeGreaterThan(guard);
    expect(body.indexOf('onWorkspaceChanged(')).toBeGreaterThan(guard);
  });
});
