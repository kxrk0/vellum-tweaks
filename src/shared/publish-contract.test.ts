import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * What `npm publish` puts in the box, held to what the CLI needs out of it.
 *
 * The npm package IS the CLI, and `package.json` says so in a `//files`
 * comment that carries its own evidence: without the `files` list npm falls
 * back to `.gitignore` and ships **815 files / 6.6 MB**, including
 * `.claude/settings.local.json`, the internal docs and the landing page. That
 * is a rule written in prose and checked by nobody — the shape this
 * repository keeps finding.
 *
 * Measured 2026-09-22 with `npm pack --dry-run`: **38 files, 2.2 MB packed
 * and 8.3 MB unpacked**, no dotfiles, and every entry point present. 8.2 MB of
 * that is `dist/cli/index.mjs` alone — esbuild bundles everything but the six
 * externals, so the CLI is one file and the rest is skills, scripts and the
 * shim.
 *
 * Four things have to survive a change to that list, and each fails
 * differently:
 *
 *  - `bin/vellum-cli.mjs` — there is no CLI at all without it.
 *  - `dist/cli/index.mjs` AND `dist/cli/stubs/electron-stub.mjs` — the shim
 *    imports both by name. `dist/` is not optional and the comment says why:
 *    Node will not strip types under `node_modules`, so the source-run path
 *    cannot work from an installed package. `prepack` builds it.
 *  - `scripts/rebuild-native.mjs` — `postinstall` runs it, so dropping it
 *    does not degrade the CLI, it fails the INSTALL.
 *  - `resources/skills` — the built-in skills. Losing them is silent: the
 *    loader finds an empty directory and the model simply never sees a skill,
 *    which is exactly how they went missing once before.
 */

const pkg = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf-8')
) as { files?: string[]; bin?: Record<string, string>; scripts?: Record<string, string> };

/** npm includes a whole directory when the list names it. */
function covered(files: readonly string[], path: string): boolean {
  return files.some((entry) => {
    const e = entry.replace(/^\.\//, '').replace(/\/+$/, '');
    return path === e || path.startsWith(e + '/');
  });
}

describe('the published package', () => {
  const files = pkg.files ?? [];

  it('has an explicit file list at all', () => {
    // Without one npm ships the working tree minus .gitignore — measured at
    // 815 files and 6.6 MB, with a local settings file among them.
    expect(files.length).toBeGreaterThan(0);
    expect(files, 'an entry that means "everything" undoes the whole list').not.toContain('.');
    expect(files).not.toContain('*');
    expect(files).not.toContain('**');
  });

  it('carries both halves of what the bin shim imports', () => {
    expect(covered(files, 'dist/cli/index.mjs')).toBe(true);
    expect(
      covered(files, 'dist/cli/stubs/electron-stub.mjs'),
      'the shim installs the electron stub before it loads anything'
    ).toBe(true);
  });

  it('and the shim itself, which package.json points at', () => {
    const shim = pkg.bin?.['vellum'];
    expect(shim).toBeTruthy();
    expect(covered(files, shim!.replace(/^\.\//, ''))).toBe(true);
    expect(existsSync(join(process.cwd(), shim!)), 'bin.vellum names a file that is not there').toBe(
      true
    );
  });

  it('carries the script postinstall runs, or the install itself fails', () => {
    const post = pkg.scripts?.['postinstall'] ?? '';
    const named = /([\w./-]+\.mjs)/.exec(post)?.[1];
    expect(named, 'postinstall runs no script this can check').toBeTruthy();
    expect(covered(files, named!)).toBe(true);
  });

  it('carries the built-in skills, whose absence is silent', () => {
    expect(covered(files, 'resources/skills')).toBe(true);
  });

  it('is built before it is packed', () => {
    // `dist/` is generated, so a publish without this hook ships whatever
    // happened to be on the publisher's disk — or nothing.
    expect(pkg.scripts?.['prepack']).toMatch(/build-cli/);
  });

  it('still describes the two paths the shim really loads', () => {
    // The assertions above name them; this fails if the shim stops doing so,
    // rather than leaving them asserted against a file that moved on.
    const shimSrc = readFileSync(join(process.cwd(), 'bin', 'vellum-cli.mjs'), 'utf-8');
    expect(shimSrc).toContain("'dist', 'cli'");
    expect(shimSrc).toContain("'electron-stub.mjs'");
    expect(shimSrc).toContain("'index.mjs'");
  });
});

/**
 * And what npm ACTUALLY puts in the box.
 *
 * Every assertion above reads the `files` LIST. That is the rule, and it is
 * not the outcome: `resources/skills` is one entry and npm ships the whole
 * tree under it, whatever has landed there since. Measured 2026-09-22 with
 * `npm pack --dry-run`, two of the forty files were compiled Python:
 *
 *     18.2 kB  resources/skills/vellum-design/scripts/__pycache__/core.cpython-311.pyc
 *     15.4 kB  resources/skills/vellum-design/scripts/__pycache__/direction.cpython-311.pyc
 *
 * CPython writes them beside a script the first time it imports one, they are
 * tagged with the interpreter version that made them, and they were not in
 * `.gitignore` either — so they sat untracked in the working tree and shipped
 * to every user of the package. A `.pyc` for 3.11 in the hands of someone
 * running 3.12 is ignored; the cost is not a crash, it is that the box
 * contains something nobody put there.
 *
 * This runs npm, because the question cannot be answered any other way. The
 * `files` list is a pattern; the tarball is a fact.
 */
describe('what npm pack actually emits', () => {
  // ONCE, in a hook with a ceiling sized for a loaded machine. `npm pack`
  // takes about six seconds alone and longer beside 340 other files; called
  // per case it ran three times and hit the 15 s per-test timeout on a full
  // parallel run while passing in isolation — the lesson `dev-server
  // liveness` records, with the cost the other way round.
  let files: string[] = [];
  beforeAll(() => {
    files = packList();
    // A ceiling, not a duration: `npm pack` spawns npm beside 340 other
    // files and one run in three exceeded a tighter one. Costs nothing when
    // it lands in two seconds, which it does.
  }, 240_000);

  const packList = (): string[] => {
    // One fixed command string, not a name plus args. `execFileSync('npm')`
    // cannot find `npm.cmd` on Windows, `execFileSync('npm.cmd')` is EINVAL
    // on Node 24 without a shell, and passing ARGS through a shell is what
    // Node deprecates. Nothing is interpolated here.
    const out = execSync('npm pack --dry-run --json', {
      cwd: process.cwd(),
      encoding: 'utf-8',
      // npm prints its notices to stderr; the JSON is on stdout.
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 16 * 1024 * 1024,
    });
    const json = JSON.parse(out) as Array<{ files?: Array<{ path: string }> }>;
    return (json[0]?.files ?? []).map((f) => f.path);
  };

  it('lists something at all, so an empty answer cannot pass', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files).toContain('package.json');
  });

  it('ships no build artefact', () => {
    const junk = files.filter((p) =>
      /(^|\/)__pycache__\/|\.pyc$|(^|\/)\.DS_Store$|(^|\/)Thumbs\.db$|\.tsbuildinfo$/.test(p)
    );
    expect(junk, 'generated files in the published package').toEqual([]);
  });

  it('ships no dotfile', () => {
    // The reason the `files` list exists: without it npm falls back to
    // `.gitignore` and `.claude/settings.local.json` went in the box.
    const dotted = files.filter((p) => p.split('/').some((seg) => seg.startsWith('.')));
    expect(dotted, 'dotfiles in the published package').toEqual([]);
  });
});

/**
 * And the bundle has a budget, because it IS the package.
 *
 * `dist/cli/index.mjs` was 8.2 MB of the package's 8.3 — every user downloads
 * it, its size was printed to stderr and enforced by nothing, and the metafile
 * said 2,944 KB of it (37%) was `gpt-tokenizer`. `agent/tokenize.ts` reaches
 * that package through a guarded `require`, so esbuild inlined the whole thing
 * while npm installed it beside the bundle as well: it shipped twice. Marking
 * it external took the bundle to 5,020 KB, and the banner's `createRequire`
 * resolves the installed copy — verified against the built file, which
 * tokenises this repository's CLAUDE.md to the same 51,580 either way.
 *
 * Read from the script rather than the built file: `dist/` is generated at
 * `prepack` and a fresh checkout has none, so a test that stats it would be
 * asserting on whether someone happened to build.
 */
describe('the CLI bundle budget', () => {
  const src = readFileSync(join(process.cwd(), 'scripts', 'build-cli.mjs'), 'utf-8');

  /**
   * The `external:` array's own text.
   *
   * Sliced and asked a plain question. Built as a RegExp from a template
   * literal, `[\s\S]` became `[sS]` — which matched nothing and read as a
   * passing gate until one of the four packages failed it.
   */
  const externals = ((): string => {
    const from = src.indexOf('external: [');
    return from === -1 ? '' : src.slice(from, src.indexOf(']', from));
  })();

  it('has one, and refuses when it is exceeded', () => {
    expect(src).toMatch(/const BUDGET_KB = \d+;/);
    expect(src, 'over budget is reported and not enforced').toMatch(
      /if \(sizeKb > BUDGET_KB\)[\s\S]{0,200}process\.exit\(1\)/
    );
  });

  it('finds the external list at all, so an empty sweep cannot pass', () => {
    expect(externals).toContain('external: [');
  });

  it('keeps the tokenizer out of it', () => {
    // 37% of the bundle, and installed beside it regardless.
    expect(externals).toContain("'gpt-tokenizer'");
  });

  it('keeps every package that cannot survive bundling out of it', () => {
    // Each of these fails differently when inlined: a native binding, a
    // package that require()s sibling files at run time, the host's own
    // electron modules.
    for (const pkg of ['better-sqlite3', 'node-pty', 'jsdom', 'electron']) {
      expect(externals, `${pkg} must stay external`).toContain(`'${pkg}'`);
    }
  });
});
