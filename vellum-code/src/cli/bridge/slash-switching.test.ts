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
    compact: vi.fn().mockResolvedValue({ beforeTokens: 1000, afterTokens: 400, preservedTurns: 5, durationMs: 200, summary: 'sum' }),
    listSubagents: vi.fn().mockReturnValue([]),
    abortSubagent: vi.fn(),
    jumpToSession: vi.fn().mockReturnValue(true),
    cloneChat: vi.fn().mockReturnValue('new-id'),
    setWorkspaceRoot: vi.fn().mockReturnValue(true),
    listMemory: vi.fn().mockResolvedValue([]),
    saveMemory: vi.fn().mockResolvedValue('mem-1'),
    forgetMemory: vi.fn().mockResolvedValue('mem-1'),
    listRecipes: vi.fn().mockResolvedValue([]),
    runRecipe: vi.fn().mockResolvedValue('rec-1'),
    listHooks: vi.fn().mockReturnValue([]),
    getDna: vi.fn().mockReturnValue({}),
    getSpendStatus: vi.fn().mockReturnValue(null),
    clearAuditLog: vi.fn().mockResolvedValue(undefined),
    mcpStatus: vi.fn().mockReturnValue([]),
    mcpRestart: vi.fn().mockResolvedValue(true),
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

  it('/yolo without confirm warns instead of switching', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/yolo', ctx);
    expect(b.setModeSpy).not.toHaveBeenCalled();
    expect(ctx.notices.join('\n')).toContain('agent-yolo applies every write');
  });

  it('/yolo confirm switches to agent-yolo', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/yolo confirm', ctxStub(b));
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

  it('/compact reports before/after tokens from compact()', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/compact', ctx);
    expect(b.compact).toHaveBeenCalled();
    const joined = ctx.notices.join('\n');
    expect(joined).toContain('before  ~1000');
    expect(joined).toContain('after   ~400');
    expect(joined).toContain('saved   ~600');
  });

  it('/agents prints "(no active subagents)" when empty', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub(fakeBridge());
    await d.dispatch('/agents', ctx);
    expect(ctx.notices.join('\n')).toContain('no active subagents');
  });

  it('/agents-kill with no arg calls abortSubagent()', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/agents-kill', ctxStub(b));
    expect(b.abortSubagent).toHaveBeenCalledWith();
  });

  it('/jump <prefix> routes through jumpToSession', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/jump abc1', ctxStub(b));
    expect(b.jumpToSession).toHaveBeenCalledWith('abc1');
  });

  it('/clone-chat returns the new id', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/clone-chat', ctx);
    expect(b.cloneChat).toHaveBeenCalled();
    expect(ctx.notices.join('\n')).toContain('new-id');
  });

  it('/workspace <path> calls setWorkspaceRoot', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/workspace /new/path', ctxStub(b));
    expect(b.setWorkspaceRoot).toHaveBeenCalledWith('/new/path');
  });

  it('/save-memory <text> hits saveMemory', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/save-memory user prefers Turkish', ctxStub(b));
    expect(b.saveMemory).toHaveBeenCalledWith('user prefers Turkish');
  });

  it('/forget <prefix> hits forgetMemory', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/forget mem-1', ctxStub(b));
    expect(b.forgetMemory).toHaveBeenCalledWith('mem-1');
  });

  it('/recipes calls listRecipes', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/recipes', ctxStub(b));
    expect(b.listRecipes).toHaveBeenCalled();
  });

  it('/run-recipe <prefix> hits runRecipe', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/run-recipe rec', ctxStub(b));
    expect(b.runRecipe).toHaveBeenCalledWith('rec');
  });

  it('/hooks lists configured hooks', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    (b.listHooks as ReturnType<typeof vi.fn>).mockReturnValue([
      { event: 'PreToolUse', command: 'echo hi' },
    ]);
    const ctx = ctxStub(b);
    await d.dispatch('/hooks', ctx);
    expect(ctx.notices.join('\n')).toContain('PreToolUse');
  });

  it('/mcp-status / /mcp-restart / /audit-clear plumbing', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/mcp-status', ctxStub(b));
    expect(b.mcpStatus).toHaveBeenCalled();
    await d.dispatch('/mcp-restart server-x', ctxStub(b));
    expect(b.mcpRestart).toHaveBeenCalledWith('server-x');
    await d.dispatch('/audit-clear', ctxStub(b));
    expect(b.clearAuditLog).toHaveBeenCalled();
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
