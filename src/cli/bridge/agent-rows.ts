/**
 * The rows `/agents-list` prints.
 *
 * Lifted for the reason `run-fold.mjs` and `code-search.ts` were: inline in
 * the command it had one caller reachable only by building a bridge, and
 * three separate things in it were wrong.
 *
 * `loadAgentDefs` always returns the two built-ins before anything a user
 * wrote, so a command described as "List custom agent definitions" listed
 * `general-purpose` and `explore` on a machine with no custom agents at all,
 * and its `(no custom agents — drop a frontmatter .md file into
 * .vellum/agents/)` branch could only be reached from the catch. The hint was
 * worth keeping and the condition was not: it belongs to whether any CUSTOM
 * agent exists, not to whether the list is empty.
 *
 * `tools: 0` said the opposite of the truth. `narrowToolsForAgent` opens with
 * `if (allowlist.length === 0) return [...tools]`, so an empty `tools:` is
 * every tool the mode permits — which is exactly what `general-purpose`
 * declares.
 */

export interface AgentRow {
  name: string;
  description?: string;
  mode: string;
  tools: string[];
  source?: 'builtin' | 'user' | 'project';
}

/** Where an entry came from, or '' for a built-in. */
function origin(source: AgentRow['source']): string {
  if (source === 'project') return ' (this project)';
  if (source === 'user') return ' (yours)';
  return '';
}

/**
 * One line per agent: what to call it, what it is for, and what it may touch.
 *
 * The description is what a reader needs to choose one and it was not printed
 * at all — the bridge's own hand-written return type omitted the field, so
 * the command could not have shown it.
 */
export function formatAgentRows(defs: readonly AgentRow[]): string[] {
  return defs.map((d) => {
    const tools = d.tools.length === 0 ? 'all tools' : `${d.tools.length} tools`;
    const what = d.description?.trim() ? ` — ${d.description.trim()}` : '';
    return `  ${d.name.padEnd(18)} ${d.mode.padEnd(8)} ${tools.padEnd(9)}${origin(d.source)}${what}`;
  });
}

/**
 * The discoverability line, when the folder is still empty.
 *
 * Returns null once the user has written one, since by then they know where
 * the directory is.
 */
export function customAgentHint(defs: readonly AgentRow[]): string | null {
  const custom = defs.filter((d) => d.source === 'user' || d.source === 'project');
  if (custom.length > 0) return null;
  return '  (no custom agents yet — drop a frontmatter .md file into .vellum/agents/)';
}
