import { describe, it, expect } from 'vitest';

import { detailsFor, stateFor } from './discord-presence';

/**
 * The presence says what the app is doing. It used to say "Idling" whenever no
 * file was open in an editor this app no longer has — which, after the Codex
 * rebuild, was all the time (user screenshot 2026-09-13).
 */
describe('presence states', () => {
  const at = (over: Partial<Parameters<typeof detailsFor>[0]> = {}) => ({
    working: false,
    mode: null,
    workspaceName: null,
    ...over,
  });

  it('says Coding while a turn is running', () => {
    expect(detailsFor(at({ working: true, workspaceName: 'kavanoz' }), false)).toBe('Coding');
  });

  it('names the project when nothing is running', () => {
    expect(detailsFor(at({ workspaceName: 'kavanoz' }), false)).toBe('In kavanoz');
    expect(detailsFor(at(), false)).toBe('No project open');
  });

  it('a running turn beats the idle timer — work is not idleness', () => {
    expect(detailsFor(at({ working: true }), true)).toBe('Coding');
    expect(detailsFor(at({ workspaceName: 'kavanoz' }), true)).toBe('Away');
  });

  it('carries the project and a non-default mode on the second line', () => {
    expect(stateFor(at({ working: true, workspaceName: 'kavanoz', mode: 'plan' }))).toBe(
      'kavanoz · plan mode'
    );
    expect(stateFor(at({ working: true, workspaceName: 'kavanoz', mode: 'agent' }))).toBe('kavanoz');
    expect(stateFor(at({ workspaceName: 'kavanoz' }))).toBeNull();
  });
});
