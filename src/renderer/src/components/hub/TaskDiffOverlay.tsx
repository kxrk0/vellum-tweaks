import { useEffect, useMemo, useState } from 'react';
import { X, GitMerge, GitPullRequest } from 'lucide-react';
import { toast } from '@/lib/toast';
import { pushTaskToPullRequest } from '@/lib/pr-fix';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';
import { confirmMergeAgainstCheck, taskCheckSentence } from '@/lib/task-check';
import { TaskCheckMark } from './TaskCheckMark';
import type { TaskCheck } from '@shared/types';

/** Line-class colouring for unified diffs — shiki would choke on a 200 KB
 *  payload; four colours carry all the signal a review needs. */
function diffLineStyle(line: string): React.CSSProperties | undefined {
  if (line.startsWith('+++') || line.startsWith('---')) return { color: 'var(--text-primary)' };
  if (line.startsWith('+')) return { color: 'var(--success)' };
  if (line.startsWith('-')) return { color: 'var(--danger)' };
  if (line.startsWith('@@')) return { color: 'var(--accent, var(--text-secondary))' };
  if (line.startsWith('diff --git') || line.startsWith('#')) return { color: 'var(--text-primary)' };
  return undefined;
}

export interface TaskDiffData {
  taskId: string;
  prompt: string;
  branch: string;
  shortstat: string;
  diff: string;
  mergeable: boolean;
  /** Set for a `/fix-pr` task: it is pushed to this PR, never merged here. */
  pullRequest?: number;
  /** What the project's checks said in the task's worktree. */
  check?: TaskCheck;
}

/**
 * TaskDiffOverlay — the review gap between "task completed" and "Merge".
 * Raw unified diff of the worktree branch vs merge-base (plus anything
 * uncommitted), with the merge action in the same surface so review and
 * decision happen in one place.
 */
export function TaskDiffOverlay({
  data,
  onClose,
  onMerged,
}: {
  data: TaskDiffData;
  onClose: () => void;
  onMerged: () => void;
}) {
  const tt = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const colouredLines = useMemo(() => {
    if (!data.diff) return null;
    return data.diff.split('\n').map((line, i) => (
      <span key={i} style={diffLineStyle(line)}>
        {line}
        {'\n'}
      </span>
    ));
  }, [data.diff]);

  const merge = async (): Promise<void> => {
    if (!(await confirmMergeAgainstCheck(data.check))) return;
    try {
      await window.api.background.merge(data.taskId);
      toast.success(`Merged ${data.branch}.`);
      onMerged();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  const [prBusy, setPrBusy] = useState(false);
  const openPR = async (): Promise<void> => {
    setPrBusy(true);
    try {
      const url = await window.api.background.openPR(data.taskId);
      toast.success(url);
      window.open(url, '_blank');
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setPrBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-[860px] max-w-[92vw] flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-faint)] px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] text-text-primary" title={data.prompt}>
              {data.prompt}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-text-muted">
              {data.branch} · {data.shortstat}
            </div>
            {data.check && (
              <div className={`vlm-task-check-line is-${data.check.status}`}>
                <TaskCheckMark check={data.check} />
                <span>{taskCheckSentence(data.check)}</span>
              </div>
            )}
          </div>
          {data.mergeable && (
            <button
              type="button"
              disabled={prBusy}
              onClick={() => void openPR()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
            >
              <GitPullRequest size={13} aria-hidden />
              {tt('hub.taskPrCreate')}
            </button>
          )}
          {data.pullRequest !== undefined && (
            <button
              type="button"
              onClick={() => void pushTaskToPullRequest({ id: data.taskId, pullRequest: data.pullRequest }).then((ok) => ok && onClose())}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-base)]"
            >
              <GitPullRequest size={13} aria-hidden />
              {tt('prfix.push', { n: data.pullRequest })}
            </button>
          )}
          {data.mergeable && (
            <button
              type="button"
              onClick={() => void merge()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-base)]"
            >
              <GitMerge size={13} aria-hidden />
              {tt('hub.taskMerge')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded p-1 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
            aria-label={tt('hub.taskDiffClose')}
          >
            <X size={14} />
          </button>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto whitespace-pre px-4 py-3 font-mono text-[11.5px] leading-[1.55] text-text-secondary">
          {colouredLines ?? tt('hub.taskDiffEmpty')}
        </pre>
      </div>
    </div>
  );
}
