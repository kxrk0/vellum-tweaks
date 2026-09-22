// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatClaudeMd, claudeMdReloadLine, shortPath } from './claudemd-summary';
import type { ClaudeMdLoaded } from '@shared/types';

const ROOT = 'C:/work/repo';

const loaded = (over: Partial<ClaudeMdLoaded> = {}): ClaudeMdLoaded =>
  ({
    fragments: [
      { path: 'C:/Users/dev/.vellum/CLAUDE.md', source: 'global', body: '# Global rules\nno emoji', tokens: 400 },
      { path: 'C:/work/repo/CLAUDE.md', source: 'project', body: '# The repo\nTypeScript, strict', tokens: 4200 },
    ],
    totalTokens: 4600,
    ...over,
  }) as ClaudeMdLoaded;

describe('the instruction cascade, listed', () => {
  it('says plainly when nothing is in effect, and how to add one', () => {
    const out = formatClaudeMd(loaded({ fragments: [], totalTokens: 0 }), ROOT);
    expect(out).toMatch(/None in effect/);
    expect(out).toContain('/init');
  });

  it('puts the heaviest first, because the question is what it costs', () => {
    const out = formatClaudeMd(loaded(), ROOT);
    expect(out.indexOf('4,200')).toBeLessThan(out.indexOf('400 tokens'));
  });

  it('states the total, and that it is paid on every request', () => {
    const out = formatClaudeMd(loaded(), ROOT);
    expect(out).toContain('~4,600 tokens');
    expect(out).toMatch(/every request/);
  });

  it('names each file, its source and its first line', () => {
    const out = formatClaudeMd(loaded(), ROOT);
    expect(out).toContain('CLAUDE.md');
    expect(out).toContain('global');
    expect(out).toContain('project');
    expect(out).toContain('# The repo');
  });

  it('shortens a path inside the workspace to its relative form', () => {
    expect(shortPath('C:/work/repo/packages/app/CLAUDE.md', ROOT)).toBe('packages/app/CLAUDE.md');
    expect(shortPath('C:\\work\\repo\\CLAUDE.md', ROOT)).toBe('CLAUDE.md');
  });

  it('keeps a path outside the workspace readable rather than absolute', () => {
    expect(shortPath('C:/Users/dev/.vellum/CLAUDE.md', ROOT)).toBe('…/dev/.vellum/CLAUDE.md');
    expect(shortPath('/etc/x.md', null)).toBe('/etc/x.md');
  });
});

describe('the reload line', () => {
  it('counts what is in effect now', () => {
    expect(claudeMdReloadLine(loaded())).toContain('2 files');
    expect(claudeMdReloadLine(loaded())).toContain('4,600');
  });

  it('says none rather than "0 files"', () => {
    expect(claudeMdReloadLine(loaded({ fragments: [], totalTokens: 0 }))).toMatch(/none in effect/i);
  });
});
