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
import type { CliLspSummary } from '../bridge/lsp-probe';
import type { CliArchSummary } from '../bridge/arch-probe';
import type { CliInstructionsSummary } from '../bridge/instructions-probe';
import type { CrashSummary } from '../../main/crash/crash-reporter';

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

/**
 * The language server, and which TypeScript answered.
 *
 * Three failures in one day reached the user identically: `read_file` appends
 * no outline on a cut file and `replace_in_file` runs no pre-flight, because
 * both readers answer null when no server can be reached and null means
 * "nobody looked". So the line states the CONSEQUENCE when nothing started —
 * a refusal with no consequence is a line the reader skips.
 *
 * The COPY is named because that is the fact that was wrong: the workspace's
 * own TypeScript and the one the app ships are both valid answers, and under
 * ESM the second could not be resolved at all while the failure looked
 * exactly like a project with none. It is claimed only when a path says so.
 */
export function lspLine(s: CliLspSummary): string {
  if (!s.running) {
    // `tsserver not found` is the ORDINARY answer for a folder with no
    // TypeScript, so it gets the plain sentence; anything else is this
    // command's own failure and keeps its reason, the same split `mcpLine`
    // and `pluginLine` make.
    const why = s.failure ? shortReason(s.failure) : '';
    if (why && !/tsserver not found/i.test(why)) return row('lsp', `unavailable — ${why}`);
    return row(
      'lsp',
      'no TypeScript here — no outline on a cut read and no edit pre-flight ' +
        '(install typescript in the project)'
    );
  }
  if (!s.tsserverPath) return row('lsp', 'tsserver ready');
  const own = isInside(s.tsserverPath, s.workspace);
  return row(
    'lsp',
    `tsserver ready · ${own ? "the project's own TypeScript" : 'the copy that ships with Vellum'}`
  );
}

/** Whether `file` sits under `dir`, on either separator. */
function isInside(file: string, dir: string): boolean {
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const d = norm(dir);
  return d.length > 0 && norm(file).startsWith(`${d}/`);
}

/**
 * The project's own architecture rules, and the two ways they are off.
 *
 * `.vellum/architecture.yaml` rides in the repository; both write tools read
 * it before they propose a diff, and the note built from a violation is the
 * only way the model hears that a write breaks the project's layering. A
 * project that declares none and a file that failed to parse both leave the
 * rule set empty — the loader's own comment calls the second "ALL SWITCHED
 * OFF by a typo, with the agent writing on regardless", and the desktop hears
 * it on a broadcast that a terminal has no listener for.
 */
export function archLine(s: CliArchSummary): string {
  if (!s.available) {
    // A reason when there is one — "unavailable" with no cause is the
    // collapse this whole file exists to undo.
    const why = s.failure ? shortReason(s.failure) : 'no rules engine for this folder';
    return row('arch', `unavailable — ${why}`);
  }
  if (s.failure) return row('arch', `not in effect — ${shortReason(s.failure)}`);
  if (s.ruleCount === 0) return row('arch', 'no rules declared');
  return row('arch', `${s.ruleCount} rule(s) from .vellum/architecture.yaml`);
}

/**
 * The instruction cascade, and what it costs on every request.
 *
 * `CLAUDE.md` / `AGENTS.md` load from four places and every fragment rides in
 * the CACHEABLE half of the system prompt on EVERY request. Measured in this
 * repository: the project file alone is about 42,000 tokens against a shipped
 * prompt floor of some 7,600 — the largest single thing a turn carries, and
 * the only one nothing was reporting in a terminal.
 *
 * Digits are grouped with an explicit locale, not the machine's: the same
 * workspace should read the same everywhere.
 */
export function instructionsLine(s: CliInstructionsSummary): string {
  // `prompt` and not `claude.md`: `row` pads the label to eight columns and
  // every other one is six or fewer, so a nine-character label runs into its
  // own body. The names go in the TEXT, where they are also searchable by a
  // reader who came here asking why their AGENTS.md does nothing.
  if (s.failure) return row('prompt', `instructions unavailable — ${shortReason(s.failure)}`);
  if (s.files.length === 0) return row('prompt', 'no instruction files in effect');
  const n = s.files.length;
  const cost = s.totalTokens.toLocaleString('en-US');
  return row(
    'prompt',
    `${n} instruction file${n === 1 ? '' : 's'} · ~${cost} tokens on every request`
  );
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

/**
 * A date, or a mark that says there was none.
 *
 * The rule `mine-transcripts.mjs` states for the same reason: zero is a date
 * in 1970, and not-measured is not measured-as-the-epoch.
 */
function crashDay(ts: number): string {
  return ts > 0 ? new Date(ts).toISOString().slice(0, 10) : ' undated ';
}

/**
 * The crash block, dated.
 *
 * `summarizeCrashes` has computed `lastTs` per class since it was written and
 * nothing ever showed it — it is a tiebreak in the sort and then dropped — so
 * doctor printed `4× <message>` with no way to tell a crash from this morning
 * from one in a build that has been replaced since. That cost a full
 * measure-and-verify pass on 2026-09-22: of the two rows this machine reported,
 * `isWorkspaceTrusted is not defined` was 09-19 inside `out/main/index.js`, a
 * build long gone whose import sits at `ipc/workspace.ts:10` today, and `live
 * is not defined` was a dev-server module with no `?t=` marker — which
 * `isDevReloadTransient` keeps on purpose, since narrowing that rule is what
 * stopped it dismissing a real `SettingsLayout` bug. The classifier cannot
 * read the source; a date lets the reader do what the classifier cannot.
 *
 * The SOURCE rides with it because it decides how much to care: one of those
 * two was an unhandled rejection in the main process and the other was a React
 * render, and the line gave no way to tell.
 */
export function crashLines(
  profile: string,
  summary: CrashSummary,
  transient: number
): string[] {
  const aside = transient > 0 ? ` (+${transient} from hot reloads, not reproducible)` : '';
  if (summary.total === 0) return [row('crash', `${profile}: none in 7d${aside}`)];

  const lines = [row('crash', `${profile}: ${summary.total} in 7d${aside}`)];
  for (const c of summary.classes) {
    // Doctor is a snapshot someone pastes into a report; the message is
    // already capped at 120 by `summarizeCrashes`, and the date and source in
    // front of it take a column each.
    lines.push(
      `        ${crashDay(c.lastTs)}  ${c.source.padEnd(8)} ` +
        `${String(c.count).padStart(3)}×  ${c.message.slice(0, 96)}`
    );
  }
  return lines;
}
