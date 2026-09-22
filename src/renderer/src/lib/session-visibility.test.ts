// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { standaloneSessions } from './session-visibility';
import type { ChatSession } from '@shared/types';

function session(id: string, workspaceId: string, updated: number, archived = false): ChatSession {
  return {
    id,
    workspaceId,
    title: id,
    created: 0,
    updated,
    provider: 'anthropic',
    model: 'claude',
    mode: 'agent',
    archived
  } as ChatSession;
}

describe('standaloneSessions', () => {
  const known = new Set(['ws-alive']);

  it('lists project-less chats', () => {
    const out = standaloneSessions([session('a', '', 1)], known);
    expect(out.map((s) => s.id)).toEqual(['a']);
  });

  it('keeps chats whose project was deleted instead of hiding them', () => {
    // The regression: deleting a project filtered its history out of the
    // project row AND out of this list, so the chats vanished from the UI.
    const out = standaloneSessions([session('orphan', 'ws-gone', 1)], known);
    expect(out.map((s) => s.id)).toEqual(['orphan']);
  });

  it('leaves chats that still belong to a live project to that project row', () => {
    expect(standaloneSessions([session('a', 'ws-alive', 1)], known)).toEqual([]);
  });

  it('never lists archived chats (task transcripts)', () => {
    expect(standaloneSessions([session('t', '', 1, true)], known)).toEqual([]);
    expect(standaloneSessions([session('t', 'ws-gone', 1, true)], known)).toEqual([]);
  });

  it('sorts newest first', () => {
    const out = standaloneSessions([session('old', '', 1), session('new', '', 9)], known);
    expect(out.map((s) => s.id)).toEqual(['new', 'old']);
  });
});
