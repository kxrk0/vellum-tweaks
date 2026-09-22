// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { parseDiffPreview, countDiff, diffMetaOf } from './diff-preview';

/**
 * `diffMetaOf` is the cheap path to the two numbers the parsed preview
 * produces. The only thing worth testing about it is that it AGREES: a
 * counter that is fast and wrong is worse than the slow one it replaced.
 */
const countsVia = (name: 'write_to_file' | 'replace_in_file', final: Record<string, unknown> | undefined, partial?: string) =>
  countDiff(parseDiffPreview(name, final, partial).lines);

describe('diffMetaOf agrees with the parsed preview', () => {
  it('counts a settled write', () => {
    const content = 'a\nb\nc';
    const final = { path: 'src/x.ts', content };
    expect(diffMetaOf({ name: 'write_to_file', finalInput: final })).toEqual({
      filePath: 'src/x.ts',
      ...countsVia('write_to_file', final),
    });
  });

  it('counts an empty write as nothing', () => {
    expect(diffMetaOf({ name: 'write_to_file', finalInput: { path: 'x', content: '' } })).toEqual({
      filePath: 'x',
      added: 0,
      removed: 0,
    });
  });

  it('counts a trailing newline the way the preview does', () => {
    const final = { path: 'x', content: 'a\nb\n' };
    expect(diffMetaOf({ name: 'write_to_file', finalInput: final })?.added).toBe(
      countsVia('write_to_file', final).added
    );
  });

  it('agrees at every prefix of a streaming write', () => {
    const content = ['import x from "y";', 'const a = 1;', '', 'export default a;'].join('\n');
    const json = JSON.stringify({ path: 'src/a.ts', content });
    for (let cut = 1; cut <= json.length; cut++) {
      const partial = json.slice(0, cut);
      const expected = countsVia('write_to_file', undefined, partial);
      expect(diffMetaOf({ name: 'write_to_file', partialJson: partial })?.added, `prefix ${cut}`).toBe(
        expected.added
      );
    }
  });

  it('agrees when the content carries escapes', () => {
    const content = 'const re = /a\\nb/;\nconst s = "quoted";\n\tindented';
    const json = JSON.stringify({ path: 'x', content });
    expect(diffMetaOf({ name: 'write_to_file', partialJson: json })?.added).toBe(
      countsVia('write_to_file', undefined, json).added
    );
  });

  it('keeps the exact path for a replace diff', () => {
    const diff = '<<<<<<< SEARCH\nold one\nold two\n=======\nnew one\n>>>>>>> REPLACE';
    const final = { path: 'src/b.ts', diff };
    const expected = countsVia('replace_in_file', final);
    expect(diffMetaOf({ name: 'replace_in_file', finalInput: final })).toEqual({
      filePath: 'src/b.ts',
      ...expected,
    });
    expect(expected.removed).toBeGreaterThan(0);
  });

  it('reads the path out of a partial write buffer', () => {
    const partial = '{"path":"src/long/name.tsx","content":"line one\\nline';
    expect(diffMetaOf({ name: 'write_to_file', partialJson: partial })).toEqual({
      filePath: 'src/long/name.tsx',
      added: 2,
      removed: 0,
    });
  });

  it('has nothing to say about a tool that does not write', () => {
    expect(diffMetaOf({ name: 'read_file', finalInput: { path: 'x' } })).toBeNull();
  });
});
