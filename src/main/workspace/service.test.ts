import { describe, it, expect, vi } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { WorkspaceService } from './service';

describe('WorkspaceService.resolvePath', () => {
  const root = path.resolve('/tmp/vellum-resolve-test');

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

  it('rejects a sibling prefix that lacks the path-separator boundary', () => {
    const s = new WorkspaceService();
    s.setRoot('/tmp/work');
    // /tmp/work-extra starts with /tmp/work but is NOT a child; must be rejected.
    expect(() => s.resolvePath('/tmp/work-extra/file.ts')).toThrow(/escapes the workspace/i);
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
  const root = path.resolve('/tmp/vellum-managed-test');
  const managed = path.resolve('/tmp/vellum-tool-output');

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
