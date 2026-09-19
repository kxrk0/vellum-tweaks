import { describe, it, expect } from 'vitest';
import { repairNearMissFields, validateToolInput } from './validate-input';

/**
 * A near-miss argument name is repaired, not refused.
 *
 * Measured on an eval run: `attempt_completion` was called with
 * `result_to_parse` instead of `result`. The validator DETECTED the near-miss,
 * named it in the error, and refused — so the model paid a full round trip to
 * re-send a long result string it had already written. Tool NAMES have been
 * aliased for exactly this reason since `write_file` cost a whole file
 * re-send; argument names had not.
 *
 * The rule is narrow on purpose. Only a key the schema does not declare moves,
 * only onto a required key that is genuinely absent, and only when it is the
 * single candidate — so nothing real is overwritten and a guess is never made.
 */

const completion = {
  type: 'object',
  properties: { result: { type: 'string' } },
  required: ['result'],
};

describe('repairing a near-miss argument', () => {
  it('reads result_to_parse as result — the measured case', () => {
    const out = repairNearMissFields(completion, { result_to_parse: 'the answer' });
    expect(out.input).toEqual({ result: 'the answer' });
    expect(out.renamed).toEqual([{ from: 'result_to_parse', to: 'result' }]);
    expect(validateToolInput(completion, out.input)).toBeNull();
  });

  it('reads a shortened name too', () => {
    const schema = {
      type: 'object',
      properties: { content: { type: 'string' } },
      required: ['content'],
    };
    expect(repairNearMissFields(schema, { cont: 'x' }).input).toEqual({ content: 'x' });
  });

  it('leaves a call that is already right alone', () => {
    const out = repairNearMissFields(completion, { result: 'fine' });
    expect(out.renamed).toEqual([]);
    expect(out.input).toEqual({ result: 'fine' });
  });

  it('never overwrites a field that is present', () => {
    const out = repairNearMissFields(completion, { result: 'real', result_to_parse: 'stray' });
    expect(out.input['result']).toBe('real');
    expect(out.renamed).toEqual([]);
  });

  it('will not move a key the schema declares', () => {
    // `path` is a real optional field here; it must not be eaten by `paths`.
    const schema = {
      type: 'object',
      properties: { paths: { type: 'string' }, path: { type: 'string' } },
      required: ['path'],
    };
    const out = repairNearMissFields(schema, { paths: 'src/**' });
    expect(out.renamed).toEqual([]);
    expect(out.input).toEqual({ paths: 'src/**' });
  });

  it('refuses to guess between two candidates', () => {
    const out = repairNearMissFields(completion, { result_a: 'one', result_b: 'two' });
    expect(out.renamed).toEqual([]);
  });

  it('says nothing about a key that is not a near miss', () => {
    // `steps` missing with `foo` supplied is not recoverable, and pretending
    // otherwise would put the wrong value in a required field.
    const schema = { type: 'object', properties: { steps: {} }, required: ['steps'] };
    const out = repairNearMissFields(schema, { foo: [] });
    expect(out.renamed).toEqual([]);
    expect(validateToolInput(schema, out.input)).toContain('steps');
  });

  it('does nothing for a schema with no required fields', () => {
    const out = repairNearMissFields({ type: 'object', properties: {} }, { anything: 1 });
    expect(out.renamed).toEqual([]);
  });

  it('repairs each of two missing fields independently', () => {
    const schema = {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    };
    const out = repairNearMissFields(schema, { pathname: 'a.ts', contents: 'x' });
    expect(out.input).toEqual({ path: 'a.ts', content: 'x' });
    expect(out.renamed).toHaveLength(2);
  });
});
