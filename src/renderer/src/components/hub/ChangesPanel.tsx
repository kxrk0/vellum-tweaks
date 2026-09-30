import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronRight, FileCode, GitBranch, GitCommitHorizontal, Github, Undo2, Eye, Plus, Minus, Layers, Loader2, MessageSquarePlus, RefreshCw, ScanSearch, Sparkles } from 'lucide-react';
import { useGitConnection } from '@/stores/git-connection';
import { useChat } from '@/stores/chat';
import { useGit } from '@/stores/git';
import { confirm as confirmDialog } from '@/components/ConfirmDialog';
import { peekFile } from '@/lib/file-peek';
import { FilePath } from '@/components/FilePath';
import { numberHunkLines, splitDiffByFile, splitHunks, type FileDiff, type NumberedHunkLine } from '@shared/hunk-split';
import { AnnotatedDiff } from './AnnotatedDiff';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { pluralKey, useT } from '@/i18n';
import { sendReviewNotes, startLocalReview } from '@/lib/pr-review';
import { CHANGES_SCOPE, useReviewNotes } from '@/stores/review-notes';
import type { IntentGroupResult, OutgoingCommits } from '@shared/types';

type SectionKind = 'staged' | 'unstaged' | 'untracked';

/**
 * ChangesPanel — the rail's git tab: the working tree as a reviewable diff
 * (Cursor's Changes panel). Header shows the uncommitted count + total
 * +added/−removed; each file folds open to its hunks with unmodified runs
 * collapsed. Diff text comes from the existing git:get-diff IPC and is
 * re-fetched whenever the status poller broadcasts a change.
 */


const UNTRACKED_MARKER = '@@ new file @@';
/** Rows drawn before the list folds. See `showAllFiles` below. */
const FILE_ROW_CAP = 300;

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
  // git reports an untracked DIRECTORY as one entry with a trailing slash
  // (`node_modules/`). There is no file to read and no diff to show; saying
  // so beats a failed read that reads as an empty new file.
  const isUntrackedDir = isUntracked && file.path.endsWith('/');
  const [untrackedLines, setUntrackedLines] = useState<string[] | null>(null);
  useEffect(() => {
    if (!open || !isUntracked || isUntrackedDir || untrackedLines !== null) return;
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
  }, [open, isUntracked, isUntrackedDir, untrackedLines, file.path]);

  // A new file is all additions from line 1; numbered here so its lines take
  // notes the same way a hunk's do. The capped tail marker is not a line.
  const untrackedNumbered = useMemo<NumberedHunkLine[] | null>(() => {
    if (!isUntracked || !untrackedLines || untrackedLines[0] === UNTRACKED_MARKER) return null;
    return untrackedLines
      .filter((l) => l.startsWith('+'))
      .map((text, i) => ({ text, kind: 'add' as const, newLine: i + 1, oldLine: null }));
  }, [isUntracked, untrackedLines]);

  const displayLines = isUntrackedDir
    ? ['@@ untracked folder @@']
    : isUntracked && untrackedLines
      ? untrackedLines
      : file.lines;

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
        <FilePath path={file.path} className="min-w-0 flex-1" />
        {isUntracked ? (
          // An untracked file has no diff yet — `git diff` omits it, so the
          // 0/0 this row used to print was not a count of nothing, it was the
          // absence of a count wearing a count's clothes. It said +0 −0 for a
          // 400-line file (user screenshot 2026-09-15).
          <span className="vlm-changes-new">{tt('changes.newFile')}</span>
        ) : (
          <>
            <span className="vlm-changes-plus">+{file.added}</span>
            <span className="vlm-changes-minus">−{file.removed}</span>
          </>
        )}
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
            title={tt('changes.stageHint')}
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
              <AnnotatedDiff scope={CHANGES_SCOPE} path={file.path} lines={numberHunkLines(hunk)} />
            </div>
          ))}
        </div>
      )}
      {open && hunks.length === 0 && untrackedNumbered && (
        <AnnotatedDiff scope={CHANGES_SCOPE} path={file.path} lines={untrackedNumbered} />
      )}
      {open && hunks.length === 0 && !untrackedNumbered && (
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
 * The notes left on diff lines, waiting to go to the agent as one review.
 * Absent until there is one: a bar that reads "0 notes" is a label for an
 * empty drawer. Sending waits for the agent to be free, like every other
 * way into a turn from this panel.
 */
function ReviewNotesBar() {
  const tt = useT();
  const count = useReviewNotes((s) => Object.values(s.notes).filter((n) => n.scope === CHANGES_SCOPE).length);
  const clear = useReviewNotes((s) => s.clear);
  const agentBusy = useChat((s) => s.busy);
  if (count === 0) return null;
  return (
    <div className="vlm-review-notes-bar" role="status">
      <span className="min-w-0 flex-1 truncate">{tt(pluralKey('review.notes', count), { count })}</span>
      <button type="button" className="vlm-review-notes-clear" onClick={() => clear(CHANGES_SCOPE)}>
        {tt('review.notesClear')}
      </button>
      <button type="button" className="vlm-rail-open-btn" onClick={sendReviewNotes} disabled={agentBusy}>
        {tt('review.notesSend')}
      </button>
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

/**
 * SyncActions — the gap between this branch and its upstream, and the two
 * ways to close it.
 *
 * The numbers were already polled and shown nowhere; without them Push was a
 * button you pressed to find out whether there was anything to push. Pull is
 * hidden when there is nothing behind, because an offered action that does
 * nothing teaches people to ignore the row.
 */
/** Hand what is in the tree to a background task that continues it: the
 *  composer gets the command, the user writes what the task should do. */
function ContinueInBackground() {
  const tt = useT();
  const status = useGit((s) => s.status);
  const dirty = (status?.files?.length ?? 0) > 0;
  if (!dirty) return null;
  return (
    <button
      type="button"
      className="vlm-changes-act"
      onClick={() => window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: '/continue-bg --with-changes ' } }))}
      title={tt('changes.continueBg')}
      aria-label={tt('changes.continueBg')}
    >
      <Layers size={13} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

function SyncActions() {
  const tt = useT();
  const status = useGit((s) => s.status);
  const connection = useGitConnection((s) => s.connection);
  const [busy, setBusy] = useState<'pull' | 'push' | 'fetch' | null>(null);

  const ahead = status?.ahead ?? 0;
  const behind = status?.behind ?? 0;
  const hasRemote = (connection?.remotes.length ?? 0) > 0;
  if (!status) return null;
  // A repository with no remote has no gap to show and one thing to offer.
  // Saying nothing here is what made "where do I push this?" a trip through
  // the terminal.
  if (!hasRemote) {
    if (!connection?.isRepo) return null;
    return (
      <button
        type="button"
        className="vlm-changes-act"
        onClick={() => window.dispatchEvent(new CustomEvent('vlm:publish-repo'))}
        title={tt('git.publish')}
        aria-label={tt('git.publish')}
      >
        <Github size={13} strokeWidth={1.75} aria-hidden />
      </button>
    );
  }

  /**
   * The action that makes the other two appear.
   *
   * `git status` reports ahead/behind against the LOCAL copy of the remote
   * ref, which only moves when something fetches — and nothing in this app
   * ever did. So `behind` sat at 0 whatever origin was doing, and the Pull
   * chip, which only renders when `behind > 0`, could essentially never
   * appear on its own. `git.fetch` was handled in main, bridged, typed, and
   * called by nobody.
   *
   * Always visible when a remote exists, for the same reason: it is the one
   * control whose result decides whether the others are shown.
   */
  const fetchFromOrigin = async (): Promise<void> => {
    setBusy('fetch');
    try {
      const { behind } = await window.api.git.fetch();
      toast.success(
        behind > 0 ? tt('git.fetchedBehind', { count: behind }) : tt('git.fetchedUpToDate')
      );
      void useGitConnection.getState().refresh(true);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const run = async (kind: 'pull' | 'push'): Promise<void> => {
    setBusy(kind);
    try {
      if (kind === 'pull') {
        await window.api.git.pull();
        toast.success(tt('git.pulled'));
      } else {
        const res = await window.api.git.push();
        toast.success(tt('git.pushed', { branch: res.branch }));
      }
      void useGitConnection.getState().refresh(true);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button
        type="button"
        className="vlm-changes-act"
        onClick={() => void fetchFromOrigin()}
        disabled={busy !== null}
        title={tt('git.fetch')}
        aria-label={tt('git.fetch')}
      >
        {busy === 'fetch' ? (
          <Loader2 size={12} className="animate-spin" aria-hidden />
        ) : (
          <RefreshCw size={12} strokeWidth={1.75} aria-hidden />
        )}
      </button>
      {behind > 0 && (
        <button
          type="button"
          className="vlm-changes-act"
          onClick={() => void run('pull')}
          disabled={busy !== null}
          title={tt('git.behind', { count: behind })}
          aria-label={tt('git.behind', { count: behind })}
        >
          {busy === 'pull' ? (
            <Loader2 size={12} className="animate-spin" aria-hidden />
          ) : (
            <ArrowDownToLine size={12} strokeWidth={1.75} aria-hidden />
          )}
          <span className="vlm-changes-act-count">{behind}</span>
        </button>
      )}
      {ahead > 0 && (
        <button
          type="button"
          className="vlm-changes-act"
          onClick={() => void run('push')}
          disabled={busy !== null}
          title={tt('git.ahead', { count: ahead })}
          aria-label={tt('git.ahead', { count: ahead })}
        >
          {busy === 'push' ? (
            <Loader2 size={12} className="animate-spin" aria-hidden />
          ) : (
            <ArrowUpFromLine size={12} strokeWidth={1.75} aria-hidden />
          )}
          <span className="vlm-changes-act-count">{ahead}</span>
        </button>
      )}
    </>
  );
}

/**
 * CommitComposer — the message and the act, in the panel that shows what is
 * being committed.
 *
 * The Source Control register everyone already knows (a box, then a button),
 * in this app's own language: one surface, hairline edges, the strongest ink
 * as the primary rather than a product blue. The rule for what gets committed
 * is git's own and needs no switch: something staged means commit exactly
 * that, nothing staged means commit everything tracked.
 */
function CommitComposer({
  stagedCount,
  changeCount,
  onCommitted
}: {
  stagedCount: number;
  changeCount: number;
  onCommitted: () => void;
}) {
  const tt = useT();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'commit' | 'push' | 'write' | 'ship' | null>(null);
  const [menu, setMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  const addAll = stagedCount === 0;

  const write = async (): Promise<void> => {
    setBusy('write');
    try {
      // The generator reads the STAGED diff and throws on an empty one, so a
      // tree with nothing staged is staged first — the same set the Commit
      // button below would take.
      if (addAll) await window.api.git.stageAll();
      setMessage(await window.api.git.generateCommitMessage());
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const commit = async (thenPush: boolean): Promise<void> => {
    const text = message.trim();
    if (!text) return;
    setMenu(false);
    setBusy('commit');
    try {
      const res = await window.api.git.commit({ message: text, addAll });
      setMessage('');
      toast.success(tt('changes.committed', { hash: res.hash.slice(0, 8) }));
      if (thenPush) {
        setBusy('push');
        const pushed = await window.api.git.push();
        toast.success(tt('git.pushed', { branch: pushed.branch }));
      }
      void useGitConnection.getState().refresh(true);
      onCommitted();
    } catch (err) {
      toast.error(unwrapIpcError(err));
      // A commit that landed and a push that did not is still a commit: the
      // panel has to catch up either way.
      onCommitted();
    } finally {
      setBusy(null);
    }
  };

  /**
   * Ship — commit, push and open a draft PR in one action.
   *
   * The whole thing existed in main and nothing could reach it. It is offered
   * only when the connection can actually carry it out: a `gh` that is
   * installed and signed in, and a remote to push to. A menu item that fails
   * on click teaches nothing.
   */
  const conn = useGitConnection((st) => st.connection);
  const canShip = Boolean(
    conn?.github.cliInstalled && conn.github.login && conn.remotes.length > 0
  );

  const ship = async (): Promise<void> => {
    const text = message.trim();
    if (!text) return;
    setMenu(false);
    setBusy('ship');
    try {
      const res = await window.api.pr.ship({ message: text });
      setMessage('');
      toast.success(tt('changes.shipped', { number: String(res.number), branch: res.branch }));
      // The main window routes http(s) to the OS browser.
      window.open(res.url, '_blank');
      void useGitConnection.getState().refresh(true);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
      // A ship that failed at the PR step still committed and pushed, so the
      // panel has to catch up either way.
      onCommitted();
    }
  };

  if (changeCount === 0) return null;

  return (
    <div className="vlm-commit" ref={wrapRef}>
      <div className="vlm-commit-field">
        <textarea
          className="vlm-commit-input"
          rows={2}
          value={message}
          placeholder={tt('changes.messagePlaceholder')}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void commit(false);
            }
          }}
          spellCheck={false}
        />
        <button
          type="button"
          className="vlm-commit-write"
          onClick={() => void write()}
          disabled={busy !== null}
          title={tt('changes.generateMessage')}
          aria-label={tt('changes.generateMessage')}
        >
          {busy === 'write' ? (
            <Loader2 size={12} className="animate-spin" aria-hidden />
          ) : (
            <Sparkles size={12} strokeWidth={1.8} aria-hidden />
          )}
        </button>
      </div>
      <div className="vlm-commit-actions">
        <button
          type="button"
          className="vlm-commit-go"
          title={tt('changes.commitHint')}
          onClick={() => void commit(false)}
          disabled={busy !== null || message.trim().length === 0}
        >
          {busy === 'commit' || busy === 'push' || busy === 'ship' ? (
            <Loader2 size={12} className="animate-spin" aria-hidden />
          ) : (
            <GitCommitHorizontal size={12} strokeWidth={1.9} aria-hidden />
          )}
          {addAll ? tt('changes.commitAll', { count: changeCount }) : tt('changes.commit', { count: stagedCount })}
        </button>
        <button
          type="button"
          className="vlm-commit-more"
          onClick={() => setMenu((v) => !v)}
          disabled={busy !== null || message.trim().length === 0}
          aria-haspopup="menu"
          aria-expanded={menu}
          aria-label={tt('changes.moreCommitActions')}
        >
          <ChevronDown size={12} strokeWidth={2} aria-hidden />
        </button>
        {menu && (
          <div className="vlm-commit-menu" role="menu">
            <button type="button" role="menuitem" title={tt('changes.commitAndPushHint')} onClick={() => void commit(true)}>
              {tt('changes.commitAndPush')}
            </button>
            {canShip && (
              <button type="button" role="menuitem" title={tt('changes.shipHint')} onClick={() => void ship()}>
                {tt('changes.ship')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** How long ago, in the shortest true form. A commit list is read as a
 *  sequence, so the age only has to separate today from last week. */
function shortAge(ts: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

/**
 * OutgoingSection — the commits this branch has and its upstream does not.
 *
 * "2 ahead" is a number you have to trust; these are the two commits it
 * stands for, which is what decides whether pushing is the right move. A
 * branch that tracks nothing gets the one action that applies instead of an
 * empty list.
 */
function OutgoingSection({ statusKey }: { statusKey: string }) {
  const tt = useT();
  const connection = useGitConnection((s) => s.connection);
  const [data, setData] = useState<OutgoingCommits | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void window.api.git
      .outgoing(20)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setData(null); });
    return () => { cancelled = true; };
  }, [statusKey]);

  const hasRemote = (connection?.remotes.length ?? 0) > 0;
  if (!hasRemote || !data) return null;

  const push = async (): Promise<void> => {
    setBusy(true);
    try {
      // A branch with no upstream needs one; -u is the difference between
      // publishing a branch and pushing to one.
      const res = await window.api.git.push();
      toast.success(tt('git.pushed', { branch: res.branch }));
      void useGitConnection.getState().refresh(true);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data.upstream) {
    return (
      <div className="vlm-outgoing">
        <div className="vlm-changes-group vlm-changes-group--row">
          <span className="min-w-0 flex-1 truncate">{tt('changes.noUpstream')}</span>
          <button
            type="button"
            className="vlm-changes-hunk-btn"
            onClick={() => void push()}
            disabled={busy}
            title={tt('changes.publishBranch')}
            aria-label={tt('changes.publishBranch')}
          >
            {busy ? <Loader2 size={11} className="animate-spin" aria-hidden /> : <ArrowUpFromLine size={11} strokeWidth={2} aria-hidden />}
          </button>
        </div>
      </div>
    );
  }

  if (data.commits.length === 0) return null;

  return (
    <div className="vlm-outgoing">
      <div className="vlm-changes-group vlm-changes-group--row">
        <button
          type="button"
          className="vlm-changes-foldall"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={tt('changes.outgoing', { count: data.commits.length })}
        >
          <ChevronRight
            size={12}
            className={`transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
            aria-hidden
          />
        </button>
        <span className="min-w-0 flex-1 truncate">
          {tt('changes.outgoing', { count: data.commits.length })}
        </span>
        <button
          type="button"
          className="vlm-changes-hunk-btn"
          onClick={() => void push()}
          disabled={busy}
          title={tt('git.pushed', { branch: data.upstream })}
          aria-label={tt('changes.publishBranch')}
        >
          {busy ? <Loader2 size={11} className="animate-spin" aria-hidden /> : <ArrowUpFromLine size={11} strokeWidth={2} aria-hidden />}
        </button>
      </div>
      {open && (
        <ul className="vlm-outgoing-list">
          {data.commits.map((c) => (
            <li key={c.hash} className="vlm-outgoing-row" title={`${c.subject}\n${c.author}`}>
              <span className="vlm-outgoing-dot" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{c.subject}</span>
              <span className="vlm-outgoing-age">{shortAge(c.ts)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChangesPanel() {
  const tt = useT();
  const agentBusy = useChat((s) => s.busy);
  const status = useGit((s) => s.status);
  const polled = useGit((s) => s.polled);
  // The diff and the folder it was read FROM, together. They used to be two
  // plain strings in component state, and the store that clears on a project
  // change (`useChat.setWorkspaceRoot` nulls the git status) could not reach
  // them — so switching into an older session showed the PREVIOUS project's
  // files under this project's name, with this project's count above them
  // (user screenshot 2026-09-15). A diff is only ever read under the root it
  // was fetched for; under any other root it is simply not there.
  const [diff, setDiff] = useState<{
    root: string;
    unstaged: string;
    staged: string;
    /** The fetch itself failed. Distinct from an empty diff: git not
     *  answering and a working tree with nothing in it look identical once
     *  both become `''`, and the panel then renders a clean repository over a
     *  `git diff` that never ran. */
    failed?: boolean;
  }>({
    root: '',
    unstaged: '',
    staged: '',
  });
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
  //
  // The key every fetch in this panel hangs off carries the REPOSITORY, not
  // just the working tree: switching projects keeps the branch name and the
  // file count identical often enough (two clean clones, two `main`s) that the
  // panel went on showing the previous repo's diff and outgoing list.
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const root = workspaceRoot ?? '';
  const statusKey = `${root}:${status?.branch ?? ''}:${status?.files.length ?? 0}:${refreshTick}`;
  const raw = diff.root === root ? diff.unstaged : '';
  const stagedRaw = diff.root === root ? diff.staged : '';
  const diffFailed = diff.root === root && diff.failed === true;
  useEffect(() => {
    let cancelled = false;
    // Both sides land together, tagged with the root they describe. Two
    // separate setStates meant a render where one half was this repository
    // and the other half was the last one.
    const forRoot = root;
    void Promise.all([window.api.git.getUnstagedDiff(), window.api.git.getStagedDiff()])
      .then(([unstaged, staged]) => {
        if (!cancelled) setDiff({ root: forRoot, unstaged, staged });
      })
      .catch(() => {
        // Not a clean tree — a diff that could not be read. The status poller
        // still reports N changed files above, so swallowing this rendered a
        // count with nothing under it.
        if (!cancelled) setDiff({ root: forRoot, unstaged: '', staged: '', failed: true });
      });
    return () => { cancelled = true; };
    // `root` is inside statusKey; naming it again would refetch on the same value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey]);

  // Bare `git diff` omits untracked files entirely, but the status poller
  // counts them — merge them in as synthetic "new file" sections.
  const unstagedFiles = useMemo(() => {
    const fromDiff = splitDiffByFile(raw);
    const seen = new Set(fromDiff.map((f) => f.path));
    const untracked = (status?.files ?? [])
      .filter((f) => f.status === '??' && !seen.has(f.path))
      .map((f): FileDiff => ({ path: f.path, added: 0, removed: 0, lines: [UNTRACKED_MARKER] }));
    return [...fromDiff, ...untracked];
  }, [raw, status]);
  const stagedFiles = useMemo(() => splitDiffByFile(stagedRaw), [stagedRaw]);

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

  /**
   * The panel draws a row per file and there is no ceiling on how many files
   * a working tree has. A sandbox with `node_modules` in it handed this list
   * 2,967 of them and the tab locked on open (user screenshot 2026-09-14).
   * The status side now collapses untracked directories, which is the real
   * fix; this is the floor under it, because a genuinely large change set is
   * a thing that happens. A fold, not a ceiling: the rest is one click away.
   */
  const [showAllFiles, setShowAllFiles] = useState(false);
  useEffect(() => { setShowAllFiles(false); }, [statusKey]);
  const shownUnstaged = showAllFiles ? unstagedFiles : unstagedFiles.slice(0, FILE_ROW_CAP);
  const restCount = unstagedFiles.length - shownUnstaged.length;

  const allFiles = [...stagedFiles, ...unstagedFiles];
  const totalAdded = allFiles.reduce((n, f) => n + f.added, 0);
  const totalRemoved = allFiles.reduce((n, f) => n + f.removed, 0);
  const changeCount = status?.files.length ?? 0;

  if (changeCount === 0) {
    // Three states, not one. A folder with no git in it was being told its
    // working tree was clean — which is not a smaller truth than "there is no
    // repository here", it is a different and false one, and it hid the one
    // action that would help.
    if (!polled) return <div className="vlm-rail-empty" />;
    if (!status) return <NoRepoEmpty />;
    // Clean is not empty: commits made and not yet pushed still live here, and
    // the panel used to hide them behind "nothing to commit" — the exact
    // moment pushing is the only thing left to do.
    return (
      <div className="vlm-changes">
        <div className="vlm-changes-toolbar">
          <GitBranch size={12} strokeWidth={1.75} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
          <span className="vlm-changes-toolbar-branch" title={status.branch}>{status.branch}</span>
          <div className="vlm-changes-toolbar-acts">
            <SyncActions />
          </div>
        </div>
        <OutgoingSection statusKey={statusKey} />
        <div className="vlm-rail-empty">{tt('rail.cleanTree')}</div>
      </div>
    );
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
      {/* Toolbar — branch context + the view toggle. Create Branch & Commit
          went 2026-09-14 (user call): committing belongs to the composer's
          own action, not to the panel that only reviews the diff. */}
      <div className="vlm-changes-toolbar">
        <GitBranch size={12} strokeWidth={1.75} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        <span className="vlm-changes-toolbar-branch" title={status?.branch ?? 'HEAD'}>
          {status?.branch ?? 'HEAD'}
        </span>
        <div className="vlm-changes-toolbar-acts">
          <ContinueInBackground />
          <SyncActions />
          <button
            type="button"
            className={`vlm-changes-hunk-btn ${byIntent ? 'is-active' : ''}`}
            onClick={() => setByIntent((v) => !v)}
            title={tt('review.viewIntent')}
            aria-label={tt('review.viewIntent')}
            aria-pressed={byIntent}
          >
            <Layers size={12} strokeWidth={1.75} aria-hidden />
          </button>
          {/* The agent reads this same diff and reports findings in the chat;
              nothing is edited until the user says to fix. */}
          <button
            type="button"
            className="vlm-changes-hunk-btn"
            onClick={() => startLocalReview(null)}
            disabled={changeCount === 0 || agentBusy}
            title={tt('review.askAgent')}
            aria-label={tt('review.askAgent')}
          >
            <ScanSearch size={12} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>
      <CommitComposer
        stagedCount={stagedFiles.length}
        changeCount={changeCount}
        onCommitted={() => setRefreshTick((n) => n + 1)}
      />
      {diffFailed && (
        <div className="vlm-rail-empty" role="status">
          {tt('rail.diffFailed')}
        </div>
      )}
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
        {(totalAdded > 0 || totalRemoved > 0) && (
          <>
            <span className="vlm-changes-plus">+{totalAdded}</span>
            <span className="vlm-changes-minus">−{totalRemoved}</span>
          </>
        )}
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
      <ReviewNotesBar />
      {byIntent && (
        grouping ? (
          <div className="vlm-changes-group">{tt('review.grouping')}</div>
        ) : groups && groups.groups.length > 0 ? (
          groups.groups.map((g, i) => {
            const inGroup = unstagedFiles.filter((f) => g.files.includes(f.path));
            // The size of a group is the size of its change, not the number of
            // files in it: one file of +400 and four of +1 are different piles
            // of work and read as "1" and "4". Every other row in this panel
            // states +added/−removed, so the group header was the one place
            // that counted the wrong thing. Summed from the files already
            // parsed, so it costs nothing.
            const gAdded = inGroup.reduce((n, f) => n + f.added, 0);
            const gRemoved = inGroup.reduce((n, f) => n + f.removed, 0);
            return (
              <div key={`${g.thesis}-${i}`}>
                <div className="vlm-changes-group vlm-changes-group--row">
                  <span className="min-w-0 flex-1 truncate" title={g.thesis}>{g.thesis}</span>
                  {gAdded > 0 || gRemoved > 0 ? (
                    <>
                      <span className="vlm-changes-plus">+{gAdded}</span>
                      <span className="vlm-changes-minus">−{gRemoved}</span>
                    </>
                  ) : (
                    <span className="vlm-changes-plus">{g.files.length}</span>
                  )}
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
      {!byIntent && shownUnstaged.map((f) => (
        <FileSection
          key={`u:${f.path}`}
          file={f}
          kind={f.lines.length === 1 && f.lines[0] === UNTRACKED_MARKER ? 'untracked' : 'unstaged'}
          forceOpen={bulkOpen}
          onChanged={() => setRefreshTick((n) => n + 1)}
        />
      ))}
      {!byIntent && restCount > 0 && (
        <button type="button" className="vlm-changes-more" onClick={() => setShowAllFiles(true)}>
          {tt('hub.showMore', { count: restCount })}
        </button>
      )}
      <OutgoingSection statusKey={statusKey} />
    </div>
  );
}
