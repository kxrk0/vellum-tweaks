import { createCliLsp, bindLsp, stopLsp, type LspHostLike } from './cli-lsp';

/**
 * Can a language server start here, and which TypeScript answered.
 *
 * Doctor reports MCP, plugins, skills and keys. It said nothing about the
 * subsystem that produced three silent failures in one day (2026-09-22):
 * neither CLI path built a host at all; the copy of TypeScript the app ships
 * was unreachable under ESM, so a project without its own got nothing; and on
 * the desktop a folder opened from the welcome screen started no server for
 * the whole session. All three reach the user identically — `read_file`
 * appends no outline and `replace_in_file` runs no pre-flight — because both
 * readers answer null when no server can be reached, and null means "nobody
 * looked".
 *
 * WHICH copy answered is the fact that was wrong, so it is the fact reported.
 */

export interface CliLspSummary {
  /** Whether a TypeScript server came up for this folder. */
  running: boolean;
  /** The tsserver that answered, or null when none did. */
  tsserverPath: string | null;
  /** The folder it was asked about — what decides "the project's own". */
  workspace: string;
  /** Why nothing was measured, or null when it was. */
  failure: string | null;
}

/**
 * Start a server, ask what it resolved, and hand it back.
 *
 * `rebind` cannot reject — a folder with no TypeScript must not fail a
 * switch — so the reason arrives through `onRebindError` instead. That is the
 * whole point of probing rather than reading a flag: the honest answer to
 * "why is there no outline" is the string `start` threw.
 *
 * It always stops what it started. `vellum doctor` is a command that exits,
 * and a spawned tsserver with piped streams would hold it open.
 */
export async function probeLsp(
  workspace: string,
  create: () => Promise<LspHostLike | null> = createCliLsp
): Promise<CliLspSummary> {
  const empty = { running: false, tsserverPath: null, workspace };
  let host: LspHostLike | null = null;
  try {
    host = await create();
    if (!host) return { ...empty, failure: 'lsp/lsp-host.ts could not be loaded' };

    let reason: string | null = null;
    host.onRebindError((_stage, err) => {
      reason = err instanceof Error ? err.message : String(err);
    });
    await bindLsp(host, workspace);

    return {
      running: host.isRunning(),
      tsserverPath: host.tsserverPath(),
      workspace,
      failure: host.isRunning() ? null : reason,
    };
  } catch (err) {
    return { ...empty, failure: err instanceof Error ? err.message : String(err) };
  } finally {
    await stopLsp(host);
  }
}
