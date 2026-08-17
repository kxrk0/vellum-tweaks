import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  executeCommandTool,
  clampTimeoutMs,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
} from './exec';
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

describe('clampTimeoutMs', () => {
  it('defaults to 2 minutes when unset / invalid / non-positive', () => {
    expect(clampTimeoutMs(undefined)).toBe(DEFAULT_TIMEOUT_MS);
    expect(clampTimeoutMs(null)).toBe(DEFAULT_TIMEOUT_MS);
    expect(clampTimeoutMs('nope')).toBe(DEFAULT_TIMEOUT_MS);
    expect(clampTimeoutMs(0)).toBe(DEFAULT_TIMEOUT_MS);
    expect(clampTimeoutMs(-5)).toBe(DEFAULT_TIMEOUT_MS);
    expect(clampTimeoutMs(Infinity)).toBe(DEFAULT_TIMEOUT_MS);
  });

  it('clamps below 1s up and above 10min down, floors and passes valid through', () => {
    expect(clampTimeoutMs(10)).toBe(1000);
    expect(clampTimeoutMs(99_999_999)).toBe(MAX_TIMEOUT_MS);
    expect(clampTimeoutMs(120_000)).toBe(120_000);
    expect(clampTimeoutMs(45_500.9)).toBe(45_500);
  });
});

describe('executeCommandTool.execute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns output on successful exit (code 0) and defaults the timeout to 2 minutes', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '1', code: 0, output: 'hello world', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'echo hello world' }, ctx);

    expect(result.content).toBe('hello world');
    expect(result.isError).toBeUndefined();
    expect(terminalRun).toHaveBeenCalledOnce();
    expect(terminalRun).toHaveBeenCalledWith(
      'echo hello world',
      '/repo',
      expect.objectContaining({ signal: ctx.signal, timeoutMs: DEFAULT_TIMEOUT_MS })
    );
  });

  it('clamps a model-supplied timeout_ms before passing it to terminal.run', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '1b', code: 0, output: 'ok', timedOut: false });

    await executeCommandTool.execute({ command: 'npm ci', timeout_ms: 99_999_999 }, ctx);
    expect(terminalRun.mock.calls[0]![2]).toMatchObject({ timeoutMs: MAX_TIMEOUT_MS });
  });

  it('returns isError:true with exit-code message on non-zero exit', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '2', code: 1, output: 'oops', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'false' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/Command exited with code 1/);
    expect(result.content).toContain('oops');
  });

  it('on timeout returns isError, keeps partial output, and offers both recoveries', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '3', code: null, output: 'serving on :3000', timedOut: true });

    const result = await executeCommandTool.execute({ command: 'npx serve .' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/did not finish within 120s/);
    expect(result.content).toContain('serving on :3000');
    // Long-lived → hand it to the user. It used to name dispatch_background_task,
    // which no longer exists — the model would have called an unknown tool.
    expect(result.content).toContain('ask the user to start it');
    expect(result.content).not.toContain('dispatch_background_task');
    expect(result.content).toContain('timeout_ms'); // finite-but-slow → retry with a larger timeout
  });

  it('substitutes "(no output)" placeholder when output is empty', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '4', code: 0, output: '', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'true' }, ctx);

    expect(result.content).toBe('(no output)');
    expect(result.isError).toBeUndefined();
  });

  it('a killed-but-not-timed-out run (abort, code null) returns its output without erroring', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '4b', code: null, output: 'partial', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'sleep 1' }, ctx);

    expect(result.isError).toBeUndefined();
    expect(result.content).toBe('partial');
  });

  it('uses workspace.getRoot() as cwd when input.cwd is absent, uses input.cwd when provided', async () => {
    const { ctx: ctx1, terminalRun: run1 } = makeCtx({ rootReturn: '/repo' });
    run1.mockResolvedValue({ id: '5a', code: 0, output: 'ok', timedOut: false });

    await executeCommandTool.execute({ command: 'ls' }, ctx1);
    expect(run1).toHaveBeenCalledWith('ls', '/repo', expect.any(Object));

    const { ctx: ctx2, terminalRun: run2 } = makeCtx({ rootReturn: '/repo' });
    run2.mockResolvedValue({ id: '5b', code: 0, output: 'ok', timedOut: false });

    await executeCommandTool.execute({ command: 'ls', cwd: '/custom/dir' }, ctx2);
    expect(run2).toHaveBeenCalledWith('ls', '/custom/dir', expect.any(Object));
  });
});
