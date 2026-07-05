import { describe, it, expect } from 'vitest';
import { splitMarkdownForDocs } from './pipeline';

describe('splitMarkdownForDocs', () => {
  it('splits on h1–h3 and carries the heading as name', () => {
    const md = ['# Intro', 'hello', '## Usage', 'run it', '### Options', 'flags'].join('\n');
    const pieces = splitMarkdownForDocs(md);
    expect(pieces.map((p) => p.name)).toEqual(['Intro', 'Usage', 'Options']);
    expect(pieces[1]?.content).toContain('run it');
  });

  it('hard-wraps an oversized section on paragraph boundaries', () => {
    const para = 'x'.repeat(700);
    const md = `# Big\n\n${para}\n\n${para}\n\n${para}\n\n${para}`;
    const pieces = splitMarkdownForDocs(md);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) {
      expect(p.name).toBe('Big');
      expect(p.content.length).toBeLessThanOrEqual(1800 + 'Big\n\n'.length + 10);
    }
  });

  it('content before any heading lands under Introduction', () => {
    const pieces = splitMarkdownForDocs('plain text only');
    expect(pieces).toHaveLength(1);
    expect(pieces[0]?.name).toBe('Introduction');
  });

  it('empty input yields no pieces', () => {
    expect(splitMarkdownForDocs('')).toEqual([]);
  });
});
