/**
 * Strip Electron's IPC wrapper off an error before it reaches the user.
 *
 * When a main-process handler throws, `ipcRenderer.invoke` rejects with the
 * message reformatted as:
 *
 *   Error invoking remote method 'git:checkout': Error: Working tree has …
 *
 * Every call site that shows `err.message` in a toast therefore showed the
 * channel name and a doubled "Error:" alongside the sentence someone wrote for
 * the user — which reads like a crash even when the handler refused on purpose.
 *
 * Only the prefix is removed. An "Error:" appearing inside the message itself
 * is left alone.
 */

const IPC_PREFIX = /^Error invoking remote method '[^']*':\s*/;
const LEADING_ERROR = /^(?:(?:Uncaught )?Error:\s*)+/;

export function unwrapIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const withoutChannel = raw.replace(IPC_PREFIX, '');
  const message = withoutChannel.replace(LEADING_ERROR, '').trim();
  // A handler that threw an Error with no message leaves nothing to show, and
  // an empty toast is worse than a vague one.
  return message || raw.trim() || 'Unknown error';
}
