import { describe, it, expect, vi } from 'vitest';
import * as path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-bg-test' } }));

import { bgWorktreePath, bgBranchName } from './manager';

describe('background worktree naming', () => {
  it('branch name is namespaced under vellum/bg-', () => {
    expect(bgBranchName('abc12345')).toBe('vellum/bg-abc12345');
  });

  it('places the worktree as a normalised sibling of the workspace (no `/../` left in the path)', () => {
    const root = path.join(path.sep === '\\' ? 'C:\\' : '/', 'a', 'b', 'proj');
    const wt = bgWorktreePath(root, 'abc12345');

    // Sibling: same parent directory, distinct leaf — and crucially NORMALISED
    // (the old `${root}/../name` left a literal `..` + mixed separators).
    expect(wt).toBe(path.join(root, '..', 'vellum-bg-abc12345'));
    expect(path.dirname(wt)).toBe(path.dirname(root));
    expect(path.basename(wt)).toBe('vellum-bg-abc12345');
    expect(wt).not.toContain('..');
  });
});
