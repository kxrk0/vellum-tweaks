import type { AcceptanceNotRunCode, AcceptanceResult } from '@shared/types';
import { stripAnsi } from '../terminal/ansi';

/**
 * Running a task's `done:` commands (shared/acceptance.ts) in its worktree,
 * one after another, through the same terminal runner the agent's own
 * commands use — so a command behaves here as it did for the model.
 */

/** A test command, not a build farm: past five minutes a `done:` line is
 *  measuring the machine. */
export const ACCEPTANCE_TIMEOUT_MS = 5 * 60_000;
/** A failure's last lines are its reason; the rest is in the transcript. */
export const ACCEPTANCE_TAIL_LINES = 20;

export type AcceptanceRunner = (
  command: string,
  cwd: string,
  opts: { timeoutMs: number }
) => Promise<{ code: number | null; output: string; timedOut?: boolean }>;

function tailOf(output: string): string {
  const lines = stripAnsi(output).split(/\r?\n/).map((l) => l.trimEnd());
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
  return lines.slice(-ACCEPTANCE_TAIL_LINES).join('\n');
}

export function pendingAcceptance(commands: readonly string[]): AcceptanceResult[] {
  return commands.map((command) => ({ command, status: 'pending' }));
}

/** The English each code keeps beside it, for logs, the CLI and a runner's JSON. */
const NOT_RUN_REASON: Record<AcceptanceNotRunCode, string> = {
  'app-closed': 'the app closed before it ran',
  'timed-out': 'the task timed out',
  stopped: 'the task was stopped',
  failed: 'the task failed',
  'no-folder': 'no folder is open to run it in',
};

/** Every command still waiting, marked as not run and why. */
export function notRun(results: readonly AcceptanceResult[], code: AcceptanceNotRunCode): AcceptanceResult[] {
  const reason = NOT_RUN_REASON[code];
  return results.map((r) => (r.status === 'pending' || r.status === 'running' ? { command: r.command, status: 'not-run', reason, code } : r));
}

/**
 * Run each command in `cwd`, reporting after every change of state. A
 * command that cannot start or times out is a failure with its reason: the
 * bar was not met, whatever the cause.
 */
export async function runAcceptance(
  commands: readonly string[],
  cwd: string,
  run: AcceptanceRunner,
  report: (results: AcceptanceResult[]) => void
): Promise<AcceptanceResult[]> {
  let results = pendingAcceptance(commands);
  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]!;
    results = results.map((r, j) => (j === i ? { command, status: 'running' } : r));
    report(results);
    let verdict: AcceptanceResult;
    try {
      const out = await run(command, cwd, { timeoutMs: ACCEPTANCE_TIMEOUT_MS });
      verdict = out.timedOut
        ? { command, status: 'fail', exitCode: null, tail: `Stopped after ${ACCEPTANCE_TIMEOUT_MS / 60_000} minutes.\n${tailOf(out.output)}`.trim() }
        : out.code === 0
          ? { command, status: 'pass', exitCode: 0 }
          : { command, status: 'fail', exitCode: out.code, tail: tailOf(out.output) };
    } catch (err) {
      verdict = { command, status: 'fail', exitCode: null, tail: `It could not start: ${err instanceof Error ? err.message : String(err)}` };
    }
    results = results.map((r, j) => (j === i ? verdict : r));
    report(results);
  }
  return results;
}

/** Read back from the database. A command that was waiting or running when
 *  the app closed never ran to an answer, and says so. */
export function parseStoredAcceptance(raw: unknown): AcceptanceResult[] | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return undefined;
    const results = v.filter(
      (r): r is AcceptanceResult =>
        typeof r === 'object' && r !== null && typeof (r as AcceptanceResult).command === 'string' && typeof (r as AcceptanceResult).status === 'string'
    );
    return results.length > 0 ? notRun(results, 'app-closed') : undefined;
  } catch {
    return undefined;
  }
}
