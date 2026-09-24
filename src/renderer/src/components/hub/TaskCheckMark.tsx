import { CircleAlert, CircleCheck, CircleDashed, Loader2 } from 'lucide-react';
import type { TaskCheck } from '@shared/types';
import { taskCheckSentence } from '@/lib/task-check';

/**
 * The task row's verdict mark: the only colour is a failure's, because a
 * failure is the one state that should stop a Merge. The sentence rides as
 * the accessible name and the tooltip.
 */
export function TaskCheckMark({ check }: { check: TaskCheck }) {
  const sentence = taskCheckSentence(check);
  const common = { size: 11, strokeWidth: 2, 'aria-hidden': true as const };
  return (
    <span className={`vlm-task-check is-${check.status}`} role="img" aria-label={sentence} title={sentence}>
      {check.status === 'running' ? (
        <Loader2 {...common} className="animate-spin" />
      ) : check.status === 'pass' ? (
        <CircleCheck {...common} />
      ) : check.status === 'fail' ? (
        <CircleAlert {...common} />
      ) : (
        <CircleDashed {...common} />
      )}
    </span>
  );
}
