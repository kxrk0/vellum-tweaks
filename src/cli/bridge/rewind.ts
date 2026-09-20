import type { RestoreOutcome } from '@shared/types';

/**
 * Resolving an `/rewind <id-prefix>` against the snapshot store.
 *
 * Lifted out of `agent-bridge.ts` for the reason `run-fold.mjs`,
 * `code-search.ts` and `gitConnectionForPrompt` were: inline inside
 * `createAgentBridge` it had exactly one caller and no test, and the caller
 * is a factory that builds a provider, a database and a session before it can
 * be reached. Mutation is what said so — collapsing a refused restore back
 * into `null` left the whole CLI suite green, because the only test that goes
 * near `/rewind` stubs the bridge.
 */

/** What the store must offer here — the CLI reaches main by file URL. */
export interface RewindStore {
  list(chatId: string): Array<{ id: string }>;
  restore(snapshotId: string): Promise<RestoreOutcome>;
}

/**
 * `null` is the one thing the old message was right about: nothing carries
 * that prefix. Everything else is a REFUSAL with its own words, because the
 * likeliest one is a snapshot captured in another folder — `restore` throws
 * with both roots named — and reporting that as a bad prefix sends the user
 * to check a prefix that was correct.
 */
export type RewindResult = RestoreOutcome | { refused: string } | null;

export async function rewindTo(
  store: RewindStore | null,
  chatId: string | null,
  idPrefix: string
): Promise<RewindResult> {
  if (!store) return { refused: 'snapshots need persistence — run `vellum rebuild`' };
  if (!chatId) return { refused: 'no chat is open' };

  let match: { id: string } | undefined;
  try {
    match = store.list(chatId).find((e) => e.id.startsWith(idPrefix));
  } catch (err) {
    return { refused: reasonOf(err) };
  }
  if (!match) return null;

  try {
    return await store.restore(match.id);
  } catch (err) {
    return { refused: reasonOf(err) };
  }
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
