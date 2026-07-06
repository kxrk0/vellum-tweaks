import { describe, it, expect } from 'vitest';
import { tryRepairJson } from './json-repair';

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

  it('completes an object truncated mid-string', () => {
    expect(tryRepairJson('{"path": "src/main.ts", "content": "const x')).toEqual({
      path: 'src/main.ts',
      content: 'const x',
    });
  });

  it('completes an object truncated after a value', () => {
    expect(tryRepairJson('{"a": {"b": [1, 2')).toEqual({ a: { b: [1, 2] } });
  });

  it('completes an object truncated after a key colon', () => {
    expect(tryRepairJson('{"a": 1, "b":')).toEqual({ a: 1, b: null });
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
