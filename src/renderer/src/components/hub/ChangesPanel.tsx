import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode, Undo2 } from 'lucide-react';
import { useGit } from '@/stores/git';
import { confirm as confirmDialog } from '@/components/ConfirmDialog';
import { toast } from '@/lib/toast';
import { useT } from '@/i18n';

/**
 * ChangesPanel — the rail's git tab: the working tree as a reviewable diff
 * (Cursor's Changes panel). Header shows the uncommitted count + total
 * +added/−removed; each file folds open to its hunks with unmodified runs
 * collapsed. Diff text comes from the existing git:get-diff IPC and is
 * re-fetched whenever the status poller broadcasts a change.
 */

interface FileDiff {
  path: string;
  added: number;
  removed: number;
  /** Raw hunk lines (@@ blocks) for this file. */
  lines: string[];
}

function parseDiff(raw: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | null = null;
  for (const line of raw.split('\n')) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (m) {
      current = { path: m[2]!, added: 0, removed: 0, lines: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (/^(index |--- |\+\+\+ )/.test(line)) continue;
    current.lines.push(line);
    if (line.startsWith('+')) current.added++;
    else if (line.startsWith('-')) current.removed++;
  }
  return files;
}

function FileSection({ file, onDiscarded }: { file: FileDiff; onDiscarded(): void }) {
  const tt = useT();
  const [open, setOpen] = useState(false);

  const discard = async (e: React.MouseEvent): Promise<void> => {
    e.stopPropagation();
    const ok = await confirmDialog({
      title: tt('changes.discardTitle'),
      body: tt('changes.discardBody', { path: file.path }),
      confirmLabel: tt('changes.discardConfirm'),
      cancelLabel: tt('common.cancel'),
      danger: true,
    });
    if (!ok) return;
    try {
      await window.api.git.discardFile(file.path);
      toast.success(tt('changes.discarded', { path: file.path }));
      onDiscarded();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="vlm-changes-file">
      <button type="button" className="vlm-changes-file-head" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
        <FileCode size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{file.path}</span>
        <span className="vlm-changes-plus">+{file.added}</span>
        <span className="vlm-changes-minus">−{file.removed}</span>
        <span
          role="button"
          tabIndex={0}
          className="vlm-changes-discard"
          title={tt('changes.discardTitle')}
          aria-label={tt('changes.discardTitle')}
          onClick={(e) => void discard(e)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void discard(e as unknown as React.MouseEvent);
            }
          }}
        >
          <Undo2 size={11} strokeWidth={2} aria-hidden />
        </span>
      </button>
      {open && (
        <pre className="vlm-changes-diff">
          {file.lines.map((l, i) => (
            <span
              key={i}
              className={
                l.startsWith('+') ? 'vlm-changes-line-add'
                : l.startsWith('-') ? 'vlm-changes-line-del'
                : l.startsWith('@@') ? 'vlm-changes-line-hunk'
                : undefined
              }
            >
              {l + '\n'}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
}

export function ChangesPanel() {
  const tt = useT();
  const status = useGit((s) => s.status);
  const [raw, setRaw] = useState<string>('');
  // Bumped after a discard so the diff refreshes ahead of the 5s poller.
  const [refreshTick, setRefreshTick] = useState(0);

  // Re-fetch the diff whenever the 5s status poller reports movement —
  // file count or branch change both invalidate the current diff text.
  const statusKey = `${status?.branch ?? ''}:${status?.files.length ?? 0}:${refreshTick}`;
  useEffect(() => {
    let cancelled = false;
    void window.api.git.getDiff()
      .then((d) => { if (!cancelled) setRaw(d); })
      .catch(() => { if (!cancelled) setRaw(''); });
    return () => { cancelled = true; };
  }, [statusKey]);

  const files = useMemo(() => parseDiff(raw), [raw]);
  const totalAdded = files.reduce((n, f) => n + f.added, 0);
  const totalRemoved = files.reduce((n, f) => n + f.removed, 0);
  const changeCount = status?.files.length ?? files.length;

  if (changeCount === 0) {
    return <div className="vlm-rail-empty">{tt('rail.cleanTree')}</div>;
  }

  return (
    <div className="vlm-changes">
      <div className="vlm-changes-summary">
        <span className="min-w-0 flex-1 truncate">
          {tt('rail.uncommitted', { count: changeCount })}
        </span>
        <span className="vlm-changes-plus">+{totalAdded}</span>
        <span className="vlm-changes-minus">−{totalRemoved}</span>
      </div>
      {files.map((f) => (
        <FileSection key={f.path} file={f} onDiscarded={() => setRefreshTick((n) => n + 1)} />
      ))}
    </div>
  );
}
