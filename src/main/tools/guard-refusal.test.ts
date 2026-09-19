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
});

describe('and a call the model got wrong is still the call', () => {
  it('a missing argument is a fault, the way sessions and update_plan have it', async () => {
    const r = await browserTool.execute({ action: 'navigate' }, {
      railBrowser: { available: () => true, send: async () => ({ ok: true }) },
    } as unknown as Ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });
});
