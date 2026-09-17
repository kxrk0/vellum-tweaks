import { describe, it, expect } from 'vitest';
import { buildRecap, goalFromHistory } from './turn-recap';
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
  it('tells the turn what it has cost, because nothing else does', () => {
    // The same one-line question was answered in 2 calls on one run and 18 on
    // the next (traced 2026-09-17). From inside the loop the two are
    // indistinguishable: there is no step cap by design, so saying the number
    // is the only brake there is.
    const out = buildRecap({
      ...base,
      trail: ['a.ts'],
      calls: { total: 14, failed: 5 },
      inputTokens: 61_400,
    })!;
    expect(out).toContain('14 tool calls');
    expect(out).toContain('5 of them failed');
    expect(out).toContain('~61k tokens');
  });

  it('leaves the cost line out when there is no cost to report', () => {
    const out = buildRecap({ ...base, trail: ['a.ts'], calls: { total: 0, failed: 0 } })!;
    expect(out).not.toContain('Cost so far');
  });

  it('says nothing about failures when none failed', () => {
    const out = buildRecap({ ...base, trail: ['a.ts'], calls: { total: 3, failed: 0 } })!;
    expect(out).toContain('3 tool calls');
    expect(out).not.toContain('failed');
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
