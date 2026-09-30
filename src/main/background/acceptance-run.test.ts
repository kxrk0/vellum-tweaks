import { describe, it, expect } from 'vitest';
import { ACCEPTANCE_TAIL_LINES, parseStoredAcceptance, runAcceptance } from './acceptance-run';
import type { AcceptanceResult } from '@shared/types';

describe('runAcceptance', () => {
  it('reports running before each command and a verdict after it', async () => {
    const seen: string[] = [];
    await runAcceptance(['a', 'b'], '/w', async () => ({ code: 0, output: '' }), (r) => seen.push(r.map((x) => x.status).join(',')));
    expect(seen).toEqual(['running,pending', 'pass,pending', 'pass,running', 'pass,pass']);
  });

  it('keeps the tail of a failure without its colour codes, and fails a timeout and a crash with their reason', async () => {
    const long = Array.from({ length: 50 }, (_, i) => `\u001b[31mline ${i}\u001b[0m`).join('\n');
    const results = await runAcceptance(
      ['fails', 'hangs', 'crashes'],
      '/w',
      async (command) => {
        if (command === 'crashes') throw new Error('spawn ENOENT');
        return command === 'hangs' ? { code: null, output: 'waiting', timedOut: true } : { code: 2, output: `${long}\n\n` };
      },
      () => {}
    );
    const [fails, hangs, crashes] = results as Array<Extract<AcceptanceResult, { status: 'fail' }>>;
    expect(fails).toMatchObject({ status: 'fail', exitCode: 2 });
    expect(fails!.tail.split('\n')).toHaveLength(ACCEPTANCE_TAIL_LINES);
    expect(fails!.tail.endsWith('line 49')).toBe(true);
    expect(hangs).toMatchObject({ status: 'fail', exitCode: null, tail: 'Stopped after 5 minutes.\nwaiting' });
    expect(crashes).toMatchObject({ status: 'fail', tail: 'It could not start: spawn ENOENT' });
  });
});

describe('parseStoredAcceptance', () => {
  it('marks what was still waiting when the app closed as not run', () => {
    const stored = JSON.stringify([
      { command: 'a', status: 'pass', exitCode: 0 },
      { command: 'b', status: 'running' },
    ]);
    expect(parseStoredAcceptance(stored)).toEqual([
      { command: 'a', status: 'pass', exitCode: 0 },
      { command: 'b', status: 'not-run', reason: 'the app closed before it ran', code: 'app-closed' },
    ]);
    expect(parseStoredAcceptance(null)).toBeUndefined();
    expect(parseStoredAcceptance('not json')).toBeUndefined();
  });
});
