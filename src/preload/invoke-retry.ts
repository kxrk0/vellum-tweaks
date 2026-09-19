/**
 * A renderer call that arrives before its handler exists.
 *
 * `main/index.ts` calls `createWindow()` and then goes on registering for
 * another six hundred lines, with awaits in between: 47 of the 57
 * `register*Handlers` groups run AFTER the window opens. The renderer mounts
 * and starts asking while that is still happening.
 *
 * Usually main wins, because a renderer takes longer to boot than main's
 * remaining setup. A cold disk, a large workspace scan or a slow plugin load
 * reverses it, and then the call fails permanently:
 *
 *   Error invoking remote method 'projects:list':
 *   Error: No handler registered for 'projects:list'
 *
 * — recorded once in this machine's crash log as an unhandled rejection in the
 * renderer. The handler was registered 632 lines later.
 *
 * Waiting a moment is the right answer to a handler that is coming. It is the
 * wrong answer to one that is not, so the wait is bounded to the boot window:
 * a channel with no handler at all is a real defect, this repo keeps a
 * `KNOWN_DOORLESS` list for exactly that, and it must keep failing fast.
 */

/** How long after preload starts a missing handler is still "not yet". Main's
 *  bootstrap is tens of milliseconds to a few seconds; ten is generous and
 *  still far short of a user noticing a hang. */
export const BOOT_GRACE_MS = 10_000;

/** Between attempts. Short enough that a win is invisible, long enough that a
 *  losing call is not a spin. */
export const RETRY_STEP_MS = 50;

const NOT_REGISTERED = /No handler registered for/i;

export function isHandlerNotReady(err: unknown): boolean {
  if (err === undefined || err === null) return false;
  const text = err instanceof Error ? err.message : String(err);
  return NOT_REGISTERED.test(text);
}

/** Whether to try again, given how long the renderer has been alive. */
export function shouldRetryInvoke(err: unknown, msSinceStart: number): boolean {
  return isHandlerNotReady(err) && msSinceStart <= BOOT_GRACE_MS;
}

/**
 * Wrap an invoke so a call that lost the boot race waits for its handler.
 *
 * Takes the raw invoke rather than reaching for `ipcRenderer`, so the retry is
 * testable without Electron and the preload keeps one import.
 */
export function withBootRetry(
  raw: (channel: string, ...args: unknown[]) => Promise<unknown>,
  now: () => number = () => Date.now(),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): (channel: string, ...args: unknown[]) => Promise<unknown> {
  const started = now();
  return async (channel: string, ...args: unknown[]): Promise<unknown> => {
    for (;;) {
      try {
        return await raw(channel, ...args);
      } catch (err) {
        if (!shouldRetryInvoke(err, now() - started)) throw err;
        await sleep(RETRY_STEP_MS);
      }
    }
  };
}
