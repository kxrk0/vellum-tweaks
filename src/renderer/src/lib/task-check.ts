import type { CheckSkipCode, TaskCheck, VerifyStage } from '@shared/types';
import { confirm } from '@/components/ConfirmDialog';
import { t, type TranslationKey } from '@/i18n';

/** A stage by what it checks, not by its config name ("typecheck, tests" inside a Turkish sentence). */
const STAGE_KEY: Record<VerifyStage, TranslationKey> = {
  typecheck: 'taskcheck.stage.typecheck',
  lint: 'taskcheck.stage.lint',
  tests: 'taskcheck.stage.tests',
  custom: 'taskcheck.stage.custom',
};
export function stageWord(stage: VerifyStage): string {
  return t(STAGE_KEY[stage]);
}

const SKIP_KEY: Record<CheckSkipCode, TranslationKey> = {
  off: 'taskcheck.skip.off',
  'nothing-applies': 'taskcheck.skip.nothingApplies',
  'no-dependencies': 'taskcheck.skip.noDependencies',
  'stage-error': 'taskcheck.skip.stageError',
  'no-changes': 'taskcheck.skip.noChanges',
  'not-committed': 'taskcheck.skip.notCommitted',
  'check-error': 'taskcheck.skip.checkError',
};

/** Why it was not checked, in the reader's language when main sent a code; its English otherwise (an older runner). */
function skipReason(check: Extract<TaskCheck, { status: 'skipped' }>): string {
  if (!check.code) return check.reason;
  return t(SKIP_KEY[check.code], { stage: check.stage ? stageWord(check.stage) : '', detail: check.detail ?? '' });
}

/** What a finished task's checks said, in one sentence the row can carry. */
export function taskCheckSentence(check: TaskCheck): string {
  switch (check.status) {
    case 'running':
      return t('taskcheck.running');
    case 'pass':
      return t('taskcheck.pass', { stages: check.stages.map(stageWord).join(', ') });
    case 'fail':
      return check.errorCount
        ? t('taskcheck.failCount', { stage: stageWord(check.stage), count: check.errorCount })
        : t('taskcheck.fail', { stage: stageWord(check.stage) });
    case 'skipped':
      return t('taskcheck.skipped', { reason: skipReason(check) });
  }
}

/**
 * Merge is where the check is worth something: a task whose checks fail, or
 * have not finished, is asked about once. A pass, a skip or no check at all
 * merges as before — a skip already says on the row that nothing vouched.
 */
export async function confirmMergeAgainstCheck(check: TaskCheck | undefined): Promise<boolean> {
  if (check?.status === 'fail') {
    return confirm({
      title: t('taskcheck.mergeFailingTitle', { stage: check.stage }),
      body: t('taskcheck.mergeFailingBody', { sentence: taskCheckSentence(check) }),
      confirmLabel: t('taskcheck.mergeAnyway'),
      danger: true,
    });
  }
  if (check?.status === 'running') {
    return confirm({
      title: t('taskcheck.mergeRunningTitle'),
      body: t('taskcheck.mergeRunningBody'),
      confirmLabel: t('taskcheck.mergeAnyway'),
    });
  }
  return true;
}
