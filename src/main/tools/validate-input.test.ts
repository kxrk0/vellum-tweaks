import { describe, it, expect } from 'vitest';
import { validateToolInput } from './validate-input';

describe('validateToolInput', () => {
  it('passes when there is no required list', () => {
    expect(validateToolInput(undefined, {})).toBeNull();
    expect(validateToolInput({ type: 'object', properties: {} }, {})).toBeNull();
    expect(validateToolInput({ required: [] }, {})).toBeNull();
  });

  it('passes when all required fields are present', () => {
    expect(validateToolInput({ required: ['path'] }, { path: 'a.ts' })).toBeNull();
    expect(validateToolInput({ required: ['a', 'b'] }, { a: 1, b: 2 })).toBeNull();
  });

  it('treats a present-but-empty value as provided (only undefined/null are missing)', () => {
    expect(validateToolInput({ required: ['text'] }, { text: '' })).toBeNull();
    expect(validateToolInput({ required: ['n'] }, { n: 0 })).toBeNull();
    expect(validateToolInput({ required: ['flag'] }, { flag: false })).toBeNull();
  });

  it('reports a single missing required field by name', () => {
    const err = validateToolInput({ required: ['command'] }, {});
    expect(err).toContain('Missing required field');
    expect(err).toContain('"command"');
    expect(err).toContain('this field');
  });

  it('reports multiple missing required fields (plural)', () => {
    const err = validateToolInput({ required: ['path', 'content'] }, { path: undefined });
    expect(err).toContain('Missing required fields');
    expect(err).toContain('"path"');
    expect(err).toContain('"content"');
    expect(err).toContain('these fields');
  });

  it('treats an explicit null as missing', () => {
    const err = validateToolInput({ required: ['path'] }, { path: null });
    expect(err).toContain('"path"');
  });
});

describe('validateToolInput — near miss and structural mismatch', () => {
  const writeSchema = {
    type: 'object',
    properties: { path: { type: 'string' }, content: { type: 'string' } },
    required: ['path', 'content'],
  };

  it('names the key the model probably meant', () => {
    // `contents` for `content` is the classic weak-model slip; "missing
    // field: content" alone does not tell it what it did wrong.
    const msg = validateToolInput(writeSchema, { path: 'a.ts', contents: 'x' });
    expect(msg).toContain('you passed "contents" instead of "content"');
  });

  it('stays quiet about near misses when nothing resembles the key', () => {
    const msg = validateToolInput(writeSchema, { path: 'a.ts', zzz: 1 });
    expect(msg).toContain('"content"');
    expect(msg).not.toContain('Note:');
  });

  it('refuses an object where a string parameter is declared', () => {
    const msg = validateToolInput(writeSchema, { path: { file: 'a.ts' }, content: 'x' });
    expect(msg).toContain('"path" must be a string');
    expect(msg).toContain('object was passed');
  });

  it('still allows a coercible mismatch — tools coerce their own inputs', () => {
    expect(validateToolInput(writeSchema, { path: 42, content: 'x' })).toBeNull();
  });
});
