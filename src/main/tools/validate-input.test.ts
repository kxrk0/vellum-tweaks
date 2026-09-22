import { describe, it, expect } from 'vitest';
import { repairNearMissFields, validateToolInput } from './validate-input';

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
/**
 * The tool that opted out of `required` opted out of repair with it.
 *
 * `repairNearMissFields` returns on its first line when a schema declares no
 * required fields — and `execute_command` declares `required: []` ON PURPOSE,
 * because marking `command` required rejected a correct `session_id`-only call
 * to `background: "stop"` and cost a turn to work around. So the most-called
 * tool in this machine's archive (124 calls) could not be repaired at all:
 * `ARG_ALIASES` carries `cmd -> command` and it could never fire, and the tool
 * then answers `"command" is required for a normal run` — the exact turn the
 * repair exists to save.
 *
 * The two halves are not the same kind of thing and are split here. An ALIAS
 * is an identity the codebase asserts: `cmd` IS `command`, and the table says
 * so by hand. A NEAR MISS is a guess from spelling, and a guess needs the
 * stronger signal, so it stays gated on `required`.
 */
describe('repairNearMissFields — a declared field with no required list', () => {
  // `execute_command`'s shape: every field optional, `command` declared.
  const EXEC = {
    type: 'object',
    properties: {
      command: { type: 'string' },
      background: { type: 'string' },
      session_id: { type: 'string' },
    },
    required: [] as string[],
  };

  it('moves a known alias onto the declared field it names', () => {
    const { input, renamed } = repairNearMissFields(EXEC, { cmd: 'npm test' });
    expect(input).toEqual({ command: 'npm test' });
    expect(renamed).toEqual([{ from: 'cmd', to: 'command' }]);
  });

  it('leaves a near miss alone without a required list', () => {
    // `commands` resembles `command`, and resemblance is a guess. Nothing
    // says the caller did not mean a field this schema simply does not have.
    const { input, renamed } = repairNearMissFields(EXEC, { commands: 'npm test' });
    expect(input).toEqual({ commands: 'npm test' });
    expect(renamed).toEqual([]);
  });

  it('never overwrites a canonical field the call already carries', () => {
    const { input, renamed } = repairNearMissFields(EXEC, { command: 'real', cmd: 'other' });
    expect(input).toEqual({ command: 'real', cmd: 'other' });
    expect(renamed).toEqual([]);
  });

  it('does nothing when the canonical field is not in the schema at all', () => {
    // A tool that has no `command` is not repaired into having one.
    const { input, renamed } = repairNearMissFields(
      { type: 'object', properties: { path: { type: 'string' } }, required: [] },
      { cmd: 'npm test' }
    );
    expect(input).toEqual({ cmd: 'npm test' });
    expect(renamed).toEqual([]);
  });

  it('refuses to choose when two spare keys both look like the missing one', () => {
    // The guard that was already there and had no case of its own — a
    // mutation sweep found it survived deletion. Two candidates is a guess
    // between them, and guessing wrong moves the caller's real argument onto
    // a field it did not mean; leaving both is the answer the tool's own
    // "missing field" message can still be acted on.
    const WRITE = {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['content'],
    };
    const { input, renamed } = repairNearMissFields(WRITE, {
      contents: 'a',
      content_text: 'b',
    });
    expect(input).toEqual({ contents: 'a', content_text: 'b' });
    expect(renamed).toEqual([]);
  });

  it('still repairs a required field, alias and near miss alike', () => {
    // The behaviour that already worked, held so widening cannot drop it.
    const WRITE = {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    };
    const aliased = repairNearMissFields(WRITE, { file_path: 'a.ts', content: 'x' });
    expect(aliased.input).toEqual({ path: 'a.ts', content: 'x' });
    const typo = repairNearMissFields(WRITE, { path: 'a.ts', contents: 'x' });
    expect(typo.input).toEqual({ path: 'a.ts', content: 'x' });
  });
});
