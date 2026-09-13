import { describe, it, expect } from 'vitest';
import { tryRepairJson, TRUNCATED_ARGS_KEY } from './json-repair';

describe('tryRepairJson', () => {
  it('returns null for hopeless input', () => {
    expect(tryRepairJson('')).toBeNull();
    expect(tryRepairJson('not json at all')).toBeNull();
  });

  it('strips a ```json fence', () => {
    expect(tryRepairJson('```json\n{"path": "a.ts"}\n```')).toEqual({ path: 'a.ts' });
  });

  it('strips a bare ``` fence', () => {
    expect(tryRepairJson('```\n{"n": 1}\n```')).toEqual({ n: 1 });
  });

  it('extracts the object out of surrounding prose', () => {
    expect(tryRepairJson('Here are the args: {"cmd": "ls"} — done')).toEqual({ cmd: 'ls' });
  });

  it('fixes trailing commas', () => {
    expect(tryRepairJson('{"a": 1, "b": [1, 2,],}')).toEqual({ a: 1, b: [1, 2] });
  });

  // Completion is the one repair that invents content, so it says so. A run on
  // 2026-09-13 lost six tool calls to a diff cut off after its SEARCH text:
  // the object parsed, the tool blamed a missing marker, and the same path
  // would have written half a file through write_to_file's `content`.
  it('completes an object truncated mid-string, and marks it', () => {
    expect(tryRepairJson('{"path": "src/main.ts", "content": "const x')).toEqual({
      path: 'src/main.ts',
      content: 'const x',
      [TRUNCATED_ARGS_KEY]: true,
    });
  });

  it('completes an object truncated after a value, and marks it', () => {
    expect(tryRepairJson('{"a": {"b": [1, 2')).toEqual({
      a: { b: [1, 2] },
      [TRUNCATED_ARGS_KEY]: true,
    });
  });

  it('completes an object truncated after a key colon, and marks it', () => {
    expect(tryRepairJson('{"a": 1, "b":')).toEqual({ a: 1, b: null, [TRUNCATED_ARGS_KEY]: true });
  });

  it('leaves the syntax-only repairs unmarked — a fence and a comma lose nothing', () => {
    expect(tryRepairJson(['```json', '{"a": 1}', '```'].join('\n'))).toEqual({ a: 1 });
    expect(tryRepairJson('{"a": 1,}')).toEqual({ a: 1 });
  });

  it('does not touch valid content that merely CONTAINS braces', () => {
    expect(tryRepairJson('{"code": "if (a) { b(); }"}')).toEqual({ code: 'if (a) { b(); }' });
  });

  it('refuses mismatched brackets rather than guessing', () => {
    expect(tryRepairJson('{"a": [1}')).toBeNull();
  });

  it('rejects non-object JSON (arrays, scalars)', () => {
    expect(tryRepairJson('[1,2,3]')).toBeNull();
    expect(tryRepairJson('42')).toBeNull();
  });
});
