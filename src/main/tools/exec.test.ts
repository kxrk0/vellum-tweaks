import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeCommandTool } from './exec';
import type { ToolContext, TerminalRunner } from './types';
import type { WorkspaceService } from '../workspace/service';

// ---------- helpers ----------

function makeCtx(overrides: { cwdInput?: string; rootReturn?: string | null } = {}): {
  ctx: ToolContext;
  terminalRun: ReturnType<typeof vi.fn>;
} {
  const terminalRun = vi.fn();

  const workspace = {
    getRoot: vi.fn(() => overrides.rootReturn ?? '/repo'),
  } as unknown as WorkspaceService;

  const ctx = {
    workspace,
    signal: new AbortController().signal,
    terminal: { run: terminalRun } as unknown as TerminalRunner,
    mainWindow: null,
    requestDiffApproval: vi.fn(),
  } as unknown as ToolContext;

  return { ctx, terminalRun };
}

// ---------- tests ----------

describe('executeCommandTool.execute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns output on successful exit (code 0) and calls terminal.run with correct opts', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '1', code: 0, output: 'hello world', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'echo hello world' }, ctx);

    expect(result.content).toBe('hello world');
    expect(result.isError).toBeUndefined();
    expect(terminalRun).toHaveBeenCalledOnce();
    expect(terminalRun).toHaveBeenCalledWith(
      'echo hello world',
      '/repo',
      expect.objectContaining({ signal: ctx.signal, timeoutMs: 600_000 })
    );
  });

  it('returns isError:true with exit-code message on non-zero exit', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '2', code: 1, output: 'oops', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'false' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/Command exited with code 1/);
    expect(result.content).toContain('oops');
  });

  it('returns isError:true with timeout message when terminal returns timedOut:true', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '3', code: null, output: 'partial', timedOut: true });

    const result = await executeCommandTool.execute({ command: 'sleep 9999' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/Command timed out after 10 minutes/);
    expect(result.content).toContain('partial');
  });

  it('substitutes "(no output)" placeholder when output is empty', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '4', code: 0, output: '', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'true' }, ctx);

    expect(result.content).toBe('(no output)');
    expect(result.isError).toBeUndefined();
  });

  it('uses workspace.getRoot() as cwd when input.cwd is absent, uses input.cwd when provided', async () => {
    // --- no input.cwd → falls back to workspace root
    const { ctx: ctx1, terminalRun: run1 } = makeCtx({ rootReturn: '/repo' });
    run1.mockResolvedValue({ id: '5a', code: 0, output: 'ok', timedOut: false });

    await executeCommandTool.execute({ command: 'ls' }, ctx1);
    expect(run1).toHaveBeenCalledWith('ls', '/repo', expect.any(Object));

    // --- input.cwd provided → uses it instead
    const { ctx: ctx2, terminalRun: run2 } = makeCtx({ rootReturn: '/repo' });
    run2.mockResolvedValue({ id: '5b', code: 0, output: 'ok', timedOut: false });

    await executeCommandTool.execute({ command: 'ls', cwd: '/custom/dir' }, ctx2);
    expect(run2).toHaveBeenCalledWith('ls', '/custom/dir', expect.any(Object));
  });
});
