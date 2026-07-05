import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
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
import { ThinkingBlock, AssistantText, ThinkingDots } from './message/AssistantBody';
import { REMARK_PLUGINS, ANSWER_MARKDOWN } from './message/markdown-config';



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

