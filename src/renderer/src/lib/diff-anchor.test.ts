import { describe, it, expect } from 'vitest';
import { anchorDiffLines, anchorKey, anchorLabel } from './diff-anchor';

const DIFF = `diff --git a/src/foo.ts b/src/foo.ts
index 1111111..2222222 100644
--- a/src/foo.ts
+++ b/src/foo.ts
@@ -10,4 +10,5 @@ export function foo() {
   const a = 1;
-  const b = 2;
+  const b = 3;
+  const c = 4;
   return a;
diff --git a/src/bar.ts b/src/bar.ts
--- /dev/null
+++ b/src/bar.ts
@@ -0,0 +1,2 @@
+export const bar = 1;
+export const baz = 2;`.split('\n');

describe('anchorDiffLines', () => {
  const anchors = anchorDiffLines(DIFF);

  it('marks headers and hunk markers as uncommentable', () => {
    for (const idx of [0, 1, 2, 3, 4]) {
      expect(anchors[idx]!.commentable).toBe(false);
    }
  });

  it('numbers context, added and removed lines against the right side', () => {
    // index 5 = first context row inside the hunk
    expect(anchors[5]).toMatchObject({ file: 'src/foo.ts', oldLine: 10, newLine: 10, commentable: true });
    // removed row keeps the old numbering only
    expect(anchors[6]).toMatchObject({ oldLine: 11, newLine: null });
    // the two added rows continue the new numbering
    expect(anchors[7]).toMatchObject({ oldLine: null, newLine: 11 });
    expect(anchors[8]).toMatchObject({ oldLine: null, newLine: 12 });
    // trailing context advances both sides past the edit
    expect(anchors[9]).toMatchObject({ oldLine: 12, newLine: 13 });
  });

  it('switches file on the next header and ignores /dev/null', () => {
    const added = anchors.filter((a) => a.file === 'src/bar.ts' && a.commentable);
    expect(added).toHaveLength(2);
    expect(added[0]!.newLine).toBe(1);
    expect(added[1]!.newLine).toBe(2);
  });

  it('never reports a file for lines before the first header', () => {
    const [first] = anchorDiffLines(['  some stray line']);
    expect(first).toMatchObject({ file: '', commentable: false });
  });
});

describe('anchorKey / anchorLabel', () => {
  it('keys added and removed lines apart', () => {
    const add = { file: 'a.ts', newLine: 5, oldLine: null, commentable: true };
    const del = { file: 'a.ts', newLine: null, oldLine: 5, commentable: true };
    expect(anchorKey(add)).toBe('a.ts:+5');
    expect(anchorKey(del)).toBe('a.ts:-5');
    expect(anchorKey(add)).not.toBe(anchorKey(del));
  });

  it('labels a line the way the agent can look it up', () => {
    expect(anchorLabel({ file: 'src/x.ts', newLine: 42, oldLine: null, commentable: true })).toBe('src/x.ts:42');
    expect(anchorLabel({ file: 'src/x.ts', newLine: null, oldLine: null, commentable: false })).toBe('src/x.ts');
  });
});
