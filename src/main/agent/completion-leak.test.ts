import { describe, expect, it } from 'vitest';
import { extractCompletionLeak } from './completion-leak';

describe('extractCompletionLeak', () => {
  it('detects a single-line leak after prose (the observed gpt-oss shape)', () => {
    const text = 'Selam.\n**Result:** Greeting completed.\n\n{ "command_to_run": "", "result": "Selam." }';
    const leak = extractCompletionLeak(text);
    expect(leak).not.toBeNull();
    expect(leak!.find).toBe('\n\n{ "command_to_run": "", "result": "Selam." }');
    expect(leak!.input).toEqual({ result: 'Selam.' });
    expect(text.slice(0, text.length - leak!.find.length)).toBe(
      'Selam.\n**Result:** Greeting completed.'
    );
  });

  it('detects a leak that is the entire message', () => {
    const leak = extractCompletionLeak('{"result": "Done."}');
    expect(leak).not.toBeNull();
    expect(leak!.find).toBe('{"result": "Done."}');
    expect(leak!.input.result).toBe('Done.');
  });

  it('detects a pretty-printed multiline leak', () => {
    const json = '{\n  "result": "All tests pass.",\n  "command_to_run": "npm test"\n}';
    const leak = extractCompletionLeak(`Summary above.\n\n${json}`);
    expect(leak).not.toBeNull();
    expect(leak!.input).toEqual({ result: 'All tests pass.', command_to_run: 'npm test' });
  });

  it('drops an empty command_to_run instead of carrying it', () => {
    const leak = extractCompletionLeak('{ "command_to_run": "  ", "result": "ok" }');
    expect(leak!.input).toEqual({ result: 'ok' });
  });

  it('ignores JSON inside an open code fence', () => {
    const text = 'Example:\n```json\n{ "result": "not a leak" }';
    expect(extractCompletionLeak(text)).toBeNull();
  });

  it('ignores a fenced example even when the fence is closed after it', () => {
    const text = 'Example:\n```json\n{ "result": "not a leak" }\n```';
    expect(extractCompletionLeak(text)).toBeNull();
  });

  it('ignores objects with extra keys', () => {
    expect(extractCompletionLeak('{ "result": "x", "other": 1 }')).toBeNull();
  });

  it('ignores objects whose result is not a string', () => {
    expect(extractCompletionLeak('{ "result": 42 }')).toBeNull();
  });

  it('ignores JSON that does not end the message', () => {
    expect(extractCompletionLeak('{ "result": "x" }\nAnd more prose.')).toBeNull();
  });

  it('ignores JSON that starts mid-line', () => {
    expect(extractCompletionLeak('The object { "result": "x" }')).toBeNull();
  });

  it('ignores arrays and plain text', () => {
    expect(extractCompletionLeak('[1, 2, 3]')).toBeNull();
    expect(extractCompletionLeak('A normal answer.')).toBeNull();
  });

  it('tolerates trailing whitespace after the closing brace', () => {
    const leak = extractCompletionLeak('{ "result": "ok" }\n');
    expect(leak).not.toBeNull();
  });
});
