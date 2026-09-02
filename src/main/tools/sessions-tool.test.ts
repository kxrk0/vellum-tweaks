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
