import { memo, useCallback, useMemo, useState } from 'react';
import {
  Copy,
  Check,
  AlertTriangle,
  CircleSlash,
  RotateCcw,
  RefreshCw,
  Star
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { AssistantTurn } from '@/stores/chat';
import { useChat } from '@/stores/chat';
import {
  healSplitWords,
  splitCompletion,
  pickAnswerIndex,
} from '@/lib/turn-body';
import { useChatSessions } from '@/stores/chat-sessions';
import { usePermissions } from '@/stores/permissions';
import { ToolCallCard } from './ToolCallCard';
import { ExploreGroup } from './chat/ExploreGroup';
import { ActivityTicker } from './chat/ActivityTicker';
import { LiveLine } from './chat/LiveLine';
import { segmentBody } from '@/lib/activity-run';
import { SubagentRow } from './chat/SubagentRow';
import { useSubagents } from '@/stores/subagents';
import { useStarred } from '@/stores/starred';
import { host } from '@/lib/host';
import { openReviewChanges } from '@/lib/open-changes';
import { computePlanView } from '@/lib/plan-turn';
import { usePendingQuestion } from '@/lib/pending-question';
import { useT, pluralKey } from '@/i18n';
import { ThinkingBlock, AssistantText } from './message/AssistantBody';
import { PlanEditor, PlanApprovedCard } from './message/PlanReviewCard';
import { PLAN_READY_MARKER } from '@/lib/plan-prompt';
import { BeforeAfterCard } from './message/BeforeAfterCard';
export { UserMessage } from './message/UserMessage';





/** Tools whose successful call means a file on disk changed. */
const WRITE_TOOLS = new Set(['write_to_file', 'replace_in_file']);

/* === Assistant bubble — full-width, contains thinking + text + tools */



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
  const { isPlanTurn, isApprovedPlanTurn, planText } = computePlanView(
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


  // A turn that asked a question is PAUSED, not finished. Collapsing its work
  // to "Worked 14s" while the question is still on screen splits one run into
  // a spent half and a live half; the answer continues this turn's work.
  const pendingQuestion = usePendingQuestion();
  const awaitingAnswer =
    !!pendingQuestion && turn.toolCallIds.includes(pendingQuestion.id);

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
        // model produced them, with sentences a mid-stream tool call cut in
        // half joined back together. Consecutive explore-class calls coalesce
        // into one counted ExploreGroup row; everything else is its own card.
        // The completion call is the turn's RESULT, not work along the way,
        // so it comes out of the body here and the fold cannot swallow it.
        const nameOfTool = (id: string): string | undefined =>
          useChat.getState().toolCalls[id]?.name;
        const { activity: bodyWithoutCompletion, completionIds } = splitCompletion(
          healSplitWords(turn.body),
          nameOfTool
        );
        const body = bodyWithoutCompletion;
        const completionEl =
          completionIds.map((id) => <ToolCallCard key={id} toolId={id} />);
        /** Render ONE text block. Tools and thinking go through renderBlocks,
         *  which segments them; this only ever sees prose. */
        const renderBlock = (block: { kind: 'text'; text: string }, i: number) => {
          // In a plan turn the plan text is rendered by the live
          // PlanReviewCard below — suppress the raw markdown. An APPROVED
          // plan turn (marker seen outside plan mode) renders as its compact
          // receipt card instead of raw text with a stray [PLAN_READY].
          if (isPlanTurn) return null;
          if (isApprovedPlanTurn && block.text?.includes(PLAN_READY_MARKER)) {
            return <PlanApprovedCard key={`b${i}`} planText={planText} />;
          }
          // Whitespace-only runs are invisible but not free: the block still
          // renders a row, and the parent flex gap lands on both sides of it,
          // so two tool rows with a stray newline between them sat twice as
          // far apart as their neighbours.
          if (!block.text?.trim()) return null;
          return (
            <AssistantText
              key={`b${i}`}
              text={block.text}
              streaming={turn.streaming && i === body.length - 1}
            />
          );
        };

        /**
         * Render a slice of the body through the segmenter.
         *
         * Mapping blocks one-to-one is what produced the stripe: a model that
         * reasons between every call emits tools, thinking, tools, thinking,
         * and each of those came out as its own row with no fold, because no
         * two calls were ever adjacent inside a single block. The segmenter
         * merges a stretch of context-gathering into one counted row, thinking
         * included, in the order it happened.
         */
        const renderBlocks = (blocks: AssistantTurn['body']) => {
          const segments = segmentBody(blocks);
          // No group is a live slot any more: while the turn streams the
          // ActivityTicker carries the one moving line, and after it ends
          // nothing is moving.
          return segments.map((seg, i) => {
            if (seg.kind === 'activity') {
              return <ExploreGroup key={`s${i}`} members={seg.members} />;
            }
            if (seg.kind === 'tool') {
              return <ToolCallCard key={`s${i}`} toolId={seg.id} />;
            }
            if (seg.kind === 'thinking') {
              return (
                <ThinkingBlock
                  key={`s${i}`}
                  text={seg.text}
                  streaming={thinkingStreaming && seg.endedAt === undefined}
                  startedAt={seg.startedAt || undefined}
                  endedAt={seg.endedAt}
                />
              );
            }
            return renderBlock({ kind: 'text', text: seg.text }, seg.blockIndex);
          });
        };

        // The fold splits the body at the final answer: that block stays
        // visible, everything else is "activity". Mid-run narration does not
        // qualify — see pickAnswerIndex.
        const finalTextIdx = pickAnswerIndex(body, completionIds.length > 0);
        // Everything except the answer is activity — including tool calls that
        // came AFTER it, which belong in the fold rather than below the reply.
        const activityBlocks =
          finalTextIdx === -1 ? body : body.filter((_, i) => i !== finalTextIdx);
        if (turn.streaming && !turn.error && !turn.aborted) {
          // One live line for the whole run. Every step flows through the
          // ticker; the rows it collects are its expanded body, and the
          // model's prose renders below it in order. Nothing walks down the
          // page while the turn works.
          const liveActivity = body.filter((b) => b.kind !== 'text');
          const liveText = body
            .map((b, i) => ({ b, i }))
            .filter(({ b }) => b.kind === 'text');
          return (
            <>
              {failoverEl}
              {liveText.map(({ b, i }) =>
                b.kind === 'text' ? renderBlock(b, i) : null
              )}
              {/* The ticker rides at the foot of what the model has said so
                  far, not pinned above it — the run advances from the bottom
                  (user call 2026-09-02). */}
              <ActivityTicker turn={turn} toolIds={turn.toolCallIds}>
                {liveActivity.length > 0 ? renderBlocks(liveActivity) : undefined}
              </ActivityTicker>
              {subagentsEl}
              {completionEl}
              {/* The run's own status line, at the foot of what it has written
                  so far — it moves down with the words. */}
              <LiveLine />
            </>
          );
        }

        // Settled: the transcript in the Claude Code register — narration and
        // activity rows inline, in the order they happened, each row collapsed
        // on its own. There is no outer fold: a stretch of work is already one
        // line, and a second header over it said "Worked 14s" about rows that
        // say what was worked. The answer comes last — tool calls that came
        // after it belong before the reply, not under it. A plan turn and a
        // turn paused on a question keep the raw order; their text is not an
        // answer yet.
        const reorder = !isPlanTurn && !awaitingAnswer && finalTextIdx !== -1;
        const answer = reorder ? body[finalTextIdx]! : null;

        // Before/after receipt — when the turn captured 2+ screenshots
        // (the design loop's edit→look→judge cycle), show the first and
        // last frame side by side. getState() is safe here: the turn is
        // settled, so its tool calls no longer mutate.
        const settledCalls = useChat.getState().toolCalls;
        const shots: Array<{ mediaType: string; base64: string; caption?: string }> = [];
        for (const id of turn.toolCallIds) {
          const d = settledCalls[id]?.display;
          if (d && d.kind === 'image') shots.push(d);
        }
        const shotPair = shots.length >= 2 ? { before: shots[0]!, after: shots[shots.length - 1]! } : null;

        // The distinct files this turn changed — one quiet line under the
        // reply, the review panel one click away.
        const changedFiles = (() => {
          const paths = new Set<string>();
          for (const id of turn.toolCallIds) {
            const t = settledCalls[id];
            if (!t || t.isError || !WRITE_TOOLS.has(t.name)) continue;
            const p = t.finalInput?.['path'];
            if (typeof p === 'string' && p) paths.add(p);
          }
          return [...paths];
        })();

        return (
          <>
            {failoverEl}
            {renderBlocks(reorder ? activityBlocks : body)}
            {subagentsEl}
            {shotPair && <BeforeAfterCard before={shotPair.before} after={shotPair.after} />}
            {answer && answer.kind === 'text' && renderBlock(answer, finalTextIdx)}
            {changedFiles.length > 0 && (
              <button
                type="button"
                className="vlm-turn-changed"
                title={[tt('turn.filesChangedTitle'), ...changedFiles].join(String.fromCharCode(10))}
                onClick={openReviewChanges}
              >
                ◇ {tt(pluralKey('turn.filesChanged', changedFiles.length), { count: changedFiles.length })}
              </button>
            )}
            {completionEl}
          </>
        );
      })()}
      {!turn.streaming && !!turn.text && (
        <AssistantActionRow text={turn.text} turnIndex={turnIndex} />
      )}
      {turn.error && <ErrorBlock message={turn.error} onRetry={handleRetry} />}
      {turn.aborted && !turn.error && <AbortedBlock />}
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

