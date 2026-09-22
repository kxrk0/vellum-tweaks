// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatFileAuthorship, groupByChat } from './file-authorship';
import { relativeTime } from './relative-time';
import type { AIWrite } from '@shared/types';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const write = (over: Partial<AIWrite> = {}): AIWrite => ({
  chatId: 'c1',
  chatTitle: 'the fix',
  tool: 'write_to_file',
  ts: NOW - HOUR,
  model: 'deepseek-flash',
  ...over
});

describe('grouping writes by conversation', () => {
  it('counts the calls and keeps the newest instant', () => {
    const [chat] = groupByChat([
      write({ ts: NOW - 5 * HOUR }),
      write({ ts: NOW - HOUR }),
      write({ ts: NOW - 3 * HOUR })
    ]);
    expect(chat!.writes).toBe(3);
    expect(chat!.lastTs).toBe(NOW - HOUR);
  });

  it('orders conversations by their last write, not by first sight', () => {
    const chats = groupByChat([
      write({ chatId: 'old', chatTitle: 'first pass', ts: NOW - 40 * HOUR }),
      write({ chatId: 'new', chatTitle: 'the fix', ts: NOW - HOUR })
    ]);
    expect(chats.map((c) => c.chatId)).toEqual(['new', 'old']);
  });
});

describe('the authorship report', () => {
  it('does not claim nothing was found when nothing was searched', () => {
    const out = formatFileAuthorship({ path: 'src/foo.ts', answered: false, writes: [] }, NOW);
    expect(out).toContain('Nothing to search');
    expect(out).not.toMatch(/No conversation/);
  });

  it('says so plainly when the agent never touched the file', () => {
    const out = formatFileAuthorship({ path: 'src/foo.ts', answered: true, writes: [] }, NOW);
    expect(out).toMatch(/No conversation in this project/);
    // And is honest about what that does and does not mean.
    expect(out).toContain('hand edit');
  });

  it('names the conversations with their counts and age', () => {
    const out = formatFileAuthorship(
      {
        path: 'src/foo.ts',
        answered: true,
        writes: [
          write({ chatId: 'a', chatTitle: 'the fix', ts: NOW - 2 * HOUR }),
          write({ chatId: 'a', chatTitle: 'the fix', ts: NOW - 3 * HOUR }),
          write({ chatId: 'b', chatTitle: 'first pass', ts: NOW - 30 * HOUR, model: null })
        ]
      },
      NOW
    );
    expect(out).toContain('Written 3 times across 2 conversations.');
    expect(out).toContain('**the fix** · deepseek-flash · 2 writes · last 2h ago');
    // A conversation with no recorded model says nothing rather than "unknown".
    expect(out).toContain('**first pass** · 1 write · last 1d ago');
  });

  it('does not say "across 1 conversations"', () => {
    const out = formatFileAuthorship(
      { path: 'a.ts', answered: true, writes: [write()] },
      NOW
    );
    expect(out).toContain('Written 1 time in one conversation.');
  });
});

describe('relative time', () => {
  it('reads the same on every machine past a week', () => {
    expect(relativeTime(NOW - 8 * 24 * HOUR, NOW)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('walks the units', () => {
    expect(relativeTime(NOW - 5000, NOW)).toBe('just now');
    expect(relativeTime(NOW - 5 * 60_000, NOW)).toBe('5m ago');
    expect(relativeTime(NOW - 5 * HOUR, NOW)).toBe('5h ago');
    expect(relativeTime(NOW - 5 * 24 * HOUR, NOW)).toBe('5d ago');
  });
});
