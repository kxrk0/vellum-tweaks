import { describe, it, expect, beforeEach } from 'vitest';
import { shouldStartThinkingTimer, cleanupOrphanDrafts, draftStorageKey, useChat } from './chat';
import { useGit } from './git';
import { usePR } from './pr';
import { usePreview } from './preview';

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

describe('cleanupOrphanDrafts', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('removes draft entries whose chat id is not in the valid set', () => {
    localStorage.setItem(draftStorageKey('alive-1'), 'kept');
    localStorage.setItem(draftStorageKey('dead-1'), 'orphan');
    localStorage.setItem(draftStorageKey('dead-2'), 'orphan');

    const removed = cleanupOrphanDrafts(new Set(['alive-1']));

    expect(removed).toBe(2);
    expect(localStorage.getItem(draftStorageKey('alive-1'))).toBe('kept');
    expect(localStorage.getItem(draftStorageKey('dead-1'))).toBeNull();
    expect(localStorage.getItem(draftStorageKey('dead-2'))).toBeNull();
  });

  it('preserves the no-session draft regardless of the valid set', () => {
    localStorage.setItem(draftStorageKey(null), 'transient');
    localStorage.setItem(draftStorageKey('dead'), 'orphan');

    cleanupOrphanDrafts(new Set());

    expect(localStorage.getItem(draftStorageKey(null))).toBe('transient');
    expect(localStorage.getItem(draftStorageKey('dead'))).toBeNull();
  });

  it('leaves unrelated keys alone', () => {
    localStorage.setItem('vellum:pinned-chats', '["x"]');
    localStorage.setItem('vellum.something-else', 'nope');
    localStorage.setItem(draftStorageKey('dead'), 'orphan');

    const removed = cleanupOrphanDrafts(new Set());

    expect(removed).toBe(1);
    expect(localStorage.getItem('vellum:pinned-chats')).toBe('["x"]');
    expect(localStorage.getItem('vellum.something-else')).toBe('nope');
  });

  it('returns 0 when there are no drafts to clean', () => {
    expect(cleanupOrphanDrafts(new Set(['anything']))).toBe(0);
  });
});

describe('busy lifecycle (applyAgentEvent)', () => {
  beforeEach(() => {
    useChat.setState({ busy: false, turns: [], toolCalls: {} });
  });

  it('turn-started sets busy true; a final turn-end clears it', () => {
    const { applyAgentEvent } = useChat.getState();
    applyAgentEvent({ type: 'turn-started' });
    expect(useChat.getState().busy).toBe(true);
    applyAgentEvent({ type: 'turn-end', stopReason: 'end_turn', final: true });
    expect(useChat.getState().busy).toBe(false);
  });

  it('an intermediate (final:false) turn-end keeps busy true — more tools coming', () => {
    const { applyAgentEvent } = useChat.getState();
    applyAgentEvent({ type: 'turn-started' });
    applyAgentEvent({ type: 'turn-end', stopReason: 'tool_use', final: false });
    expect(useChat.getState().busy).toBe(true);
  });

  it('a legacy turn-end without `final` clears busy', () => {
    const { applyAgentEvent } = useChat.getState();
    applyAgentEvent({ type: 'turn-started' });
    applyAgentEvent({ type: 'turn-end', stopReason: 'end_turn' });
    expect(useChat.getState().busy).toBe(false);
  });

  it('error clears busy', () => {
    const { applyAgentEvent } = useChat.getState();
    applyAgentEvent({ type: 'turn-started' });
    applyAgentEvent({ type: 'error', message: 'boom' });
    expect(useChat.getState().busy).toBe(false);
  });

  it('aborted clears busy', () => {
    const { applyAgentEvent } = useChat.getState();
    applyAgentEvent({ type: 'turn-started' });
    applyAgentEvent({ type: 'aborted' });
    expect(useChat.getState().busy).toBe(false);
  });
});

describe('setWorkspaceRoot clears the git status', () => {
  const someStatus = { branch: 'vellum/add-dna-config', ahead: 0, behind: 0, files: [] };

  beforeEach(() => {
    useChat.setState({ workspaceRoot: 'C:/repos/vellum' });
    useGit.setState({ status: someStatus, polled: true });
  });

  it('drops it when the root is unbound — a branch belongs to a folder', () => {
    // Reported from a fresh "New agent" with no project chosen: the composer
    // still showed the previous repository's branch, because nothing told the
    // git store that the folder it described was no longer open.
    useChat.getState().setWorkspaceRoot(null);
    expect(useGit.getState().status).toBeNull();
    expect(useGit.getState().polled).toBe(false);
  });

  it('drops it when the root moves to another project', () => {
    useChat.getState().setWorkspaceRoot('C:/repos/other');
    expect(useGit.getState().status).toBeNull();
  });

  it('keeps it when the root is set to the same folder again', () => {
    // A no-op re-set happens on every session re-adopt; clearing there would
    // blank the branch pill and re-run the "not polled yet" empty state for a
    // folder whose status is already correct.
    useChat.getState().setWorkspaceRoot('C:/repos/vellum');
    expect(useGit.getState().status).toEqual(someStatus);
    expect(useGit.getState().polled).toBe(true);
  });
});


describe('setWorkspaceRoot clears every folder-scoped store', () => {
  beforeEach(() => {
    useChat.setState({ workspaceRoot: 'C:/repos/vellum' });
    usePR.setState({ prs: [{ number: 7 }], activePrNumber: 7, available: true });
    usePreview.setState({
      sources: [
        { id: 'http://localhost:5173', kind: 'dev', url: 'http://localhost:5173', label: 'dev' },
        { id: 'file:///a/index.html', kind: 'file', url: 'file:///a/index.html', label: 'index.html' },
        { id: 'https://example.com', kind: 'manual', url: 'https://example.com', label: 'example' },
      ],
      activeId: 'http://localhost:5173',
    });
  });

  it('drops pull requests — they belong to one repository', () => {
    useChat.getState().setWorkspaceRoot('C:/repos/other');
    expect(usePR.getState().prs).toEqual([]);
    expect(usePR.getState().activePrNumber).toBeNull();
  });

  it('keeps `available` — whether the gh CLI exists is a fact about the machine', () => {
    useChat.getState().setWorkspaceRoot('C:/repos/other');
    expect(usePR.getState().available).toBe(true);
  });

  it('drops dev servers and agent-written files, keeps manual bookmarks', () => {
    useChat.getState().setWorkspaceRoot(null);
    const kinds = usePreview.getState().sources.map((s) => s.kind);
    expect(kinds).toEqual(['manual']);
  });

  it('moves the active preview off a source it just dropped', () => {
    useChat.getState().setWorkspaceRoot(null);
    expect(usePreview.getState().activeId).toBe('https://example.com');
  });
});
