import { useCallback, useEffect, useState } from 'react';
import { X, GitMerge, Trophy, FileDiff } from 'lucide-react';
import type { BestOfNResult, BestOfNAttempt } from '@shared/types';
import { TaskDiffOverlay, type TaskDiffData } from '@/components/hub/TaskDiffOverlay';
import { toast } from '@/lib/toast';

/**
 * BestOfNOverlay — ranked attempt cards for a /bestof run. Self-contained:
 * listens for the `vlm:bestofn-result` window event the slash handler fires
 * when the run settles. Merging an attempt reuses the background-task merge
 * path (worktree branch → current branch), then closes.
 *
 * English-only strings by design (i18n-allowlisted, same as MenuBar).
 */
export function BestOfNOverlay() {
  const [result, setResult] = useState<BestOfNResult | null>(null);
  const [merging, setMerging] = useState<string | null>(null);
  const [diffView, setDiffView] = useState<TaskDiffData | null>(null);

  useEffect(() => {
    const onResult = (e: Event): void => {
      setResult((e as CustomEvent<BestOfNResult>).detail);
    };
    window.addEventListener('vlm:bestofn-result', onResult);
    return () => window.removeEventListener('vlm:bestofn-result', onResult);
  }, []);

  useEffect(() => {
    if (!result) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        // Peel one layer at a time: full-diff view first, then the cards.
        setDiffView((d) => {
          if (d) return null;
          setResult(null);
          return null;
        });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [result]);

  const openDiff = useCallback(async (a: BestOfNAttempt, prompt: string) => {
    try {
      const d = await window.api.background.diff(a.taskId);
      setDiffView({
        taskId: a.taskId,
        prompt,
        branch: d.branch,
        shortstat: d.shortstat,
        diff: d.diff,
        mergeable: a.status === 'completed' && a.filesChanged > 0,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const merge = useCallback(async (attempt: BestOfNAttempt) => {
    setMerging(attempt.taskId);
    try {
      await window.api.background.merge(attempt.taskId);
      toast.success(`Merged attempt branch ${attempt.branch ?? attempt.taskId.slice(0, 8)}.`);
      setResult(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMerging(null);
    }
  }, []);

  if (!result) return null;

  return (
    <div
      className="fixed inset-0 z-[950] grid place-items-center bg-black/55"
      onClick={() => setResult(null)}
      role="dialog"
      aria-label="Best-of-N results"
    >
      <div
        className="vlm-popover-card flex max-h-[78vh] w-[640px] max-w-[92vw] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border-faint)] px-4 py-3">
          <Trophy size={14} className="shrink-0 text-[var(--accent,var(--text-secondary))]" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-text-primary">Best of {result.attempts.length}</div>
            <div className="truncate text-[11.5px] text-text-muted" title={result.prompt}>{result.prompt}</div>
          </div>
          <button
            type="button"
            className="grid h-6 w-6 shrink-0 place-items-center rounded hover:bg-[var(--bg-elevated)]"
            onClick={() => setResult(null)}
            aria-label="Close"
          >
            <X size={13} />
          </button>
        </div>

        <div className="flex flex-col gap-2 overflow-y-auto p-3">
          {result.attempts.map((a, i) => (
            <div
              key={a.taskId}
              className="rounded-xl border border-[var(--vlm-soft-border)] bg-[var(--vlm-soft-bg)] px-3.5 py-3"
              style={a.winner ? { borderLeft: '2px solid var(--accent, var(--text-primary))' } : undefined}
            >
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] text-text-muted">#{i + 1}</span>
                <span className="font-mono text-[15px] font-semibold tabular-nums text-text-primary">
                  {a.score > 0 ? a.score.toFixed(1) : '—'}
                </span>
                <span className="font-mono text-[11px] text-text-tertiary">
                  {a.filesChanged} files · +{a.insertions} −{a.deletions}
                </span>
                <span className="min-w-0 flex-1" />
                {a.status !== 'completed' && (
                  <span className="font-mono text-[10.5px] uppercase text-[var(--danger)]">{a.status}</span>
                )}
                {a.branch && (
                  <button
                    type="button"
                    onClick={() => void openDiff(a, result.prompt)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--vlm-soft-border)] px-3 text-[11.5px] text-text-secondary hover:bg-[var(--vlm-soft-bg-hover)]"
                    title="Review the full diff"
                  >
                    <FileDiff size={12} aria-hidden />
                    Diff
                  </button>
                )}
                {a.status === 'completed' && a.filesChanged > 0 && (
                  <button
                    type="button"
                    disabled={merging !== null}
                    onClick={() => void merge(a)}
                    className={
                      a.winner
                        ? 'inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--accent,var(--text-primary))] px-3 text-[11.5px] font-medium text-[var(--bg-base)] disabled:opacity-50'
                        : 'inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--vlm-soft-border)] px-3 text-[11.5px] text-text-secondary hover:bg-[var(--vlm-soft-bg-hover)] disabled:opacity-50'
                    }
                  >
                    <GitMerge size={12} aria-hidden />
                    {merging === a.taskId ? 'Merging…' : 'Merge'}
                  </button>
                )}
              </div>
              {a.rationale && (
                <div
                  className="mt-1.5 text-[12.5px] italic leading-relaxed text-text-tertiary"
                  style={{ fontFamily: "'Newsreader Variable', Georgia, serif" }}
                >
                  {a.rationale}
                </div>
              )}
              {a.diffPreview && (
                <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-black/25 p-2.5 font-mono text-[10.5px] leading-relaxed text-text-tertiary">
                  {a.diffPreview}
                </pre>
              )}
            </div>
          ))}
        </div>
      </div>
      {diffView && (
        <TaskDiffOverlay
          data={diffView}
          onClose={() => setDiffView(null)}
          onMerged={() => {
            setDiffView(null);
            setResult(null);
          }}
        />
      )}
    </div>
  );
}
