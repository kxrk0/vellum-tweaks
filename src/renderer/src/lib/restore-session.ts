/**
 * Which conversation to reopen on launch, if any.
 *
 * Main has maintained `lastActiveChatId` on every lifecycle edge since the
 * setting existed — written on create, on switch, cleared on reset — and
 * `chatSessions.getLastActive` validates that the id still resolves to a
 * stored chat before handing it over. Nothing in the renderer ever asked. So
 * a user three turns into a debugging chat quit, reopened the app, and got the
 * welcome screen: the row was in the sidebar, and they had to remember which
 * one was theirs.
 *
 * The decision is separated from the wiring because the wiring is a race —
 * the session list arrives asynchronously, the user can click a row first,
 * and a deep link can pick a chat before either — and a race is exactly what
 * a pure function makes checkable.
 */
export interface RestoreInput {
  /** The session list is still loading; no decision is possible yet. */
  loading: boolean;
  /** Something already chose a chat — a click, a deep link, a new chat. */
  activeChatId: string | null;
  /** Sessions the sidebar knows about, across every project. */
  sessions: ReadonlyArray<{ id: string }>;
  /** What main remembers, already validated to exist. */
  lastActive: string | null;
  /** Whether this window has already restored once. */
  done: boolean;
}

export function pickSessionToRestore(input: RestoreInput): string | null {
  if (input.done || input.loading) return null;
  // The user is somewhere. Moving them is worse than not restoring.
  if (input.activeChatId) return null;
  if (!input.lastActive) return null;
  // A chat that is not in the list belongs to a workspace this window is not
  // showing, or was deleted between the write and the read. Either way,
  // opening it would be a surprise rather than a return.
  if (!input.sessions.some((s) => s.id === input.lastActive)) return null;
  return input.lastActive;
}
