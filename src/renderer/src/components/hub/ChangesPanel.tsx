import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode, Undo2, Eye } from 'lucide-react';
import { useGit } from '@/stores/git';
import { confirm as confirmDialog } from '@/components/ConfirmDialog';
import { peekFile } from '@/lib/file-peek';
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

const UNTRACKED_MARKER = '@@ new file @@';
const UNTRACKED_PREVIEW_CAP = 400;

function FileSection({ file, onDiscarded, forceOpen }: { file: FileDiff; onDiscarded(): void; forceOpen: boolean | null }) {
  const tt = useT();
  const [open, setOpen] = useState(false);
  // Summary-row bulk fold: a non-null forceOpen overrides local state until
  // the user toggles this file individually again.
  useEffect(() => {
    if (forceOpen !== null) setOpen(forceOpen);
  }, [forceOpen]);

  // Untracked files carry no hunks (git diff HEAD omits them) — on first
  // expand, load the file body and present it as all-added lines.
  const isUntracked = file.lines.length === 1 && file.lines[0] === UNTRACKED_MARKER;
  const [untrackedLines, setUntrackedLines] = useState<string[] | null>(null);
  useEffect(() => {
    if (!open || !isUntracked || untrackedLines !== null) return;
    let cancelled = false;
    void window.api.editor.openFile(file.path)
      .then((res) => {
        if (cancelled) return;
        const body = res.content.split('\n');
        const capped = body.slice(0, UNTRACKED_PREVIEW_CAP).map((l) => `+${l}`);
        if (body.length > UNTRACKED_PREVIEW_CAP) {
          capped.push(`@@ … ${body.length - UNTRACKED_PREVIEW_CAP} more lines @@`);
        }
        setUntrackedLines(capped);
      })
      .catch(() => { if (!cancelled) setUntrackedLines([UNTRACKED_MARKER]); });
    return () => { cancelled = true; };
  }, [open, isUntracked, untrackedLines, file.path]);

  const displayLines = isUntracked && untrackedLines ? untrackedLines : file.lines;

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
          title={tt('changes.peek')}
          aria-label={tt('changes.peek')}
          onClick={(e) => { e.stopPropagation(); peekFile(file.path); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); peekFile(file.path); }
          }}
        >
          <Eye size={11} strokeWidth={2} aria-hidden />
        </span>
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
          {displayLines.map((l, i) => (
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
  // Bulk fold override: null = files keep their own state; true/false = all.
  const [bulkOpen, setBulkOpen] = useState<boolean | null>(null);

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

  // `git diff HEAD` omits untracked files entirely, but the status poller
  // counts them — without this merge a brand-new file shows in the count
  // yet never appears in the list. Untracked entries get a synthetic
  // "new file" section (no hunks; discard still works — it deletes).
  const files = useMemo(() => {
    const fromDiff = parseDiff(raw);
    const seen = new Set(fromDiff.map((f) => f.path));
    const untracked = (status?.files ?? [])
      .filter((f) => f.status === '??' && !seen.has(f.path))
      .map((f): FileDiff => ({ path: f.path, added: 0, removed: 0, lines: ['@@ new file @@'] }));
    return [...fromDiff, ...untracked];
  }, [raw, status]);
  const totalAdded = files.reduce((n, f) => n + f.added, 0);
  const totalRemoved = files.reduce((n, f) => n + f.removed, 0);
  const changeCount = status?.files.length ?? files.length;

  if (changeCount === 0) {
    return <div className="vlm-rail-empty">{tt('rail.cleanTree')}</div>;
  }

  const discardAll = async (): Promise<void> => {
    const first = await confirmDialog({
      title: tt('changes.discardAllTitle'),
      body: tt('changes.discardAllBody', { count: changeCount }),
      confirmLabel: tt('changes.discardConfirm'),
      cancelLabel: tt('common.cancel'),
      danger: true,
    });
    if (!first) return;
    // Double confirmation — this deletes untracked files and directories too.
    const second = await confirmDialog({
      title: tt('changes.discardAllTitle'),
      body: tt('changes.discardAllBody2'),
      confirmLabel: tt('changes.discardAllFinal'),
      cancelLabel: tt('common.cancel'),
      danger: true,
    });
    if (!second) return;
    try {
      await window.api.git.discardAll();
      toast.success(tt('changes.discardedAll'));
      setRefreshTick((n) => n + 1);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="vlm-changes">
      <div className="vlm-changes-summary">
        <button
          type="button"
          className="vlm-changes-foldall"
          onClick={() => setBulkOpen((v) => (v === true ? false : true))}
          aria-label={tt('changes.foldAll')}
          title={tt('changes.foldAll')}
        >
          {bulkOpen === true ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
        </button>
        <span className="min-w-0 flex-1 truncate">
          {tt('rail.uncommitted', { count: changeCount })}
        </span>
        <span className="vlm-changes-plus">+{totalAdded}</span>
        <span className="vlm-changes-minus">−{totalRemoved}</span>
        <span
          role="button"
          tabIndex={0}
          className="vlm-changes-discard vlm-changes-discard--summary"
          title={tt('changes.discardAllTitle')}
          aria-label={tt('changes.discardAllTitle')}
          onClick={() => void discardAll()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void discardAll(); }
          }}
        >
          <Undo2 size={11} strokeWidth={2} aria-hidden />
        </span>
      </div>
      {files.map((f) => (
        <FileSection
          key={f.path}
          file={f}
          forceOpen={bulkOpen}
          onDiscarded={() => setRefreshTick((n) => n + 1)}
        />
      ))}
    </div>
  );
}
