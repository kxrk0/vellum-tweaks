import type { TaskCheck } from '@shared/types';
import { confirm } from '@/components/ConfirmDialog';
import { t } from '@/i18n';

/** What a finished task's checks said, in one sentence the row can carry. */
export function taskCheckSentence(check: TaskCheck): string {
  switch (check.status) {
    case 'running':
      return t('taskcheck.running');
    case 'pass':
      return t('taskcheck.pass', { stages: check.stages.join(', ') });
    case 'fail':
      return check.errorCount
        ? t('taskcheck.failCount', { stage: check.stage, count: check.errorCount })
        : t('taskcheck.fail', { stage: check.stage });
    case 'skipped':
      return t('taskcheck.skipped', { reason: check.reason });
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
