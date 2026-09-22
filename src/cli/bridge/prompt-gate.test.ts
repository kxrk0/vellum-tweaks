import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { gateUserPrompt, BLOCKED_BY_HOOK } from './prompt-gate';

/**
 * The user's own hooks, on the host that loads them and never asked.
 *
 * Both CLI paths BUILD a real `HookManager`, load `~/.vellum/cli/hooks.json`
 * and honour every other event from it — `PreToolUse`, `Stop`,
 * `PermissionDenied`, `CwdChanged`, `InstructionsLoaded`. `UserPromptSubmit`
 * was fired by `ipc/chat.ts` at both desktop send paths and by nothing in
 * `src/cli`, so a hook written to refuse a prompt was enforced in the window
 * and silently ignored in the terminal — including through `vellum serve`,
 * which runs the same bridge and is the network-reachable one.
 *
 * A gate that can only ever say yes is the feature removed, not guarded.
 */

type Fired = { event: string; payload: Record<string, unknown> };

function hooksThat(
  answer: { outcome?: string; reason?: string } | null,
  log: Fired[] = []
): Parameters<typeof gateUserPrompt>[0] {
  return {
    async fire(event, payload) {
      log.push({ event, payload });
      return answer;
    },
  };
}

describe('gateUserPrompt', () => {
  it('lets a prompt through when no hook answers', async () => {
    expect(await gateUserPrompt(hooksThat(null), 'ship it')).toEqual({
      blocked: false,
      reason: null,
    });
  });

  it('blocks with the hook’s own reason', async () => {
    expect(await gateUserPrompt(hooksThat({ outcome: 'block', reason: 'no prod' }), 'x')).toEqual({
      blocked: true,
      reason: 'no prod',
    });
  });

  it('blocks with the same sentence the window uses when the hook gives none', async () => {
    // `ipc/chat.ts` says `Message blocked by hook`. Two hosts, one message —
    // a user who wrote the hook should not have to learn a second wording.
    expect(await gateUserPrompt(hooksThat({ outcome: 'block' }), 'x')).toEqual({
      blocked: true,
      reason: BLOCKED_BY_HOOK,
    });
  });

  it('does NOT block on a hook that errored', async () => {
    // `HookManager.fire` returns the result for `block` OR `error`, and every
    // caller in this app tests `outcome === 'block'` alone — `ipc/chat.ts` at
    // both send paths and `agent.ts` at PreToolUse. Fail-open is the app's
    // reading and this host must not invent a stricter one.
    expect(await gateUserPrompt(hooksThat({ outcome: 'error', reason: 'boom' }), 'x')).toEqual({
      blocked: false,
      reason: null,
    });
  });

  it('fires UserPromptSubmit with the text under `text`', async () => {
    // The payload shape is the matcher's surface: `HookManager.matches` probes
    // `name`/`command` and otherwise exact-matches the payload's VALUES, so a
    // prompt sent under any other key would never match a hook written
    // against the desktop.
    const log: Fired[] = [];
    await gateUserPrompt(hooksThat(null, log), 'deploy to prod');
    expect(log).toEqual([{ event: 'UserPromptSubmit', payload: { text: 'deploy to prod' } }]);
  });

  it('lets the prompt through when this host has no hooks at all', async () => {
    // Both CLI paths fall back to null only when the manager cannot be loaded.
    // There is no verdict to honour then, and refusing every prompt because
    // the hook system is missing would be the opposite failure.
    expect(await gateUserPrompt(null, 'x')).toEqual({ blocked: false, reason: null });
    expect(await gateUserPrompt(undefined, 'x')).toEqual({ blocked: false, reason: null });
  });

  it('lets the prompt through when firing itself throws', async () => {
    // A broken hook file must not take the session's ability to send a message
    // with it — the same fail-open the `error` outcome gets, for the same
    // reason: the verdict is unknown, not "no".
    const broken = {
      async fire(): Promise<never> {
        throw new Error('hooks.json is not JSON');
      },
    };
    expect(await gateUserPrompt(broken, 'x')).toEqual({ blocked: false, reason: null });
  });
});

/**
 * Both send paths, or the gate is half a gate.
 *
 * Every case above passes on a build where neither path calls this — which is
 * the state both shipped in. There are exactly two places a user's prompt
 * enters an agent here: the REPL's `submit` (which `vellum serve` also runs,
 * through the same bridge) and `vellum task`'s single shot. The desktop fires
 * at its two, for the same reason.
 *
 * It asks for the call BEFORE the send, not merely present: a gate consulted
 * after `sendMessage` is a turn that already started.
 *
 * Proved live before this was written, with a `UserPromptSubmit` hook in
 * `~/.vellum/cli/hooks.json` exiting 2: `vellum task "deploy to prod"` printed
 * the hook's reason, exited 1, and ran no turn. Before, it ran the turn.
 */
const read = (...parts: string[]): string =>
  stripComments(readFileSync(join(process.cwd(), ...parts), 'utf-8'));

describe('the prompt reaches the hooks on both CLI paths', () => {
  const beforeSend = (src: string, sendCall: string): boolean => {
    const gate = src.indexOf('gateUserPrompt(');
    const send = src.indexOf(sendCall);
    return gate !== -1 && send !== -1 && gate < send;
  };

  it('the REPL bridge gates before it hands the text to the agent', () => {
    const src = read('src', 'cli', 'bridge', 'agent-bridge.ts');
    expect(src, 'agent-bridge.ts never calls gateUserPrompt').toContain('gateUserPrompt(');
    expect(
      beforeSend(src, 'agent.sendMessage('),
      'the bridge sends the message before asking the hooks'
    ).toBe(true);
  });

  it('vellum task gates before it starts the turn', () => {
    const src = read('src', 'cli', 'sub-commands', 'task.ts');
    expect(src, 'task.ts never calls gateUserPrompt').toContain('gateUserPrompt(');
    expect(
      beforeSend(src, 'agent.sendMessage('),
      'task.ts starts the turn before asking the hooks'
    ).toBe(true);
  });

  it('both act on the verdict rather than only computing it', () => {
    // A call whose result is dropped is the shape this repo keeps finding:
    // the surface is there, the effect is not.
    for (const parts of [
      ['src', 'cli', 'bridge', 'agent-bridge.ts'],
      ['src', 'cli', 'sub-commands', 'task.ts'],
    ]) {
      const src = read(...parts);
      expect(src, `${parts.at(-1)} ignores the verdict`).toMatch(/\.blocked\b/);
    }
  });
});
