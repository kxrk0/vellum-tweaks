import { describe, it, expect, vi } from 'vitest';
import { createSlashDispatcher } from './slash-dispatcher';
import type { SlashContext } from './cli-slash-commands';
import type { AgentBridge } from './agent-bridge';

function ctxStub(bridge?: AgentBridge): SlashContext & { notices: string[] } {
  const notices: string[] = [];
  return {
    bridge,
    workspace: process.cwd(),
    exit: vi.fn(),
    clear: vi.fn(),
    notice(text) {
      const lines = Array.isArray(text) ? text : [text];
      notices.push(...lines);
    },
    heading(text: string) {
      notices.push(text);
    },
    notices,
  } as never;
}

function fakeBridge(): AgentBridge & {
  setProviderSpy: ReturnType<typeof vi.fn>;
  setModelSpy: ReturnType<typeof vi.fn>;
  setModeSpy: ReturnType<typeof vi.fn>;
} {
  const setProvider = vi.fn().mockResolvedValue(undefined);
  const setModel = vi.fn();
  const setMode = vi.fn();
  return {
    workspace: '/ws',
    provider: 'anthropic',
    model: 'claude-opus-4-7',
    modeId: 'agent',
    chatId: 'chat-123',
    diff: {} as never,
    fs: {} as never,
    submit: vi.fn(),
    abort: vi.fn(),
    on: vi.fn(),
    getHistory: () => [],
    reset: vi.fn(),
    shutdown: vi.fn(),
    setProvider,
    setModel,
    setMode,
    onConfigChange: vi.fn().mockReturnValue(vi.fn()),
    searchChats: vi.fn().mockReturnValue([]),
    listSessions: vi.fn().mockReturnValue([]),
    updateTitle: vi.fn().mockReturnValue(true),
    contextStats: vi.fn().mockReturnValue({ historyLength: 4, estTokens: 1024 }),
    setProviderSpy: setProvider,
    setModelSpy: setModel,
    setModeSpy: setMode,
  } as never;
}

describe('runtime switching slashes', () => {
  it('/provider with no arg prints the current provider', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/provider', ctx);
    expect(ctx.notices.join('\n')).toContain('current: anthropic');
    expect(b.setProviderSpy).not.toHaveBeenCalled();
  });

  it('/provider <id> calls setProvider', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/provider openai', ctxStub(b));
    expect(b.setProviderSpy).toHaveBeenCalledWith('openai');
  });

  it('/model <id> calls setModel', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/model claude-sonnet-4-6', ctxStub(b));
    expect(b.setModelSpy).toHaveBeenCalledWith('claude-sonnet-4-6');
  });

  it('/mode <name> calls setMode', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/mode plan', ctxStub(b));
    expect(b.setModeSpy).toHaveBeenCalledWith('plan');
  });

  it('/yolo is a /mode agent-yolo shortcut', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/yolo', ctxStub(b));
    expect(b.setModeSpy).toHaveBeenCalledWith('agent-yolo');
  });

  it('/ask is a /mode ask shortcut', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/ask', ctxStub(b));
    expect(b.setModeSpy).toHaveBeenCalledWith('ask');
  });

  it('/context calls contextStats and prints the numbers', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/context', ctx);
    expect(b.contextStats).toHaveBeenCalled();
    const joined = ctx.notices.join('\n');
    expect(joined).toContain('messages   4');
    expect(joined).toContain('est tokens ~1024');
  });

  it('/find without args explains usage', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub(fakeBridge());
    await d.dispatch('/find', ctx);
    expect(ctx.notices.join('\n')).toContain('Usage: /find');
  });

  it('/find <query> hits searchChats', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    (b.searchChats as ReturnType<typeof vi.fn>).mockReturnValue([
      { chatId: 'abc123', snippet: 'hello' },
    ]);
    const ctx = ctxStub(b);
    await d.dispatch('/find auth flow', ctx);
    expect(b.searchChats).toHaveBeenCalledWith('auth flow', 15);
    expect(ctx.notices[0]).toContain('hello');
  });

  it('/api-keys reflects env-var presence', async () => {
    const d = createSlashDispatcher();
    const prev = process.env['OPENAI_API_KEY'];
    process.env['OPENAI_API_KEY'] = 'sk-test-stub';
    const ctx = ctxStub(fakeBridge());
    await d.dispatch('/api-keys', ctx);
    const openaiRow = ctx.notices.find((l) => l.includes('openai'));
    expect(openaiRow).toMatch(/✓.*openai/);
    if (prev === undefined) delete process.env['OPENAI_API_KEY'];
    else process.env['OPENAI_API_KEY'] = prev;
  });
});
