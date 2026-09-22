import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { cjsDirname, cjsFilename } from './module-dir';

/**
 * `src/main` is built two ways, and three of its modules only knew one.
 *
 * electron-vite emits CJS for the desktop, where `__dirname` and `__filename`
 * are module globals. The CLI loads the same files as ESM — from source under
 * type-stripping, and from the esbuild bundle in a published install — where a
 * bare reference is a `ReferenceError`.
 *
 * `plugins/plugin-host.ts` was the live one: it computed a resources path
 * OUTSIDE the try that promises the step is non-fatal, so the error escaped
 * `seedExample`, escaped `PluginHost.load()`, and the CLI loaded no plugins at
 * all — reported by `vellum doctor` as `plugin 0/0 enabled`, which is what a
 * clean machine looks like. The first honest line it printed read
 * `plugin unavailable — __dirname is not defined`, and after the fix
 * `plugin 1/1 enabled`.
 *
 * `lsp/tsserver.ts` was the quiet one: its reference sat INSIDE a try whose
 * comment blames "app bundle without typescript", so the copy the app ships
 * was simply never found on the CLI.
 */

const MAIN = path.resolve(__dirname, '..');

/**
 * Every main module the CLI can reach, followed from the static map rather
 * than guessed: a module is reachable if `main-modules.ts` names it or
 * something reachable imports it.
 */
function cliReachable(): string[] {
  const map = fs.readFileSync(
    path.resolve(MAIN, '..', 'cli', 'bridge', 'main-modules.ts'),
    'utf8'
  );
  const seen = new Set<string>();
  const queue = [...map.matchAll(/'([a-z0-9/-]+\.ts)':/g)].map((m) => m[1]!);
  while (queue.length) {
    const rel = queue.pop()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const file = path.join(MAIN, rel);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/from\s+'(\.[^']+)'/g)) {
      let next = path.normalize(path.join(path.dirname(rel), m[1]!)).split(path.sep).join('/');
      if (!next.endsWith('.ts')) next += '.ts';
      if (fs.existsSync(path.join(MAIN, next))) queue.push(next);
    }
  }
  return [...seen];
}

describe('cjsDirname / cjsFilename', () => {
  it('answer under this suite, which vitest runs as CJS-ish', () => {
    // Whatever the runner gives them, the contract is the same: a string or
    // null, never a throw. The throw is the whole failure.
    expect(() => cjsDirname()).not.toThrow();
    expect(() => cjsFilename()).not.toThrow();
  });

  it('are a string or null and nothing else', () => {
    for (const v of [cjsDirname(), cjsFilename()]) {
      expect(v === null || typeof v === 'string').toBe(true);
    }
  });
});

/** The file where a bare `require` is deliberate; see its own case. */
const PTY_EXEMPT = 'terminal/manager.ts';

/**
 * Every BARE `require(` in one main module, comments stripped.
 *
 * The `[^.\w]` prefix is the whole rule, and it is what makes `createRequire`
 * and `cjsRequire()` — the two ways to HAVE a require under ESM — not hits:
 * both end in a word character, and a member call carries the dot. A second
 * guard naming them by hand was here and a mutation sweep proved it could
 * never fire, which is the duplication this codebase warns about.
 */
function bareRequires(rel: string): string[] {
  const src = stripComments(fs.readFileSync(path.join(MAIN, rel), 'utf8'));
  const hits: string[] = [];
  for (const m of src.matchAll(/(^|[^.\w])require\s*\(/g)) {
    const at = m.index ?? 0;
    hits.push(src.slice(at, at + 44).replace(/\s+/g, ' ').trim());
  }
  return hits;
}

describe('no CLI-reachable module assumes CJS', () => {
  it('and the sweep really reaches most of main, or it proves nothing', () => {
    // A traversal that silently found six files would pass this suite while
    // checking almost nothing.
    expect(cliReachable().length).toBeGreaterThan(100);
  });

  it('uses no bare __dirname or __filename', () => {
    // `typeof` inside the helper is legal on an undeclared identifier; a bare
    // reference anywhere else is the ReferenceError.
    const offenders: string[] = [];
    for (const rel of cliReachable()) {
      if (rel === 'core/module-dir.ts') continue; // the guard itself
      const src = stripComments(fs.readFileSync(path.join(MAIN, rel), 'utf8'));
      if (/(^|[^.\w])(__dirname|__filename)\b/.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('calls no bare require either, which fails the same way', () => {
    // The third CJS global, and the one that hid longest: every call site
    // sits in a try, so the ReferenceError under ESM is CAUGHT and the
    // module degrades. `agent/tokenize.ts` counted every CLI token at
    // char/4 from a checkout for exactly that reason — measured on code,
    // 200 against a real 380 — and `agent/claudemd-loader.ts` returned
    // early from its watcher, so the instruction cascade never reloaded.
    //
    // `createRequire` and `cjsRequire()` are the ways to have one.
    const offenders: string[] = [];
    for (const rel of cliReachable()) {
      if (rel === 'core/module-dir.ts') continue; // the guard itself
      if (rel === PTY_EXEMPT) continue; // deliberate — its own case below
      for (const hit of bareRequires(rel)) offenders.push(`${rel}  ${hit}`);
    }
    expect(offenders).toEqual([]);
  });

  it('exempts the PTY pick, and the exemption is checked', () => {
    // The one place a bare `require` is the right answer: `node-pty` is a
    // native module bound to Electron's ABI and `@homebridge/...` is a second
    // candidate that may not be installed at all, so the try is load-bearing
    // rather than defensive. Under ESM the ReferenceError lands on the spawn
    // shim — which is the path a terminal drives anyway, `shell-runner.ts`
    // existing for exactly that — so resolving it properly would dlopen a
    // native module on every `vellum task` for a subsystem no CLI path builds.
    //
    // Checked, the way `rebind-coverage.test.ts` checks its one exemption: a
    // stale entry here would silently re-open the hole the sweep above closes.
    expect(bareRequires(PTY_EXEMPT)).toHaveLength(2);

    // And the warning must not name a cause it cannot know. It read
    // "node-pty unavailable", which under the CLI was a guess about the
    // package when the truth was the module system.
    const src = fs.readFileSync(path.join(MAIN, PTY_EXEMPT), 'utf8');
    expect(src).not.toMatch(/node-pty unavailable/);
    expect(src).toMatch(/no `require`/);
  });
});

describe('the non-fatal step really is', () => {
  it("seedExample's path computation is inside its own try", () => {
    // It was above it, which is how a step whose own comment says "skip
    // silently — Non-fatal" took the whole loader down.
    const src = stripComments(
      fs.readFileSync(path.join(MAIN, 'plugins', 'plugin-host.ts'), 'utf8')
    )
      .split('\r\n')
      .join('\n');
    const body = src.slice(src.indexOf('private async seedExample'));
    // Anchored on the COPY, which is the step being protected — the first
    // `try` in this method guards the already-seeded check, and a comment
    // anchor cannot work here because the source is read stripped.
    const copyAt = body.indexOf('fs.cp(');
    const tryAt = body.lastIndexOf('try {', copyAt);
    const resolveAt = body.indexOf('bundledResourcesDir()');
    expect(copyAt).toBeGreaterThan(-1);
    expect(tryAt).toBeGreaterThan(-1);
    expect(resolveAt).toBeGreaterThan(tryAt);
    expect(resolveAt).toBeLessThan(copyAt);
  });

  it('and the bin shim declares where those resources are', () => {
    const shim = fs.readFileSync(path.resolve(MAIN, '..', '..', 'bin', 'vellum-cli.mjs'), 'utf8');
    expect(shim).toMatch(/process\.env\.VELLUM_RESOURCES_DIR\s*=/);
  });
});

describe('under real ESM, which is the case this exists for', () => {
  it('answers null rather than throwing', () => {
    // vitest runs this suite with `__dirname` defined, so the property the
    // module is FOR cannot be observed in-process: a mutant returning the bare
    // global passes every case above. A child process loading the same file as
    // ESM is where the question can be asked.
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    const probe = [
      `const m = await import(${JSON.stringify(
        require('node:url').pathToFileURL(path.join(__dirname, 'module-dir.ts')).href
      )});`,
      'process.stdout.write(JSON.stringify([m.cjsDirname(), m.cjsFilename()]));',
    ].join('\n');
    const out = execFileSync(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', '--input-type=module', '--eval', probe],
      { encoding: 'utf8' }
    );
    expect(JSON.parse(out)).toEqual([null, null]);
  });
});
