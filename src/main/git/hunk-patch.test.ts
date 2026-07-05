import { describe, it, expect } from 'vitest';
import { buildHunkPatch, splitHunks, isHunkHeader } from './hunk-patch';

const HUNK = `@@ -1,3 +1,4 @@
 line one
+added line
 line two
 line three`;

describe('hunk-patch', () => {
  it('recognises hunk headers', () => {
    expect(isHunkHeader('@@ -1,3 +1,4 @@')).toBe(true);
    expect(isHunkHeader('@@ -10 +10,2 @@ fn ctx()')).toBe(true);
    expect(isHunkHeader('+++ b/foo')).toBe(false);
  });

  it('wraps a hunk in a minimal apply-able envelope', () => {
    const patch = buildHunkPatch('src/foo.ts', HUNK);
    expect(patch).toBe(
      `diff --git a/src/foo.ts b/src/foo.ts\n--- a/src/foo.ts\n+++ b/src/foo.ts\n${HUNK}\n`
    );
  });

  it('normalises backslash paths', () => {
    const patch = buildHunkPatch('src\\win\\file.ts', HUNK);
    expect(patch).toContain('a/src/win/file.ts b/src/win/file.ts');
  });

  it('rejects text that does not start with a hunk header', () => {
    expect(() => buildHunkPatch('a.ts', 'not a hunk')).toThrow(/header/);
  });

  it('splits multi-hunk bodies on headers', () => {
    const lines = [
      '@@ -1,2 +1,2 @@', ' a', '-b', '+B',
      '@@ -10,2 +10,3 @@', ' x', '+y', ' z',
    ];
    const hunks = splitHunks(lines);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toContain('-b');
    expect(hunks[1]).toContain('+y');
  });

  it('ignores leading non-hunk noise', () => {
    const hunks = splitHunks(['index abc..def 100644', '@@ -1 +1 @@', '-a', '+b']);
    expect(hunks).toHaveLength(1);
  });
});
