import { spawn } from 'node:child_process';
import { firstFailureLine, verifiable, type CommandFact } from './commands';

/**
 * Run the project's checks once, and record what happened.
 *
 * Opt-in, and it has to be: this executes the repository's own scripts. The
 * set is narrowed first (`verifiable` — never a dev server, never a build),
 * each run is walled by a timeout, and the output is kept only long enough to
 * pull one line out of it.
 *
 * What it buys is the fact an agent otherwise spends a turn discovering, every
 * session: whether `npm test` works HERE, on this machine, in this checkout.
 * A command that fails for everyone is worth more in the brain than in a
 * transcript nobody keeps.
 */

/** Long enough for a real test suite, short enough to be a wall. */
const PER_COMMAND_TIMEOUT_MS = 4 * 60 * 1000;
/** The whole verification pass, so a build cannot become an afternoon. */
const TOTAL_BUDGET_MS = 10 * 60 * 1000;

export interface RunResult {
  exitCode: number;
  ms: number;
  output: string;
  timedOut: boolean;
}

export type CommandRunner = (
  command: string,
  cwd: string,
  timeoutMs: number
) => Promise<RunResult>;

/** The default runner: the package manager's own script, through a shell. */
export const spawnRunner: CommandRunner = (command, cwd, timeoutMs) =>
  new Promise<RunResult>((resolve) => {
    const started = Date.now();
    const child = spawn(command, {
      cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // The scripts under test are the project's own, and a checkout that
      // needs an environment variable to type-check is a checkout where that
      // variable is already set for the developer.
      env: process.env,
    });
    let output = '';
    let timedOut = false;
    const cap = (chunk: Buffer): void => {
      // Only the tail matters — a failing runner puts its diagnosis last, and
      // holding a full test log in memory for a one-line answer is waste.
      output = (output + chunk.toString()).slice(-8000);
    };
    child.stdout?.on('data', cap);
    child.stderr?.on('data', cap);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    timer.unref?.();
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, ms: Date.now() - started, output, timedOut });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, ms: Date.now() - started, output: String(err), timedOut: false });
    });
  });

export interface VerifyOptions {
  cwd: string;
  /** `npm run`, `pnpm run`, … */
  runner: string;
  run?: CommandRunner;
  signal?: AbortSignal;
  now?: () => number;
}

/**
 * Attach a verdict to every command worth running. Returns a NEW array; the
 * facts that were not run come back untouched, and a caller can tell the two
 * apart by whether `verdict` is set.
 */
export async function verifyCommands(
  facts: CommandFact[],
  opts: VerifyOptions
): Promise<CommandFact[]> {
  const run = opts.run ?? spawnRunner;
  const now = opts.now ?? (() => Date.now());
  const targets = new Set(verifiable(facts).map((f) => f.name));
  const startedAt = now();
  const out: CommandFact[] = [];

  for (const fact of facts) {
    if (!targets.has(fact.name) || opts.signal?.aborted) {
      out.push(fact);
      continue;
    }
    // A pass that has already spent its budget stops asking. The commands it
    // did reach keep their verdicts; the rest stay honestly unverified.
    if (now() - startedAt >= TOTAL_BUDGET_MS) {
      out.push(fact);
      continue;
    }
    const result = await run(`${opts.runner} ${fact.name}`, opts.cwd, PER_COMMAND_TIMEOUT_MS);
    const ok = result.exitCode === 0 && !result.timedOut;
    const line = result.timedOut
      ? `no result in ${Math.round(PER_COMMAND_TIMEOUT_MS / 1000)}s`
      : firstFailureLine(result.output);
    out.push({
      ...fact,
      verdict: {
        ok,
        exitCode: result.timedOut ? -1 : result.exitCode,
        ms: result.ms,
        ...(ok || !line ? {} : { firstFailureLine: line }),
      },
    });
  }
  return out;
}
