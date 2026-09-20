import { describe, it, expect, vi } from 'vitest';

/**
 * A guard doing its job is not the tool failing.
 *
 * `agent.ts` reads an `isError` with no `errorKind` as a FAULT — the tool's
 * own failure — and a fault costs three things. It joins `recentFaults`, so a
 * third of the same shape appends "has now failed 3 times here" to the result.
 * It counts in `ToolMetricsStore`, whose `hints()` puts a ≥30% rate into the
 * system prompt. And its SHAPE is recorded and surfaced as a pitfall.
 *
 * So the URL guard refusing a localhost capture, or the browser saying there
 * is no window in this host, was spending all three on telling the model that
 * `browser` is unreliable — the tool the archive shows it uses most, 102 of
 * 448 calls. The guide records the same mistake twice: `execute_command`
 * measured 31% errors here and every one was the world answering,
 * `design_contrast` 35% and every one was a success.
 *
 * The line is the codebase's own, not a new one. A malformed call is a fault
 * (`sessions`, `update_plan` and `new_task` all say so, one of them with a
 * test); the world answering is an `exit`; a refusal is the harness DECLINING
 * something it could otherwise have attempted — read-before-edit, a command
 * that waits for a keyboard nobody is at, a URL this session may not open.
 * `take_screenshot`'s guard already called itself "a refusal the model can act
 * on" in a comment, and was not marked as one.
 */

vi.mock('electron', () => ({
  app: { getPath: () => process.cwd() },
  BrowserWindow: class {},
}));

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { browserTool, takeScreenshotTool } = await import('./browser-tools');
const { runSkillTool } = await import('./skill-tool');
const { executeCommandTool } = await import('./exec');
const { searchCodeTool } = await import('./semantic-search');

/** A terminal whose background session started and died at once. */
const deadServer = {
  run: async () => ({ id: 't', code: 0, output: '' }),
  startBackground: async () => ({
    id: 'bg1',
    running: false,
    output: 'Error: listen EADDRINUSE: address already in use :::5173',
    urls: [],
  }),
  backgroundTail: (id: string) => (id === 'bg1' ? 'served, then died' : null),
  listBackground: () => [
    { id: 'bg1', running: false, startedAt: Date.now(), command: 'npm run dev' },
  ],
  stopBackground: () => ({ stopped: true, output: '', closed: Promise.resolve(true) }),
};

const execCtx = (terminal: unknown): Ctx =>
  ({
    workspace: { getRoot: () => process.cwd() },
    signal: new AbortController().signal,
    terminal,
  }) as unknown as Ctx;

type Ctx = Parameters<typeof browserTool.execute>[1];

describe('a tool that declines says it declined', () => {
  it('the browser, where there is no window to drive', async () => {
    const r = await browserTool.execute({ action: 'state' }, {} as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
    // And it names what to use instead — a dead end costs the whole turn.
    expect(r.content).toMatch(/take_screenshot|execute_command/);
  });

  it('a screenshot of a URL the session may not open', async () => {
    const r = await takeScreenshotTool.execute({ url: 'http://localhost:3000' }, {} as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });

  it('run_skill, where no skill loader is wired', async () => {
    const r = await runSkillTool.execute({ skill: 'anything' }, {} as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });

  it('search_code, where no embedding model is configured', async () => {
    // This fires on EVERY call on such a host, so as a fault it is a 100%
    // rate — and `hints()` turns that into a system-prompt line saying the
    // tool is unreliable here, about a tool behaving exactly as designed.
    const r = await searchCodeTool.execute({ query: 'where is auth' }, {} as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });

  it('search_code, where the index has not been built', async () => {
    const r = await searchCodeTool.execute({ query: 'where is auth' }, {
      semanticSearch: async () => ({ mode: 'text', hits: [], indexedChunks: 0 }),
    } as unknown as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });

  it('execute_command, on a host whose terminal cannot stay alive', async () => {
    // "A capability this host does not have" is the doc's own wording for a
    // refusal, and this is the sentence it was written about.
    const r = await executeCommandTool.execute(
      { background: 'start', command: 'npm run dev' },
      execCtx({ run: async () => ({ id: 't', code: 0, output: '' }) }),
    );
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('refusal');
  });
});

/**
 * And the world answering is an exit, in the background branch too.
 *
 * The blocking path already had this right — "Command exited with code N" is
 * an `exit`. The background branch was written later and left both of its
 * equivalents bare, so the ordinary design-loop sequence (start a dev server,
 * screenshot it, read its output) charged `execute_command` two faults for a
 * port that was already in use. It is the busiest tool in the archive, and
 * three faults of one shape append "has now failed 3 times here" while 30% of
 * them puts a line in the system prompt saying the tool is unreliable here.
 */
describe('a process that died is the world answering', () => {
  it('a background start whose process exited in the settle window', async () => {
    const r = await executeCommandTool.execute(
      { background: 'start', command: 'npm run dev', timeout_ms: 1000 },
      execCtx(deadServer),
    );
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('exit');
    // The reason is still handed over, which is the whole value here.
    expect(r.content).toContain('EADDRINUSE');
  });

  it('reading the output of a session that has exited', async () => {
    const r = await executeCommandTool.execute(
      { background: 'output', session_id: 'bg1' },
      execCtx(deadServer),
    );
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('exit');
    expect(r.content).toContain('EXITED');
  });
});

describe('and a call the model got wrong is still the call', () => {
  it('search_code with no query is a fault, the way its neighbours have it', async () => {
    const r = await searchCodeTool.execute({}, {} as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });

  it('a backend that throws is the tool failing, so it stays a fault', async () => {
    // The line the two refusals above must not cross: an embedder that blew
    // up IS search_code failing, and the rate that reaches the prompt should
    // count it.
    const r = await searchCodeTool.execute({ query: 'q' }, {
      semanticSearch: async () => {
        throw new Error('embedder exploded');
      },
    } as unknown as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });

  it('a session id that was never started is a fault, not an exit', async () => {
    // Nothing ran, so there is no world to have answered: the model named an
    // id this session never handed out.
    const r = await executeCommandTool.execute(
      { background: 'output', session_id: 'nope' },
      execCtx(deadServer),
    );
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });

  it('a missing argument is a fault, the way sessions and update_plan have it', async () => {
    const r = await browserTool.execute({ action: 'navigate' }, {
      railBrowser: { available: () => true, send: async () => ({ ok: true }) },
    } as unknown as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });
});
