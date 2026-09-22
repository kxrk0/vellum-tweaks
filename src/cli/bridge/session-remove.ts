/**
 * The write half of `SessionControl`, for the host that had the read half.
 *
 * `buildSessionReader` answers `Omit<SessionControl, 'send' | 'remove'>` — it
 * says in its own TYPE that those two belong to the host — and when the tool
 * was lifted to the CLI only `send` was written. `send` was a deliberate
 * refusal (it needs live agents and a steering queue, and a terminal running
 * one session has neither); `remove` was simply missed, and nothing noticed
 * because `agentDeps` is declared `Record<string, unknown>` against a
 * constructor cast to `new (deps: unknown)`, so the compiler checked none of
 * it. The literal is bound to `SessionControl` at the call site now, which is
 * what stops the next member going the same way.
 *
 * Refusing it by name — the other half of `send`'s treatment — would have been
 * wrong here, and the tool's own doc says why: asked to clear the chats
 * belonging to no project, a model opened `vellum.db` and ran DELETE itself,
 * which frees rows and leaves the content-addressed snapshot blobs behind.
 * That is MORE likely in a terminal, not less, because the model there has a
 * shell and `sqlite3` and nothing else to reach for. A refusal reopens the
 * exact hole this method exists to close.
 *
 * The CLI owns two of the desktop's three steps. There is no parked-agent map
 * and no sidebar to broadcast to, so what remains is the order, and the order
 * is load-bearing: the `chats`→`snapshots` cascade frees ROWS, so the blobs
 * have to go first or they are orphaned on disk forever.
 */

/** Just the one method, so a caller is not required to hold a whole
 *  `ChatPersistence` — and `null` for a host whose database would not open,
 *  which the CLI degrades to by design on a better-sqlite3 ABI mismatch. */
export interface RemovablePersistence {
  deleteChat(id: string): void;
}

/** Just the one method; `null` on a host that captured no snapshots. */
export interface PurgeableSnapshots {
  purgeChat(chatId: string): void;
}

export interface SessionRemoveDeps {
  persistence: RemovablePersistence | null;
  snapshots: PurgeableSnapshots | null;
  /** The chat the calling agent belongs to. */
  current: () => string | null;
}

export function cliSessionRemove(
  deps: SessionRemoveDeps
): (chatIds: string[]) => Promise<{ deleted: string[]; refused: Array<{ id: string; reason: string }> }> {
  return async (chatIds) => {
    const deleted: string[] = [];
    const refused: Array<{ id: string; reason: string }> = [];
    const current = deps.current();

    for (const id of chatIds) {
      if (!deps.persistence) {
        // Reporting a delete the store never performed is the one answer worse
        // than refusing: the model tells the user the chat is gone and it is not.
        refused.push({ id, reason: 'this session has no database open' });
        continue;
      }
      // Refused rather than handled, the same call the desktop makes: deleting
      // the conversation it is answering in is a surprise nobody asked for.
      if (id === current) {
        refused.push({ id, reason: 'this is the session you are in' });
        continue;
      }
      deps.snapshots?.purgeChat(id);
      deps.persistence.deleteChat(id);
      deleted.push(id);
    }

    return { deleted, refused };
  };
}
