import { readFileSync } from 'node:fs';
import { stripComments } from '@shared/strip-comments';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { WorkspaceService, gitignorePatternToRegex, isGitignored } from './service';
import { canonicalRoot } from './canonical-root';

/**
 * A root has to be a REAL directory. `setRoot` refuses one that is not there —
 * every subsystem downstream trusts the root (git's factory throws on a
 * missing directory), and a chat whose project folder was renamed used to take
 * `chat-sessions:switch` down with it. So these suites get a real folder
 * instead of a plausible string, canonicalised because `resolvePath` compares
 * real paths.
 */
async function mkRealRoot(tag: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `vlm-${tag}-`));
  return fs.realpath(dir);
}

describe('WorkspaceService.setRoot', () => {
  it('refuses a path that is not a directory, leaving the previous root alone', async () => {
    const real = await mkRealRoot('setroot');
    const s = new WorkspaceService();
    s.setRoot(real);
    expect(s.getRoot()).toBe(real);

    s.setRoot(path.join(real, 'gone'));
    expect(s.getRoot()).toBe(real);

    s.setRoot(path.join(real, 'a-file'));
    expect(s.getRoot()).toBe(real);

    await fs.writeFile(path.join(real, 'a-file'), 'x', 'utf-8');
    s.setRoot(path.join(real, 'a-file'));
    expect(s.getRoot()).toBe(real);

    // A fresh service has no root at all, and a missing path is not one.
    const empty = new WorkspaceService();
    empty.setRoot(path.join(real, 'gone'));
    expect(empty.getRoot()).toBeNull();

    await fs.rm(real, { recursive: true, force: true });
  });
});

describe('WorkspaceService.resolvePath', () => {
  let root = '';

  beforeAll(async () => {
    root = await mkRealRoot('resolve');
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  function mkService(): WorkspaceService {
    const s = new WorkspaceService();
    s.setRoot(root);
    return s;
  }

  it('throws when no workspace is open', () => {
    const s = new WorkspaceService();
    expect(() => s.resolvePath('foo')).toThrow(/no workspace/i);
  });

  it('resolves relative paths inside the root', () => {
    const s = mkService();
    expect(s.resolvePath('src/index.ts')).toBe(path.join(root, 'src', 'index.ts'));
  });

  it('accepts absolute paths inside the root', () => {
    const s = mkService();
    const inside = path.join(root, 'pkg', 'a.ts');
    expect(s.resolvePath(inside)).toBe(inside);
  });

  it('accepts the workspace root itself', () => {
    const s = mkService();
    expect(s.resolvePath('.')).toBe(root);
  });

  it('rejects relative paths that escape via ..', () => {
    const s = mkService();
    expect(() => s.resolvePath('../../etc/passwd')).toThrow(/escapes the workspace/i);
    expect(() => s.resolvePath('foo/../../bar')).toThrow(/escapes the workspace/i);
  });

  it('rejects absolute paths outside the root', () => {
    const s = mkService();
    expect(() => s.resolvePath('/etc/passwd')).toThrow(/escapes the workspace/i);
    expect(() => s.resolvePath(path.resolve('/some/other/dir'))).toThrow(/escapes the workspace/i);
  });

  /**
   * Two spellings Windows produces every day, both rejected for a file at the
   * centre of the project.
   *
   * The agent's shell is Git Bash, so `pwd` answers `/c/Users/oguz/…`, and
   * `read_file`'s own schema invites an absolute path. `path.resolve` turns
   * that into `C:\c\Users\oguz\…` — outside every root. The write path next
   * door has translated it since 2026-09-14 (`fromShellPath`, whose comment
   * describes this exact bug being fixed for writes); the read path never did.
   * The case fold is the same story: `startsWith` is case-sensitive, and
   * Windows paths are not.
   */
  const onWindows = process.platform === 'win32' ? it : it.skip;

  onWindows('accepts the MSYS spelling of a path inside the root', async () => {
    const root = await mkRealRoot('msys');
    try {
      const s = new WorkspaceService();
      s.setRoot(root);
      const msys = '/' + root.replace(/^([A-Za-z]):/, (_m, d: string) => d.toLowerCase()).replace(/\\/g, '/') + '/pkg.json';
      expect(s.resolvePath(msys)).toBe(path.join(root, 'pkg.json'));
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  onWindows('accepts a differently-cased drive letter', async () => {
    const root = await mkRealRoot('case');
    try {
      const s = new WorkspaceService();
      s.setRoot(root);
      const swapped = path.join(root, 'pkg.json').replace(/^([A-Za-z]):/, (_m, d: string) =>
        `${d === d.toUpperCase() ? d.toLowerCase() : d.toUpperCase()}:`
      );
      expect(s.resolvePath(swapped)).toBeTruthy();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  onWindows('still refuses an MSYS spelling that points outside the root', async () => {
    const root = await mkRealRoot('msys-escape');
    try {
      const s = new WorkspaceService();
      s.setRoot(root);
      expect(() => s.resolvePath('/c/Windows/System32/drivers/etc/hosts')).toThrow(
        /escapes the workspace/i
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a sibling prefix that lacks the path-separator boundary', async () => {
    // `work-extra` starts with `work` but is NOT a child; must be rejected.
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-sibling-'));
    const work = path.join(base, 'work');
    const sibling = path.join(base, 'work-extra');
    await fs.mkdir(work);
    await fs.mkdir(sibling);
    try {
      const s = new WorkspaceService();
      s.setRoot(work);
      expect(() => s.resolvePath(path.join(sibling, 'file.ts'))).toThrow(/escapes the workspace/i);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });

  it('rejects a path that escapes through a symlink inside the workspace', async () => {
    const base = path.join(os.tmpdir(), `vellum-symlink-${Date.now()}-${process.pid}`);
    const wsRoot = path.join(base, 'workspace');
    const outside = path.join(base, 'outside');
    await fs.mkdir(wsRoot, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'secret.txt'), 'top secret', 'utf-8');
    const linkPath = path.join(wsRoot, 'link');
    try {
      // 'junction' works unprivileged on Windows for directories; plain
      // symlink elsewhere.
      await fs.symlink(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      // Symlink creation not permitted in this environment — nothing to test.
      await fs.rm(base, { recursive: true, force: true });
      return;
    }
    try {
      const s = new WorkspaceService();
      s.setRoot(wsRoot);
      expect(() => s.resolvePath('link/secret.txt')).toThrow(/escapes the workspace/i);
      expect(() => s.resolvePath('link')).toThrow(/escapes the workspace/i);
      // A benign path in the same workspace still resolves.
      expect(s.resolvePath('ok.txt')).toBe(path.join(wsRoot, 'ok.txt'));
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe('WorkspaceService.writeFile cache invalidation', () => {
  async function mkTempRoot(tag: string): Promise<string> {
    const root = path.join(os.tmpdir(), `vellum-ws-${tag}-${Date.now()}-${process.pid}`);
    await fs.mkdir(root, { recursive: true });
    return root;
  }

  it('invalidates the getAllFiles cache so an agent-created file is seen immediately', async () => {
    const root = await mkTempRoot('new');
    try {
      const s = new WorkspaceService();
      s.setRoot(root);

      // Prime the 24h cache on the (empty) workspace.
      const before = await s.getAllFiles();
      expect(before.some((f) => f.path === 'new.ts')).toBe(false);

      // write_to_file's create path goes through writeFile.
      await s.writeFile('new.ts', 'export const x = 1;');

      // Without the invalidation the stale cache would still report no new.ts,
      // so the snapshot manifest + @-mentions + index would miss it.
      const after = await s.getAllFiles();
      expect(after.some((f) => f.path === 'new.ts')).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  /**
   * The cache used to hold for 24 hours, and the only things that dropped it
   * were the service's own FS methods. Everything else that changes a tree —
   * `git checkout` through execute_command, an npm install, the user's own
   * editor — was invisible until the next launch: `search_files` walks this
   * list, so the model was told, definitively, that the repository does not
   * contain a symbol that is sitting in forty files on the branch it just
   * checked out. Two comments claimed a file watcher kept it honest; no
   * watcher has ever called `invalidateAllFilesCache`.
   */
  it('re-walks after the TTL, so a change made outside the write tools appears', async () => {
    const root = await mkTempRoot('ttl');
    vi.useFakeTimers();
    try {
      const s = new WorkspaceService();
      s.setRoot(root);
      await fs.writeFile(path.join(root, 'a.ts'), 'v1', 'utf-8');
      expect((await s.getAllFiles()).map((f) => f.path)).toEqual(['a.ts']);

      // Something outside this service creates a file — a checkout, a build,
      // the user's editor.
      await fs.writeFile(path.join(root, 'b.ts'), 'v1', 'utf-8');
      expect((await s.getAllFiles()).map((f) => f.path)).toEqual(['a.ts']);

      vi.setSystemTime(Date.now() + 61_000);
      expect((await s.getAllFiles()).map((f) => f.path).sort()).toEqual(['a.ts', 'b.ts']);
    } finally {
      vi.useRealTimers();
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('does not invalidate the cache on a plain overwrite of a known file', async () => {
    const root = await mkTempRoot('overwrite');
    try {
      const s = new WorkspaceService();
      s.setRoot(root);
      await s.writeFile('a.ts', 'v1');
      const list1 = await s.getAllFiles(); // walk + cache; a.ts is known now
      expect(list1.some((f) => f.path === 'a.ts')).toBe(true);

      const spy = vi.spyOn(s, 'invalidateAllFilesCache');
      await s.writeFile('a.ts', 'v2'); // overwrite — file list unchanged
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('WorkspaceService managed read mount', () => {
  let root = '';
  const managed = path.resolve('/tmp/vellum-tool-output');

  beforeAll(async () => {
    root = await mkRealRoot('managed');
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  function mkService(): WorkspaceService {
    const s = new WorkspaceService();
    s.setRoot(root);
    s.setManagedReadDir('tool-output', managed);
    return s;
  }

  it('resolves a saved tool-output file the agent was told to read', () => {
    const s = mkService();
    expect(s.resolveReadPath('//tool-output/tool_abc.txt')).toBe(
      path.join(managed, 'tool_abc.txt')
    );
  });

  it('works with no workspace open — the mount is independent of the root', () => {
    // A folder-less session still trims output, so it still has to read it back.
    const s = new WorkspaceService();
    s.setManagedReadDir('tool-output', managed);
    expect(s.resolveReadPath('//tool-output/tool_abc.txt')).toBe(
      path.join(managed, 'tool_abc.txt')
    );
  });

  it('refuses a nested path — the mount is one flat directory', () => {
    const s = mkService();
    // Anything with a separator falls through to the normal resolver, which
    // treats it as an attached-root pseudo-path and rejects the unknown name.
    expect(() => s.resolveReadPath('//tool-output/../../etc/passwd')).toThrow();
    expect(() => s.resolveReadPath('//tool-output/sub/file.txt')).toThrow();
  });

  it('does not make the mount writable', () => {
    const s = mkService();
    expect(() => s.resolvePath('//tool-output/tool_abc.txt')).toThrow();
  });

  it('ignores the mount syntax when no managed dir is registered', () => {
    const s = new WorkspaceService();
    s.setRoot(root);
    expect(() => s.resolveReadPath('//tool-output/tool_abc.txt')).toThrow();
  });
});

describe('WorkspaceService.listFiles path separators', () => {
  it('reports nested paths with forward slashes on every platform', async () => {
    // These paths go straight to the model, which puts them back into a JSON
    // tool argument — where a Windows separator is an escape character.
    // `assets\css\style.css` came back as `assetscssstyle.css` and the model
    // reported FileNotFound for a file list_files had just shown it.
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-listfiles-'));
    try {
      await fs.mkdir(path.join(root, 'assets', 'css'), { recursive: true });
      await fs.writeFile(path.join(root, 'assets', 'css', 'style.css'), 'a{}', 'utf-8');

      const s = new WorkspaceService();
      s.setRoot(root);
      const entries = await s.listFiles('.', true);
      const paths = entries.map((e) => e.path);

      expect(paths).toContain('assets/css/style.css');
      expect(paths.some((p) => p.includes(String.fromCharCode(92)))).toBe(false);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('gitignore patterns', () => {
  const rules = (...pats: string[]) => ({
    patterns: pats.map((p) => ({ regex: gitignorePatternToRegex(p.startsWith('!') ? p.slice(1) : p), negated: p.startsWith('!') })),
  });
  const ignored = (rel: string, ...pats: string[]) =>
    isGitignored(rel, rel.split('/').pop()!, rules(...pats));

  it('a trailing slash means a directory — node_modules/ and dist/ are ignored (the measured bug)', () => {
    expect(ignored('node_modules', 'node_modules/')).toBe(true);
    expect(ignored('node_modules/zod/src/api.ts', 'node_modules/')).toBe(true);
    expect(ignored('dist', 'dist/')).toBe(true);
    expect(ignored('dist/win-unpacked/app.js', 'dist/')).toBe(true);
    expect(ignored('packages/app/dist', 'dist/')).toBe(true);
  });

  it('a bare name matches that segment anywhere', () => {
    expect(ignored('src/deep/.DS_Store', '.DS_Store')).toBe(true);
    expect(ignored('a/b/c.log', '*.log')).toBe(true);
    expect(ignored('a/b/c.ts', '*.log')).toBe(false);
  });

  it('a leading slash anchors to the root', () => {
    expect(ignored('build', '/build')).toBe(true);
    expect(ignored('src/build', '/build')).toBe(false);
  });

  it('an inner slash is a path from the root, and ** spans directories', () => {
    expect(ignored('src/a/b.test.ts', 'src/**/*.test.ts')).toBe(true);
    expect(ignored('lib/a.test.ts', 'src/**/*.test.ts')).toBe(false);
  });

  it('a later negation wins', () => {
    expect(ignored('dist/keep.txt', 'dist/', '!dist/keep.txt')).toBe(false);
  });
});

describe('isScratchPath — what may never become a project', () => {
  // `scratchRoot()` asks Electron for the home directory; the suite runs in
  // plain node, so the one call this describe needs is stubbed.
  const service = new WorkspaceService();
  const base = path.join(os.homedir(), 'VellumCode');
  beforeAll(() => {
    vi.spyOn(service, 'scratchRoot').mockReturnValue(base);
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('claims the default folder itself', () => {
    expect(service.isScratchPath(base)).toBe(true);
  });

  it('claims a session sandbox', () => {
    expect(service.isScratchPath(path.join(base, 'sessions', 'abc123'))).toBe(true);
  });

  it('does NOT claim a repository cloned under the same home folder', () => {
    // `defaultCloneDir()` is `<base>/repos`. Claiming it made Projects.Create
    // return null for every GitHub clone: the clone worked, the workspace
    // opened, and the repo never reached the sidebar.
    expect(service.isScratchPath(path.join(base, 'repos', 'vellum-tweaks'))).toBe(false);
  });

  it('does not claim a folder that merely starts with the same name', () => {
    expect(service.isScratchPath(`${base}-backup`)).toBe(false);
  });

  it('is false for no path at all', () => {
    expect(service.isScratchPath(null)).toBe(false);
  });
});

/**
 * The wiring the Windows-only case above is the only behavioural guard for.
 *
 * `resolvePath` resolves against a real root with the host's own `path`, so
 * it cannot take a platform the way `fromShellPath` and `classifyWriteTarget`
 * now do — which means on the Linux boxes CI runs on, NOTHING checks that the
 * read path translates a shell spelling at all. The translation itself is
 * covered on any platform in `write-scope.test.ts`; what is left is whether
 * this function calls it, and that is decidable from the source anywhere.
 */
describe('the read path translates a shell spelling, on any machine', () => {
  const source = stripComments(
    readFileSync(path.join(process.cwd(), 'src', 'main', 'workspace', 'service.ts'), 'utf-8')
  ).split('\r\n').join('\n');

  it('resolvePath hands the path through fromShellPath', () => {
    const body = /resolvePath\(relOrAbs: string\): string \{([\s\S]*?)\n {2}\}/.exec(source);
    expect(body, 'resolvePath is no longer a method this can read').not.toBeNull();
    expect(
      body![1],
      'a Git Bash path reaches path.resolve untranslated, which puts it outside every root'
    ).toContain('fromShellPath(');
  });

  it('and compares through isUnder rather than a bare startsWith', () => {
    // The case fold and the separator boundary both live there; `/work` and
    // `/workspace-extra` must not both pass.
    const body = /resolvePath\(relOrAbs: string\): string \{([\s\S]*?)\n {2}\}/.exec(source);
    expect(body![1]).toContain('isUnder(');
    expect(body![1], 'the root check went back to a bare prefix compare').not.toMatch(
      /\.startsWith\(/
    );
  });
});

describe('WorkspaceService.setRoot answers whether it bound', () => {
  it('true for a real folder, false for one that is gone, and the old root stays', async () => {
    const real = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-root-'));
    const s = new WorkspaceService();
    expect(s.setRoot(real)).toBe(true);
    expect(s.setRoot(path.join(real, 'gone'))).toBe(false);
    expect(s.getRoot()).toBe(canonicalRoot(real));
    await fs.rm(real, { recursive: true, force: true });
  });

  // The desktop's override rebinds ten subsystems and a chain after the
  // service; following a refused path spawned tsserver in a deleted folder.
  it('and the desktop override follows only a root that was bound', () => {
    const src = stripComments(readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8'));
    const body = src.slice(src.indexOf('workspace.setRoot = ('), src.indexOf('onWorkspaceChanged(absolutePath);'));
    expect(body).toContain('if (!_origSetRoot(requested)) return false;');
    expect(body.indexOf('_origSetRoot(requested)')).toBeLessThan(body.indexOf('lsp.rebind('));
  });
});
