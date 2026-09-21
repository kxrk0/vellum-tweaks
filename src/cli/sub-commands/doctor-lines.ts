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
import type { CliSkillSummary } from '../bridge/skill-loader';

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

/**
 * Skills, and the one thing a user actually asks about them.
 *
 * Doctor said nothing at all about the subsystem whose failures have all been
 * SILENT: a loader built and never bound answers `[]` for the project's own
 * skills, and the workspace-trust gate leaves a repository's skills inert with
 * the notice reaching only a model, mid-turn, inside a resolved body.
 *
 * So the untrusted case is not a footnote on a count — it IS the line. It
 * names the way out, because a refusal with no way forward costs the reader
 * the guess, and it only fires when the folder HAS skills: a repository with
 * none is not in this state and a warning there would be noise in every
 * directory.
 */
export function skillsLine(s: CliSkillSummary): string {
  if (s.failure) return row('skill', `unavailable — ${shortReason(s.failure)}`);

  const total = s.builtIn + s.user + s.workspace;
  if (total === 0) return row('skill', 'none found');

  const parts = [`${s.builtIn} built-in`];
  if (s.user > 0) parts.push(`${s.user} user`);
  if (s.workspace > 0) parts.push(`${s.workspace} project`);
  const counts = parts.join(', ');

  if (s.workspace > 0 && !s.workspaceTrusted) {
    return row(
      'skill',
      `${counts} — this folder is not trusted, so the project's shell blocks, ` +
        'tools and checks will not run (vellum trust add)'
    );
  }
  return row('skill', counts);
}
