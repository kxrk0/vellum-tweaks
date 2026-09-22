// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { oscCommandExit } from './osc133';

/**
 * The payloads the two integrated shells really send, from
 * `main/terminal/manager.ts`:
 *
 *   bash        printf '\033]133;D;%s\007' "$?"        → D;0, D;1, D;127
 *   PowerShell  $q = if ($?) {0} else {1}              → D;0, D;1
 *
 * and the ones a shell integrating itself might: a bare `D`, the other marks.
 */
describe('oscCommandExit', () => {
  it('reads a success', () => {
    expect(oscCommandExit('D;0')).toBe(0);
  });

  it('reads a failure, including the codes that say why', () => {
    expect(oscCommandExit('D;1')).toBe(1);
    expect(oscCommandExit('D;127')).toBe(127);
    expect(oscCommandExit('D;130')).toBe(130);
  });

  it('is silent about the other marks', () => {
    for (const mark of ['A', 'B', 'C', 'A;x']) {
      expect(oscCommandExit(mark)).toBeNull();
    }
  });

  it('says nothing rather than zero when the shell sent no code', () => {
    // "we do not know" and "it succeeded" are different facts, and a strip
    // that appears on every prompt would be worse than one that never does.
    expect(oscCommandExit('D')).toBeNull();
    expect(oscCommandExit('D;')).toBeNull();
    expect(oscCommandExit('D;  ')).toBeNull();
  });

  it('refuses a payload that is not a number', () => {
    // parseInt('abc') is NaN, and NaN !== 0 — but a caller that coerced would
    // report the command as a success.
    expect(oscCommandExit('D;abc')).toBeNull();
    expect(oscCommandExit('D;1x')).toBeNull();
  });
});
