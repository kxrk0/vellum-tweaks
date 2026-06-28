import { describe, it, expect, beforeEach } from 'vitest';
import { useScope, applyScope } from './scope';

describe('useScope', () => {
  beforeEach(() => {
    // jsdom-backed localStorage gets cleared between tests; also reset the
    // store's in-memory map since Zustand keeps it between vitest runs.
    window.localStorage.clear();
    useScope.setState({ scopes: {} });
  });

  it('returns empty string for unknown chatId', () => {
    expect(useScope.getState().get('nope')).toBe('');
    expect(useScope.getState().get(null)).toBe('');
  });

  it('sets and reads scope per chatId', () => {
    useScope.getState().set('c1', 'auth migration');
    useScope.getState().set('c2', 'perf fixes');
    expect(useScope.getState().get('c1')).toBe('auth migration');
    expect(useScope.getState().get('c2')).toBe('perf fixes');
  });

  it('persists scopes across reloads via localStorage', () => {
    useScope.getState().set('persist-me', 'stay');
    const raw = window.localStorage.getItem('vellum:scopes');
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)['persist-me']).toBe('stay');
  });

  it('clear() removes a single chat scope without touching others', () => {
    useScope.getState().set('a', 'one');
    useScope.getState().set('b', 'two');
    useScope.getState().clear('a');
    expect(useScope.getState().get('a')).toBe('');
    expect(useScope.getState().get('b')).toBe('two');
  });

  it('clear() on unknown chatId is a no-op', () => {
    useScope.getState().set('a', 'one');
    useScope.getState().clear('nope');
    expect(useScope.getState().get('a')).toBe('one');
  });
});

describe('applyScope', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useScope.setState({ scopes: {} });
  });

  it('returns text unchanged when no chatId is given', () => {
    expect(applyScope(null, 'hello')).toBe('hello');
  });

  it('returns text unchanged when no scope is set for the chat', () => {
    expect(applyScope('c1', 'hello')).toBe('hello');
  });

  it('prepends the scope as a [Scope: …] line followed by a blank line', () => {
    useScope.getState().set('c1', 'auth only');
    const out = applyScope('c1', 'fix the login bug');
    expect(out).toBe('[Scope: auth only]\n\nfix the login bug');
  });

  it('ignores scopes that are pure whitespace', () => {
    useScope.getState().set('c1', '   \t\n  ');
    expect(applyScope('c1', 'hello')).toBe('hello');
  });
});
