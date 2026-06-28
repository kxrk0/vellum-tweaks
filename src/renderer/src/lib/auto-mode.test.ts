import { describe, it, expect } from 'vitest';
import { classifyPromptForMode } from './auto-mode';

describe('classifyPromptForMode', () => {
  it('defaults to accept-edits on empty input with low confidence', () => {
    const r = classifyPromptForMode('');
    expect(r.recommendedMode).toBe('accept-edits');
    expect(r.confidence).toBe('low');
  });

  it('defaults to accept-edits on whitespace-only input', () => {
    const r = classifyPromptForMode('   \n  \t ');
    expect(r.recommendedMode).toBe('accept-edits');
    expect(r.confidence).toBe('low');
  });

  it('flags destructive verbs as ask mode with high confidence', () => {
    for (const text of [
      'please delete the old config',
      'remove this stale file',
      'wipe the cache directory',
      'drop the users table',
      'uninstall lodash',
    ]) {
      const r = classifyPromptForMode(text);
      expect(r.recommendedMode, text).toBe('ask');
      expect(r.confidence, text).toBe('high');
    }
  });

  it('flags hard destructive command patterns', () => {
    for (const text of [
      'run rm -rf node_modules',
      'do a git push --force to origin',
      'npm publish the package',
      'drop table users',
    ]) {
      const r = classifyPromptForMode(text);
      expect(r.recommendedMode, text).toBe('ask');
      expect(r.confidence, text).toBe('high');
    }
  });

  it('flags edit verbs as accept-edits with high confidence', () => {
    for (const text of [
      'refactor the auth module',
      'fix the broken test',
      'add a new endpoint',
      'rename the variable',
      'extract this into a helper',
      'düzelt şu hatayı',
      'değiştir bu fonksiyonu',
    ]) {
      const r = classifyPromptForMode(text);
      expect(r.recommendedMode, text).toBe('accept-edits');
      expect(r.confidence, text).toBe('high');
    }
  });

  it('flags read-only verbs as bypass-permissions', () => {
    for (const text of [
      'what does this function do?',
      'show me the latest logs',
      'find every callsite of foo',
      'list the open PRs',
      'explain the auth flow',
      'göster son commit listesini',
    ]) {
      const r = classifyPromptForMode(text);
      expect(r.recommendedMode, text).toBe('bypass-permissions');
      expect(r.confidence, text).toBe('high');
    }
  });

  it('prefers edit intent when both edit and read appear', () => {
    const r = classifyPromptForMode('read the file then refactor the helper');
    expect(r.recommendedMode).toBe('accept-edits');
  });

  it('destructive intent always wins', () => {
    const r = classifyPromptForMode('please refactor and then delete the old file');
    expect(r.recommendedMode).toBe('ask');
  });

  it('returns low-confidence accept-edits when no signal is present', () => {
    const r = classifyPromptForMode('hmm okay sure go ahead');
    expect(r.recommendedMode).toBe('accept-edits');
    expect(r.confidence).toBe('low');
  });

  it('does not match keywords as substrings inside other words', () => {
    // "removed" contains "remove" but should not trigger.
    const r = classifyPromptForMode('the file was removed-by-system earlier');
    expect(r.recommendedMode).not.toBe('ask');
  });
});
