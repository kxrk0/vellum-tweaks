import { describe, it, expect } from 'vitest';
import { findToolArgLeak, stripToolArgLeak } from './tool-arg-leak';

/** What the caller keeps. The leak itself has its own assertions below. */
const strippedOf = (text: string): string => stripToolArgLeak(text).kept;

describe('findToolArgLeak', () => {
  it('catches the reported case — read_file arguments typed as text', () => {
    const text = 'Edited index.html.\n\n{"end_line":200,"path":"index.html","start_line":1}';
    expect(strippedOf(text)).toBe('Edited index.html.');
  });

  it('takes the separating whitespace with it', () => {
    const leak = findToolArgLeak('done\n\n{"path":"a.ts"}');
    expect(leak).toBe('\n\n{"path":"a.ts"}');
  });

  it('leaves prose that merely ends on a brace alone', () => {
    expect(strippedOf('the config is {"path":"a.ts"} in that file')).toBe(
      'the config is {"path":"a.ts"} in that file'
    );
  });

  it('leaves an object mid-sentence alone even at the end', () => {
    // Not at a line start — a sentence closing on JSON is prose.
    const text = 'Pass this: {"path":"a.ts"}';
    expect(strippedOf(text)).toBe(text);
  });

  it('leaves JSON inside a fence alone', () => {
    const text = 'Config:\n\n```json\n{"path":"a.ts"}\n```';
    expect(strippedOf(text)).toBe(text);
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
    expect(strippedOf('{"path":"a.ts"}')).toBe('');
  });

  it('passes ordinary prose through untouched', () => {
    const text = 'Wrote the file and checked it.';
    expect(strippedOf(text)).toBe(text);
    expect(findToolArgLeak(text)).toBeNull();
  });
});

describe('a leak that never closes', () => {
  // gpt-oss 120b, 2026-09-14: a write_to_file's arguments opened in the text
  // channel and a whole page of HTML poured into the chat behind them. No
  // closing brace ever arrived, so the complete-object path could not fire.
  const runaway =
    'Sayfayı yazıyorum.\n\n{ "path": "index.html", "content": "<!DOCTYPE html>\n' +
    '<html lang=\'tr\'> <head> <style> html { font-size: 12px; } h1 { font-size: 4rem; }';

  it('takes the runaway object and leaves the prose', () => {
    expect(strippedOf(runaway)).toBe('Sayfayı yazıyorum.');
  });

  it('leaves prose that merely contains a brace', () => {
    const prose = 'The rule is { and nothing else }, which reads oddly.';
    expect(strippedOf(prose)).toBe(prose);
  });

  it('leaves an unterminated object whose keys are not tool arguments', () => {
    const other = 'Here is the shape:\n\n{ "firstName": "Ada", "lastName": "Lov';
    expect(strippedOf(other)).toBe(other);
  });

  it('leaves a runaway object inside a fence — that is code being shown', () => {
    const fenced = 'Like this:\n\n```json\n{ "path": "index.html", "content": "<!DOCTYPE html>';
    expect(strippedOf(fenced)).toBe(fenced);
  });

  it('still needs a structural key — a lone reason is a sentence', () => {
    const soft = 'Thinking out loud:\n\n{ "reason": "because the header needs to';
    expect(strippedOf(soft)).toBe(soft);
  });

  it('leaves an attempt_completion result to its own salvage path', () => {
    const completion = 'Done.\n\n{ "result": "I built the page and verified it';
    expect(strippedOf(completion)).toBe(completion);
  });
});
