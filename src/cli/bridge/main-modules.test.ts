import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { loadMain } from './main-modules';

/**
 * The published npm package's CLI could not run a turn.
 *
 * The bridge reached `src/main` through `await import(<computed path>)` —
 * `urlForSrc`, `urlFor`, `srcUrl`, one per file — and esbuild cannot follow a
 * computed specifier, so it left them as RUNTIME resolutions in the bundle,
 * pointing at a `src/main` that `package.json`'s `files` list does not ship.
 * Measured by installing the tarball into a scratch project:
 *
 *   $ node node_modules/vellum-code/bin/vellum-cli.mjs task "say hi" …
 *   Error [ERR_MODULE_NOT_FOUND]: Cannot find module
 *     …/node_modules/src/main/providers/registry.ts
 *
 * — the FIRST such import, before it reached a provider. A checkout was never
 * affected: `bin/vellum-cli.mjs` runs from source there and only falls back to
 * the bundle when `src/cli/index.ts` is absent, which is exactly an install.
 *
 * `build-cli.mjs` had always assumed main would be bundled: its own comment
 * says only the electron family stays external "because `src/main` imports
 * `electron` at module scope". The 65 computed imports are what defeated it.
 *
 * After the fix, the same installed command reached the provider and was
 * answered `DeepSeek rejected the API key (HTTP 401)` — the whole chain
 * loaded and made a real request.
 */

const CLI_DIR = path.resolve(__dirname, '..');

/** Every non-test CLI source file. */
function cliSources(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) out.push(p);
    }
  };
  walk(CLI_DIR);
  return out;
}

describe('the CLI reaches main through static imports', () => {
  it('has no computed dynamic import left in production source', () => {
    // A computed specifier is invisible to the bundler and therefore to the
    // published package. The check is on the SHAPE — `import(` with anything
    // that is not a string literal — rather than on the four helper names the
    // bridge happened to use, because a fifth spelling is the same bug.
    const offenders: string[] = [];
    for (const file of cliSources()) {
      const src = stripComments(fs.readFileSync(file, 'utf8')).split('\r\n').join('\n');
      for (const m of src.matchAll(/\bimport\(\s*([^'"\s)][^)]*)\)/g)) {
        offenders.push(`${path.relative(CLI_DIR, file)}: import(${m[1]!.slice(0, 40)})`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('and the map is what they go through', () => {
    // The map is the only place a main module is named, so a call site that
    // reached around it would be the same regression under another name.
    const users = cliSources().filter((f) =>
      stripComments(fs.readFileSync(f, 'utf8')).includes('loadMain(')
    );
    expect(users.length).toBeGreaterThan(3);
  });
});

describe('every key resolves', () => {
  it('names a module that is really there', async () => {
    // A key is a path the call sites already used, so a typo would surface as
    // an unresolved import only when that one branch ran — on the CLI that can
    // be a sub-command nobody exercised this week.
    const src = stripComments(
      fs.readFileSync(path.join(__dirname, 'main-modules.ts'), 'utf8')
    );
    const keys = [...src.matchAll(/'([a-z0-9/-]+\.ts)':/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(20);

    const mainDir = path.resolve(CLI_DIR, '..', 'main');
    for (const key of keys) {
      expect(fs.existsSync(path.join(mainDir, key)), `${key} is missing`).toBe(true);
    }
  });

  it('loads one for real, so the map is wired and not merely shaped', async () => {
    const modes = await loadMain('agent/modes.ts');
    expect(typeof modes.getMode).toBe('function');
  });
});
