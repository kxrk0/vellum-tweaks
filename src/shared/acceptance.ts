/**
 * A fleet task's "done when": commands the user writes into the brief as
 * `done: <command>` lines. The harness runs each one in the task's worktree
 * once the model says it has finished and shows the user pass or fail per
 * line. It reports; it never sends the result back to the model — the user
 * decides what a red line means.
 *
 *   /attempts 3 Add a CSV export
 *   done: npx vitest run src/export
 *   done: grep -q "amount_minor" src/export/csv.ts
 */

/** Past eight a brief is a test plan, and each line holds the row open. */
export const MAX_ACCEPTANCE_COMMANDS = 8;
/** One command line, not a script. */
export const MAX_ACCEPTANCE_COMMAND_CHARS = 500;

const DONE_LINE = /^\s*done:\s*(.*?)\s*$/i;

/** The brief without its `done:` lines, and the commands they named. */
export function splitAcceptance(text: string): { brief: string; commands: string[] } {
  const commands: string[] = [];
  const kept: string[] = [];
  for (const line of text.split('\n')) {
    const m = DONE_LINE.exec(line);
    if (m) {
      if (m[1] && !commands.includes(m[1])) commands.push(m[1]);
    } else {
      kept.push(line);
    }
  }
  return { brief: kept.join('\n').trim(), commands };
}

/** Why a list of commands cannot be run as a task's criteria, or null. */
export function acceptanceRefusal(commands: unknown): string | null {
  if (!Array.isArray(commands)) return 'Acceptance criteria must be a list of commands.';
  if (commands.length > MAX_ACCEPTANCE_COMMANDS) {
    return `A task takes at most ${MAX_ACCEPTANCE_COMMANDS} "done:" commands, not ${commands.length}.`;
  }
  for (const c of commands) {
    if (typeof c !== 'string' || !c.trim()) return 'A "done:" line has no command after it.';
    if (/[\r\n]/.test(c)) return 'A "done:" command must fit on one line.';
    if (c.length > MAX_ACCEPTANCE_COMMAND_CHARS) {
      return `A "done:" command is ${c.length} characters; the most is ${MAX_ACCEPTANCE_COMMAND_CHARS}.`;
    }
  }
  return null;
}

/** What the model is told: the bar exists, and who runs it. */
export function acceptanceBrief(commands: readonly string[]): string {
  return [
    '',
    'When you finish, the harness runs each of these commands in this worktree and shows the user whether it passes. Aim for all of them to pass:',
    ...commands.map((c) => `- \`${c}\``),
  ].join('\n');
}
