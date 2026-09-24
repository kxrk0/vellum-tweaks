import type { VerifyStage } from '@shared/types';

/**
 * What the model is told when the project's check fails after its turn — the
 * one automatic fix attempt, on the desktop (ipc/chat.ts) and in the CLI REPL
 * (cli/bridge/turn-check.ts) alike, so both hosts say the same thing.
 */
export function turnCheckFixPrompt(stage: VerifyStage, errorCount: number | null | undefined): string {
  const count = errorCount ? ` (${errorCount} error${errorCount === 1 ? '' : 's'})` : '';
  return (
    `The project's ${stage} does not pass after your last turn${count}. ` +
    `Run it, read the failures, and fix them. ` +
    `Open with one short sentence saying you are continuing because ${stage} failed, ` +
    `so the person reading the transcript knows why the session picked back up.`
  );
}
