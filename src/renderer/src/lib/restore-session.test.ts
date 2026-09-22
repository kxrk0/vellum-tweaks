// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { pickSessionToRestore, type RestoreInput } from './restore-session';

const base: RestoreInput = {
  loading: false,
  activeChatId: null,
  sessions: [{ id: 'a' }, { id: 'b' }],
  lastActive: 'b',
  done: false,
};

describe('reopening the conversation you quit in', () => {
  it('restores the chat main remembers', () => {
    expect(pickSessionToRestore(base)).toBe('b');
  });

  it('waits while the list is still loading', () => {
    // Deciding here would compare against an empty list and conclude the chat
    // is gone — the one wrong answer that looks like a right one.
    expect(pickSessionToRestore({ ...base, loading: true, sessions: [] })).toBeNull();
  });

  it('leaves the user where they already are', () => {
    expect(pickSessionToRestore({ ...base, activeChatId: 'a' })).toBeNull();
  });

  it('does not chase a chat that is no longer listed', () => {
    expect(pickSessionToRestore({ ...base, lastActive: 'gone' })).toBeNull();
  });

  it('does nothing when there is nothing to remember', () => {
    expect(pickSessionToRestore({ ...base, lastActive: null })).toBeNull();
  });

  it('restores once per window, not on every list update', () => {
    expect(pickSessionToRestore({ ...base, done: true })).toBeNull();
  });
});
