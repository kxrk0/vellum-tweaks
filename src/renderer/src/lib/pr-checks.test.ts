// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { sortChecks, checkDuration } from './pr-checks';
import type { GhCheckRun } from '@shared/types';

const run = (over: Partial<GhCheckRun> = {}): GhCheckRun => ({
  name: 'build',
  bucket: 'pass',
  state: 'SUCCESS',
  workflow: 'CI',
  link: '',
  description: '',
  startedAt: '',
  completedAt: '',
  ...over
});

describe('reading order', () => {
  it('puts failures first, then what is still running', () => {
    const sorted = sortChecks([
      run({ name: 'lint', bucket: 'pass' }),
      run({ name: 'e2e', bucket: 'pending' }),
      run({ name: 'types', bucket: 'fail' }),
      run({ name: 'docs', bucket: 'skipping' })
    ]);
    expect(sorted.map((r) => r.name)).toEqual(['types', 'e2e', 'lint', 'docs']);
  });

  it('is stable by name inside a bucket, so the list does not shuffle on refresh', () => {
    const sorted = sortChecks([run({ name: 'z' }), run({ name: 'a' }), run({ name: 'm' })]);
    expect(sorted.map((r) => r.name)).toEqual(['a', 'm', 'z']);
  });

  it('does not reorder the caller"s array', () => {
    const input = [run({ name: 'b', bucket: 'pass' }), run({ name: 'a', bucket: 'fail' })];
    sortChecks(input);
    expect(input.map((r) => r.name)).toEqual(['b', 'a']);
  });
});

describe('how long a check took', () => {
  const NOW = Date.parse('2026-09-19T10:05:00Z');

  it('measures a finished run between its own two stamps', () => {
    expect(
      checkDuration(
        run({ startedAt: '2026-09-19T10:00:00Z', completedAt: '2026-09-19T10:01:30Z' }),
        NOW
      )
    ).toBe('1m 30s');
  });

  it('measures a running one against now', () => {
    expect(checkDuration(run({ startedAt: '2026-09-19T10:04:20Z' }), NOW)).toBe('40s');
  });

  it('says nothing rather than something wrong', () => {
    expect(checkDuration(run(), NOW)).toBe('');
    expect(checkDuration(run({ startedAt: 'not a date' }), NOW)).toBe('');
    // A completion before its own start is a clock, not a duration.
    expect(
      checkDuration(
        run({ startedAt: '2026-09-19T10:05:00Z', completedAt: '2026-09-19T10:00:00Z' }),
        NOW
      )
    ).toBe('');
  });

  it('carries hours', () => {
    expect(
      checkDuration(
        run({ startedAt: '2026-09-19T08:00:00Z', completedAt: '2026-09-19T10:05:00Z' }),
        NOW
      )
    ).toBe('2h 5m');
  });
});
