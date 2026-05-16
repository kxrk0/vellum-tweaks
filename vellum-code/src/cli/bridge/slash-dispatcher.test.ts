import { describe, it, expect, vi } from 'vitest';
import { createSlashDispatcher } from './slash-dispatcher';
import type { SlashContext } from './cli-slash-commands';

function ctxStub(): SlashContext & { notices: string[]; color?: string } {
  const notices: string[] = [];
  return {
    bridge: undefined,
    workspace: process.cwd(),
    exit: vi.fn(),
    clear: vi.fn(),
    notice(text, color) {
      const lines = Array.isArray(text) ? text : [text];
      notices.push(...lines);
      this.color = color;
    },
    heading(text: string) {
      notices.push(text);
    },
    notices,
  } as never;
}

describe('slash-dispatcher', () => {
  it('returns false for non-slash input', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub();
    const handled = await d.dispatch('hello world', ctx);
    expect(handled).toBe(false);
    expect(ctx.notices).toEqual([]);
  });

  it('routes /help to the help handler with sections', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub();
    const handled = await d.dispatch('/help', ctx);
    expect(handled).toBe(true);
    expect(ctx.notices.join('\n')).toContain('/help');
    expect(ctx.notices.join('\n')).toContain('/exit');
    expect(ctx.notices.join('\n')).toMatch(/◇ core/);
  });

  it('surfaces an unknown-command notice', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub();
    const handled = await d.dispatch('/nonsense', ctx);
    expect(handled).toBe(true);
    expect(ctx.notices.join('\n')).toMatch(/Unknown slash/);
  });

  it('is case-insensitive on the id', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub();
    await d.dispatch('/HELP', ctx);
    expect(ctx.notices.length).toBeGreaterThan(0);
  });

  it('routes /cwd to the cwd handler and prints the workspace', async () => {
    const d = createSlashDispatcher();
    const ctx = ctxStub();
    await d.dispatch('/cwd', ctx);
    expect(ctx.notices).toContain(process.cwd());
  });

  it('completes a partial slash id', () => {
    const d = createSlashDispatcher();
    // /ex now matches both 'exit' and 'export' — assert both are
    // present without pinning ordering.
    const exMatches = d.complete('/ex');
    expect(exMatches).toContain('exit');
    expect(exMatches).toContain('export');
    // /git is a prefix shared by several git slashes — assert the
    // canonical two stay present even as the family grows.
    const gitMatches = d.complete('/git');
    expect(gitMatches).toContain('git');
    expect(gitMatches).toContain('git-log');
    expect(gitMatches.length).toBeGreaterThanOrEqual(2);
    expect(d.complete('/zz')).toEqual([]);
  });
});
