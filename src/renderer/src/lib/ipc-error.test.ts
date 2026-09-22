// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { unwrapIpcError } from './ipc-error';

describe('unwrapIpcError', () => {
  it('removes the channel wrapper and the doubled Error prefix', () => {
    // What the user actually saw when the dirty-tree guard fired.
    const raw = new Error(
      "Error invoking remote method 'git:checkout': Error: Working tree has uncommitted changes — commit or stash before switching branches."
    );
    expect(unwrapIpcError(raw)).toBe(
      'Working tree has uncommitted changes — commit or stash before switching branches.'
    );
  });

  it('handles a nested double wrapper', () => {
    const raw = new Error("Error invoking remote method 'x:y': Error: Error: boom");
    expect(unwrapIpcError(raw)).toBe('boom');
  });

  it('leaves a plain message untouched', () => {
    expect(unwrapIpcError(new Error('No workspace open.'))).toBe('No workspace open.');
  });

  it('keeps an "Error:" that belongs to the message body', () => {
    const raw = new Error("Error invoking remote method 'a:b': Error: tsc said Error: TS2304");
    expect(unwrapIpcError(raw)).toBe('tsc said Error: TS2304');
  });

  it('accepts a non-Error rejection', () => {
    expect(unwrapIpcError('just a string')).toBe('just a string');
  });

  it('never returns an empty string — an empty toast is worse than a vague one', () => {
    expect(unwrapIpcError(new Error(''))).toBe('Unknown error');
    // Wrapper with nothing behind it: fall back to the raw text rather than ''.
    expect(unwrapIpcError(new Error("Error invoking remote method 'a:b': Error: "))).toBe(
      "Error invoking remote method 'a:b': Error:"
    );
  });
});
