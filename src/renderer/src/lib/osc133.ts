/**
 * OSC 133 command boundaries, as the shells this app ships actually send them.
 *
 * `main/terminal/manager.ts` injects the marks: bash's PROMPT_COMMAND emits
 * `D;<exit>` from `$?`, PowerShell's wrapped prompt emits `D;<0|1>`. The
 * renderer registered a handler for 133 and read element 0 of the payload,
 * which is the letter — so the exit code arrived on every prompt and was
 * thrown away, and nothing on screen could tell a command that worked from
 * one that did not.
 *
 * Kept here, out of the xterm effect, because it is a parse and a parse is
 * testable: a shell that marks boundaries natively may send a bare `D`, and
 * "we do not know" has to be a different answer from "it succeeded".
 */

/**
 * The exit code carried by a `D` payload, or null when the payload is another
 * mark or carries no readable code.
 */
export function oscCommandExit(data: string): number | null {
  const [kind, raw] = data.split(';');
  if (kind !== 'D') return null;
  if (raw === undefined) return null;
  // One test, not two: an empty payload fails this as surely as a word does.
  // A shell that sends something which is not a number is telling us nothing,
  // and `parseInt('abc')` is NaN, not 0 — coercing there would report every
  // such command as a success.
  const code = raw.trim();
  if (!/^-?\d+$/.test(code)) return null;
  return Number.parseInt(code, 10);
}
