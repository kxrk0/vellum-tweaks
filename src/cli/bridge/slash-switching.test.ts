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
    dispatchSubagent: vi.fn().mockResolvedValue('subagent ok'),
    archiveChat: vi.fn().mockReturnValue(true),
    jumpToSession: vi.fn().mockReturnValue(true),
    cloneChat: vi.fn().mockReturnValue('new-id'),
    setWorkspaceRoot: vi.fn().mockReturnValue(true),
    listMemory: vi.fn().mockResolvedValue([]),
    saveMemory: vi.fn().mockResolvedValue('mem-1'),
    forgetMemory: vi.fn().mockResolvedValue('mem-1'),
    listRecipes: vi.fn().mockResolvedValue([]),
    runRecipe: vi.fn().mockResolvedValue('rec-1'),
    listHooks: vi.fn().mockReturnValue([]),
    listTools: vi.fn().mockReturnValue([
      { name: 'read_file', description: 'Read a file', capability: 'read' },
      { name: 'write_to_file', description: 'Write to a file', capability: 'write' },
    ]),
    listCustomAgents: vi.fn().mockResolvedValue([]),
    getDna: vi.fn().mockReturnValue({}),
    getSpendStatus: vi.fn().mockReturnValue(null),
    clearAuditLog: vi.fn().mockResolvedValue(undefined),
    mcpStatus: vi.fn().mockReturnValue([]),
    mcpRestart: vi.fn().mockResolvedValue(true),
    listSkills: vi.fn().mockReturnValue([]),
    captureSnapshot: vi.fn().mockResolvedValue('snap-1'),
    listSnapshots: vi.fn().mockReturnValue([]),
    restoreSnapshot: vi
      .fn()
      .mockResolvedValue({ restored: 5, deleted: 2, missing: 0, skipped: 0, failed: 0 }),
    popLastTurn: vi.fn().mockReturnValue(true),
    lastUserText: vi.fn().mockReturnValue('hi previous'),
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
    await d.dispatch('/mode agent', ctxStub(b));
    expect(b.setModeSpy).toHaveBeenCalledWith('agent');
  });

  /**
   * Two tests used to sit here asserting `/mode plan` and `/yolo
   * confirm` reaching `setMode('plan')` and `setMode('agent-yolo')`.
   * Both were green, and both described a switch to a mode that does not
   * exist: `getMode` answers an unknown id with the DEFAULT, so each of
   * them ran the agent in AGENT mode while the pill said otherwise. A
   * test that passes over a lie is the lie's last line of defence, so
   * they went with the commands. `cli-modes.test.ts` holds the property
   * they should have held.
   */
  it('refuses a mode this host does not have', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/mode plan', ctx);
    expect(ctx.notices.join('\n')).toMatch(/unknown mode/i);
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

  it('/replay submits the last user text via bridge.submit', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/replay', ctxStub(b));
    expect(b.lastUserText).toHaveBeenCalled();
    expect(b.submit).toHaveBeenCalledWith('hi previous');
  });

  it('/undo calls popLastTurn', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/undo', ctxStub(b));
    expect(b.popLastTurn).toHaveBeenCalled();
  });

  it('/archive routes through bridge.archiveChat', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/archive abc1', ctxStub(b));
    expect(b.archiveChat).toHaveBeenCalledWith('abc1');
  });

  it('/tools lists every entry from bridge.listTools()', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/tools', ctx);
    expect(b.listTools).toHaveBeenCalled();
    const text = ctx.notices.join('\n');
    expect(text).toContain('read_file');
    expect(text).toContain('write_to_file');
  });

  it('/tools <capability> filters by capability', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/tools write', ctx);
    const text = ctx.notices.join('\n');
    expect(text).toContain('write_to_file');
    expect(text).not.toContain('read_file');
  });

  it('/agent-run dispatches a subagent', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    // `explore` is a real built-in; `reviewer` was one until the mode-derived
    // agents went, and a test that documents a name nobody can dispatch is a
    // test that teaches the wrong thing.
    await d.dispatch('/agent-run explore scan auth.ts', ctxStub(b));
    expect(b.dispatchSubagent).toHaveBeenCalledWith('explore', 'scan auth.ts');
  });

  it('/snapshot captures and reports the id', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    const ctx = ctxStub(b);
    await d.dispatch('/snapshot', ctx);
    expect(b.captureSnapshot).toHaveBeenCalled();
    expect(ctx.notices.join('\n')).toContain('snap-1');
  });

  it('/rewind restores via restoreSnapshot', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    await d.dispatch('/rewind snap', ctxStub(b));
    expect(b.restoreSnapshot).toHaveBeenCalledWith('snap');
  });

  /**
   * `/rewind` had one message for four different answers.
   *
   * The bridge returned `null` for no store, no chat, no match AND any
   * throw, and the command printed `no snapshot matches "<prefix>"` for
   * all of them. The throw that matters is the one a user is most likely
   * to hit: a snapshot captured in another folder, which
   * `SnapshotStore.restore` refuses with both roots named — reported as a
   * bad prefix, and the prefix was right. It matters more now that the
   * agent captures on its own, because rewinding is a real path rather
   * than something only a user who typed `/snapshot` could reach.
   */
  it('/rewind says a refusal in the refusal\u2019s own words', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    b.restoreSnapshot = vi
      .fn()
      .mockResolvedValue({ refused: 'snapshot belongs to C:/other' });
    const ctx = ctxStub(b);
    await d.dispatch('/rewind snap', ctx);
    const out = ctx.notices.join('\n');
    expect(out).toContain('C:/other');
    expect(out, 'a refusal reported as a missing snapshot').not.toContain(
      'no snapshot matches'
    );
  });

  it('/rewind names the files it could not write back', async () => {
    const d = createSlashDispatcher();
    const b = fakeBridge();
    b.restoreSnapshot = vi
      .fn()
      .mockResolvedValue({ restored: 5, deleted: 2, missing: 0, skipped: 0, failed: 3 });
    const ctx = ctxStub(b);
    await d.dispatch('/rewind snap', ctx);
    expect(ctx.notices.join('\n')).toMatch(/3 could not be written back/);
  });

  it('and says nothing extra when every file landed', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub(fakeBridge());
    await d.dispatch('/rewind snap', ctx);
    expect(ctx.notices.join('\n')).not.toMatch(/could not be written back/);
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
