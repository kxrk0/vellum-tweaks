import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { PluggableList } from 'unified';
import {
  ChevronRight,
  Copy,
  Check,
  AlertTriangle,
  CircleSlash,
  Brain,
  Pencil,
  GitFork,
  RotateCcw,
  History,
  FileText,
  ChevronDown,
  Play,
  Edit2,
  X as XIcon,
  RefreshCw,
  Star
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { AssistantTurn, UserTurn } from '@/stores/chat';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { usePlan } from '@/stores/plan';
import { usePermissions } from '@/stores/permissions';
import { openSession } from './hub/ProjectsSection';
import { useSnapshots } from '@/stores/snapshots';
import { ToolCallCard } from './ToolCallCard';
import { ExploreGroup } from './chat/ExploreGroup';
import { segmentToolIds } from '@/lib/explore-tools';
import { SubagentRow } from './chat/SubagentRow';
import { useSubagents } from '@/stores/subagents';
import { useStarred } from '@/stores/starred';
import { MarkdownCodeBlock } from './chat/MarkdownCodeBlock';
import { host } from '@/lib/host';
import { toast } from '@/lib/toast';
import { approvedPlanPrompt } from '@/lib/plan-prompt';
import { splitMarkdownStable } from '@/lib/markdown-stream';
import { peekFile } from '@/lib/file-peek';
import { openReviewChanges } from './overlays/ReviewChangesOverlay';
import { computePlanView } from '@/lib/plan-turn';
import { parsePlan, type ParsedPlan } from '@/lib/parse-plan';
import { t, useT, pluralKey } from '@/i18n';

/**
 * Stable remark plugins array — hoisted to module scope so it never
 * re-allocates across renders. An inline `[remarkGfm]` literal forces
 * ReactMarkdown to re-derive its plugin chain on every render tick,
 * which was a measurable overhead on long streaming turns.
 */
const REMARK_PLUGINS: PluggableList = [remarkGfm];

/**
 * ReactMarkdown component overrides — hoisted to module scope so the
 * <ReactMarkdown> identity check sees the same `components` object on
 * every render. Inline `components={{...}}` allocates a new object per
 * render and breaks ReactMarkdown's internal memoization, which made
 * AssistantText re-parse the entire markdown tree on every parent tick
 * during streaming.
 *
 * Two variants:
 *   THINKING_MARKDOWN — collapsible "thought" block; uses cot-* classes.
 *   ANSWER_MARKDOWN   — primary assistant text; tighter typography.
 */
const ANSWER_MARKDOWN = {
  code({ children, className: cls }: { children?: React.ReactNode; className?: string }) {
    const isInline = !cls;
    if (isInline) {
      return <code className="vlm-md-inline-code">{children}</code>;
    }
    // react-markdown nests a string inside <code> for fenced blocks.
    // `cls` is `language-<lang>`; pull it out for Shiki. children may be
    // an array — concatenate text nodes defensively.
    const lang = cls?.replace(/^language-/, '');
    const codeText = Array.isArray(children)
      ? children.map((c) => (typeof c === 'string' ? c : '')).join('')
      : typeof children === 'string'
        ? children
        : '';
    return <MarkdownCodeBlock code={codeText.replace(/\n$/, '')} lang={lang} />;
  },
  a({ children, href }: { children?: React.ReactNode; href?: string }) {
    return (
      <a
        href={href}
        className="vlm-md-link"
        target="_blank"
        rel="noreferrer"
        onClick={(e: React.MouseEvent) => {
          // Electron renderer's webPreferences.webSecurity blocks direct
          // window-opens for cross-origin URLs. Route through main's shell.
          if (!href) return;
          // Allow chat:// / vellum:// deep links to use default routing.
          if (href.startsWith('http://') || href.startsWith('https://')) {
            e.preventDefault();
            host.send({ type: 'open-external', url: href });
          }
        }}
      >
        {children}
      </a>
    );
  },
  p({ children }: { children?: React.ReactNode }) {
    return <p className="vlm-md-p">{children}</p>;
  },
  ul({ children }: { children?: React.ReactNode }) {
    return <ul className="vlm-md-ul">{children}</ul>;
  },
  ol({ children }: { children?: React.ReactNode }) {
    return <ol className="vlm-md-ol">{children}</ol>;
  },
  li({ children }: { children?: React.ReactNode }) {
    return <li className="vlm-md-li">{children}</li>;
  },
  h1({ children }: { children?: React.ReactNode }) {
    return <h1 className="vlm-md-h vlm-md-h1">{children}</h1>;
  },
  h2({ children }: { children?: React.ReactNode }) {
    return <h2 className="vlm-md-h vlm-md-h2">{children}</h2>;
  },
  h3({ children }: { children?: React.ReactNode }) {
    return <h3 className="vlm-md-h vlm-md-h3">{children}</h3>;
  },
  h4({ children }: { children?: React.ReactNode }) {
    return <h4 className="vlm-md-h vlm-md-h4">{children}</h4>;
  },
  blockquote({ children }: { children?: React.ReactNode }) {
    return <blockquote className="vlm-md-blockquote">{children}</blockquote>;
  },
  hr() {
    return <hr className="vlm-md-hr" />;
  },
  strong({ children }: { children?: React.ReactNode }) {
    return <strong className="vlm-md-strong">{children}</strong>;
  },
  table({ children }: { children?: React.ReactNode }) {
    return (
      <div className="vlm-md-table-wrap">
        <table className="vlm-md-table">{children}</table>
      </div>
    );
  },
  th({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
    return <th className="vlm-md-th" style={style}>{children}</th>;
  },
  td({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
    return <td className="vlm-md-td" style={style}>{children}</td>;
  },
} as const;

const THINKING_MARKDOWN = {
  code({ children, className: cls }: { children?: React.ReactNode; className?: string }) {
    const isInline = !cls;
    if (isInline) {
      return (
        <code
          className="rounded bg-bg-elevated px-1 py-0.5 font-mono text-[11.5px] text-text-primary whitespace-nowrap"
          style={{ fontFamily: "'Geist Mono Variable', ui-monospace, monospace" }}
        >
          {children}
        </code>
      );
    }
    return (
      <div className="vlm-code-block my-2">
        <pre>
          <code className={cls}>{children}</code>
        </pre>
      </div>
    );
  },
  a({ children, href }: { children?: React.ReactNode; href?: string }) {
    return (
      <a
        href={href}
        className="text-text-secondary underline decoration-text-muted underline-offset-2 hover:decoration-text-secondary"
        onClick={(e: React.MouseEvent) => {
          e.preventDefault();
          if (!href) return;
          // Same routing as ANSWER_MARKDOWN — main's shell.openExternal
          // is the only path that actually launches the user's default
          // browser from inside Electron's renderer process.
          if (href.startsWith('http://') || href.startsWith('https://')) {
            host.send({ type: 'open-external', url: href });
          }
        }}
      >
        {children}
      </a>
    );
  },
  h1({ children }: { children?: React.ReactNode }) { return <h1 className="cot-heading">{children}</h1>; },
  h2({ children }: { children?: React.ReactNode }) { return <h2 className="cot-heading">{children}</h2>; },
  h3({ children }: { children?: React.ReactNode }) { return <h3 className="cot-heading cot-heading-sm">{children}</h3>; },
  h4({ children }: { children?: React.ReactNode }) { return <h4 className="cot-heading cot-heading-sm">{children}</h4>; },
  p({ children }: { children?: React.ReactNode }) { return <p className="cot-p">{children}</p>; },
  ul({ children }: { children?: React.ReactNode }) { return <ul className="cot-list cot-ul">{children}</ul>; },
  ol({ children }: { children?: React.ReactNode }) { return <ol className="cot-list cot-ol">{children}</ol>; },
  li({ children }: { children?: React.ReactNode }) { return <li className="cot-li">{children}</li>; },
  blockquote({ children }: { children?: React.ReactNode }) {
    return (
      <blockquote className="border-l-2 border-border-default pl-3 italic text-text-secondary">
        {children}
      </blockquote>
    );
  }
} as const;

/* === User bubble — right-aligned, hover reveals edit + fork actions = */

function UserMessageInner({ turn, turnIndex }: { turn: UserTurn; turnIndex: number }) {
  const tt = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(turn.text);
  const [copied, setCopied] = useState(false);
  const [rewindConfirm, setRewindConfirm] = useState(false);
  const [rewinding, setRewinding] = useState(false);
  const [forkConfirm, setForkConfirm] = useState(false);
  const [forking, setForking] = useState(false);
  const [snapshotConfirm, setSnapshotConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editTurnAt = useChat((s) => s.editTurnAt);
  const loadTurns = useChat((s) => s.loadTurns);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const getSnapshotForTurn = useSnapshots((s) => s.getSnapshotForTurn);
  const bootstrapSnapshots = useSnapshots((s) => s.bootstrap);
  // Exact-match: only show the snapshot marker when this turn has its own snapshot.
  const snapshotByChat = useSnapshots((s) => s.byChat);
  const exactSnapshot = activeChatId
    ? (snapshotByChat[activeChatId] ?? []).find((snap) => snap.turnIndex === turnIndex) ?? null
    : null;

  // Auto-size textarea on mount + content change.
  useEffect(() => {
    if (!editing || !textareaRef.current) return;
    const el = textareaRef.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing, draft]);

  const cancelEdit = useCallback(() => {
    setDraft(turn.text);
    setEditing(false);
  }, [turn.text]);

  const submitEdit = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === turn.text) {
      cancelEdit();
      return;
    }
    // Optimistically update the UI before main responds.
    editTurnAt(turnIndex, trimmed);
    setEditing(false);
    await window.api.chat.editAndResubmit(turnIndex, trimmed);
  }, [draft, turn.text, turnIndex, editTurnAt, cancelEdit]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Escape') {
        cancelEdit();
        return;
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void submitEdit();
      }
    },
    [cancelEdit, submitEdit]
  );

  const handleForkConfirm = useCallback(async () => {
    setForking(true);
    try {
      const newChatId = await window.api.chat.fork(turnIndex);
      if (!newChatId) {
        toast.error(t('msg.forkNoSession'));
        return;
      }
      await openSession(newChatId, loadTurns, setActiveChatId);
      toast.success(t('msg.forked'));
    } catch {
      toast.error(t('msg.forkFailed'));
    } finally {
      setForking(false);
      setForkConfirm(false);
    }
  }, [turnIndex, loadTurns, setActiveChatId]);

  // Bootstrap snapshots for this chat when the button is first shown.
  useEffect(() => {
    if (activeChatId) void bootstrapSnapshots(activeChatId);
  }, [activeChatId, bootstrapSnapshots]);

  const handleRewindConfirm = useCallback(async () => {
    if (!activeChatId) return;
    const snapshot = getSnapshotForTurn(activeChatId, turnIndex);
    if (!snapshot) {
      setRewindConfirm(false);
      return;
    }
    setRewinding(true);
    try {
      await window.api.snapshots?.restore(snapshot.id);
    } finally {
      setRewinding(false);
      setRewindConfirm(false);
    }
  }, [activeChatId, getSnapshotForTurn, turnIndex]);

  const handleSnapshotRestore = useCallback(async () => {
    if (!exactSnapshot) {
      setSnapshotConfirm(false);
      return;
    }
    setRestoring(true);
    try {
      const result = await window.api.snapshots?.restore(exactSnapshot.id);
      toast.success(
        result
          ? t(pluralKey('msg.restored', result.restored), {
              count: result.restored,
              deleted: result.deleted,
            })
          : t('msg.workspaceRestored')
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('msg.restoreFailed'));
    } finally {
      setRestoring(false);
      setSnapshotConfirm(false);
    }
  }, [exactSnapshot]);

  return (
    <div className="vlm-user-message-wrapper flex justify-end">
      <div className="vlm-user-message-bubble max-w-[75%] px-3.5 py-2 text-[14px] leading-[1.6] text-text-primary">
        {/* Hover action row */}
        <div className="vlm-user-message-actions" aria-hidden="true">
          <button
            type="button"
            className="vlm-user-action-btn"
            title={copied ? tt('common.copied') : tt('msg.copy')}
            aria-label={tt('msg.copy')}
            onClick={() => {
              void navigator.clipboard.writeText(turn.text).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          </button>
          <button
            type="button"
            className="vlm-user-action-btn"
            title={tt('msg.edit')}
            aria-label={tt('msg.edit')}
            onClick={() => { setDraft(turn.text); setEditing(true); }}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            className="vlm-user-action-btn"
            title={tt('msg.fork')}
            aria-label={tt('msg.fork')}
            onClick={() => setForkConfirm(true)}
          >
            <GitFork className="h-3 w-3" />
          </button>
          {exactSnapshot && (
            <button
              type="button"
              className="vlm-snapshot-marker-btn vlm-user-action-btn"
              title={tt('msg.snapshotTitle')}
              aria-label={tt('msg.snapshotAria')}
              onClick={() => setSnapshotConfirm(true)}
            >
              <History className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            className="vlm-rewind-btn vlm-user-action-btn"
            title={tt('msg.rewindTitle')}
            aria-label={tt('msg.rewindTitle')}
            onClick={() => setRewindConfirm(true)}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>

        {/* Inline rewind confirm overlay */}
        {rewindConfirm && (
          <div className="vlm-rewind-confirm" role="alertdialog" aria-label={tt('msg.rewindConfirmAria')}>
            <p className="vlm-rewind-confirm-text">
              {tt('msg.rewindConfirm')}
            </p>
            <div className="vlm-rewind-confirm-actions">
              <button
                type="button"
                className="vlm-rewind-confirm-cancel"
                onClick={() => setRewindConfirm(false)}
                disabled={rewinding}
              >
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-rewind-confirm-ok"
                onClick={() => { void handleRewindConfirm(); }}
                disabled={rewinding}
              >
                {rewinding ? tt('msg.rewinding') : tt('msg.rewind')}
              </button>
            </div>
          </div>
        )}

        {/* Inline fork confirm overlay */}
        {forkConfirm && (
          <div className="vlm-fork-confirm" role="alertdialog" aria-label={tt('msg.forkConfirmAria')}>
            <p className="vlm-fork-confirm-text">
              {tt('msg.forkConfirm')}
            </p>
            <div className="vlm-fork-confirm-actions">
              <button
                type="button"
                className="vlm-fork-confirm-cancel"
                onClick={() => setForkConfirm(false)}
                disabled={forking}
              >
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-fork-confirm-ok"
                onClick={() => { void handleForkConfirm(); }}
                disabled={forking}
              >
                {forking ? tt('msg.forking') : tt('msg.forkAction')}
              </button>
            </div>
          </div>
        )}

        {/* Inline snapshot restore confirm overlay */}
        {snapshotConfirm && exactSnapshot && (
          <div className="vlm-snapshot-confirm" role="alertdialog" aria-label={tt('msg.snapshotConfirmAria')}>
            <p className="vlm-snapshot-confirm-text">
              {tt(pluralKey('msg.snapshotConfirm', exactSnapshot.fileCount), { count: exactSnapshot.fileCount })}
            </p>
            <div className="vlm-snapshot-confirm-actions">
              <button
                type="button"
                className="vlm-snapshot-confirm-no"
                onClick={() => setSnapshotConfirm(false)}
                disabled={restoring}
              >
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-snapshot-confirm-yes"
                onClick={() => { void handleSnapshotRestore(); }}
                disabled={restoring}
              >
                {restoring ? tt('msg.restoring') : tt('msg.restore')}
              </button>
            </div>
          </div>
        )}

        {editing ? (
          <div className="vlm-user-message-edit">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              className="vlm-user-edit-textarea"
              rows={1}
            />
            <div className="vlm-user-edit-footer">
              <button type="button" className="vlm-user-edit-cancel" onClick={cancelEdit}>
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-user-edit-submit"
                onClick={() => { void submitEdit(); }}
              >
                {tt('common.send')}
              </button>
            </div>
          </div>
        ) : (
          turn.text
        )}
      </div>
    </div>
  );
}

/**
 * UserMessage is memoized: ChatTimeline re-renders on every store update
 * (new chunks arriving, etc), but a stable turn object should NOT cause
 * every prior message to re-render. Compare turn refs + turnIndex.
 */
export const UserMessage = memo(
  UserMessageInner,
  (a, b) => a.turn === b.turn && a.turnIndex === b.turnIndex
);

/* === Assistant bubble — full-width, contains thinking + text + tools */

/**
 * One tools-block of a turn, segmented: consecutive explore-class calls
 * (reads/searches/lists) collapse into a counted ExploreGroup row; every
 * other call renders as its own card. Subscribes to the toolCalls map here —
 * one small component per block — so name lookups during segmentation don't
 * force the whole bubble to re-render on unrelated tool updates.
 */
function ToolActivity({ ids }: { ids: string[] }) {
  const toolCalls = useChat((s) => s.toolCalls);
  const segments = segmentToolIds(ids, (id) => toolCalls[id]?.name);
  return (
    <>
      {segments.map((seg) =>
        seg.kind === 'group' ? (
          <ExploreGroup key={`g-${seg.ids[0]}`} toolCallIds={seg.ids} />
        ) : (
          <ToolCallCard key={seg.id} toolId={seg.id} />
        )
      )}
    </>
  );
}

/**
 * TurnFooter — "Worked 34s · 6 tools" trailer once a turn finalises
 * (opencode's session-turn register), plus clickable chips for every file
 * the turn changed (→ FilePeek). Quick prose-only answers stay clean: the
 * footer only appears when the turn ran tools or took real time.
 */
const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
  'delete_lines',
]);

function TurnFooter({ turn }: { turn: AssistantTurn }) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  // Duration + tool count moved into the "Worked for X" fold header — the
  // footer now only carries the changed-file chips + Review Changes entry.
  if (turn.streaming) return null;

  const changedFiles = [
    ...new Set(
      turn.toolCallIds
        .map((id) => toolCalls[id])
        .filter(
          (t) =>
            t &&
            WRITE_TOOLS.has(t.name) &&
            !t.isError &&
            t.status === 'success' &&
            typeof t.finalInput?.['path'] === 'string'
        )
        .map((t) => t!.finalInput!['path'] as string)
    ),
  ];

  if (changedFiles.length === 0) return null;

  return (
    <div className="vlm-turn-footer-wrap">
      <div className="vlm-turn-files">
        {changedFiles.map((path) => (
          <button
            key={path}
            type="button"
            className="vlm-turn-file-chip"
            title={tt('turn.previewFile', { path })}
            onClick={() => peekFile(path)}
          >
            {path.split('/').pop() ?? path}
          </button>
        ))}
        <button
          type="button"
          className="vlm-turn-file-chip vlm-turn-file-chip--review"
          title={tt('turn.reviewChipTitle')}
          onClick={openReviewChanges}
        >
          {tt('turn.reviewChip')}
        </button>
      </div>
    </div>
  );
}

function AssistantMessageInner({
  turn,
  turnIndex,
  lastUserText
}: {
  turn: AssistantTurn;
  turnIndex: number;
  /** Resolved by ChatTimeline so the bubble doesn't subscribe to
   *  `useChat((s) => s.turns)` — that subscription was the single
   *  biggest streaming-lag amplifier: every text-delta rebuilt the
   *  turns array and forced every assistant bubble in history to
   *  re-render. Now the bubble only depends on its own props. */
  lastUserText: string | null;
}) {
  const tt = useT();
  // Whether thinking is still actively streaming — we use this to drive
  // the live shimmer + auto-expand. It's "in progress" if thinking has
  // started but no closing event has fired yet.
  const thinkingStreaming =
    turn.streaming &&
    !!turn.thinkingStartedAt &&
    !turn.thinkingEndedAt;

  const handleRetry = lastUserText
    ? () => { host.send({ type: 'send-message', text: lastUserText }); }
    : undefined;

  // Plan mode: a turn is a "plan turn" either when the completed text carries the
  // [PLAN_READY] marker, OR while it is still streaming in read-only plan mode
  // (so the structured card renders LIVE as the plan is written, instead of the
  // raw markdown streaming first and the card duplicating it afterwards).
  const permissionMode = usePermissions((s) => s.mode);
  // A plan is produced ONE way only: in plan mode (entered via /plan). The
  // approval card therefore renders ONLY when permission mode is 'plan'; a
  // stray [PLAN_READY] in normal mode is not a plan and the marker is stripped.
  const { isPlanTurn, planText, visibleText } = computePlanView(
    turn.text ?? '',
    permissionMode === 'plan',
    turn.streaming
  );

  // Subagents spawned by `new_task` calls in this turn — rendered as
  // collapsible rows right under the tool calls (the floating dock is gone).
  const allSubagents = useSubagents((s) => s.subagents);
  const turnSubagents = useMemo(
    () =>
      allSubagents.filter(
        (sa) => sa.parentToolId !== undefined && turn.toolCallIds.includes(sa.parentToolId)
      ),
    [allSubagents, turn.toolCallIds]
  );

  // Codex-style "Worked for X" fold — once the turn completes, everything
  // except the final answer (thinking, tool activity, interim narration,
  // subagents) collapses behind a single header row. Live streaming keeps
  // the full inline view; the fold snaps shut on the streaming→done edge.
  const [activityOpen, setActivityOpen] = useState(turn.streaming);
  const prevStreamingRef = useRef(turn.streaming);
  useEffect(() => {
    if (prevStreamingRef.current && !turn.streaming) setActivityOpen(false);
    prevStreamingRef.current = turn.streaming;
  }, [turn.streaming]);

  // Star bookmark data — the hover toggle button was removed in the calm-UI
  // pass (to be redesigned); already-starred turns keep their accent edge.
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const starred = useStarred((s) => s.starred.has(`${activeChatId ?? '_'}:${turnIndex}`));

  return (
    <div
      className={cn('group flex flex-col gap-3 relative')}
      style={
        starred
          ? {
              borderLeft: '2px solid var(--accent, var(--text-primary))',
              paddingLeft: 8,
              marginLeft: -10,
            }
          : undefined
      }
    >
      {(() => {
        const thinkingEl = turn.thinking ? (
          <ThinkingBlock
            text={turn.thinking}
            streaming={thinkingStreaming}
            startedAt={turn.thinkingStartedAt}
            endedAt={turn.thinkingEndedAt}
          />
        ) : null;
        const failoverEl = turn.failover ? (
          <div className="flex items-center gap-2 rounded-md border border-border-faint bg-bg-surface/40 px-3 py-1.5">
            <RefreshCw className="h-3 w-3 text-text-tertiary" />
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-text-tertiary">
              {tt('msg.failover', { provider: turn.failover.providerName, model: turn.failover.model })}
            </span>
          </div>
        ) : null;
        const subagentsEl = turnSubagents.length > 0 ? (
          <div className="flex flex-col gap-1">
            {turnSubagents.map((sa) => (
              <SubagentRow key={sa.id} subagent={sa} />
            ))}
          </div>
        ) : null;
        // Ordered body — text runs and tool activity in the exact order the
        // model produced them. Consecutive explore-class calls coalesce into
        // one counted ExploreGroup row; everything else is its own card.
        const renderBlock = (block: AssistantTurn['body'][number], i: number) => {
          if (block.kind === 'tools') {
            return <ToolActivity key={`b${i}`} ids={block.ids} />;
          }
          // In a plan turn the plan text is rendered by the live
          // PlanReviewCard below — suppress the raw markdown.
          if (isPlanTurn) return null;
          if (!block.text) return null;
          return (
            <AssistantText
              key={`b${i}`}
              text={block.text}
              streaming={turn.streaming && i === turn.body.length - 1}
            />
          );
        };

        // The fold splits the body at the final answer: the last text block
        // stays visible, everything before it is "activity".
        const lastBlock = turn.body[turn.body.length - 1];
        const finalTextIdx =
          lastBlock && lastBlock.kind === 'text' && lastBlock.text
            ? turn.body.length - 1
            : -1;
        const activityBlocks =
          finalTextIdx === -1 ? turn.body : turn.body.slice(0, finalTextIdx);
        const hasActivity =
          !!turn.thinking ||
          turnSubagents.length > 0 ||
          activityBlocks.some((b) => (b.kind === 'tools' ? b.ids.length > 0 : !!b.text));
        const folded = !turn.streaming && hasActivity && !isPlanTurn;

        if (!folded) {
          return (
            <>
              {thinkingEl}
              {failoverEl}
              {turn.body.map(renderBlock)}
              {subagentsEl}
            </>
          );
        }

        // Proof chips — auto-verify outcomes on the finished turn. Quiet by
        // design: muted check for pass, warning ✕ + count for fail.
        const verifyChips = (turn.verify ?? [])
          .filter((v) => v.status === 'pass' || v.status === 'fail')
          .map((v) => {
            const label = v.stage === 'typecheck' ? 'tsc' : v.stage === 'tests' ? 'test' : v.stage;
            const failed = v.status === 'fail';
            return (
              <span
                key={v.stage}
                className="ml-2 inline-flex items-center gap-1 font-mono text-[10.5px]"
                style={{ color: failed ? 'var(--warning)' : 'var(--text-muted)' }}
                title={failed && v.errorCount != null ? `${label}: ${v.errorCount} error(s)` : label}
              >
                {failed ? '✕' : '✓'} {label}
                {failed && v.errorCount != null ? ` ${v.errorCount}` : ''}
              </span>
            );
          });

        const workedLabel = (() => {
          if (turn.startedAt && turn.endedAt) {
            const secs = Math.max(1, Math.round((turn.endedAt - turn.startedAt) / 1000));
            const mins = Math.floor(secs / 60);
            const duration = mins > 0 ? `${mins}m ${secs % 60}s` : `${secs}s`;
            return tt('turn.worked', { duration });
          }
          return tt('turn.workedPlain');
        })();
        const toolCount = turn.toolCallIds.length;

        return (
          <>
            <button
              type="button"
              className={cn('vlm-worked-toggle', activityOpen && 'is-open')}
              onClick={() => setActivityOpen((o) => !o)}
              aria-expanded={activityOpen}
            >
              <span>
                {workedLabel}
                {toolCount > 0 &&
                  ` · ${tt(pluralKey('turn.tools', toolCount), { count: toolCount })}`}
              </span>
              {verifyChips}
              <ChevronRight size={12} strokeWidth={2} className="vlm-worked-caret" aria-hidden />
            </button>
            <div className={cn('vlm-worked-collapse', activityOpen && 'is-open')}>
              <div className="vlm-worked-collapse-inner">
                {thinkingEl}
                {failoverEl}
                {activityBlocks.map(renderBlock)}
                {subagentsEl}
              </div>
            </div>
            {finalTextIdx !== -1 && renderBlock(turn.body[finalTextIdx]!, finalTextIdx)}
          </>
        );
      })()}
      {!turn.streaming && !!turn.text && (
        <AssistantActionRow text={turn.text} turnIndex={turnIndex} />
      )}
      <TurnFooter turn={turn} />
      {turn.error && <ErrorBlock message={turn.error} onRetry={handleRetry} />}
      {turn.aborted && !turn.error && <AbortedBlock />}
      {!visibleText &&
        !turn.thinking &&
        turn.toolCallIds.length === 0 &&
        !turn.error &&
        !turn.aborted &&
        turn.streaming && <ThinkingDots />}
      {isPlanTurn && <PlanEditor text={planText} streaming={turn.streaming} />}
    </div>
  );
}

/**
 * AssistantActionRow — ChatGPT-register action strip under a finished reply.
 * In-flow (never overlaps the next turn), invisible until the message is
 * hovered; a starred turn keeps its star visible so the bookmark reads at
 * a glance.
 */
function AssistantActionRow({ text, turnIndex }: { text: string; turnIndex: number }) {
  const tt = useT();
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const starred = useStarred((s) => s.starred.has(`${activeChatId ?? '_'}:${turnIndex}`));
  const toggleStar = useStarred((s) => s.toggle);
  const [copied, setCopied] = useState(false);

  return (
    <div
      className={cn(
        '-mt-1 flex h-5 items-center gap-0.5 transition-opacity duration-150',
        starred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
      )}
    >
      <button
        type="button"
        className="vlm-user-action-btn"
        title={copied ? tt('common.copied') : tt('msg.copy')}
        aria-label={tt('msg.copy')}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      </button>
      <button
        type="button"
        className="vlm-user-action-btn"
        style={starred ? { color: 'var(--accent, var(--text-primary))' } : undefined}
        title={starred ? tt('msg.unstar') : tt('msg.star')}
        aria-label={starred ? tt('msg.unstarAria') : tt('msg.starAria')}
        onClick={() => toggleStar(activeChatId, turnIndex)}
      >
        <Star size={12} fill={starred ? 'currentColor' : 'none'} />
      </button>
    </div>
  );
}

/**
 * AssistantMessage is memoized — same rationale as UserMessage. The turn
 * object is rebuilt by the chat store whenever any of its fields update
 * (events appended, text streamed, etc), so identity comparison is enough.
 * `lastUserText` is also compared so retry handlers stay current.
 */
export const AssistantMessage = memo(
  AssistantMessageInner,
  (a, b) =>
    a.turn === b.turn &&
    a.turnIndex === b.turnIndex &&
    a.lastUserText === b.lastUserText
);

/* ============================================================
   PlanReviewCard — structured plan review UI
   ============================================================ */

function PlanReviewCard({ text, streaming }: { text: string; streaming: boolean }) {
  const tt = useT();
  const [editedRaw, setEditedRaw] = useState(text);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());
  const [editMode, setEditMode]   = useState(false);
  // execState: null = idle, 'submitted' = approved/rejected, 'regenerating' = feedback sent
  const [execState, setExecState] = useState<null | 'submitted' | 'regenerating'>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const regenTextareaRef = useRef<HTMLTextAreaElement>(null);

  // While the plan is still streaming, mirror the growing text so the structured
  // card fills in live; once it completes, stop syncing so the user's edits stick.
  useEffect(() => {
    if (streaming) setEditedRaw(text);
  }, [streaming, text]);

  // The plan is derived from the (live or edited) text — no frozen copy.
  const livePlan = useMemo<ParsedPlan>(() => parsePlan(editedRaw), [editedRaw]);

  // Regenerate feedback pane state
  const [regenMode, setRegenMode] = useState(false);
  const [regenFeedback, setRegenFeedback] = useState('');

  const setMode  = useChat((s) => s.setMode);

  // Auto-size edit textarea
  useEffect(() => {
    if (!editMode || !textareaRef.current) return;
    const el = textareaRef.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [editMode, editedRaw]);

  // Auto-focus regen textarea when pane opens
  useEffect(() => {
    if (regenMode && regenTextareaRef.current) {
      regenTextareaRef.current.focus();
    }
  }, [regenMode]);

  const toggleStep = useCallback((n: number) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }, []);

  const handleApprove = useCallback(async () => {
    // 1. Switch store mode to agent
    setMode('agent');
    // 2. Sync main process — change-mode first, then send the plan wrapped in an
    //    explicit execute directive (bare plan text reads as "re-explain" to a
    //    weaker model; approvedPlanPrompt makes "approve" mean "do it now").
    host.send({ type: 'change-mode', mode: 'agent' });
    // Restore write permissions BEFORE executing — /plan put us in read-only
    // 'plan' permission mode for the research phase. Await so the engine flips
    // before the agent's first tool call, or that call would be denied.
    await usePermissions.getState().exitPlanMode();
    host.send({ type: 'send-message', text: approvedPlanPrompt(editedRaw.trim()) });
    // 3. Surface the approved plan in the pinned summary (top-right). The
    //    [PLAN_READY] flow never goes through the update_plan tool, so without
    //    this the pin stayed "No plan yet" after approval. Steps start pending;
    //    if the agent calls update_plan while executing, its broadcast takes over.
    usePlan.getState().setPlan({
      title: livePlan.title,
      summary: livePlan.summary,
      steps: livePlan.steps.map((s) => ({ title: s.title, status: 'pending' as const })),
      updatedAt: Date.now(),
    });
    setExecState('submitted');
  }, [setMode, editedRaw, livePlan]);

  const handleReject = useCallback(() => {
    // Planning cancelled — leave read-only plan mode, restoring the prior mode.
    void usePermissions.getState().exitPlanMode();
    setExecState('submitted');
  }, []);

  const handleSaveEdit = useCallback(() => {
    // livePlan derives from editedRaw via useMemo — just leave edit mode.
    setEditMode(false);
  }, []);

  const handleOpenFile = useCallback((relPath: string) => {
    void window.api.editor.openFile(relPath);
  }, []);

  const handleRegenSubmit = useCallback(() => {
    const feedback = regenFeedback.trim();
    if (!feedback) return;

    // Still planning — read-only 'plan' permission mode stays active (we don't
    // exit it), so the revised pass also can't touch files until approved.
    const prompt = `Revise the previous plan with this feedback:\n\n${feedback}\n\nFor reference, the previous plan was:\n\n${livePlan.raw}\n\nKeep the same \`[PLAN_READY]\` marker conventions. If the feedback rejects the whole approach, propose a different plan rather than minor edits.`;

    host.send({ type: 'send-message', text: prompt });
    setExecState('regenerating');
  }, [regenFeedback, livePlan.raw]);

  // Keyboard shortcuts: a=approve, r=reject, e=edit, g=regenerate
  // Only fire when no input/textarea has focus (to avoid interfering with typing)
  useEffect(() => {
    if (execState !== null || streaming) return;

    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key) {
        case 'a':
          e.preventDefault();
          handleApprove();
          break;
        case 'r':
          e.preventDefault();
          handleReject();
          break;
        case 'e':
          e.preventDefault();
          setEditMode((v) => !v);
          break;
        case 'g':
          e.preventDefault();
          setRegenMode((v) => {
            // If opening, focus will happen via the useEffect above
            return !v;
          });
          break;
        case 'Escape':
          if (regenMode) {
            e.preventDefault();
            setRegenMode(false);
          } else if (editMode) {
            e.preventDefault();
            setEditMode(false);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [execState, streaming, handleApprove, handleReject, regenMode, editMode]);

  if (execState === 'submitted') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[var(--border-faint)] bg-[var(--bg-surface)] px-3 py-1.5 mt-2">
        <Check className="h-3 w-3 text-[var(--success)]" />
        <span className="vlm-mono-caps text-[9.5px]">{tt('plan.submitted')}</span>
      </div>
    );
  }

  if (execState === 'regenerating') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[var(--border-faint)] bg-[var(--bg-surface)] px-3 py-1.5 mt-2">
        <RefreshCw className="h-3 w-3 text-[var(--text-muted)] animate-spin" />
        <span className="vlm-mono-caps text-[9.5px]">{tt('plan.regenerating')}</span>
      </div>
    );
  }

  const { steps, files, title: planTitle, summary: planSummary } = livePlan;

  return (
    <div className={`vlm-plan-card vlm-surface-card mt-2${streaming ? ' is-writing' : ''}`}>
      {/* ── Header ── */}
      <header className="vlm-plan-card-header">
        {streaming && <span className="vlm-plan-writing-dot" aria-hidden="true" />}
        <span className="vlm-mono-caps text-[9px]">{tt(streaming ? 'plan.writing' : 'plan.ready')}</span>
        {steps.length > 0 && (
          <span className="vlm-plan-card-meta-chip">
            {tt(pluralKey('plan.steps', steps.length), { count: steps.length })}
            {files.length > 0 && (
              <>
                <span className="vlm-plan-card-sep" />
                {tt(pluralKey('plan.files', files.length), { count: files.length })}
              </>
            )}
          </span>
        )}
      </header>

      {/* ── Spec — the plan's thesis: name + approach, above the steps ── */}
      {(planTitle || planSummary) && (
        <div className="vlm-plan-spec">
          {planTitle && <div className="vlm-plan-spec-title">{planTitle}</div>}
          {planSummary && <p className="vlm-plan-spec-summary">{planSummary}</p>}
        </div>
      )}

      {/* ── Steps ── */}
      <div className="vlm-plan-card-steps">
        {steps.map((step) => {
          const open = expandedSteps.has(step.number);
          return (
            <div key={step.number} className={cn('vlm-plan-step', open && 'is-open')}>
              <button
                type="button"
                className="vlm-plan-step-header"
                onClick={() => toggleStep(step.number)}
                aria-expanded={open}
              >
                <span className="vlm-plan-step-sigil">{step.number}</span>
                <span className="vlm-plan-step-title">{step.title || tt('plan.step', { n: step.number })}</span>
                {step.actionCount > 0 && (
                  <span className="vlm-plan-action-chip">
                    {tt(pluralKey('plan.actions', step.actionCount), { count: step.actionCount })}
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    'vlm-plan-step-chevron',
                    open && 'is-open'
                  )}
                  size={11}
                />
              </button>

              {/* Collapsible body — CSS grid trick for smooth height */}
              <div className={cn('vlm-plan-step-body-wrap', open && 'is-open')} aria-hidden={!open}>
                <div className="overflow-hidden">
                  <div className="vlm-plan-step-body vlm-composer-md">
                    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
                      {step.body}
                    </ReactMarkdown>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Files affected ── */}
      {files.length > 0 && (
        <div className="vlm-plan-files-panel">
          <div className="vlm-plan-files-header">
            <FileText size={10} className="text-[var(--text-muted)]" />
            <span className="vlm-mono-caps text-[9px]">{tt('plan.filesAffected')}</span>
          </div>
          <ul className="vlm-plan-files-list">
            {files.map((f) => (
              <li key={f.path}>
                <button
                  type="button"
                  className="vlm-plan-file-row"
                  onClick={() => handleOpenFile(f.path)}
                  title={tt('plan.openFile', { path: f.path })}
                >
                  <span className={cn('vlm-plan-file-status', `is-${f.status}`)} />
                  <span className="vlm-plan-file-path">{f.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Edit textarea ── */}
      {editMode && (
        <div className="vlm-plan-edit-pane">
          <textarea
            ref={textareaRef}
            value={editedRaw}
            onChange={(e) => setEditedRaw(e.target.value)}
            className="vlm-plan-edit-textarea"
            spellCheck={false}
            rows={4}
          />
          <div className="vlm-plan-edit-actions">
            <button
              type="button"
              className="vlm-plan-edit-cancel"
              onClick={() => { setEditedRaw(editedRaw); setEditMode(false); }}
            >
              {tt('common.cancel')}
            </button>
            <button
              type="button"
              className="vlm-plan-edit-save"
              onClick={handleSaveEdit}
            >
              {tt('common.save')}
            </button>
          </div>
        </div>
      )}

      {/* ── Regenerate feedback pane ── */}
      {regenMode && (
        <div className="vlm-plan-regen-pane">
          <textarea
            ref={regenTextareaRef}
            value={regenFeedback}
            onChange={(e) => setRegenFeedback(e.target.value)}
            className="vlm-plan-regen-textarea"
            placeholder={tt('plan.regenPlaceholder')}
            spellCheck={false}
            rows={3}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleRegenSubmit();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setRegenMode(false);
              }
            }}
          />
          <div className="vlm-plan-edit-actions">
            <button
              type="button"
              className="vlm-plan-edit-cancel"
              onClick={() => setRegenMode(false)}
            >
              {tt('common.cancel')}
            </button>
            <button
              type="button"
              className="vlm-plan-edit-save"
              onClick={handleRegenSubmit}
              disabled={!regenFeedback.trim()}
            >
              {tt('plan.regeneratePlan')}
            </button>
          </div>
        </div>
      )}

      {/* ── Footer ── while writing, a quiet drafting line stands in for the
           action bar (the plan isn't approvable yet); it settles into the three
           ghost actions + white primary once the plan completes. Each shortcut
           lives ON its button as a mono kbd badge. */}
      {streaming ? (
        <div className="vlm-plan-drafting">
          <span className="vlm-plan-writing-dot" aria-hidden="true" />
          {tt('plan.drafting')}
        </div>
      ) : (
        <footer className="vlm-plan-card-footer">
          <button
            type="button"
            className="vlm-plan-btn vlm-plan-btn--reject"
            onClick={handleReject}
            title={tt('plan.rejectTitle')}
          >
            <XIcon size={11} />
            {tt('plan.reject')}
            <span className="vlm-plan-btn-key" aria-hidden="true">r</span>
          </button>
          <button
            type="button"
            className="vlm-plan-btn"
            onClick={() => setEditMode((v) => !v)}
            aria-pressed={editMode}
          >
            <Edit2 size={11} />
            {tt('plan.edit')}
            <span className="vlm-plan-btn-key" aria-hidden="true">e</span>
          </button>
          <button
            type="button"
            className="vlm-plan-btn"
            onClick={() => setRegenMode((v) => !v)}
            aria-pressed={regenMode}
            title={tt('plan.regenerateTitle')}
          >
            <RefreshCw size={11} />
            {tt('plan.regenerate')}
            <span className="vlm-plan-btn-key" aria-hidden="true">g</span>
          </button>
          <button
            type="button"
            className="vlm-plan-btn-approve"
            onClick={handleApprove}
            autoFocus
          >
            <Play size={11} />
            {tt('plan.approveRun')}
            <span className="vlm-plan-btn-key" aria-hidden="true">a</span>
          </button>
        </footer>
      )}
    </div>
  );
}

/* Keep the old export name so the call site in AssistantMessageInner
   doesn't need changing — we just swap the implementation. */
const PlanEditor = PlanReviewCard;

function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const tt = useT();
  // Long stack traces collapse behind a "Show details" toggle so the
  // common case (one-liner like "401 Unauthorized") stays compact.
  const isLong = message.length > 220 || message.includes('\n');
  const [open, setOpen] = useState(false);
  const model = useChat((s) => s.model);
  const provider = useChat((s) => s.provider);
  const summary = isLong ? message.split('\n')[0]!.slice(0, 200) : message;

  // "Try cheaper model" — pick a known lighter model for the current provider.
  // Keys MUST be the ProviderId ('google', not 'gemini') or the lookup misses
  // and the button silently never renders. Values must match a real model id in
  // the provider catalogue so the cost/metadata lookup + API call both resolve.
  const cheaperModelMap: Record<string, string> = {
    anthropic: 'claude-haiku-4-5-20251001',
    openai: 'gpt-4o-mini',
    google: 'gemini-2.5-flash',
  };
  const cheaperModel = cheaperModelMap[provider];
  const isCheaperAvailable = cheaperModel && cheaperModel !== model;

  const handleCheaper = useCallback(() => {
    if (!cheaperModel || !onRetry) return;
    host.send({ type: 'change-model', provider, model: cheaperModel });
    onRetry();
  }, [cheaperModel, onRetry, provider]);

  return (
    <div
      className="vlm-chat-error-block"
      role="alert"
    >
      {/* Rose left-edge marker */}
      <div className="vlm-chat-error-edge" aria-hidden />

      <div className="min-w-0 flex-1 px-3 py-2.5">
        {/* Header row */}
        <div className="flex items-center gap-2 mb-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
          <span className="vlm-mono-caps text-[9.5px] text-[var(--danger)]">
            {tt('msg.requestFailed')}
          </span>
          {provider && (
            <span className="ml-auto rounded bg-bg-elevated border border-border-faint px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary">
              {provider}
            </span>
          )}
        </div>

        {/* Error in mono code block */}
        <pre className="vlm-code-block whitespace-pre-wrap text-[11.5px] text-text-secondary px-3 py-2">
          {open ? message : summary}
          {isLong && !open ? '…' : ''}
        </pre>

        {isLong && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="mt-1 text-[11px] text-text-tertiary underline decoration-text-muted underline-offset-2 hover:text-text-primary"
          >
            {open ? tt('msg.hideDetails') : tt('msg.showDetails')}
          </button>
        )}

        {/* Action row */}
        {onRetry && (
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="vlm-chat-error-btn-retry"
              title={tt('msg.retryTitle')}
            >
              <RotateCcw className="h-2.5 w-2.5" />
              {tt('common.retry')}
            </button>
            {isCheaperAvailable && (
              <button
                type="button"
                onClick={handleCheaper}
                className="vlm-chat-error-btn-cheaper"
                title={tt('msg.retryWith', { model: cheaperModel })}
              >
                {tt('msg.tryCheaper')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AbortedBlock() {
  const tt = useT();
  return (
    <div className="flex items-center gap-2 rounded-md border border-border-faint bg-bg-surface/40 px-3 py-1.5">
      <CircleSlash className="h-3 w-3 text-text-tertiary" />
      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-text-tertiary">
        {tt('msg.stopped')}
      </span>
    </div>
  );
}

function ThinkingBlock({
  text,
  streaming,
  startedAt,
  endedAt
}: {
  text: string;
  streaming: boolean;
  startedAt?: number;
  endedAt?: number;
}) {
  const tt = useT();
  // Auto-open while streaming; manual click sticks.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  // Global Cmd+E / Ctrl+E toggle dispatches vlm:toggle-thinking with an
  // explicit boolean. Each block adopts the new value as its override so
  // every thinking pane flips together on one shortcut.
  useEffect(() => {
    function onToggle(e: Event): void {
      const want = (e as CustomEvent<{ open: boolean }>).detail?.open;
      if (typeof want === 'boolean') setOpenOverride(want);
    }
    window.addEventListener('vlm:toggle-thinking', onToggle);
    return () => window.removeEventListener('vlm:toggle-thinking', onToggle);
  }, []);
  const open = openOverride ?? streaming;

  // Final duration — only meaningful when the live turn actually recorded
  // timing. Reloaded sessions don't persist it, so the row just reads
  // "Thought" rather than inventing a fake "<1s".
  const hasTiming = startedAt != null;
  const staticDurationLabel = hasTiming
    ? formatDuration((endedAt ?? startedAt!) - startedAt!)
    : null;

  // Auto-scroll the body to the bottom on every new chunk.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !streaming) return;
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [text, open, streaming]);

  return (
    <div className="vlm-tool-event">
      {/* ── Header row — same structure as a tool-event row so thinking,
         tool calls and the assistant text all sit in the same column. ── */}
      <button
        type="button"
        onClick={() => setOpenOverride(!open)}
        aria-label={open ? tt('msg.collapseThinking') : tt('msg.expandThinking')}
        aria-expanded={open}
        className="vlm-tool-event-header"
      >
        <Brain className="vlm-tool-event-icon" strokeWidth={1.6} />
        <span
          className={cn(
            'vlm-tool-event-label',
            streaming && 'vlm-thinking-shimmer'
          )}
        >
          {streaming
            ? <ThinkingTicker startedAt={startedAt ?? Date.now()} />
            : (staticDurationLabel ? tt('msg.thoughtFor', { duration: staticDurationLabel }) : tt('msg.thought'))}
        </span>
        <ChevronRight className={cn('vlm-tool-event-chev', open && 'is-open')} />
      </button>

      {/* ── Body — always mounted, smoothly grows/shrinks ──────────
         CSS-grid trick: animating `grid-template-rows` between 0fr
         and 1fr produces a height transition that doesn't require
         knowing the natural content height ahead of time. The inner
         div clips with `overflow:hidden` so contents don't leak
         while the row is closing. Opacity rides along for a
         softer feel — content fades in just after the row starts
         expanding, fades out just before it collapses. */}
      <div
        className={cn(
          'vlm-cot-collapse',
          open && 'is-open'
        )}
        aria-hidden={!open}
      >
        <div className="overflow-hidden">
          <div
            ref={bodyRef}
            className="vlm-cot-body border-t border-border-faint"
          >
            <div className="vlm-cot-prose">
              {/* While streaming, render raw text — re-parsing the full growing
                 markdown on every thinking-delta is O(n²) and was the main
                 cause of the "Thought for …" stutter. Parse to markdown once,
                 after the stream settles. */}
              {streaming ? (
                <div className="vlm-cot-stream-raw">{text}</div>
              ) : (
                <ReactMarkdown
                  remarkPlugins={REMARK_PLUGINS}
                  components={THINKING_MARKDOWN}
                >
                  {text}
                </ReactMarkdown>
              )}
              {streaming && <span className="vlm-caret" />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Unescape JSON-style literals (`\n`, `\t`, `\r`, `\"`) that some free-tier
 * models leak into their plain-text output. Rendering "step 1\n2️⃣ step 2"
 * as one line is unreadable; replacing the literal `\n` with a real newline
 * fixes the layout without changing the text's meaning.
 *
 * The rewrite is code-fence-aware so escapes inside ``` … ``` blocks and
 * `inline code` are preserved verbatim — that's where a real `\n` literal
 * can be intentional (regex patterns, language source code, etc.).
 */
function unescapeOutsideCode(text: string): string {
  if (!text || text.indexOf('\\') < 0) return text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    // Triple-backtick code fence — verbatim until closing fence.
    if (text.startsWith('```', i)) {
      const end = text.indexOf('```', i + 3);
      if (end >= 0) {
        out += text.slice(i, end + 3);
        i = end + 3;
        continue;
      }
      out += text.slice(i);
      break;
    }
    // Inline code (` … `) — verbatim until closing tick.
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end >= 0) {
        out += text.slice(i, end + 1);
        i = end + 1;
        continue;
      }
      out += text.slice(i);
      break;
    }
    // Outside code: unescape common literals.
    if (text[i] === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === 'n') { out += '\n'; i += 2; continue; }
      if (next === 't') { out += '\t'; i += 2; continue; }
      if (next === 'r') { i += 2; continue; }
      if (next === '"') { out += '"'; i += 2; continue; }
      if (next === '\\') { out += '\\'; i += 2; continue; }
    }
    out += text[i];
    i++;
  }
  return out;
}

/**
 * stripRawToolXml — defends against models that emit Cline-style raw tool
 * calls (e.g. `compose_changes <arg_key>title</arg_key> <arg_value>…</arg_value>…`)
 * instead of using the canonical Anthropic tool_use blocks. This happens
 * with local models (qwen3-coder, llama, etc.) that lack tool-calling
 * support but were fine-tuned on Cline-style transcripts.
 *
 * Strategy: identify any line carrying `<arg_key>…</arg_key>` markers and
 * replace the contiguous span with a single muted blockquote so the user
 * sees what the model attempted without staring at a wall of unrenderable
 * XML. The optional leading tool name (any identifier ending at the first
 * `<arg_key>`) gets captured for the placeholder text.
 */
function stripRawToolXml(text: string): string {
  if (!text || !text.includes('<arg_key>')) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.includes('<arg_key>')) {
      // Walk forward while subsequent lines look like continuation
      // (contain arg_key/arg_value/closing markers OR are XML fragments).
      let j = i;
      while (j < lines.length) {
        const cur = lines[j]!;
        if (
          cur.includes('<arg_key>') ||
          cur.includes('</arg_value>') ||
          cur.includes('<arg_value>') ||
          /^[\s<>/]+$/.test(cur) ||
          /^[\s]*<\/?[a-zA-Z]/.test(cur)
        ) {
          j++;
          continue;
        }
        break;
      }
      // Best-effort tool name: word(s) before the first <arg_key> on the
      // opening line.
      const head = line.slice(0, line.indexOf('<arg_key>')).trim();
      const toolName = head.match(/([a-z_][a-z0-9_]*)\s*$/i)?.[1] ?? 'tool';
      out.push(
        `> ⚠ Model emitted a raw \`${toolName}\` tool call instead of using the API's tool_use channel — this provider/model likely does not support tool calling. Switch to a tool-capable model (Claude / GPT / Gemini) to actually run it.`,
      );
      i = j;
      continue;
    }
    out.push(line);
    i++;
  }
  return out.join('\n');
}

function formatDuration(ms: number): string {
  if (!ms) return '';
  if (ms < 1000) return `<1s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}m ${rem}s` : `${m}m`;
}

/**
 * Isolated 250ms-tick duration display for the streaming "Thinking…"
 * header. Owns its own setInterval so the parent ThinkingBlock — and
 * everything underneath it inside the AssistantMessage — doesn't
 * re-render four times per second purely to update a label.
 */
function ThinkingTicker({ startedAt }: { startedAt: number }) {
  const tt = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const label = formatDuration(now - startedAt);
  return <>{label ? tt('msg.thinkingFor', { duration: label }) : tt('msg.thinking')}</>;
}

/**
 * Smooth char-by-char reveal for streaming assistant text. Models on free
 * tiers (and rate-limited routers) often dump 30–80 chars per chunk and then
 * pause for a few hundred ms — that "kasa kasa" effect users complained
 * about. We decouple the on-screen text from the actual buffer:
 *
 *   - `targetRef` always tracks the latest received text (cheap, no render).
 *   - A single rAF loop runs while `streaming` and advances a "revealed"
 *     length counter at a smooth rate (~220 chars/s baseline). When chunks
 *     arrive, the loop catches up; when the stream pauses, the loop keeps
 *     painting characters until the buffer is exhausted.
 *   - When streaming ends, we snap to the full text immediately so copy/
 *     paste and search don't race the animation.
 *
 * The reveal speed scales with backlog so a 2000-char dump still finishes
 * in ~1s; nothing ever feels frozen.
 */
function useSmoothReveal(text: string, streaming: boolean): string {
  const [revealed, setRevealed] = useState(text);
  const targetRef = useRef(text);
  const revealedLenRef = useRef(text.length);

  // Keep target in sync with the latest text. If stream ended or text shrank
  // (re-render with new turn), snap to the full value.
  useEffect(() => {
    targetRef.current = text;
    if (!streaming || text.length < revealedLenRef.current) {
      revealedLenRef.current = text.length;
      setRevealed(text);
    }
  }, [text, streaming]);

  // Single rAF loop, mounted while streaming. Advances revealed length and
  // updates state once per frame.
  useEffect(() => {
    if (!streaming) return;
    let raf = 0;
    let last = performance.now();
    // Commit `revealed` (which re-parses the whole markdown tree + re-highlights
    // every code block) at most every EMIT_MS, not every frame. The reveal
    // length still advances per frame for smooth pacing; only the React commit
    // is throttled, cutting the streaming re-parse rate ~2.5x.
    const EMIT_MS = 40;
    let lastEmit = 0;

    const tick = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const target = targetRef.current;
      const remaining = target.length - revealedLenRef.current;

      if (remaining > 0) {
        const baseRate = 220; // chars/sec — comfortable reading pace
        let advance = Math.max(1, Math.ceil(baseRate * dt));
        // Catch up if we're well behind so a big dump finishes in ~1s.
        if (remaining > 300) advance = Math.max(advance, Math.ceil(remaining / 60));
        const nextLen = Math.min(target.length, revealedLenRef.current + advance);
        revealedLenRef.current = nextLen;
        const reachedEnd = nextLen === target.length;
        if (reachedEnd || now - lastEmit >= EMIT_MS) {
          lastEmit = now;
          setRevealed(target.slice(0, nextLen));
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [streaming]);

  return revealed;
}

/**
 * Collapse constants — threshold triggers fold; head/tail sizes control
 * how many lines are shown when collapsed.
 */
const COLLAPSE_THRESHOLD = 50; // newline count that triggers fold
const COLLAPSE_HEAD = 20;      // lines shown at top when collapsed
const COLLAPSE_TAIL = 20;      // lines shown at bottom when collapsed

/**
 * Inline styles for the collapse fold UI elements. Using inline styles
 * here because globals.css is owned by the user — the semantic class
 * names (`vlm-assistant-collapse-*`) are applied for external CSS hooks
 * but the baseline appearance is self-contained.
 */
const FOLD_ROW_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '6px 10px',
  margin: '6px 0',
  borderTop: '1px solid var(--border-faint, rgba(255,255,255,0.07))',
  borderBottom: '1px solid var(--border-faint, rgba(255,255,255,0.07))',
  cursor: 'pointer',
  userSelect: 'none' as const,
  borderRadius: '3px',
  background: 'var(--bg-elevated, rgba(255,255,255,0.03))',
};

const FOLD_COUNT_STYLE: React.CSSProperties = {
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  fontSize: '11px',
  color: 'var(--text-muted, rgba(255,255,255,0.35))',
  letterSpacing: '0.03em',
};

const FOLD_ACTION_STYLE: React.CSSProperties = {
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  fontSize: '11px',
  color: 'var(--text-tertiary, rgba(255,255,255,0.45))',
  background: 'none',
  border: 'none',
  padding: '0',
  cursor: 'pointer',
  textDecoration: 'underline',
  textDecorationColor: 'var(--border-faint, rgba(255,255,255,0.15))',
  textUnderlineOffset: '2px',
  letterSpacing: '0.03em',
};

const COLLAPSE_TRIGGER_STYLE: React.CSSProperties = {
  display: 'inline-block',
  marginTop: '8px',
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  fontSize: '11px',
  color: 'var(--text-muted, rgba(255,255,255,0.35))',
  background: 'none',
  border: 'none',
  padding: '0',
  cursor: 'pointer',
  textDecoration: 'underline',
  textDecorationColor: 'var(--border-faint, rgba(255,255,255,0.15))',
  textUnderlineOffset: '2px',
  letterSpacing: '0.03em',
};

/**
 * Memoized markdown block — renders the STABLE prefix of a streaming turn.
 * The prefix string only changes when a new block completes (every few
 * seconds), so memo() skips the ReactMarkdown re-parse on the ~25Hz emit
 * ticks entirely; only the small streaming tail re-parses per emit. Turns
 * the per-turn parse cost from O(n²) to O(n).
 */
const StableMarkdown = memo(function StableMarkdown({ src }: { src: string }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
      {src}
    </ReactMarkdown>
  );
});

function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
  const tt = useT();
  const revealed = useSmoothReveal(text, streaming);
  // Transform (unescape + strip raw tool-xml) on every revealed slice, streaming
  // included, so the streamed text renders as real markdown live — bold / inline
  // code / lists / fences settle the moment their markers arrive (Codex/ChatGPT
  // behaviour). The App.tsx coalescer caps emits at ~60Hz and the scan is a
  // single linear pass, so the per-frame cost stays bounded.
  const display = useMemo(
    () => stripRawToolXml(unescapeOutsideCode(revealed)),
    [revealed]
  );

  // Stable-prefix/tail split for the streaming view. `stable` only changes
  // when a block completes, so StableMarkdown's memo holds between emits.
  const streamSplit = useMemo(
    () => (streaming ? splitMarkdownStable(display) : { stable: '', tail: display }),
    [display, streaming]
  );

  // ── Collapse state ────────────────────────────────────────────────────
  // `expanded` tracks whether the user has opened the fold. It resets to
  // false whenever a NEW streaming turn begins (streaming flips true→false
  // on the previous turn's end, then the next turn starts fresh).
  // We intentionally do NOT reset on `streaming === true` because the
  // expanded state should survive re-renders during the same stream.
  const [expanded, setExpanded] = useState(false);
  const prevStreamingRef = useRef(streaming);

  // When a new stream begins (streaming goes false→true), reset expanded
  // so the incoming turn starts collapsed once it finishes streaming.
  useEffect(() => {
    if (!prevStreamingRef.current && streaming) {
      setExpanded(false);
    }
    prevStreamingRef.current = streaming;
  }, [streaming]);

  // Determine whether to apply the fold. Only after streaming ends and the
  // text is long enough. Computed lazily so the O(n) split never runs during
  // streaming (display changes every emit then).
  const collapse = useMemo(() => {
    if (streaming) return null;
    const lines = display.split('\n');
    const lineCount = lines.length;
    if (lineCount <= COLLAPSE_THRESHOLD) return { isLong: false as const, lineCount };
    return {
      isLong: true as const,
      lineCount,
      middleLineCount: lineCount - COLLAPSE_HEAD - COLLAPSE_TAIL,
      headText: lines.slice(0, COLLAPSE_HEAD).join('\n'),
      tailText: lines.slice(lineCount - COLLAPSE_TAIL).join('\n'),
    };
  }, [display, streaming]);
  const isLong = collapse?.isLong ?? false;
  const middleLineCount = collapse?.isLong ? collapse.middleLineCount : 0;
  const headText = collapse?.isLong ? collapse.headText : '';
  const tailText = collapse?.isLong ? collapse.tailText : '';

  // Shared markdown renderer — used for both full and split views so the
  // pipeline (REMARK_PLUGINS + ANSWER_MARKDOWN) is always identical.
  const renderMarkdown = (src: string, withCaret = false) => (
    <div className="prose-vellum vlm-md-root text-[15px] leading-[1.7] text-text-primary">
      {/* Always render through ReactMarkdown — including mid-stream — so
         bold / inline code / lists / fenced blocks visually settle the
         moment their markers appear, instead of waiting for the closing
         token. The agent-event coalescer in App.tsx already caps the
         delta firing rate at ~60Hz, and our `components` map + remark
         plugin list are module-level constants so react-markdown sees
         identical refs on every render and short-circuits work where
         it can. Code-block Shiki highlighting is itself async, so it
         naturally settles only when the streamed code stops changing. */}
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        components={ANSWER_MARKDOWN}
      >
        {src}
      </ReactMarkdown>
      {withCaret && <span className="vlm-caret" />}
    </div>
  );

  return (
    <div className="group relative">
      {isLong && !expanded ? (
        // ── Collapsed view ──────────────────────────────────────────────
        <>
          {renderMarkdown(headText)}
          {/* Fold indicator row */}
          <div
            className="vlm-assistant-collapse-fold"
            style={FOLD_ROW_STYLE}
            role="button"
            tabIndex={0}
            aria-label={tt('msg.showLinesAria', { count: middleLineCount })}
            onClick={() => setExpanded(true)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(true); } }}
          >
            <span className="vlm-assistant-collapse-fold__count" style={FOLD_COUNT_STYLE}>
              &hellip;&nbsp;{tt(pluralKey('msg.linesHidden', middleLineCount), { count: middleLineCount })}
            </span>
            <button
              type="button"
              className="vlm-assistant-collapse-fold__action"
              style={FOLD_ACTION_STYLE}
              onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
              tabIndex={-1}
            >
              {tt('msg.showFull')}
            </button>
          </div>
          {renderMarkdown(tailText)}
        </>
      ) : streaming ? (
        // ── Streaming view — completed blocks render through the memoized
        // StableMarkdown (no re-parse per emit); only the tail block
        // re-parses live so its markers still settle as they arrive.
        <div className="prose-vellum vlm-md-root text-[15px] leading-[1.7] text-text-primary">
          {streamSplit.stable && <StableMarkdown src={streamSplit.stable} />}
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
            {streamSplit.tail}
          </ReactMarkdown>
          <span className="vlm-caret" />
        </div>
      ) : (
        // ── Settled full view — parse markdown once ─────────────────────
        <>
          {renderMarkdown(display)}
          {/* Collapse trigger — only after expansion of a long turn */}
          {isLong && expanded && (
            <button
              type="button"
              className="vlm-assistant-collapse-trigger"
              style={COLLAPSE_TRIGGER_STYLE}
              onClick={() => setExpanded(false)}
            >
              {tt('common.collapse')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function ThinkingDots() {
  return (
    <div className="flex items-center gap-1">
      <span className="h-1.5 w-1.5 rounded-full bg-text-tertiary animate-thinking-dot-1" />
      <span className="h-1.5 w-1.5 rounded-full bg-text-tertiary animate-thinking-dot-2" />
      <span className="h-1.5 w-1.5 rounded-full bg-text-tertiary animate-thinking-dot-3" />
    </div>
  );
}
