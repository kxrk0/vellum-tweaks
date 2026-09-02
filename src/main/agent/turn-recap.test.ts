import { describe, it, expect } from 'vitest';
import { buildRecap, buildCompletionNudge, goalFromHistory } from './turn-recap';
import type { Message } from '../providers/types';

describe('buildRecap', () => {
  const base = { iteration: 12, goal: 'add a dark theme', filesWritten: [], trail: [] };

  it('says nothing on a turn that has done nothing', () => {
    expect(buildRecap(base)).toBeNull();
  });

  it('restates the request and what changed', () => {
    const out = buildRecap({ ...base, filesWritten: ['a.css', 'b.tsx'] })!;
    expect(out).toContain('Step 12');
    expect(out).toContain('add a dark theme');
    expect(out).toContain('a.css, b.tsx');
  });

  it('counts files past the first few instead of listing everything', () => {
    const many = Array.from({ length: 12 }, (_, i) => `f${i}.ts`);
    expect(buildRecap({ ...base, filesWritten: many })!).toContain('+4 more');
  });

  it('names read-only progress honestly', () => {
    expect(buildRecap({ ...base, trail: ['a.ts'] })!).toContain('only been reading');
  });

  it('carries plan progress when the turn has a plan', () => {
    const out = buildRecap({ ...base, trail: ['a.ts'], plan: { total: 5, completed: 2, nextStep: 'wire IPC' } })!;
    expect(out).toContain('2/5 steps done');
    expect(out).toContain('wire IPC');
  });
});

describe('buildCompletionNudge', () => {
  it('states the record and asks for a summary that matches it', () => {
    const out = buildCompletionNudge(['src/cli.js', 'src/commands/note.js']);
    expect(out).toContain('src/cli.js, src/commands/note.js');
    expect(out).toContain('Nothing else was written');
    expect(out).toContain('attempt_completion');
  });

  it('counts files past the first few', () => {
    const many = Array.from({ length: 11 }, (_, i) => `f${i}.ts`);
    expect(buildCompletionNudge(many)).toContain('+3 more');
  });
});

describe('goalFromHistory', () => {
  const user = (text: string): Message => ({ role: 'user', content: text });

  it('takes the most recent real user message', () => {
    expect(goalFromHistory([user('first'), { role: 'assistant', content: 'ok' }, user('second')])).toBe('second');
  });

  it('skips the harness own injections — they are not the goal', () => {
    const history = [user('build the parser'), user('[auto-verify] typecheck failed'), user('[plan] continue'), user('[completion] You stopped')];
    expect(goalFromHistory(history)).toBe('build the parser');
  });

  it('clips a very long request', () => {
    const long = 'x'.repeat(900);
    const out = goalFromHistory([user(long)], 100);
    expect(out.length).toBeLessThanOrEqual(101);
    expect(out.endsWith('…')).toBe(true);
  });

  it('degrades honestly when compaction dropped the request', () => {
    expect(goalFromHistory([{ role: 'assistant', content: 'hi' }])).toContain('no longer in history');
  });
});
