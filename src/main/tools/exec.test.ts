import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  executeCommandTool,
  clampTimeoutMs,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  clampSettleMs,
  DEFAULT_SETTLE_MS,
  MAX_SETTLE_MS,
} from './exec';
import type { ToolContext, TerminalRunner } from './types';
import { keyboardPromptIn, misplacedBackgroundAction } from './exec';
import type { WorkspaceService } from '../workspace/service';

// ---------- helpers ----------

function makeCtx(overrides: { cwdInput?: string; rootReturn?: string | null } = {}): {
  ctx: ToolContext;
  terminalRun: ReturnType<typeof vi.fn>;
} {
  const terminalRun = vi.fn();

  const workspace = {
    getRoot: vi.fn(() => overrides.rootReturn ?? '/repo'),
    invalidateAllFilesCache: vi.fn(),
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
    // Long-lived → there is now somewhere to put it. The advice used to be
    // "ask the user to start it", which was the only option while every run
    // blocked — and it made the design loop depend on a human.
    expect(result.content).toContain('background: "start"');
    expect(result.content).not.toContain('dispatch_background_task');
    expect(result.content).toContain('timeout_ms'); // finite-but-slow → retry with a larger timeout
  });

  /**
   * `code === null` is not a zero.
   *
   * The success return was guarded by `code !== 0 && code !== null`, so every
   * exit without a status fell through to "here is your output, no error".
   * `TerminalManager.run` produces that for a process killed by a signal — the
   * OS OOM-killer taking a build down mid-way — and for a shell that could not
   * be spawned at all. The model reads a build log that simply stops, sees no
   * error, and writes "build passed" into attempt_completion.
   */
  it('reports a signal-killed process as a failure, not as output', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({
      id: '4',
      code: null,
      signal: 'SIGKILL',
      output: 'webpack 5.91\n  building...',
      timedOut: false,
    });

    const result = await executeCommandTool.execute({ command: 'npm run build' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.errorKind).toBe('exit');
    expect(result.content).toContain('SIGKILL');
    expect(result.content).toContain('building...');
  });

  it('reports a shell that could not be started as a failure', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({
      id: '5',
      code: null,
      output: '\n[spawn error: spawn C:\\PortableGit\\bin\\bash.exe ENOENT]\n',
      spawnError: 'spawn C:\\PortableGit\\bin\\bash.exe ENOENT',
      timedOut: false,
    });

    const result = await executeCommandTool.execute({ command: 'ls' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.errorKind).toBe('exit');
    expect(result.content).toMatch(/could not be started/i);
    expect(result.content).toContain('ENOENT');
  });

  it('says a stopped turn stopped the command instead of reporting it clean', async () => {
    const aborter = new AbortController();
    const { ctx, terminalRun } = makeCtx();
    (ctx as { signal: AbortSignal }).signal = aborter.signal;
    aborter.abort();
    terminalRun.mockResolvedValue({ id: '6', code: null, output: '', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'sleep 30' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/stopped/i);
  });

  /**
   * The shell is how the agent changes a tree outside the write tools — it is
   * the documented replacement for every removed git/npm wrapper. The file
   * list `search_files` and the system-prompt map walk is cached, and nothing
   * told it a command had just rewritten the working tree.
   */
  it('drops the workspace file list after a command runs', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '8', code: 0, output: 'Switched to branch', timedOut: false });

    await executeCommandTool.execute({ command: 'git checkout feature-x' }, ctx);

    expect(ctx.workspace.invalidateAllFilesCache).toHaveBeenCalled();
  });

  it('leaves a detached server alone — it has no exit code by design', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({
      id: '7',
      code: null,
      output: 'Local: http://localhost:8080',
      detached: true,
      urls: ['http://localhost:8080'],
    });

    const result = await executeCommandTool.execute({ command: 'npx http-server' }, ctx);

    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('session_id: 7');
  });

  it('substitutes "(no output)" placeholder when output is empty', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '4', code: 0, output: '', timedOut: false });

    const result = await executeCommandTool.execute({ command: 'true' }, ctx);

    expect(result.content).toBe('(no output)');
    expect(result.isError).toBeUndefined();
  });

  it('a server the model ran in the foreground comes back as a background session, not a timeout', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({
      id: 'srv1',
      code: null,
      output: 'Starting up http-server\nAvailable on:\n  http://127.0.0.1:8080',
      detached: true,
      urls: ['http://127.0.0.1:8080'],
    });

    const result = await executeCommandTool.execute({ command: 'npx http-server -p 8080' }, ctx);

    expect(terminalRun.mock.calls[0]![2]).toMatchObject({ detachOnServe: true });
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('session_id: srv1');
    expect(result.content).toContain('http://127.0.0.1:8080');
    expect(result.content).toContain('background: "stop"');
    expect(result.content).toContain('Do not start it again');
  });

  // A test that said "code null with no timeout returns its output without
  // erroring" stood here. Its title claimed the abort case, but its context was
  // never aborted, so what it actually pinned was the bug: a process killed
  // without a status reported as a clean run. The abort case has its own test
  // above, with the signal really aborted.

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

// ---------------------------------------------------------------------------
// Background commands
// ---------------------------------------------------------------------------

function makeBgCtx(): { ctx: ToolContext; term: Record<string, ReturnType<typeof vi.fn>> } {
  const term = {
    run: vi.fn(),
    startBackground: vi.fn(),
    backgroundTail: vi.fn(),
    stopBackground: vi.fn(),
    listBackground: vi.fn(),
  };
  const workspace = { getRoot: vi.fn(() => '/repo') } as unknown as WorkspaceService;
  const ctx = {
    workspace,
    signal: new AbortController().signal,
    terminal: term as unknown as TerminalRunner,
    mainWindow: null,
    requestDiffApproval: vi.fn(),
  } as unknown as ToolContext;
  return { ctx, term };
}

describe('clampSettleMs', () => {
  it('defaults to 5s and clamps into [1s, 60s]', () => {
    expect(clampSettleMs(undefined)).toBe(DEFAULT_SETTLE_MS);
    expect(clampSettleMs('nope')).toBe(DEFAULT_SETTLE_MS);
    expect(clampSettleMs(50)).toBe(1000);
    expect(clampSettleMs(999_999)).toBe(MAX_SETTLE_MS);
    expect(clampSettleMs(8000)).toBe(8000);
  });
});

describe('executeCommandTool background', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('start hands back the session id and the URL the server printed', async () => {
    const { ctx, term } = makeBgCtx();
    term.startBackground!.mockResolvedValue({
      id: 'sess-1',
      output: 'VITE ready in 300 ms\nLocal: http://localhost:5173/',
      newUrls: ['http://localhost:5173'],
      running: true,
    });

    const result = await executeCommandTool.execute(
      { command: 'npm run dev', background: 'start' },
      ctx
    );

    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('sess-1');
    expect(result.content).toContain('http://localhost:5173');
    expect(term.run).not.toHaveBeenCalled();
    expect(term.startBackground).toHaveBeenCalledWith('npm run dev', '/repo', DEFAULT_SETTLE_MS);
  });

  it('start uses timeout_ms as the settle window, clamped', async () => {
    const { ctx, term } = makeBgCtx();
    term.startBackground!.mockResolvedValue({ id: 's', output: '', newUrls: [], running: true });

    await executeCommandTool.execute(
      { command: 'npm start', background: 'start', timeout_ms: 999_999 },
      ctx
    );
    expect(term.startBackground!.mock.calls[0]![2]).toBe(MAX_SETTLE_MS);
  });

  it('a process that dies during startup is an error carrying the reason', async () => {
    const { ctx, term } = makeBgCtx();
    term.startBackground!.mockResolvedValue({
      id: 'sess-2',
      output: 'Error: listen EADDRINUSE :::3000',
      newUrls: [],
      running: false,
    });

    const result = await executeCommandTool.execute(
      { command: 'npm run dev', background: 'start' },
      ctx
    );

    expect(result.isError).toBe(true);
    expect(result.content).toContain('EADDRINUSE');
    // The id is worthless once the process is gone — handing it back would
    // invite a follow-up call that can only fail.
    expect(result.content).not.toContain('sess-2');
  });

  it('says so when no URL appeared, instead of implying one did', async () => {
    const { ctx, term } = makeBgCtx();
    term.startBackground!.mockResolvedValue({ id: 's3', output: 'building…', newUrls: [], running: true });

    const result = await executeCommandTool.execute(
      { command: 'npm run dev', background: 'start' },
      ctx
    );
    expect(result.content).toContain('No local URL');
    expect(result.content).toContain('s3');
  });

  it('output re-reads a live session', async () => {
    const { ctx, term } = makeBgCtx();
    term.backgroundTail!.mockReturnValue('ready on 3000');
    term.listBackground!.mockReturnValue([
      { id: 'sess-1', command: 'npm run dev', startedAt: Date.now(), running: true },
    ]);

    const result = await executeCommandTool.execute(
      { command: 'x', background: 'output', session_id: 'sess-1' },
      ctx
    );
    expect(result.content).toBe('ready on 3000');
    expect(result.isError).toBeUndefined();
    expect(term.backgroundTail).toHaveBeenCalledWith('sess-1');
  });

  it('output on an unknown id is an error that points at list', async () => {
    const { ctx, term } = makeBgCtx();
    term.backgroundTail!.mockReturnValue(null);
    term.listBackground!.mockReturnValue([]);

    const result = await executeCommandTool.execute(
      { command: 'x', background: 'output', session_id: 'gone' },
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content).toContain('list');
  });

  // The output of a background process that died IS the reason it died. It
  // used to be discarded with the session, so the model was told "it exited"
  // and nothing more — the one moment the buffer was worth keeping.
  it('output on an exited session returns why it exited', async () => {
    const { ctx, term } = makeBgCtx();
    term.backgroundTail!.mockReturnValue('Error: listen EADDRINUSE :::3000');
    term.listBackground!.mockReturnValue([
      { id: 'sess-9', command: 'npm run dev', startedAt: Date.now(), running: false },
    ]);

    const result = await executeCommandTool.execute(
      { command: 'x', background: 'output', session_id: 'sess-9' },
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content).toContain('EXITED');
    expect(result.content).toContain('EADDRINUSE');
  });

  // Reading a dead server's output without being told it is dead would send
  // the model off to screenshot a URL nobody serves.
  it('output on an exited session does not read as healthy', async () => {
    const { ctx, term } = makeBgCtx();
    term.backgroundTail!.mockReturnValue('ready on 3000');
    term.listBackground!.mockReturnValue([
      { id: 'sess-9', command: 'npm run dev', startedAt: Date.now(), running: false },
    ]);

    const result = await executeCommandTool.execute(
      { command: 'x', background: 'output', session_id: 'sess-9' },
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content).toContain('EXITED');
  });

  it('output and stop refuse without a session_id', async () => {
    const { ctx } = makeBgCtx();
    for (const action of ['output', 'stop']) {
      const result = await executeCommandTool.execute({ command: 'x', background: action }, ctx);
      expect(result.isError).toBe(true);
      expect(result.content).toContain('session_id');
    }
  });

  it('stop kills the session and returns its final output', async () => {
    const { ctx, term } = makeBgCtx();
    term.stopBackground!.mockReturnValue({ stopped: true, output: 'shutting down', closed: Promise.resolve() });

    const result = await executeCommandTool.execute(
      { command: 'x', background: 'stop', session_id: 'sess-1' },
      ctx
    );
    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('shutting down');
    expect(term.stopBackground).toHaveBeenCalledWith('sess-1');
  });

  /**
   * The answer has to be true when the model reads it. `stopBackground`
   * returns once the kill has been REQUESTED \u2014 on Windows a spawned
   * `taskkill` \u2014 and the tree is measurably still up at that point: a real
   * dev server held its port for another 130ms after `stopped: true`. The
   * model's next move after stopping a server is usually to start it again,
   * and the batching rule now puts that in the same assistant message.
   */
  it('says Stopped only once the tree is actually gone', async () => {
    const { ctx, term } = makeBgCtx();
    let gone = false;
    term.stopBackground!.mockReturnValue({
      stopped: true,
      output: 'bye',
      closed: new Promise<void>((r) => setTimeout(() => { gone = true; r(); }, 60)),
    });

    const result = await executeCommandTool.execute(
      { background: 'stop', session_id: 'sess-1' },
      ctx
    );

    expect(gone, 'execute_command answered before the process was gone').toBe(true);
    expect(result.content).toContain('bye');
  });

  it('list reports what is still running', async () => {
    const { ctx, term } = makeBgCtx();
    term.listBackground!.mockReturnValue([
      { id: 'a', command: 'npm run dev', startedAt: Date.now() - 5000, running: true },
    ]);

    const result = await executeCommandTool.execute({ command: 'x', background: 'list' }, ctx);
    expect(result.content).toContain('npm run dev');
    expect(result.content).toContain('running');
  });

  it('list says so plainly when nothing was started', async () => {
    const { ctx, term } = makeBgCtx();
    term.listBackground!.mockReturnValue([]);
    const result = await executeCommandTool.execute({ command: 'x', background: 'list' }, ctx);
    expect(result.content).toContain('No background commands');
  });

  it('rejects an unknown background verb by naming the valid ones', async () => {
    const { ctx } = makeBgCtx();
    const result = await executeCommandTool.execute(
      { command: 'x', background: 'daemonize' },
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content).toContain('start');
    expect(result.content).toContain('stop');
  });

  it('degrades to a clear refusal where the terminal cannot keep a process alive', async () => {
    const { ctx } = makeCtx(); // plain runner: run() only
    const result = await executeCommandTool.execute(
      { command: 'npm run dev', background: 'start' },
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content).toContain('not available');
    expect(result.content).toContain('timeout_ms');
  });

  it('an absent background field still runs the normal blocking path', async () => {
    const { ctx, terminalRun } = makeCtx();
    terminalRun.mockResolvedValue({ id: '1', code: 0, output: 'ok', timedOut: false });
    const result = await executeCommandTool.execute({ command: 'ls', background: '' }, ctx);
    expect(result.content).toBe('ok');
    expect(terminalRun).toHaveBeenCalledOnce();
  });
});

describe('a prompt with nobody at the keyboard', () => {
  it('refuses Read-Host before the shell is touched, and names ask_followup_question', async () => {
    const { ctx, terminalRun } = makeCtx();
    const r = await executeCommandTool.execute(
      { command: 'powershell -command "Read-Host -Prompt \'Devam etmeden önce onaylıyor musun?\'"' },
      ctx,
    );
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
    expect(r.content).toContain('ask_followup_question');
    expect(terminalRun).not.toHaveBeenCalled();
  });

  it('knows the shapes a prompt takes, and leaves ordinary commands alone', () => {
    expect(keyboardPromptIn('read -p "Continue? " ans')).toBe('read -p');
    expect(keyboardPromptIn('cmd /c pause')).toBe('pause');
    expect(keyboardPromptIn('python -c "x = input(\'name: \')"')).toBe('input()');
    expect(keyboardPromptIn('npm test')).toBeNull();
    expect(keyboardPromptIn('grep -rn "read -p" src')).toBeNull();
    expect(keyboardPromptIn('git log --oneline -5')).toBeNull();
  });
});

describe('execute_command — when a command is actually required', () => {
  /**
   * `required: ['command']` was unconditional, and the presence check runs
   * BEFORE execute(). So `background: "stop"` — which acts on a session_id and
   * has no command to give — was rejected with `Missing required field:
   * "command"`. Observed 2026-09-13: the model worked around it by sending
   * `echo stop`, which cost a turn and stopped nothing.
   */
  it('does not declare command required, so the session actions can be called', () => {
    const required = executeCommandTool.definition.input_schema.required ?? [];
    expect(required).not.toContain('command');
  });

  it('stops a background session with no command at all', async () => {
    const { ctx, term } = makeBgCtx();
    term.stopBackground!.mockReturnValue({ stopped: true, output: 'bye', closed: Promise.resolve() });

    const result = await executeCommandTool.execute(
      { background: 'stop', session_id: 'sess-1' },
      ctx
    );

    expect(result.isError).toBeUndefined();
    expect(term.stopBackground).toHaveBeenCalledWith('sess-1');
  });

  it('lists sessions with no command at all', async () => {
    const { ctx, term } = makeBgCtx();
    term.listBackground!.mockReturnValue([]);
    const result = await executeCommandTool.execute({ background: 'list' }, ctx);
    expect(result.isError).toBeUndefined();
    expect(term.listBackground).toHaveBeenCalled();
  });

  it('still refuses a blocking run with no command, and says which path needs one', async () => {
    const { ctx, term } = makeBgCtx();
    const result = await executeCommandTool.execute({}, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toContain('"command" is required');
    expect(term.run).not.toHaveBeenCalled();
  });

  it('still refuses a background start with no command', async () => {
    const { ctx, term } = makeBgCtx();
    const result = await executeCommandTool.execute({ background: 'start' }, ctx);
    expect(result.isError).toBe(true);
    expect(term.startBackground).not.toHaveBeenCalled();
  });
});

/**
 * The model put the ACTION in `command`.
 *
 * Straight out of this machine's archive, 2026-09-19, twice in a row:
 *
 *   {"command":"stop","session_id":"f5aee49d-…","reason":"Stopping the running game"}
 *   → /usr/bin/bash: line 1: stop: command not found   (exit 127)
 *
 * Two whole turns spent on it, the only difference between them the `reason`,
 * and the background process still running at the end. The schema declares
 * `background: start|output|stop|list` beside `command`, and the value landed
 * in the wrong one — the same class `sanitizeModelOverride` handles for
 * `new_task`'s `model`, and one level below `repairNearMissFields`, which
 * renames a KEY rather than reading a value.
 *
 * The discriminator is not the word. `session_id` is declared only for the
 * background actions and a normal shell run has no use for it, so a command
 * called `stop` arriving WITH one is not a shell command — the arguments
 * themselves say what was meant. A bare `{command: "stop"}` is left alone and
 * goes to the shell, because there the evidence is a word and nothing else.
 */
describe('misplacedBackgroundAction', () => {
  it('reads the archived call as the background action it was', () => {
    expect(
      misplacedBackgroundAction({ command: 'stop', session_id: 'f5aee49d-f6c9-4158' })
    ).toBe('stop');
    expect(misplacedBackgroundAction({ command: 'output', session_id: 'abc' })).toBe('output');
    expect(misplacedBackgroundAction({ command: '  list  ', session_id: 'abc' })).toBe('list');
  });

  it('leaves a bare action word to the shell — one word is not evidence', () => {
    expect(misplacedBackgroundAction({ command: 'stop' })).toBeNull();
    expect(misplacedBackgroundAction({ command: 'list', session_id: '  ' })).toBeNull();
  });

  it('never overrules an explicit background', () => {
    expect(
      misplacedBackgroundAction({ command: 'stop', session_id: 'abc', background: 'output' })
    ).toBeNull();
  });

  it('leaves an ordinary command alone, session_id or not', () => {
    expect(misplacedBackgroundAction({ command: 'npm run dev', session_id: 'abc' })).toBeNull();
    expect(misplacedBackgroundAction({ command: 'stopwatch', session_id: 'abc' })).toBeNull();
    expect(misplacedBackgroundAction({ session_id: 'abc' })).toBeNull();
  });

  it('matches the WHOLE command, never its first word', () => {
    // `stop nginx` and `list --all` are shell commands whatever their first
    // token is, and reading only that token would rewrite them into an action
    // on a session they never named.
    for (const command of ['stop nginx', 'list --all', 'output > f.txt', 'start chrome']) {
      expect(misplacedBackgroundAction({ command, session_id: 'abc' })).toBeNull();
    }
  });
});

describe('executeCommandTool with the action in the wrong field', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('stops the session instead of running `stop` in bash', async () => {
    const { ctx, term } = makeBgCtx();
    term.stopBackground!.mockReturnValue(true);

    const res = await executeCommandTool.execute(
      { command: 'stop', session_id: 'f5aee49d', reason: 'Stopping the running game' },
      ctx
    );

    expect(term.stopBackground).toHaveBeenCalledWith('f5aee49d');
    expect(term.run).not.toHaveBeenCalled();
    expect(res.isError).toBeFalsy();
  });

  it('reads the tail instead of running `output` in bash', async () => {
    const { ctx, term } = makeBgCtx();
    term.listBackground!.mockReturnValue([{ id: 's1', command: 'npm run dev', running: true }]);
    term.backgroundTail!.mockReturnValue({ output: 'listening on 5173', running: true });

    await executeCommandTool.execute({ command: 'output', session_id: 's1' }, ctx);

    expect(term.backgroundTail).toHaveBeenCalledWith('s1');
    expect(term.run).not.toHaveBeenCalled();
  });

  it('still runs a real command that happens to carry a session_id', async () => {
    const { ctx, term } = makeBgCtx();
    (ctx.workspace as unknown as { invalidateAllFilesCache: () => void }).invalidateAllFilesCache =
      vi.fn();
    term.run!.mockResolvedValue({ output: 'ok', code: 0 });

    await executeCommandTool.execute({ command: 'echo hi', session_id: 's1' }, ctx);

    expect(term.run).toHaveBeenCalled();
    expect(term.stopBackground).not.toHaveBeenCalled();
  });
});
