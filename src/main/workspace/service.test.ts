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
