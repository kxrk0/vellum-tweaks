import { describe, it, expect, vi } from 'vitest';

// manager.ts imports electron's `app` at module load; stub it so the pure
// helper under test can be imported in the node env.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/vellum-test-userdata' },
}));

import { hookOutcomeFromExit } from './manager';

describe('hookOutcomeFromExit', () => {
  it('clean exit (no error) → allow', () => {
    expect(hookOutcomeFromExit(null)).toBe('allow');
  });

  it('exit code 2 → block (the hook veto)', () => {
    expect(hookOutcomeFromExit(Object.assign(new Error('x'), { code: 2 }))).toBe('block');
  });

  it('exit code 1 → error', () => {
    expect(hookOutcomeFromExit(Object.assign(new Error('x'), { code: 1 }))).toBe('error');
  });

  it('a hook killed by the timeout → error, NOT a silent allow', () => {
    // exec reports code:null + killed/signal on timeout. The old
    // `Number(null) === 0` made this read as 'allow' — a hung PreToolUse gate
    // would silently approve the call.
    const timedOut = Object.assign(new Error('timeout'), {
      killed: true,
      signal: 'SIGTERM' as NodeJS.Signals,
      code: null as unknown as number,
    });
    expect(hookOutcomeFromExit(timedOut)).toBe('error');
  });

  it('killed by a signal with no code → error', () => {
    const killed = Object.assign(new Error('killed'), { signal: 'SIGKILL' as NodeJS.Signals });
    expect(hookOutcomeFromExit(killed)).toBe('error');
  });

  it('spawn failure (string code like ENOENT) → error', () => {
    expect(hookOutcomeFromExit(Object.assign(new Error('enoent'), { code: 'ENOENT' }))).toBe('error');
  });
});
