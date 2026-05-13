import { describe, it, expect } from 'vitest';
import { shouldStartThinkingTimer } from './chat';

describe('shouldStartThinkingTimer', () => {
  it('starts when reasoning leads the turn (nothing else yet)', () => {
    expect(
      shouldStartThinkingTimer({ thinkingStartedAt: undefined, text: '', toolCallIds: [] })
    ).toBe(true);
  });

  it('does NOT start when text has already streamed in (trailing reasoning trace)', () => {
    expect(
      shouldStartThinkingTimer({ thinkingStartedAt: undefined, text: 'Here is my plan', toolCallIds: [] })
    ).toBe(false);
  });

  it('does NOT start when a tool call has already streamed in', () => {
    expect(
      shouldStartThinkingTimer({ thinkingStartedAt: undefined, text: '', toolCallIds: ['t1'] })
    ).toBe(false);
  });

  it('does NOT re-start when the timer is already running', () => {
    expect(
      shouldStartThinkingTimer({ thinkingStartedAt: 123456, text: '', toolCallIds: [] })
    ).toBe(false);
  });
});
