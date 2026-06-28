import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getScope, setScope, clearScope } from './scope-store';

const SCOPES_PATH = path.join(os.homedir(), '.vellum', 'cli', 'scopes.json');

describe('scope-store', () => {
  let backup: string | null = null;

  beforeEach(() => {
    try {
      backup = fs.readFileSync(SCOPES_PATH, 'utf8');
    } catch {
      backup = null;
    }
    try {
      fs.unlinkSync(SCOPES_PATH);
    } catch {
      /* missing is fine */
    }
  });

  afterEach(() => {
    try {
      fs.unlinkSync(SCOPES_PATH);
    } catch {
      /* swallow */
    }
    if (backup !== null) {
      fs.mkdirSync(path.dirname(SCOPES_PATH), { recursive: true });
      fs.writeFileSync(SCOPES_PATH, backup, 'utf8');
    }
  });

  it('returns empty string when no scope is set', () => {
    expect(getScope('chat-1')).toBe('');
  });

  it('round-trips a saved scope', () => {
    setScope('chat-1', 'auth flow only');
    expect(getScope('chat-1')).toBe('auth flow only');
  });

  it('200-char cap on length', () => {
    const long = 'x'.repeat(500);
    setScope('chat-1', long);
    const got = getScope('chat-1');
    expect(got.length).toBe(200);
  });

  it('null chatId is a no-op', () => {
    setScope(null, 'should not save');
    expect(getScope(null)).toBe('');
  });

  it('clearScope removes the entry', () => {
    setScope('chat-1', 'will be cleared');
    expect(getScope('chat-1')).toBe('will be cleared');
    clearScope('chat-1');
    expect(getScope('chat-1')).toBe('');
  });

  it('empty/whitespace value also clears', () => {
    setScope('chat-1', 'first');
    setScope('chat-1', '   ');
    expect(getScope('chat-1')).toBe('');
  });

  it('different chat ids stay isolated', () => {
    setScope('chat-a', 'A scope');
    setScope('chat-b', 'B scope');
    expect(getScope('chat-a')).toBe('A scope');
    expect(getScope('chat-b')).toBe('B scope');
  });
});
