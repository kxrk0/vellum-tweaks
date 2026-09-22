import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { tryRepairJson, TRUNCATED_ARGS_KEY, parseToolArgs } from './json-repair';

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

/**
 * One decision, both providers.
 *
 * `openai-compatible.ts` distinguished three states — valid, repairable, and
 * repaired-from-truncation, which `agent.ts` refuses so a cut-off `diff` is
 * not read back as a missing `=======` marker. `anthropic.ts` collapsed all
 * of them into `__invalidJson` with the comment "Model produced malformed
 * JSON", so a turn cut at its output cap was reported to the model as bad
 * JSON it had not written, on the one provider where that message is least
 * likely to be true.
 *
 * Truncation is not a model-quality problem. It is an output cap, and every
 * provider has one.
 *
 * The non-object guard is the other half. `JSON.parse('"hi"')` succeeds and
 * yields a STRING, and `agent.ts` then asks `'__invalidJson' in tu.input` —
 * `in` on a primitive throws, which takes the turn down rather than refusing
 * the call. Same for a bare `null`.
 */
describe('parseToolArgs', () => {
  it('passes a well-formed object through untouched', () => {
    expect(parseToolArgs('{"path":"a.ts","content":"x"}')).toEqual({ path: 'a.ts', content: 'x' });
  });

  it('answers an empty object for no arguments at all', () => {
    expect(parseToolArgs('')).toEqual({});
  });

  it('marks a cut-off value rather than handing back an ending nobody sent', () => {
    // The 2026-09-13 shape, verbatim from this machine's archive: a diff that
    // stops after its SEARCH text.
    const raw =
      '{"path":"package.json","diff":"<<<<<<< SEARCH' +
      String.raw`\n    \"typecheck\": \"tsc`;
    const out = parseToolArgs(raw);
    expect(out[TRUNCATED_ARGS_KEY]).toBe(true);
  });

  it('still repairs what is only untidy', () => {
    expect(parseToolArgs('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseToolArgs('{"a":1,}')).toEqual({ a: 1 });
  });

  it('refuses what cannot be read', () => {
    const out = parseToolArgs('not json at all');
    expect(out['__invalidJson']).toBe('not json at all');
  });

  it('refuses a value that parses but is not an object', () => {
    // `'x' in "abc"` throws, so this would take the turn down rather than
    // refuse the call.
    for (const raw of ['"hi"', 'null', '42', '[1,2]', 'true']) {
      expect(parseToolArgs(raw)['__invalidJson'], raw).toBe(raw);
    }
  });
});

describe('both providers decide it the same way', () => {
  const read = (rel: string): string =>
    stripComments(fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8'));

  it('anthropic and openai-compatible both call parseToolArgs', () => {
    for (const file of ['providers/anthropic.ts', 'providers/openai-compatible.ts']) {
      expect(read(file), file).toMatch(/parseToolArgs\(/);
    }
  });

  it('and neither keeps a second copy of the decision', () => {
    for (const file of ['providers/anthropic.ts', 'providers/openai-compatible.ts']) {
      expect(read(file), file).not.toMatch(/__invalidJson/);
    }
  });
});
