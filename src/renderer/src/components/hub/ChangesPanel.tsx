import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, FileCode, GitBranch, Undo2, Eye, Plus, Minus, Layers, MessageSquarePlus } from 'lucide-react';
import { useGit } from '@/stores/git';
import { CommitAction } from '../chat/CommitAction';
import { confirm as confirmDialog } from '@/components/ConfirmDialog';
import { peekFile } from '@/lib/file-peek';
import { splitHunks } from '@shared/hunk-split';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';
import type { IntentGroupResult } from '@shared/types';

type SectionKind = 'staged' | 'unstaged' | 'untracked';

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
// Whole-file diffs can run to hundreds of lines — cap what lands in the
// composer so the draft stays scannable (the agent can read the file anyway).
const CHAT_DIFF_CAP = 160;

function diffForChat(lines: readonly string[]): string {
  if (lines.length <= CHAT_DIFF_CAP) return lines.join('\n');
  return [...lines.slice(0, CHAT_DIFF_CAP), `@@ … ${lines.length - CHAT_DIFF_CAP} more lines (truncated) @@`].join('\n');
}

function FileSection({ file, kind, onChanged, forceOpen }: { file: FileDiff; kind: SectionKind; onChanged(): void; forceOpen: boolean | null }) {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const onDiscarded = onChanged;

  const hunks = useMemo(
    () => (kind === 'untracked' ? [] : splitHunks(file.lines)),
    [file.lines, kind]
  );

  const applyHunk = async (hunk: string): Promise<void> => {
    try {
      if (kind === 'staged') await window.api.git.unstageHunk({ path: file.path, hunk });
      else await window.api.git.stageHunk({ path: file.path, hunk });
      onChanged();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  const discardHunk = async (hunk: string): Promise<void> => {
    const ok = await confirmDialog({
      title: tt('changes.discardHunkTitle'),
      body: tt('changes.discardHunkBody', { path: file.path }),
      confirmLabel: tt('changes.discardConfirm'),
      cancelLabel: tt('common.cancel'),
      danger: true,
    });
    if (!ok) return;
    try {
      await window.api.git.discardHunk({ path: file.path, hunk });
      onChanged();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  const stageWholeFile = async (e: React.MouseEvent): Promise<void> => {
    e.stopPropagation();
    try {
      await window.api.git.stageFile(file.path);
      onChanged();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };
  // Summary-row bulk fold: a non-null forceOpen overrides local state until
  // the user toggles this file individually again.
  useEffect(() => {
    if (forceOpen !== null) setOpen(forceOpen);
  }, [forceOpen]);

  // Untracked files carry no hunks (git diff omits them) — on first
  // expand, load the file body and present it as all-added lines.
  const isUntracked = kind === 'untracked';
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
      toast.error(unwrapIpcError(err));
    }
  };

  return (
    <div className="vlm-changes-file">
      <button type="button" className="vlm-changes-file-head" onClick={() => setOpen((o) => !o)}>
        {<ChevronRight size={12} className={`transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />}
        <FileCode size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
        <span className="vlm-truncate-left min-w-0 flex-1 truncate">{file.path}</span>
        <span className="vlm-changes-plus">+{file.added}</span>
        <span className="vlm-changes-minus">−{file.removed}</span>
        {!isUntracked && (
          <span
            role="button"
            tabIndex={0}
            className="vlm-changes-discard"
            title={tt('changes.hunkToChat')}
            aria-label={tt('changes.hunkToChat')}
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', {
                detail: { text: `${tt('changes.hunkPrompt', { path: file.path })}\n\`\`\`diff\n${diffForChat(file.lines)}\n\`\`\`\n` },
              }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', {
                  detail: { text: `${tt('changes.hunkPrompt', { path: file.path })}\n\`\`\`diff\n${diffForChat(file.lines)}\n\`\`\`\n` },
                }));
              }
            }}
          >
            <MessageSquarePlus size={11} strokeWidth={2} aria-hidden />
          </span>
        )}
        {isUntracked && (
          <span
            role="button"
            tabIndex={0}
            className="vlm-changes-discard"
            title={tt('changes.stageFile')}
            aria-label={tt('changes.stageFile')}
            onClick={(e) => void stageWholeFile(e)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void stageWholeFile(e as unknown as React.MouseEvent);
              }
            }}
          >
            <Plus size={11} strokeWidth={2} aria-hidden />
          </span>
        )}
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
        {kind !== 'staged' && (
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
        )}
      </button>
      {open && hunks.length > 0 && (
        <div>
          {hunks.map((hunk, hi) => (
            <div key={hi} className="vlm-changes-hunk">
              <div className="vlm-changes-hunk-bar">
                <span className="vlm-changes-line-hunk min-w-0 flex-1 truncate">
                  {hunk.split('\n', 1)[0]}
                </span>
                <button
                  type="button"
                  className="vlm-changes-hunk-btn"
                  title={tt('changes.hunkToChat')}
                  aria-label={tt('changes.hunkToChat')}
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', {
                      detail: { text: `${tt('changes.hunkPrompt', { path: file.path })}\n\`\`\`diff\n${hunk}\n\`\`\`\n` },
                    }));
                  }}
                >
                  <MessageSquarePlus size={11} strokeWidth={2} aria-hidden />
                </button>
                {kind === 'unstaged' && (
                  <button
                    type="button"
                    className="vlm-changes-hunk-btn"
                    title={tt('changes.discardHunkTitle')}
                    aria-label={tt('changes.discardHunkTitle')}
                    onClick={() => void discardHunk(hunk)}
                  >
                    <Undo2 size={11} strokeWidth={2} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  className="vlm-changes-hunk-btn"
                  title={kind === 'staged' ? tt('changes.unstageHunk') : tt('changes.stageHunk')}
                  aria-label={kind === 'staged' ? tt('changes.unstageHunk') : tt('changes.stageHunk')}
                  onClick={() => void applyHunk(hunk)}
                >
                  {kind === 'staged'
                    ? <Minus size={11} strokeWidth={2} aria-hidden />
                    : <Plus size={11} strokeWidth={2} aria-hidden />}
                </button>
              </div>
              <pre className="vlm-changes-diff">
                {hunk.split('\n').slice(1).map((l, i) => (
                  <span
                    key={i}
                    className={
                      l.startsWith('+') ? 'vlm-changes-line-add'
                      : l.startsWith('-') ? 'vlm-changes-line-del'
                      : undefined
                    }
                  >
                    {l + '\n'}
                  </span>
                ))}
              </pre>
            </div>
          ))}
        </div>
      )}
      {open && hunks.length === 0 && (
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

/**
 * What the Changes tab says when the folder has no repository.
 *
 * An empty state that only reports a condition leaves the reader where it
 * found them; this one carries the single action that resolves it. The button
 * borrows `vlm-rail-open-btn` rather than inventing a variant — the rail
 * already has exactly one pill affordance and a second would only be a
 * different-looking version of the same thing.
 */
function NoRepoEmpty() {
  const tt = useT();
  const [busy, setBusy] = useState(false);

  const init = async (): Promise<void> => {
    setBusy(true);
    try {
      await window.api.git.initRepo();
      // The poller picks the new repo up on its next tick; nothing to do here
      // beyond letting the button settle.
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="vlm-rail-empty">
      {tt('rail.noRepo')}
      <div className="mt-3">
        <button
          type="button"
          className="vlm-rail-open-btn"
          onClick={() => void init()}
          disabled={busy}
        >
          {busy ? tt('rail.initRepoBusy') : tt('rail.initRepo')}
        </button>
      </div>
    </div>
  );
}

export function ChangesPanel() {
  const tt = useT();
  const status = useGit((s) => s.status);
  const polled = useGit((s) => s.polled);
  const [raw, setRaw] = useState<string>('');
  // Bumped after a discard so the diff refreshes ahead of the 5s poller.
  const [refreshTick, setRefreshTick] = useState(0);
  // Bulk fold override: null = files keep their own state; true/false = all.
  const [bulkOpen, setBulkOpen] = useState<boolean | null>(null);
  // Intent grouping — the one thing the removed Review-changes modal did that
  // this panel did not: the fast model clusters the diff by PURPOSE, so a
  // twelve-file change reads as three theses instead of twelve file headers.
  // Best-effort: no key / model failure leaves the plain file list alone.
  const [byIntent, setByIntent] = useState(false);
  const [groups, setGroups] = useState<IntentGroupResult | null>(null);
  const [grouping, setGrouping] = useState(false);

  // Re-fetch both diff sides whenever the 5s status poller reports movement
  // (or a local action bumps refreshTick).
  const [stagedRaw, setStagedRaw] = useState<string>('');
  const statusKey = `${status?.branch ?? ''}:${status?.files.length ?? 0}:${refreshTick}`;
  useEffect(() => {
    let cancelled = false;
    void window.api.git.getUnstagedDiff()
      .then((d) => { if (!cancelled) setRaw(d); })
      .catch(() => { if (!cancelled) setRaw(''); });
    void window.api.git.getStagedDiff()
      .then((d) => { if (!cancelled) setStagedRaw(d); })
      .catch(() => { if (!cancelled) setStagedRaw(''); });
    return () => { cancelled = true; };
  }, [statusKey]);

  // Bare `git diff` omits untracked files entirely, but the status poller
  // counts them — merge them in as synthetic "new file" sections.
  const unstagedFiles = useMemo(() => {
    const fromDiff = parseDiff(raw);
    const seen = new Set(fromDiff.map((f) => f.path));
    const untracked = (status?.files ?? [])
      .filter((f) => f.status === '??' && !seen.has(f.path))
      .map((f): FileDiff => ({ path: f.path, added: 0, removed: 0, lines: [UNTRACKED_MARKER] }));
    return [...fromDiff, ...untracked];
  }, [raw, status]);
  const stagedFiles = useMemo(() => parseDiff(stagedRaw), [stagedRaw]);

  useEffect(() => {
    if (!byIntent) return;
    let cancelled = false;
    setGrouping(true);
    void window.api.git
      .groupDiffByIntent()
      .then((r) => { if (!cancelled) setGroups(r); })
      .catch(() => { if (!cancelled) setGroups(null); })
      .finally(() => { if (!cancelled) setGrouping(false); });
    return () => { cancelled = true; };
  }, [byIntent, statusKey]);

  const allFiles = [...stagedFiles, ...unstagedFiles];
  const totalAdded = allFiles.reduce((n, f) => n + f.added, 0);
  const totalRemoved = allFiles.reduce((n, f) => n + f.removed, 0);
  const changeCount = status?.files.length ?? allFiles.length;

  if (changeCount === 0) {
    // Three states, not one. A folder with no git in it was being told its
    // working tree was clean — which is not a smaller truth than "there is no
    // repository here", it is a different and false one, and it hid the one
    // action that would help.
    if (!polled) return <div className="vlm-rail-empty" />;
    if (!status) return <NoRepoEmpty />;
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
      toast.error(unwrapIpcError(err));
    }
  };

  return (
    <div className="vlm-changes">
      {/* Toolbar — branch context + the in-panel Create Branch & Commit
          (Cursor #38). CommitAction hides itself while the tree is clean. */}
      <div className="vlm-changes-toolbar">
        <GitBranch size={12} strokeWidth={1.75} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        <span className="vlm-changes-toolbar-branch">{status?.branch ?? 'HEAD'}</span>
        <div className="flex-1" />
        <button
          type="button"
          className={`vlm-changes-hunk-btn ${byIntent ? 'is-active' : ''}`}
          onClick={() => setByIntent((v) => !v)}
          title={tt('review.viewIntent')}
          aria-pressed={byIntent}
        >
          <Layers size={11} strokeWidth={2} aria-hidden />
        </button>
        <CommitAction />
      </div>
      <div className="vlm-changes-summary">
        <button
          type="button"
          className="vlm-changes-foldall"
          onClick={() => setBulkOpen((v) => (v === true ? false : true))}
          aria-label={tt('changes.foldAll')}
          title={tt('changes.foldAll')}
        >
          {<ChevronRight size={12} className={`transition-transform duration-150 motion-reduce:transition-none ${bulkOpen === true ? 'rotate-90' : ''}`} aria-hidden />}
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
      {byIntent && (
        grouping ? (
          <div className="vlm-changes-group">{tt('review.grouping')}</div>
        ) : groups && groups.groups.length > 0 ? (
          groups.groups.map((g, i) => {
            const inGroup = unstagedFiles.filter((f) => g.files.includes(f.path));
            return (
              <div key={`${g.thesis}-${i}`}>
                <div className="vlm-changes-group vlm-changes-group--row">
                  <span className="min-w-0 flex-1 truncate" title={g.thesis}>{g.thesis}</span>
                  <span className="vlm-changes-plus">{g.files.length}</span>
                </div>
                {inGroup.map((f) => (
                  <FileSection
                    key={`g:${g.thesis}:${f.path}`}
                    file={f}
                    kind={f.lines.length === 1 && f.lines[0] === UNTRACKED_MARKER ? 'untracked' : 'unstaged'}
                    forceOpen={bulkOpen}
                    onChanged={() => setRefreshTick((n) => n + 1)}
                  />
                ))}
              </div>
            );
          })
        ) : (
          <div className="vlm-changes-group">{tt('review.groupingUnavailable')}</div>
        )
      )}
      {!byIntent && stagedFiles.length > 0 && (
        <>
          <div className="vlm-changes-group vlm-changes-group--row">
            <span className="min-w-0 flex-1 truncate">{tt('changes.stagedGroup', { count: stagedFiles.length })}</span>
            <button
              type="button"
              className="vlm-changes-hunk-btn"
              title={tt('changes.unstageAll')}
              aria-label={tt('changes.unstageAll')}
              onClick={() => {
                void window.api.git.unstageAll()
                  .then(() => setRefreshTick((n) => n + 1))
                  .catch((err) => toast.error(unwrapIpcError(err)));
              }}
            >
              <Minus size={11} strokeWidth={2} aria-hidden />
            </button>
          </div>
          {stagedFiles.map((f) => (
            <FileSection
              key={`s:${f.path}`}
              file={f}
              kind="staged"
              forceOpen={bulkOpen}
              onChanged={() => setRefreshTick((n) => n + 1)}
            />
          ))}
          <div className="vlm-changes-group">{tt('changes.unstagedGroup')}</div>
        </>
      )}
      {!byIntent && unstagedFiles.map((f) => (
        <FileSection
          key={`u:${f.path}`}
          file={f}
          kind={f.lines.length === 1 && f.lines[0] === UNTRACKED_MARKER ? 'untracked' : 'unstaged'}
          forceOpen={bulkOpen}
          onChanged={() => setRefreshTick((n) => n + 1)}
        />
      ))}
    </div>
  );
}
