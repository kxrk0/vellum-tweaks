import { loadMain } from './main-modules';

/**
 * What the instruction cascade costs, for `vellum doctor` and the REPL card.
 *
 * `CLAUDE.md` / `AGENTS.md` load from four places — the user's global file,
 * every ancestor directory, the project root and a local override — and every
 * fragment rides in the CACHEABLE half of the system prompt on EVERY request.
 * Measured in this repository (2026-09-22): the project file alone is 167,868
 * characters, about **42,000 tokens**, against a shipped prompt floor of some
 * 7,600 for the family contract and the seventeen tool definitions together.
 *
 * Nothing caps it, and nothing should: silently truncating a project's own
 * instructions is the worst kind of quiet failure, and this file's own header
 * records that cutting it was a deliberate editorial act with a log kept for
 * the remainder. What was missing is the MEASUREMENT — this repo's guide
 * reached 321 KB before anyone noticed.
 *
 * The desktop has had `lib/claudemd-summary.ts` for exactly this. A terminal
 * had nothing, and `vellum chat`'s welcome card guessed: a `statSync` on two
 * names in the workspace root, which sees neither the global file, nor an
 * ancestor, nor a local override, nor anything an `@include` pulled in.
 */

export interface CliInstructionFile {
  path: string;
  /** `global` | `ancestor` | `project` | `local`. */
  source: string;
  tokens: number;
}

export interface CliInstructionsSummary {
  files: CliInstructionFile[];
  totalTokens: number;
  /** Why nothing was measured, or null when it was. */
  failure: string | null;
}

type ClaudeMdLoaderLike = {
  load(root: string | null): Promise<{
    fragments: Array<{ path: string; source: string; tokens: number }>;
    totalTokens: number;
  }>;
  dispose(): void;
};

/**
 * Read the cascade for `workspace`.
 *
 * `load` is the plain read; `watch` is the one that opens a chokidar handle,
 * and a report that prints and exits wants neither that nor the hooks the
 * session's own loader fires.
 */
export async function probeInstructions(
  workspace: string,
  build: () => Promise<ClaudeMdLoaderLike | null> = defaultLoader
): Promise<CliInstructionsSummary> {
  const empty = { files: [], totalTokens: 0 };
  let loader: ClaudeMdLoaderLike | null = null;
  try {
    loader = await build();
    if (!loader) {
      return { ...empty, failure: 'agent/claudemd-loader.ts could not be loaded' };
    }
    const loaded = await loader.load(workspace);
    return {
      files: loaded.fragments.map((f) => ({
        path: f.path,
        source: f.source,
        tokens: f.tokens,
      })),
      totalTokens: loaded.totalTokens,
      failure: null,
    };
  } catch (err) {
    return { ...empty, failure: err instanceof Error ? err.message : String(err) };
  } finally {
    try {
      loader?.dispose();
    } catch {
      /* nothing was watching */
    }
  }
}

async function defaultLoader(): Promise<ClaudeMdLoaderLike | null> {
  const mod = await loadMain('agent/claudemd-loader.ts');
  const stubWindow = {
    isDestroyed: () => true,
    webContents: { send: () => {} },
  } as unknown;
  return new mod.ClaudeMdLoader(stubWindow) as ClaudeMdLoaderLike;
}
