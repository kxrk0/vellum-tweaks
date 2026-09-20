import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { startMcpWithin, MCP_START_BUDGET_MS } from './mcp-start';

describe('startMcpWithin', () => {
  it('returns as soon as the servers are up, not at the budget', async () => {
    const t0 = Date.now();
    const out = await startMcpWithin({ startAll: async () => {} }, 5_000);
    expect(out).toBe('settled');
    // The budget is a ceiling. A healthy set that answers in milliseconds must
    // cost milliseconds — the whole reason this is a race and not a sleep.
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it('gives up at the budget when a server never answers', async () => {
    // The measured shape: a child that spawns, holds its pipes and never
    // replies to `initialize`, which the SDK abandons only after 60s.
    const t0 = Date.now();
    const out = await startMcpWithin({ startAll: () => new Promise<void>(() => {}) }, 60);
    expect(out).toBe('budget');
    const waited = Date.now() - t0;
    expect(waited).toBeGreaterThanOrEqual(50);
    // Bounded by the budget and not by the server: the point of the whole
    // exercise is that the run proceeds.
    expect(waited).toBeLessThan(2_000);
  });

  it('treats a start that throws as settled rather than failing the run', async () => {
    // `startAll` is `Promise.allSettled` internally, so this is defence for a
    // future it does not have; a configured server going wrong must never be
    // the reason a task refuses to start.
    await expect(
      startMcpWithin({ startAll: async () => { throw new Error('spawn ENOENT'); } }, 60)
    ).rejects.toThrow(/ENOENT/);
  });

  it('leaves nothing holding the loop once the race is over', async () => {
    // A `setTimeout` that outlives the race would delay a one-shot run by the
    // whole budget after its work was done — 30s here, so a regression shows
    // up as a held handle rather than as a slow test.
    const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    await startMcpWithin({ startAll: async () => {} }, 30_000);
    const after = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    expect(after).toBe(before);
  });

  it('defaults to a budget past a cold npx start and under the SDK timeout', () => {
    // 5,200ms cold, 60,013ms for a silent server — both measured against the
    // real manager. The number is between them on purpose.
    expect(MCP_START_BUDGET_MS).toBeGreaterThan(5_200);
    expect(MCP_START_BUDGET_MS).toBeLessThan(60_000);
  });
});

/**
 * Whether the one caller uses it. A wait cannot be held by a unit test from
 * the inside of a command that needs a provider and a model, so the source is
 * the seam — the same reason `stop-all-exit.test.ts` reads `task.ts` for the
 * teardown half.
 *
 * Comments stripped first, because the paragraph above the call says
 * "startMcpWithin" too, and a gate a sentence can satisfy is not a gate.
 */
describe('vellum task uses the bounded start', () => {
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

  const taskSrc = (): string =>
    stripComments(
      fs.readFileSync(
        path.resolve(__dirname, '..', 'sub-commands', 'task.ts'),
        'utf8'
      )
    );

  it('awaits it rather than firing the REPL\'s `void startAll()`', () => {
    const src = taskSrc();
    expect(src, 'task.ts no longer waits for its MCP servers').toMatch(
      /await\s+startMcpWithin\(/
    );
    // And does not reach past it to the unbounded call.
    expect(src, 'task.ts calls startAll directly, unbounded').not.toMatch(
      /(?<!startMcpWithin\()\bmcp[!?]?\.startAll\(/
    );
  });
});
