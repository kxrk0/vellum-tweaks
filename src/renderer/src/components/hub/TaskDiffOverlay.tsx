import { useEffect, useMemo, useState } from 'react';
import { X, FileDiff, GitBranch, GitMerge, GitPullRequest, MonitorPlay, SquareTerminal, Wrench } from 'lucide-react';
import { toast } from '@/lib/toast';
import {
  numberHunkLines,
  splitDiffByFile,
  splitHunks,
  TASK_DIFF_TRUNCATED_NOTE,
  TASK_DIFF_UNCOMMITTED_MARKER,
} from '@shared/hunk-split';
import { AnnotatedDiff } from './AnnotatedDiff';
import { FilePath } from '@/components/FilePath';
import { buildReviewNotesMessage, notesIn, taskScope, useReviewNotes } from '@/stores/review-notes';
import { pluralKey, useT, type TranslationKey } from '@/i18n';
import { pushTaskToPullRequest } from '@/lib/pr-fix';
import { unwrapIpcError } from '@/lib/ipc-error';
import { confirmMergeAgainstCheck, taskCheckSentence } from '@/lib/task-check';
import { TaskCheckMark } from './TaskCheckMark';
import type { AcceptanceResult, TaskCheck, TaskUsage, TaskPreviewResult } from '@shared/types';
import { TaskUsageLine } from './TaskUsageLine';
import { AcceptanceList } from './AcceptanceList';
import { buildConflictResolvePrompt } from '@shared/merge-conflict-brief';
import { buildTaskFixPrompt } from '@shared/task-fix-brief';
import { useLayout } from '@/stores/layout';
import { usePreview } from '@/stores/preview';
import { AssistantText } from '@/components/message/AssistantBody';

/** Why Preview could not start, in the reader's language; what the server printed last rides along as it came. */
function previewRefusal(
  r: Extract<TaskPreviewResult, { ok: false }>,
  tt: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  const said = r.detail ? ` ${tt('task.previewSaid', { detail: r.detail })}` : '';
  switch (r.code) {
    case 'no-copy':
      return tt('task.previewNoCopy');
    case 'no-manifest':
      return tt('task.previewNoManifest');
    case 'no-script':
      return tt('task.previewNoScript');
    case 'no-dependencies':
      return tt('task.previewNoDependencies');
    case 'no-address':
      return tt('task.previewNoAddress', { command: r.command ?? '' }) + said;
    case 'exited':
      return tt('task.previewExited', { command: r.command ?? '' }) + said;
  }
}

// Left in, the task diff's two markers parse as context lines of the last
// hunk and take notes as if they were code; they are split on instead.

interface DiffSection {
  kind: 'committed' | 'uncommitted';
  files: ReturnType<typeof splitDiffByFile>;
}

function sectionsOf(diff: string): { sections: DiffSection[]; truncated: boolean } {
  const truncated = diff.endsWith(TASK_DIFF_TRUNCATED_NOTE);
  const body = truncated ? diff.slice(0, -TASK_DIFF_TRUNCATED_NOTE.length) : diff;
  const at = body.indexOf(TASK_DIFF_UNCOMMITTED_MARKER);
  const committed = at === -1 ? body : body.slice(0, at);
  const uncommitted = at === -1 ? '' : body.slice(at + TASK_DIFF_UNCOMMITTED_MARKER.length);
  const sections: DiffSection[] = [{ kind: 'committed', files: splitDiffByFile(committed) }];
  if (uncommitted.trim()) sections.push({ kind: 'uncommitted', files: splitDiffByFile(uncommitted) });
  return { sections: sections.filter((s) => s.files.length > 0), truncated };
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
  /** The brief's `done:` commands and their verdicts. */
  acceptance?: AcceptanceResult[];
  /** The runner (`vellum serve`) the task ran on. Its branch lives on that
   *  machine, so there is no Merge here: its work comes back as a pull
   *  request, and review notes go back to it as a follow-up. */
  runner?: string;
  /** Merging it would conflict: Merge gives way to handing it back. */
  conflicts?: { base: string; files: string[] };
  /** What its agent sent the provider. */
  usage?: TaskUsage;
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

  const { sections, truncated } = useMemo(() => sectionsOf(data.diff ?? ''), [data.diff]);
  const scope = taskScope(data.taskId);
  const noteCount = useReviewNotes((s) => notesIn(s.notes, scope).length);
  const clearNotes = useReviewNotes((s) => s.clear);
  const [requesting, setRequesting] = useState(false);

  /**
   * The notes go back to the task that wrote the code: a follow-up in the
   * same worktree and branch, so the fix lands where the change is and the
   * diff here is the one that gets reviewed again.
   */
  const requestChanges = async (): Promise<void> => {
    const notes = notesIn(useReviewNotes.getState().notes, scope);
    if (notes.length === 0) return;
    setRequesting(true);
    try {
      const prompt = buildReviewNotesMessage(notes, `this task's changes on ${data.branch}`);
      if (data.runner) {
        await window.api.remote.sendTask(data.runner, { prompt, followUp: data.taskId });
        window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
      } else {
        await window.api.background.dispatch({ prompt, mode: 'agent', isolate: false, autoPr: false, resumeTaskId: data.taskId });
      }
      clearNotes(scope);
      toast.success(tt('task.changesRequested'));
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
      onClose();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setRequesting(false);
    }
  };

  /**
   * A conflict goes back to the task that caused it: a follow-up in its own
   * worktree merges the user's branch in and resolves it there, so the
   * user's tree never holds a conflict marker.
   */
  const [resolving, setResolving] = useState(false);
  const resolveConflicts = async (conflicts: { base: string; files: string[] }): Promise<void> => {
    setResolving(true);
    try {
      await window.api.background.dispatch({
        prompt: buildConflictResolvePrompt(conflicts.base, conflicts.files),
        mode: 'agent',
        isolate: false,
        autoPr: false,
        resumeTaskId: data.taskId,
      });
      toast.success(tt('task.resolveSent', { base: conflicts.base }));
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
      onClose();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setResolving(false);
    }
  };

  /**
   * The change written into the user's tree, uncommitted — to read in
   * Changes, edit, and commit as theirs. Merge lands it as the task's commit
   * instead; this is for the user who wants the last word.
   */
  const [applying, setApplying] = useState(false);
  // Every file the diff shows, once — a file edited after the task's commit
  // appears in both sections.
  const allFiles = useMemo(() => [...new Set(sections.flatMap((s) => s.files.map((f) => f.path)))], [sections]);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const chosen = allFiles.filter((f) => !skipped.has(f));
  const toggleFile = (p: string): void =>
    setSkipped((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  const applyHere = async (): Promise<void> => {
    setApplying(true);
    // All of it is the whole change; a subset names its files.
    const only = skipped.size > 0 ? chosen : undefined;
    try {
      const { files } = data.runner
        ? await window.api.remote.taskApply(data.runner, data.taskId, only)
        : await window.api.background.apply(data.taskId, only);
      toast.success(tt(pluralKey('task.applied', files), { count: files }), {
        label: tt('task.openChanges'),
        onClick: () => {
          useLayout.getState().setRailTab('git');
          useLayout.getState().setRailOpen(true);
        },
      });
      onClose();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setApplying(false);
    }
  };

  /**
   * The task's work, running: its own dev server from its worktree, shown in
   * the rail's Browser tab. Only this machine's — a runner's port is on it.
   */
  const [previewing, setPreviewing] = useState(false);
  const previewTask = async (): Promise<void> => {
    setPreviewing(true);
    try {
      const result = await window.api.background.preview(data.taskId);
      if (!result.ok) {
        toast.error(previewRefusal(result, tt));
        return;
      }
      const { url } = result;
      usePreview.getState().setDevServers([url]);
      usePreview.getState().setActive(url);
      useLayout.getState().setRailTab('preview');
      useLayout.getState().setRailOpen(true);
      toast.success(tt('task.previewing', { url }), {
        label: tt('task.previewStop'),
        onClick: () => void window.api.background.stopPreview(data.taskId),
      });
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setPreviewing(false);
    }
  };

  /**
   * A red check or `done:` line goes back to the task that wrote the code,
   * with what failed; the follow-up carries the same `done:` lines, so the
   * harness measures it again.
   */
  const fixBrief = buildTaskFixPrompt(data.check, data.acceptance);
  const [fixing, setFixing] = useState(false);
  const fixRed = async (prompt: string): Promise<void> => {
    setFixing(true);
    const acceptance = data.acceptance?.map((r) => r.command);
    try {
      if (data.runner) {
        await window.api.remote.sendTask(data.runner, { prompt, followUp: data.taskId, ...(acceptance?.length ? { acceptance } : {}) });
        window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
      } else {
        await window.api.background.dispatch({
          prompt,
          mode: 'agent',
          isolate: false,
          autoPr: false,
          resumeTaskId: data.taskId,
          ...(acceptance?.length ? { acceptance } : {}),
        });
      }
      toast.success(tt('task.fixSent'));
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
      onClose();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setFixing(false);
    }
  };

  /** A question about the change, answered beside it: read-only, and not
   *  part of the task's own conversation. This machine's tasks only. */
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<{ q: string; a: string } | null>(null);
  const [asking, setAsking] = useState(false);
  /** `preset` is the plain-words explanation: its label is what the answer
   *  is shown under, its question what the model is asked. */
  const ask = async (preset?: { label: string; question: string }): Promise<void> => {
    const q = preset?.question ?? question.trim();
    if (!q) return;
    setAsking(true);
    try {
      setAnswer({ q: preset?.label ?? q, a: await window.api.background.askAboutTask(data.taskId, q) });
      if (!preset) setQuestion('');
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setAsking(false);
    }
  };

  /** A shell in the task's worktree, opened in the terminal dock: to run or
   *  poke at its work by hand before landing it. This machine's tasks only. */
  const openTerminal = async (): Promise<void> => {
    try {
      const { sessionId } = await window.api.background.openTerminal(data.taskId);
      window.dispatchEvent(new CustomEvent('vlm:terminal-adopt', { detail: { sessionId } }));
      onClose();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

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
      const url = data.runner
        ? await window.api.remote.taskOpenPr(data.runner, data.taskId)
        : await window.api.background.openPR(data.taskId);
      toast.success(url);
      window.open(url, '_blank');
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setPrBusy(false);
    }
  };

  /**
   * A runner task's branch, fetched into this repository so it can be run
   * and reviewed here — without a push or a pull request. Checking it out is
   * a second, offered step: the user's tree does not move on its own.
   */
  const [bringing, setBringing] = useState(false);
  const bringHere = async (runner: string): Promise<void> => {
    setBringing(true);
    try {
      const { branch } = await window.api.remote.taskBring(runner, data.taskId);
      toast.success(tt('remote.broughtHere', { branch }), {
        label: tt('remote.checkOut'),
        onClick: () => {
          window.api.git
            .checkout(branch)
            .then(() => toast.success(tt('ctxbar.switched', { branch })))
            .catch((err: unknown) => toast.error(unwrapIpcError(err)));
        },
      });
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBringing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-[860px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-[var(--border-faint)] px-4 pb-3 pt-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[13.5px] leading-snug text-text-primary" title={data.prompt}>
                  {data.prompt}
                </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 rounded p-1 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
              aria-label={tt('hub.taskDiffClose')}
            >
              <X size={14} />
            </button>
          </div>
          {/* The facts scroll on their own past a third of the screen: a task with several failing
              done-when lines, each with its tail, otherwise pushed the diff and the note bar out. */}
          <div className="min-w-0 max-h-[34vh] overflow-y-auto">
            <div className="mt-0.5 font-mono text-[11px] text-text-muted">
              {data.branch} · {data.shortstat}
              {data.usage && (
                <>
                  {' · '}
                  <TaskUsageLine usage={data.usage} />
                </>
              )}
            </div>
            {data.check && (
              <div className={`vlm-task-check-line is-${data.check.status}`}>
                <TaskCheckMark check={data.check} />
                <span>{taskCheckSentence(data.check)}</span>
              </div>
            )}
            {data.acceptance && <AcceptanceList results={data.acceptance} />}
            {data.conflicts && !data.runner && (
              <div className="vlm-task-check-line is-fail" role="status">
                <span>{tt('task.conflictsLine', { base: data.conflicts.base, files: data.conflicts.files.join(', ') })}</span>
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {!data.runner && (
              <button
                type="button"
                onClick={() => void openTerminal()}
                className="shrink-0 rounded p-1.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
                title={tt('task.openTerminal')}
                aria-label={tt('task.openTerminal')}
              >
                <SquareTerminal size={14} aria-hidden />
              </button>
            )}
            {data.mergeable && (
              <button
                type="button"
                disabled={prBusy}
                onClick={() => void openPR()}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                <GitPullRequest size={13} aria-hidden />
                {tt('hub.taskPrCreate')}
              </button>
            )}
            {data.pullRequest !== undefined && (
              <button
                type="button"
                onClick={() => void pushTaskToPullRequest({ id: data.taskId, pullRequest: data.pullRequest }).then((ok) => ok && onClose())}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-base)]"
              >
                <GitPullRequest size={13} aria-hidden />
                {tt('prfix.push', { n: data.pullRequest })}
              </button>
            )}
            {data.mergeable && fixBrief && (
              <button
                type="button"
                disabled={fixing}
                onClick={() => void fixRed(fixBrief)}
                title={tt('task.fixHint')}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                <Wrench size={13} aria-hidden />
                {tt('task.fix')}
              </button>
            )}
            {data.mergeable && !data.runner && (
              <button
                type="button"
                disabled={previewing}
                onClick={() => void previewTask()}
                title={tt('task.previewHint')}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                <MonitorPlay size={13} aria-hidden />
                {previewing ? tt('task.previewStarting') : tt('task.preview')}
              </button>
            )}
            {data.mergeable && !data.conflicts && (
              <button
                type="button"
                disabled={applying || chosen.length === 0}
                onClick={() => void applyHere()}
                title={tt('task.applyHint')}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                <FileDiff size={13} aria-hidden />
                {skipped.size > 0 ? tt('task.applySome', { count: chosen.length, total: allFiles.length }) : tt('task.apply')}
              </button>
            )}
            {data.mergeable && data.runner && (
              <button
                type="button"
                disabled={bringing}
                onClick={() => void bringHere(data.runner!)}
                title={tt('remote.bringHereHint')}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
              >
                <GitBranch size={13} aria-hidden />
                {tt('remote.bringHere')}
              </button>
            )}
            {data.mergeable && !data.runner && data.conflicts && (
              <button
                type="button"
                disabled={resolving}
                onClick={() => void resolveConflicts(data.conflicts!)}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-base)] disabled:opacity-40"
              >
                <GitMerge size={13} aria-hidden />
                {tt('task.resolveConflicts')}
              </button>
            )}
            {data.mergeable && !data.runner && !data.conflicts && (
              <button
                type="button"
                onClick={() => void merge()}
                title={tt('hub.taskMergeHint')}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--bg-base)]"
              >
                <GitMerge size={13} aria-hidden />
                {tt('hub.taskMerge')}
              </button>
            )}
          </div>
        </div>
        {answer && (
          <div className="vlm-task-diff-answer" role="status">
            <p className="vlm-task-diff-answer-q">{answer.q}</p>
            <AssistantText text={answer.a} streaming={false} />
          </div>
        )}
        <div className="vlm-task-diff-body">
          {sections.length === 0 ? (
            <p className="vlm-task-diff-empty">{tt('hub.taskDiffEmpty')}</p>
          ) : (
            sections.map((section) => (
              <section key={section.kind}>
                {sections.length > 1 && (
                  <h3 className="vlm-task-diff-section">
                    {section.kind === 'committed' ? tt('task.diffCommitted') : tt('task.diffUncommitted')}
                  </h3>
                )}
                {section.files.map((file) => {
                  const hunks = splitHunks(file.lines);
                  return (
                    <div key={`${section.kind}:${file.path}`} className="vlm-task-diff-file">
                      <div className="vlm-task-diff-file-head">
                        {data.mergeable && !data.conflicts && (
                          <input
                            type="checkbox"
                            className="vlm-task-diff-pick"
                            checked={!skipped.has(file.path)}
                            onChange={() => toggleFile(file.path)}
                            aria-label={tt('task.applyPick', { path: file.path })}
                          />
                        )}
                        <FilePath path={file.path} className="min-w-0 flex-1" />
                        <span className="vlm-changes-plus">+{file.added}</span>
                        <span className="vlm-changes-minus">−{file.removed}</span>
                      </div>
                      {hunks.length === 0 ? (
                        // A binary file or a mode change: git says what happened
                        // in words, and there is no line to write on.
                        <pre className="vlm-changes-diff">{file.lines.join('\n') || tt('task.diffNoLines')}</pre>
                      ) : (
                        hunks.map((hunk, i) => (
                          <AnnotatedDiff key={i} scope={scope} path={file.path} lines={numberHunkLines(hunk)} />
                        ))
                      )}
                    </div>
                  );
                })}
              </section>
            ))
          )}
          {truncated && <p className="vlm-task-diff-empty">{tt('task.diffTruncated')}</p>}
        </div>
        {!data.runner && (
          <form
            className="vlm-rtx-note-form"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <button
              type="button"
              className="vlm-rtx-note-send"
              disabled={asking}
              title={tt('task.explainHint')}
              onClick={() => void ask({ label: tt('task.explain'), question: tt('task.explainQuestion') })}
            >
              {tt('task.explain')}
            </button>
            <input
              className="vlm-rtx-note-input"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking}
              placeholder={asking ? tt('task.asking') : tt('task.askPlaceholder')}
              aria-label={tt('task.askPlaceholder')}
            />
            <button type="submit" className="vlm-rtx-note-send" disabled={asking || !question.trim()}>
              {tt('task.ask')}
            </button>
          </form>
        )}
        {noteCount > 0 && (
          <div className="vlm-review-notes-bar vlm-task-diff-notes" role="status">
            <span className="min-w-0 flex-1 truncate">{tt(pluralKey('review.notes', noteCount), { count: noteCount })}</span>
            <button type="button" className="vlm-review-notes-clear" onClick={() => clearNotes(scope)}>
              {tt('review.notesClear')}
            </button>
            <button type="button" className="vlm-rail-open-btn" disabled={requesting} onClick={() => void requestChanges()}>
              {tt('task.requestChanges')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
