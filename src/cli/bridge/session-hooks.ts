/**
 * `SessionStart` / `SessionEnd`, on the host that loads the user's hooks and
 * never signalled either.
 *
 * Found by sweeping all 21 `HookEvent`s for a fire site: nineteen named one,
 * and the three that named only `ipc/chat.ts` were `UserPromptSubmit` — which
 * carries a verdict and got its own gate — and these two, which carry none.
 * So a user's per-session automation ran in the window and not in a terminal,
 * while `~/.vellum/cli/hooks.json` was loaded and every other event in it
 * honoured.
 *
 * The one deliberate difference from the desktop is the AWAIT. `ipc/chat.ts`
 * fires both with `void` and goes on living; here the next lines after the end
 * signal are `await bridge.shutdown()` and `process.exit(0)`, and a detached
 * hook is a hook the exit kills — the same lesson the shell teardown a few
 * lines above it records. A `SessionStart` left running is the matching
 * failure from the other side: a workspace the first turn reads before the
 * hook has finished preparing it. Both are bounded by `HookManager`'s own
 * per-handler timeout, so awaiting cannot hang a session.
 */

/** Narrowed to what these two calls read: nothing. Neither event carries a
 *  verdict — `ipc/chat.ts` discards both results too — so there is no outcome
 *  to honour and no reason to report. */
export interface SessionHooks {
  fire(event: string, payload: Record<string, unknown>): Promise<unknown>;
}

async function fireQuietly(
  hooks: SessionHooks | null | undefined,
  event: 'SessionStart' | 'SessionEnd'
): Promise<void> {
  if (!hooks) return;
  try {
    // `{}` byte for byte with the desktop: a matcher exact-matches a payload's
    // values, so anything extra here would be a key a hook could accidentally
    // match on in one host and not the other.
    await hooks.fire(event, {});
  } catch {
    // A broken hooks file must not stop a session starting or a process
    // ending. There is no verdict to lose.
  }
}

export function fireSessionStart(hooks: SessionHooks | null | undefined): Promise<void> {
  return fireQuietly(hooks, 'SessionStart');
}

export function fireSessionEnd(hooks: SessionHooks | null | undefined): Promise<void> {
  return fireQuietly(hooks, 'SessionEnd');
}
