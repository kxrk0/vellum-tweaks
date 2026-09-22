/**
 * The user's prompt, past the user's own hooks.
 *
 * `UserPromptSubmit` is fired by `ipc/chat.ts` on both desktop send paths and
 * by nothing in `src/cli` — while both CLI paths build a real `HookManager`,
 * load `~/.vellum/cli/hooks.json` and honour every other event from it. So a
 * hook written to refuse a prompt was enforced in the window and silently
 * ignored in the terminal, including through `vellum serve`, which runs this
 * same bridge and is the network-reachable surface.
 *
 * Lifted rather than inlined twice: the REPL and `vellum task` are separate
 * send paths, and the reading of a hook's verdict is exactly the thing that
 * must not differ between them.
 */

/** What `ipc/chat.ts` says when a hook blocks without giving a reason. Shared
 *  so a user who wrote the hook does not meet a second wording here. */
export const BLOCKED_BY_HOOK = 'Message blocked by hook';

export interface UserPromptHooks {
  fire(
    event: 'UserPromptSubmit',
    payload: { text: string }
  ): Promise<{ outcome?: string; reason?: string } | null | undefined>;
}

export interface PromptVerdict {
  blocked: boolean;
  /** Why, when blocked. Null when the prompt may go. */
  reason: string | null;
}

const PASS: PromptVerdict = { blocked: false, reason: null };

export async function gateUserPrompt(
  hooks: UserPromptHooks | null | undefined,
  text: string
): Promise<PromptVerdict> {
  if (!hooks) return PASS;
  let result: { outcome?: string; reason?: string } | null | undefined;
  try {
    result = await hooks.fire('UserPromptSubmit', { text });
  } catch {
    // The verdict is unknown, not "no". A hooks file that cannot be read must
    // not take the session's ability to send a message with it.
    return PASS;
  }
  // `HookManager.fire` returns the result for `block` OR `error`, and every
  // caller in this app tests `block` alone — `ipc/chat.ts` at both send paths
  // and `agent.ts` at PreToolUse. One reading, three hosts.
  if (result?.outcome !== 'block') return PASS;
  return { blocked: true, reason: result.reason ?? BLOCKED_BY_HOOK };
}
