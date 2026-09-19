import { describe, it, expect, vi } from 'vitest';
import { newTaskTool } from './subagent-tools';
import type { ToolContext } from './types';
import type { SubagentManager } from '../agent/subagent-manager';

/**
 * A child that timed out, crashed, or was never a real agent type is not a
 * result.
 *
 * `dispatch` returned every outcome as a plain string and `new_task` wrapped
 * it in `{ content }`, so "Subagent \"explore\" timed out after 5 minutes."
 * arrived as a SUCCESS. Every guard in the loop reads `isError`: the
 * stuck detector's same-shape tier, the turn recap, and the tool-reliability
 * metric all saw a clean dispatch. A parent could reword the prompt and
 * re-dispatch three times — fifteen minutes of wall clock and three full
 * contexts — without a single tier firing.
 */

function ctxWith(outcome: unknown): ToolContext {
  return {
    subagentManager: {
      dispatch: vi.fn(async () => outcome),
    } as unknown as SubagentManager,
    signal: new AbortController().signal,
  } as unknown as ToolContext;
}

describe('new_task reports what actually happened', () => {
  it('flags a timeout as an error and keeps the salvaged partial', async () => {
    const ctx = ctxWith({
      ok: false,
      reason: 'timeout',
      message: 'Subagent "explore" timed out after 5 minutes. Partial result:\n\nfound three files',
    });

    const r = await newTaskTool.execute({ subagent_type: 'explore', prompt: 'survey' }, ctx);

    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('fault');
    expect(r.content).toContain('found three files');
  });

  it('flags an unknown agent type as an error', async () => {
    const ctx = ctxWith({
      ok: false,
      reason: 'unknown-type',
      message: 'Unknown subagent_type "explorer". Available: explore, general-purpose.',
    });

    const r = await newTaskTool.execute({ subagent_type: 'explorer', prompt: 'x' }, ctx);

    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('fault');
  });

  it('does not count a parent stop against the tool', async () => {
    // The turn was stopped by the user. The tool worked; the world moved.
    const ctx = ctxWith({
      ok: false,
      reason: 'aborted',
      message: 'Subagent "explore" was stopped with the turn that dispatched it.',
    });

    const r = await newTaskTool.execute({ subagent_type: 'explore', prompt: 'x' }, ctx);

    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('exit');
  });

  it('passes a real report through untouched', async () => {
    const ctx = ctxWith({ ok: true, message: 'Three files define the auth flow.' });

    const r = await newTaskTool.execute({ subagent_type: 'explore', prompt: 'x' }, ctx);

    expect(r.isError).toBeUndefined();
    expect(r.content).toBe('Three files define the auth flow.');
  });
});
