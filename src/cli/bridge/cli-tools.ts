/**
 * Which of the registry's tools a terminal may actually offer — written once,
 * because two hosts were filtering and only one of them was maintained.
 *
 * `agent-bridge.ts` held this set and `task.ts` filtered a single name by
 * hand, under a comment reading "Same exclusion as the REPL". It was not: the
 * REPL dropped eleven names and `vellum task` dropped one, so the path
 * `npm run eval` drives offered `take_screenshot` and `browser` on every
 * request. Measured against the real registry (2026-09-22): agent mode is 17
 * tools and 14,289 characters, ~3,572 tokens; those two are 2,161 characters,
 * ~540 tokens, 15.1% of the surface — 3.3x the 653 characters (~163 tokens)
 * that got `search_code` excluded in the comment's own argument.
 *
 * The cost is the smaller half. Probed under the CLI's own electron stub,
 * `browser` answers a refusal ending "Use take_screenshot for a one-shot
 * capture" — so the cheap failure routes the model straight into the
 * expensive one — and `take_screenshot` then fails with
 * `win.webContents.once is not a function`, carrying no `errorKind`, which
 * reads as `fault` downstream and counts a structurally impossible tool
 * against the reliability line the system prompt shows.
 *
 * A tool that cannot work is not offered. That rule was already written here
 * for `search_code`; what was missing was one place to write it.
 */

/** The shape every caller has: the registry's tools, or a test's stand-in. */
interface NamedTool {
  definition: { name: string };
}

export const NON_CLI_TOOL_NAMES: ReadonlySet<string> = new Set([
  // A hidden Electron BrowserWindow. The CLI's electron stub has no
  // `webContents.once`, so this does not degrade — it throws.
  'take_screenshot',
  'open_in_browser',
  'show_file_to_user',
  // Semantic search needs a vector store, and nothing builds one here:
  // ToolContext.semanticSearch is wired from AgentDeps.vectorStore, which the
  // CLI has never had. So `search_code` was offered on every run, cost ~163
  // tokens of definition to describe, and could only ever answer
  // "unavailable" — while both prompt families name it as the way out of a
  // failed `search_files`, so the model took that exit and lost a turn to it.
  // Measured 2026-09-17: three such failures across 27 runs, 8% of all tool
  // calls.
  'search_code',
  // The rail's Browser tab lives in the desktop renderer; there is no
  // webview in a terminal. The retired per-action names stay so an archived
  // CLI transcript still filters the same way it did when it was written.
  'browser',
  'browser_navigate',
  'browser_screenshot',
  'browser_click',
  'browser_type',
  'browser_get_html',
  'browser_close',
]);

export interface CliToolOptions {
  /**
   * Whether this host builds a `SessionControl`.
   *
   * Not in the set above, because it is not a property of terminals: the REPL
   * opens the CLI database, binds it and hands the Agent a real control, so
   * three of the tool's four actions work there. `vellum task` opens no
   * database at all, so the tool can only answer
   * `sessions: not available in this host` — 1,476 characters, ~369 tokens a
   * request, more than the `search_code` exclusion this file was built around.
   */
  sessions: boolean;
}

/** The registry's list, minus what this host cannot answer with. */
export function cliTools<T extends NamedTool>(all: readonly T[], opts: CliToolOptions): T[] {
  return all.filter((t) => {
    const name = t.definition.name;
    if (NON_CLI_TOOL_NAMES.has(name)) return false;
    if (name === 'sessions' && !opts.sessions) return false;
    return true;
  });
}
