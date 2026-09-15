import { describe, it, expect } from 'vitest';
import { selectNotes, selectDocNotes } from './notes';
import type { BrainClaim } from './brain-doc';

function claim(text: string, p: string, line = 1, stale = false): BrainClaim {
  return { text, anchor: { path: p, line, hash: 'aaaaaa' }, stale };
}

describe('selectNotes', () => {
  const claims = [
    claim('Paths funnel through resolvePath.', 'src/main/workspace/service.ts', 196),
    claim('Every write pauses at the diff queue.', 'src/main/diff/queue.ts', 12),
    claim('The walker skips the brain.', 'src/main/workspace/walk.ts', 8),
  ];

  it('gives a claim about the file the turn is standing on', () => {
    // Its neighbour in the same directory comes too, and second — a turn that
    // opened service.ts is working in that subsystem, not on that one file.
    const notes = selectNotes(claims, ['src/main/workspace/service.ts']);
    expect(notes[0]).toBe('Paths funnel through resolvePath. (src/main/workspace/service.ts:196)');
    expect(notes).toHaveLength(2);
  });

  it('puts the exact file before its neighbours', () => {
    const notes = selectNotes(claims, ['src/main/workspace/service.ts']);
    expect(notes[0]).toContain('service.ts:196');
    expect(notes[1]).toContain('walk.ts:8');
  });

  it('says nothing about files the turn has not touched', () => {
    expect(selectNotes(claims, ['src/renderer/src/App.tsx'])).toEqual([]);
  });

  it('never asserts a stale claim — that is the one that would mislead', () => {
    const decayed = [claim('This moved under us.', 'src/a.ts', 3, true)];
    expect(selectNotes(decayed, ['src/a.ts'])).toEqual([]);
  });

  it('is bounded however many claims match', () => {
    const many = Array.from({ length: 30 }, (_, i) => claim(`Claim ${i}.`, 'src/a.ts', i + 1));
    expect(selectNotes(many, ['src/a.ts'])).toHaveLength(8);
  });

  it('still speaks on the first turn, when the reader is most lost', () => {
    // A repository with no CLAUDE.md anchors every claim to a source file. If
    // an empty working set meant silence, a brain with seventeen good claims
    // delivered none of them until the model had already found its way.
    const first = selectNotes(claims, []);
    expect(first).toHaveLength(3);
    expect(first[0]).toContain('resolvePath');
  });

  it('reads a Windows-separated working set the same as a POSIX one', () => {
    expect(selectNotes(claims, ['src\\main\\diff\\queue.ts'])[0]).toContain('queue.ts:12');
  });
});

describe('selectDocNotes', () => {
  const claims = [
    claim('A new IPC channel needs four edits.', 'CLAUDE.md', 88),
    claim('Read before edit is enforced at the tool.', 'AGENTS.md', 12),
    claim('Something about a source file.', 'src/a.ts', 1),
  ];

  it('carries what the maintainer wrote down, whatever the turn touches', () => {
    const notes = selectDocNotes(claims, ['CLAUDE.md', 'AGENTS.md']);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toBe('A new IPC channel needs four edits. (CLAUDE.md:88)');
  });

  it('leaves source-anchored claims to the working set', () => {
    expect(selectDocNotes(claims, ['CLAUDE.md']).join(' ')).not.toContain('src/a.ts');
  });

  it('drops a stale doc claim like any other', () => {
    const decayed = [claim('Was true once.', 'CLAUDE.md', 3, true)];
    expect(selectDocNotes(decayed, ['CLAUDE.md'])).toEqual([]);
  });

  it('is bounded', () => {
    const many = Array.from({ length: 20 }, (_, i) => claim(`Rule ${i}.`, 'CLAUDE.md', i + 1));
    expect(selectDocNotes(many, ['CLAUDE.md'])).toHaveLength(8);
  });
});
