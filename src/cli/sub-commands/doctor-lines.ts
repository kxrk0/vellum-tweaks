/**
 * What `vellum doctor` prints for the two headless subsystems, and the one
 * distinction it could not draw.
 *
 * Both loaders swallowed every failure into a zeroed summary — `serverCount:
 * 0`, `total: 0` — so `mcp 0/0 connected · 0 tools` meant EITHER "no servers
 * configured" OR "the loader threw and I never looked". On the one command
 * whose entire job is to say what is wrong with a setup, that is the collapse
 * this codebase keeps undoing: `useGit.polled` separating "not polled yet"
 * from "polled, and no repository"; `cacheReadTokens` undefined rather than 0
 * because "no hit" and "no answer" are different facts; the marketplace stub
 * turning a failed fetch into a successful-looking answer.
 *
 * It was not hypothetical. Until 2026-09-22 the published package's CLI threw
 * on its first `await import` into main, so `loadMcpHeadless` ALWAYS failed in
 * an installed copy — and `vellum doctor` reported `mcp 0/0` there, which reads
 * as a clean machine with nothing configured.
 *
 * Lifted for the reason `run-fold.mjs` and `code-search.ts` were: inline in
 * `runDoctor` these would have one caller and no way to be asked a question.
 */

import type { CliMcpSummary } from '../bridge/mcp-loader';
import type { CliPluginSummary } from '../bridge/plugin-loader';

/** One line, already padded to doctor's label column. */
function row(label: string, body: string): string {
  return `${label.padEnd(8)}${body}`;
}

/**
 * The first line of a failure, bounded.
 *
 * A module-resolution error carries a two-line message and a stack; doctor is
 * a snapshot a user pastes into a report, so it gets the sentence and not the
 * trace. Full detail stays in the error the command would have thrown.
 */
export function shortReason(failure: string): string {
  const first = failure.split('\n')[0]?.trim() ?? '';
  return first.length > 90 ? `${first.slice(0, 89)}…` : first || 'unknown error';
}

export function mcpLine(s: CliMcpSummary): string {
  if (s.failure) return row('mcp', `unavailable — ${shortReason(s.failure)}`);
  if (s.serverCount === 0) return row('mcp', 'no servers configured');
  return row('mcp', `${s.connectedCount}/${s.serverCount} connected · ${s.toolCount} tools`);
}

export function pluginLine(s: CliPluginSummary): string {
  if (s.failure) return row('plugin', `unavailable — ${shortReason(s.failure)}`);
  if (s.total === 0) return row('plugin', 'none installed');
  return row('plugin', `${s.enabled}/${s.total} enabled`);
}
