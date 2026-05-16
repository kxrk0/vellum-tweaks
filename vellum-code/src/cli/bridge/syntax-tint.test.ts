import { describe, it, expect } from 'vitest';
import { detectLang, tint } from './syntax-tint';

describe('detectLang', () => {
  it('recognises common extensions', () => {
    expect(detectLang('.ts')).toBe('ts');
    expect(detectLang('.tsx')).toBe('ts');
    expect(detectLang('.js')).toBe('js');
    expect(detectLang('.py')).toBe('py');
    expect(detectLang('.go')).toBe('go');
    expect(detectLang('.rs')).toBe('rs');
    expect(detectLang('.sh')).toBe('sh');
  });

  it('returns null for unknown extensions', () => {
    expect(detectLang('.md')).toBeNull();
    expect(detectLang('.json')).toBeNull();
    expect(detectLang('')).toBeNull();
  });
});

describe('tint', () => {
  it('returns input unchanged when language is null', () => {
    expect(tint('const x = 1', null)).toBe('const x = 1');
  });

  it('paints TS keywords with magenta ANSI', () => {
    const out = tint('const x = 1', 'ts');
    expect(out).toContain('\x1b[35m');
    expect(out).toContain('const');
  });

  it('paints string literals green', () => {
    const out = tint('let s = "hello"', 'ts');
    expect(out).toContain('\x1b[32m');
    expect(out).toContain('"hello"');
  });

  it('paints line comments gray', () => {
    const out = tint('// comment', 'ts');
    expect(out).toContain('\x1b[90m');
  });

  it('paints python comments via # prefix', () => {
    const out = tint('# comment', 'py');
    expect(out).toContain('\x1b[90m');
  });

  it('paints numbers yellow', () => {
    const out = tint('const x = 42', 'ts');
    expect(out).toContain('\x1b[33m');
    expect(out).toContain('42');
  });
});
