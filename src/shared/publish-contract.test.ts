import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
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
 * Measured today with `npm pack --dry-run`: **41 files, 3.05 MB**, no
 * dotfiles, and every entry point present.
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
