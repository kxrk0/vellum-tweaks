/**
 * One serialised bind/rebind channel over a language server.
 *
 * `LspHost.start` is the only setter for its root, and `restart()` comes back
 * on the root it was ALREADY on — captured before `stop()` clears it. That is
 * right for a `package.json` change and wrong for every other caller, and
 * `main/index.ts` used it for both:
 *
 *   - Opening a folder from the welcome screen. `initialRoot` is null whenever
 *     the last workspace was a sandbox, an unregistered folder, or gone — so
 *     `lsp.start` never ran, `workspaceRoot` stayed null, and the `restart()`
 *     on `workspace.setRoot` restarted onto NOTHING. No tsserver was spawned
 *     for the whole session: `read_file` offered no outline on any cut file
 *     and `replace_in_file` ran no pre-flight, both silently, because each
 *     answers null when no server can be reached and null is "nobody looked".
 *   - Switching folders. The server stayed on the previous root. Measured,
 *     that one is milder than it reads — tsserver opens an inferred project
 *     for a file outside its root and answers about it — but the OLD
 *     project's compiler options are the ones governing, so a strict project
 *     opened after a loose one is checked loosely.
 *
 * Every other subsystem on that same `setRoot` list takes the new path.
 *
 * Serialised with a generation check, because two switches can overlap: a
 * `stop()` nulls the handle and kills, and a `start()` still in flight then
 * assigns a fresh child over the top — two servers, and the one left standing
 * is the old root's. The generation check is why a superseded bind does no
 * work at all rather than spawning a server the next one is about to kill.
 */

/** The lifecycle half of a language server — what a rebind drives. */
export interface Rebindable {
  start(workspaceRoot: string): Promise<void>;
  stop(): Promise<void>;
}

/** Which half of a rebind failed, for a caller that wants to say so. */
export type RebindStage = 'start' | 'stop';

/**
 * A function that points `host` at a root, or at nothing.
 *
 * It never rejects: a workspace with no reachable TypeScript throws out of
 * `start`, and a folder switch must not fail because of it — the readers
 * answer null, which is the honest "nobody looked". The promise it returns is
 * for a caller that needs the server up; the live ones `void` it, because a
 * server boot must not sit in front of the first prompt.
 *
 * `onError` is how it stays non-rejecting WITHOUT being silent. The call
 * sites this replaced each ended in `.catch((err) => warnLspOnce(…))`, and
 * swallowing inside here would have deleted the only record that a language
 * server failed to come up — which is exactly the failure this subsystem
 * keeps producing: both readers answer null, and null means "nobody looked".
 */
export function createRebinder(
  host: Rebindable,
  onError?: (stage: RebindStage, err: unknown) => void
): (root: string | null) => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  let generation = 0;
  const report = (stage: RebindStage, err: unknown): void => {
    try {
      onError?.(stage, err);
    } catch {
      /* a reporter that throws must not take the switch with it */
    }
  };
  return (root: string | null): Promise<void> => {
    const mine = ++generation;
    queue = queue.then(async () => {
      if (mine !== generation) return;
      try {
        await host.stop();
      } catch (err) {
        report('stop', err);
      }
      if (!root || mine !== generation) return;
      try {
        await host.start(root);
      } catch (err) {
        report('start', err);
      }
    });
    return queue;
  };
}
