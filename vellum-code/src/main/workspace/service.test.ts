import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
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
