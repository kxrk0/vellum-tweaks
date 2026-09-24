import { applicableStages, missingDependencies, readApplicabilityFacts } from '../../main/verify/applicability';
import { DEFAULT_COMMANDS, VERIFY_STAGE_TIMEOUT_MS, parseErrorCount } from '../../main/verify/runner';
import { stripAnsi } from '../../main/terminal/ansi';
import type { VerifyStage } from '@shared/types';
import type { ShellRunResult } from './shell-runner';
import { turnCheckFixPrompt } from '../../main/verify/fix-prompt';

/**
 * The CLI's end-of-turn check: after a turn that wrote files, the project's
 * typecheck runs, and a failure goes back to the model once.
 *
 * The desktop has done this since 2026-09-17 (`runPostTurnCheck` in
 * ipc/chat.ts); the REPL never did, so a CLI session could end on a broken
 * build with nothing said. The rule is the desktop's, read from the same
 * modules: a stage runs only where it applies (`verify/applicability.ts`),
 * not where the dependencies are missing, and one automatic fix attempt per
 * user turn (`AutoFixBudget`). Typecheck only — the CLI has no verify config,
 * and typecheck is the desktop's default auto stage.
 */

const CLI_AUTO_STAGES: readonly VerifyStage[] = ['typecheck'];

export interface TurnCheckFailure {
  stage: VerifyStage;
  errorCount: number | null;
}

export async function checkCliTurn(
  root: string,
  touched: readonly string[],
  run: (command: string, cwd: string, opts: { timeoutMs: number }) => Promise<ShellRunResult>
): Promise<TurnCheckFailure | null> {
  if (touched.length === 0) return null;
  const stages = applicableStages(CLI_AUTO_STAGES, await readApplicabilityFacts(root, touched));
  if (stages.length === 0 || (await missingDependencies(root))) return null;
  for (const stage of stages) {
    const result = await run(DEFAULT_COMMANDS[stage], root, { timeoutMs: VERIFY_STAGE_TIMEOUT_MS });
    // A stage that timed out or never started is not a verdict on the code.
    if (result.timedOut || result.code === null) return null;
    if (result.code !== 0) return { stage, errorCount: parseErrorCount(stage, stripAnsi(result.output)) ?? null };
  }
  return null;
}

/** The line the REPL prints for one failure. */
export function turnCheckNotice(f: TurnCheckFailure, sendingBack: boolean): string {
  const count = f.errorCount ? ` (${f.errorCount} error${f.errorCount === 1 ? '' : 's'})` : '';
  return sendingBack
    ? `${f.stage} fails after this turn${count} — sending it back to the model once.`
    : `${f.stage} still fails${count}. The automatic attempt is spent; the next move is yours.`;
}

/**
 * After a user's turn: check, say what failed, send it back once, check the
 * fix turn too. The budget is what stops it — a second failure is reported
 * and left for the person, never sent back again.
 */
export async function followTurnWithCheck(deps: {
  check: () => Promise<TurnCheckFailure | null>;
  claim: () => boolean;
  notice: (text: string) => void;
  sendFix: (prompt: string) => Promise<void>;
}): Promise<void> {
  let failure: TurnCheckFailure | null;
  try {
    failure = await deps.check();
  } catch (err) {
    deps.notice(`could not run the typecheck after this turn: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (!failure) return;
  const sendBack = deps.claim();
  deps.notice(turnCheckNotice(failure, sendBack));
  if (!sendBack) return;
  await deps.sendFix(turnCheckFixPrompt(failure.stage, failure.errorCount));
  await followTurnWithCheck(deps);
}
