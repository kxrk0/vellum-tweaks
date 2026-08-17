import { describe, it, expect } from 'vitest';
import { findToolArgLeak, stripToolArgLeak } from './tool-arg-leak';

describe('findToolArgLeak', () => {
  it('catches the reported case — read_file arguments typed as text', () => {
    const text = 'Edited index.html.\n\n{"end_line":200,"path":"index.html","start_line":1}';
    expect(stripToolArgLeak(text)).toBe('Edited index.html.');
  });

  it('takes the separating whitespace with it', () => {
    const leak = findToolArgLeak('done\n\n{"path":"a.ts"}');
    expect(leak).toBe('\n\n{"path":"a.ts"}');
  });

  it('leaves prose that merely ends on a brace alone', () => {
    expect(stripToolArgLeak('the config is {"path":"a.ts"} in that file')).toBe(
      'the config is {"path":"a.ts"} in that file'
    );
  });

  it('leaves an object mid-sentence alone even at the end', () => {
    // Not at a line start — a sentence closing on JSON is prose.
    const text = 'Pass this: {"path":"a.ts"}';
    expect(stripToolArgLeak(text)).toBe(text);
  });

  it('leaves JSON inside a fence alone', () => {
    const text = 'Config:\n\n```json\n{"path":"a.ts"}\n```';
    expect(stripToolArgLeak(text)).toBe(text);
  });

  it('leaves an unterminated fence alone — the JSON is code', () => {
    const text = 'Here:\n\n```json\n{"path":"a.ts"}';
    expect(findToolArgLeak(text)).toBeNull();
  });

  it('does not touch attempt_completion leaks — completion-leak owns those', () => {
    // Deleting one would throw away the turn's answer; that path rebuilds it.
    const text = 'done\n\n{"result":"all set","command_to_run":""}';
    expect(findToolArgLeak(text)).toBeNull();
  });

  it('requires a structural key, so a prose-shaped object survives', () => {
    expect(findToolArgLeak('done\n\n{"reason":"because"}')).toBeNull();
  });

  it('rejects an object with keys outside any tool schema', () => {
    expect(findToolArgLeak('done\n\n{"path":"a.ts","nope":1}')).toBeNull();
  });

  it('rejects nested values — a real call has flat arguments', () => {
    expect(findToolArgLeak('done\n\n{"path":"a.ts","args":{"x":1}}')).toBeNull();
  });

  it('handles text that is nothing but the leak', () => {
    expect(stripToolArgLeak('{"path":"a.ts"}')).toBe('');
  });

  it('passes ordinary prose through untouched', () => {
    const text = 'Wrote the file and checked it.';
    expect(stripToolArgLeak(text)).toBe(text);
    expect(findToolArgLeak(text)).toBeNull();
  });
});
