import type { WorkspaceSettings } from '@shared/types';

/**
 * Start the index for a workspace that has not asked to be left alone.
 *
 * `.vellum/settings.json` has carried `disableIndexing` since the type was
 * written and nothing ever read it, so the key was in the loader's own
 * `KNOWN_KEYS` — accepted without the "unknown key" warning — while the walk
 * ran anyway. The cost it was meant to stop is stated one file over, in
 * `runFullReindex`'s own comment: with a paid embedder a full pass is "the
 * whole repository through the API each launch — ~2M tokens here".
 *
 * Only the AUTOMATIC starts go through this: boot with a folder already open,
 * and a workspace change. A reindex the user ASKED for does not — they
 * clicked the button or changed the embedder, and refusing that would leave
 * the setting with no way back except editing the file again. The same call
 * `read_file`'s budget makes about an explicit range.
 *
 * Injected rather than imported so the decision can be asked directly: the
 * two call sites live inside `main/index.ts`'s boot sequence, which a test
 * cannot reach without Electron.
 */
export interface AutoIndexDeps {
  loadSettings(root: string): Promise<WorkspaceSettings>;
  reindex(): void;
  /** Said once per skipped start, so a quiet index has a reason in the log. */
  log?(message: string): void;
}

export async function startAutoIndex(deps: AutoIndexDeps, root: string): Promise<void> {
  let settings: WorkspaceSettings;
  try {
    settings = await deps.loadSettings(root);
  } catch {
    // A settings file that cannot be read is not a request to stop indexing.
    // The loader already answers `{}` for a missing one; this is the throw
    // no caller should have to think about.
    settings = {};
  }
  if (settings.disableIndexing) {
    deps.log?.(`[index] disableIndexing is set for ${root} — skipping the automatic index`);
    return;
  }
  deps.reindex();
}
