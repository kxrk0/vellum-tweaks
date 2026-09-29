import { t } from '@/i18n';
import type { RunnerProbe } from '@shared/types';

/**
 * What is wrong with a runner, in the order it matters, before it is saved.
 * Empty means nothing is: the runner serves this project, holds the full
 * token and runs tasks, so it is saved without a question.
 */
export function runnerProbeNotes(p: RunnerProbe): string[] {
  return [
    // A runner on another repository takes this project's briefs and changes that one.
    ...(p.sameRepository === false ? [t('settings.runnerOtherRepo', { origin: p.origin ?? '' })] : []),
    ...(p.sameRepository === null ? [t('settings.runnerNoCompare')] : []),
    ...(p.scope === 'read' ? [t('settings.runnerReadOnly')] : []),
    ...(!p.fleet ? [t('settings.runnerNoFleet')] : []),
  ];
}
