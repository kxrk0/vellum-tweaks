import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { fireSessionStart, fireSessionEnd } from './session-hooks';

/**
 * The other two events the sweep found (2026-09-22).
 *
 * All 21 `HookEvent`s were checked for a fire site. Nineteen named one; the
 * three that named only `ipc/chat.ts` were `UserPromptSubmit` — fixed with the
 * verdict it carries — and these, which carry none. A user's session-start
 * automation simply never ran in a terminal, on the host that loads their
 * `~/.vellum/cli/hooks.json` and fires everything else in it.
 */

type Fired = { event: string; payload: Record<string, unknown> };

function hooksLogging(log: Fired[], answer?: () => Promise<unknown>) {
  return {
    async fire(event: string, payload: Record<string, unknown>) {
      log.push({ event, payload });
      if (answer) await answer();
      return null;
    },
  };
}

describe('the session events on this host', () => {
  it('fires SessionStart with the payload the window sends', async () => {
    const log: Fired[] = [];
    await fireSessionStart(hooksLogging(log));
    expect(log).toEqual([{ event: 'SessionStart', payload: {} }]);
  });

  it('fires SessionEnd with the payload the window sends', async () => {
    const log: Fired[] = [];
    await fireSessionEnd(hooksLogging(log));
    expect(log).toEqual([{ event: 'SessionEnd', payload: {} }]);
  });

  it('WAITS for the hook, unlike the window', async () => {
    // The desktop fires these with `void` and lives on. Here the next two
    // lines are `await bridge.shutdown()` and `process.exit(0)`, and a
    // detached hook is a hook the exit kills — the same lesson the shells
    // teardown records a few lines above it. A SessionStart that has not
    // finished is likewise a workspace the first turn reads too early.
    let settled = false;
    const slow = hooksLogging([], async () => {
      await new Promise((r) => setTimeout(r, 20));
      settled = true;
    });
    await fireSessionEnd(slow);
    expect(settled, 'returned before the hook finished').toBe(true);
  });

  it('survives a hook that throws, on both events', async () => {
    // A broken hooks file must not stop a session starting or a process
    // ending. Neither event carries a verdict, so there is nothing to honour
    // and nothing to report.
    const broken = {
      fire: vi.fn(async () => {
        throw new Error('hooks.json is not JSON');
      }),
    };
    await expect(fireSessionStart(broken)).resolves.toBeUndefined();
    await expect(fireSessionEnd(broken)).resolves.toBeUndefined();
    expect(broken.fire).toHaveBeenCalledTimes(2);
  });

  it('does nothing when this host has no hooks', async () => {
    await expect(fireSessionStart(null)).resolves.toBeUndefined();
    await expect(fireSessionEnd(undefined)).resolves.toBeUndefined();
  });
});

/**
 * Wired on both paths, or it is one host's feature.
 *
 * Every case above passes on a build where nothing calls either — the state
 * both shipped in.
 */
const read = (...parts: string[]): string =>
  stripComments(readFileSync(join(process.cwd(), ...parts), 'utf-8'));

describe('both CLI paths signal their session', () => {
  for (const parts of [
    ['src', 'cli', 'bridge', 'agent-bridge.ts'],
    ['src', 'cli', 'sub-commands', 'task.ts'],
  ]) {
    it(`${parts.at(-1)} fires both ends`, () => {
      const src = read(...parts);
      expect(src, `${parts.at(-1)} never starts a session`).toContain('fireSessionStart(');
      expect(src, `${parts.at(-1)} never ends one`).toContain('fireSessionEnd(');
    });

    it(`${parts.at(-1)} starts before it ends`, () => {
      // Order is the whole meaning: a SessionEnd that precedes the start is
      // two events in the wrong order, which a hook reading them as a pair
      // cannot recover from.
      const src = read(...parts);
      expect(src.indexOf('fireSessionStart(')).toBeLessThan(src.indexOf('fireSessionEnd('));
    });
  }

  it('a refused prompt starts no session on the single-shot path', () => {
    // The pairing invariant. `vellum task` returns early when a
    // `UserPromptSubmit` hook blocks, and that return is above the `finally`
    // that ends the session — so a SessionStart fired before the gate had no
    // SessionEnd at all. The window has the same order for the same reason:
    // `ipc/chat.ts` checks the block, then calls `ensureAgent()`.
    const src = read('src', 'cli', 'sub-commands', 'task.ts');
    expect(
      src.indexOf('gateUserPrompt('),
      'task.ts starts the session before the prompt has cleared the hooks'
    ).toBeLessThan(src.indexOf('fireSessionStart('));
  });
});
