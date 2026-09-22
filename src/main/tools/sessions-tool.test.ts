import { describe, it, expect, vi } from 'vitest';
import { sessionsTool, renderSessionList } from './sessions-tool';
import type { ToolContext, SessionControl } from './types';

function control(over: Partial<SessionControl> = {}): SessionControl {
  const rows = [
    { id: 'aaaa1111', title: 'Survey the repo', updated: Date.now() - 5_000, workspaceName: 'aga', running: true, messageCount: 9 },
    { id: 'bbbb2222', title: 'Sa greeting', updated: Date.now() - 120_000, workspaceName: null, running: false, messageCount: 3 },
  ];
  return {
    current: 'bbbb2222',
    list: vi.fn(() => rows),
    resolve: vi.fn((prefix: string) => rows.find((r) => r.id.startsWith(prefix))?.id ?? null),
    read: vi.fn(() => [
      { role: 'user' as const, text: 'list every file' },
      { role: 'assistant' as const, text: 'Three files: a, b, c.', tools: ['list_files', 'read_file'] },
    ]),
    search: vi.fn(() => [{ chatId: 'aaaa1111', title: 'Survey the repo', snippet: '…three <mark>files</mark>…' }]),
    send: vi.fn(async () => ({ ok: true, queued: true })),
    remove: vi.fn(async (ids: string[]) => ({ deleted: ids, refused: [] })),
    ...over,
  };
}

const ctxWith = (sessions?: SessionControl): ToolContext => ({ sessions } as unknown as ToolContext);

describe('sessions tool', () => {
  it('refuses cleanly on a host with no session control', async () => {
    const r = await sessionsTool.execute({ action: 'list' }, ctxWith(undefined));
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });

  it('lists sessions with their state, marking this one', async () => {
    const r = await sessionsTool.execute({ action: 'list' }, ctxWith(control()));
    expect(r.content).toContain('aaaa1111');
    expect(r.content).toContain('running');
    expect(r.content).toContain('in aga');
    expect(r.content).toContain('this session');
    expect(r.content).toContain('no project');
  });

  it('reads a session by id prefix and shows the tools each turn used', async () => {
    const c = control();
    const r = await sessionsTool.execute({ action: 'read', id: 'aaaa', limit: 5 }, ctxWith(c));
    expect(c.read).toHaveBeenCalledWith('aaaa1111', 5);
    expect(r.content).toContain('ASSISTANT  [tools: list_files, read_file]');
    expect(r.content).toContain('Three files');
  });

  it('searches every transcript', async () => {
    const r = await sessionsTool.execute({ action: 'search', query: 'files' }, ctxWith(control()));
    expect(r.content).toContain('Survey the repo');
    expect(r.content).toContain('<mark>files</mark>');
  });

  it('sends to another session and says whether it was queued', async () => {
    const c = control();
    const r = await sessionsTool.execute({ action: 'send', id: 'aaaa', text: 'also check the tests' }, ctxWith(c));
    expect(c.send).toHaveBeenCalledWith('aaaa1111', 'also check the tests');
    expect(r.content).toContain('Queued');
  });

  it('will not send a message to itself', async () => {
    const r = await sessionsTool.execute({ action: 'send', id: 'bbbb', text: 'hi' }, ctxWith(control()));
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });

  it('names the missing argument instead of guessing', async () => {
    expect((await sessionsTool.execute({ action: 'read' }, ctxWith(control()))).content).toContain('needs "id"');
    expect((await sessionsTool.execute({ action: 'search' }, ctxWith(control()))).content).toContain('needs "query"');
    expect((await sessionsTool.execute({ action: 'read', id: 'zzz' }, ctxWith(control()))).content).toContain('no session matches');
  });

  it('renders an empty list as a sentence', () => {
    expect(renderSessionList([], null)).toBe('No sessions.');
  });
});

/**
 * Clearing sessions, without going under the app to do it.
 *
 * Asked to "clear every session that is not in a project", the model opened
 * `%APPDATA%\vellum-code-dev\vellum.db` and ran DELETE statements against
 * `chats`, `messages`, `snapshots` and `ui_meta` itself (user report,
 * 2026-09-22). It worked, and it was the wrong road: `ipc/chat.ts` has
 * `removeChatSession`, which purges the snapshot BLOBS first — the
 * chats→snapshots cascade frees rows, not the content-addressed files on disk
 * — then aborts and drops any live or parked agent for that chat and clears
 * it from `runningChats`. Raw SQL did none of those, so the blobs leaked, a
 * parked agent kept pointing at a chat that no longer exists, and the sidebar
 * went on showing rows until the next reload.
 *
 * The tool already had the read half and one narrow write. This is the other
 * write the user actually asked for, on the same seam.
 */
describe('sessions delete', () => {
  it('refuses without an explicit confirmation', async () => {
    const c = control();
    const r = await sessionsTool.execute({ action: 'delete', ids: ['aaaa1111'] }, ctxWith(c));
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/confirm/i);
    expect(c.remove).not.toHaveBeenCalled();
  });

  it('refuses with nothing to delete rather than taking that as everything', async () => {
    // The shape that would be catastrophic to guess at: an empty list is not
    // an instruction to clear the app.
    const c = control();
    const r = await sessionsTool.execute({ action: 'delete', ids: [], confirm: true }, ctxWith(c));
    expect(r.isError).toBe(true);
    expect(c.remove).not.toHaveBeenCalled();
  });

  it('hands the ids to the host, which owns what deleting means', async () => {
    const c = control();
    const r = await sessionsTool.execute(
      { action: 'delete', ids: ['aaaa1111'], confirm: true },
      ctxWith(c)
    );
    expect(c.remove).toHaveBeenCalledWith(['aaaa1111']);
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain('aaaa1111');
  });

  it('and reports what it refused, by id and reason', async () => {
    const c = control({
      remove: vi.fn(async () => ({
        deleted: ['aaaa1111'],
        refused: [{ id: 'bbbb2222', reason: 'this is the session you are in' }],
      })),
    });
    const r = await sessionsTool.execute(
      { action: 'delete', ids: ['aaaa1111', 'bbbb2222'], confirm: true },
      ctxWith(c)
    );
    expect(r.content).toContain('bbbb2222');
    expect(r.content).toMatch(/session you are in/);
    // Partly done is not failed — one refusal must not read as nothing
    // happening, because the other chat really is gone.
    expect(r.isError).toBeUndefined();
  });

  it('says so when a host cannot delete at all', async () => {
    const r = await sessionsTool.execute(
      { action: 'delete', ids: ['x'], confirm: true },
      ctxWith(undefined)
    );
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });
});
