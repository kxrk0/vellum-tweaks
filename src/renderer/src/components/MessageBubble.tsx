import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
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
import { healSplitWords, turnHasActivity, dropSupersededPlans, splitCompletion } from '@/lib/turn-body';
import { useChatSessions } from '@/stores/chat-sessions';
import { usePermissions } from '@/stores/permissions';
import { ToolCallCard } from './ToolCallCard';
import { ExploreGroup } from './chat/ExploreGroup';
import { segmentToolIds } from '@/lib/explore-tools';
import { SubagentRow } from './chat/SubagentRow';
import { useSubagents } from '@/stores/subagents';
import { useStarred } from '@/stores/starred';
import { host } from '@/lib/host';
import { peekFile } from '@/lib/file-peek';
import { openReviewChanges } from '@/lib/open-changes';
import { computePlanView } from '@/lib/plan-turn';
import { t, useT, pluralKey } from '@/i18n';
import { ThinkingBlock, AssistantText, ThinkingDots } from './message/AssistantBody';
import { PlanReviewCard, PlanEditor, PlanApprovedCard } from './message/PlanReviewCard';
import { PLAN_READY_MARKER } from '@/lib/plan-prompt';
import { BeforeAfterCard } from './message/BeforeAfterCard';
export { UserMessage } from './message/UserMessage';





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
  const { isPlanTurn, isApprovedPlanTurn, planText, visibleText } = computePlanView(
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
        // model produced them, with sentences a mid-stream tool call cut in
        // half joined back together. Consecutive explore-class calls coalesce
        // into one counted ExploreGroup row; everything else is its own card.
        // Two passes before anything renders. `update_plan` is stateless, so a
        // turn that revised the plan five times left five identical PLAN rows,
        // four of them stale — only the last survives. And the completion call
        // is the turn's RESULT, not work along the way: it comes out of the
        // body here so the fold cannot swallow it.
        const nameOfTool = (id: string): string | undefined =>
          useChat.getState().toolCalls[id]?.name;
        const { activity: bodyWithoutCompletion, completionIds } = splitCompletion(
          dropSupersededPlans(healSplitWords(turn.body), nameOfTool),
          nameOfTool
        );
        const body = bodyWithoutCompletion;
        const completionEl =
          completionIds.length > 0 ? <ToolActivity ids={completionIds} /> : null;
        const renderBlock = (block: AssistantTurn['body'][number], i: number) => {
          if (block.kind === 'tools') {
            return <ToolActivity key={`b${i}`} ids={block.ids} />;
          }
          // In a plan turn the plan text is rendered by the live
          // PlanReviewCard below — suppress the raw markdown. An APPROVED
          // plan turn (marker seen outside plan mode) renders as its compact
          // receipt card instead of raw text with a stray [PLAN_READY].
          if (isPlanTurn) return null;
          if (isApprovedPlanTurn && block.text?.includes(PLAN_READY_MARKER)) {
            return <PlanApprovedCard key={`b${i}`} planText={planText} />;
          }
          if (!block.text) return null;
          return (
            <AssistantText
              key={`b${i}`}
              text={block.text}
              streaming={turn.streaming && i === body.length - 1}
            />
          );
        };

        // The fold splits the body at the final answer: the last text block
        // stays visible, everything before it is "activity".
        // The answer is the LAST text block, wherever it sits. It used to
        // count only when the turn happened to END on text; a turn that
        // finished with a tool call (writing the file it had just described)
        // folded its entire answer away, leaving nothing but "Worked 12s".
        let finalTextIdx = -1;
        for (let i = body.length - 1; i >= 0; i--) {
          const b = body[i]!;
          if (b.kind === 'text' && b.text) { finalTextIdx = i; break; }
        }
        // Everything except the answer is activity — including tool calls that
        // came AFTER it, which belong in the fold rather than below the reply.
        const activityBlocks =
          finalTextIdx === -1 ? body : body.filter((_, i) => i !== finalTextIdx);
        // Thinking alone is NOT activity: it has its own collapsible block, so
        // folding on it stacked two disclosures over a one-line reply.
        const hasActivity = turnHasActivity(activityBlocks, turnSubagents.length);
        const folded = !turn.streaming && hasActivity && !isPlanTurn;

        if (!folded) {
          return (
            <>
              {thinkingEl}
              {failoverEl}
              {body.map(renderBlock)}
              {subagentsEl}
              {completionEl}
            </>
          );
        }

        // Proof chips — auto-verify outcomes on the finished turn. Quiet by
        // design: muted check for pass, warning ✕ + count for fail. A failed
        // chip is a one-click fix: it pre-fills a repair prompt.
        const verifyChips = (turn.verify ?? [])
          .filter((v) => v.status === 'pass' || v.status === 'fail')
          .map((v) => {
            const label = v.stage === 'typecheck' ? 'tsc' : v.stage === 'tests' ? 'test' : v.stage;
            const failed = v.status === 'fail';
            const fillFix = (): void => {
              const count =
                v.errorCount != null
                  ? ` (${v.errorCount} error${v.errorCount === 1 ? '' : 's'})`
                  : '';
              window.dispatchEvent(
                new CustomEvent('vlm:fill-chat-input', {
                  detail: {
                    text: `The ${v.stage} verification failed on your last turn${count}. Run it, read the errors, and fix them.`,
                  },
                })
              );
            };
            return (
              <span
                key={v.stage}
                role={failed ? 'button' : undefined}
                tabIndex={failed ? 0 : undefined}
                className={cn(
                  'ml-2 inline-flex items-center gap-1 font-mono text-[10.5px]',
                  failed && 'cursor-pointer underline decoration-dotted underline-offset-2'
                )}
                style={{ color: failed ? 'var(--warning)' : 'var(--text-muted)' }}
                title={failed ? tt('turn.verifyFixTitle', { stage: label }) : label}
                onClick={failed ? (e) => { e.stopPropagation(); fillFix(); } : undefined}
                onKeyDown={
                  failed
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          fillFix();
                        }
                      }
                    : undefined
                }
              >
                {failed ? '✕' : '✓'} {label}
                {failed && v.errorCount != null ? ` ${v.errorCount}` : ''}
              </span>
            );
          });

        // Self-review chip — the agent read its own diff before finishing.
        // Blockers were already fixed in-loop, so what's left to act on are
        // the advisory notes: clicking hands them to the composer.
        const reviewChip = (() => {
          const review = turn.selfReview;
          if (!review || review.skipped) return null;
          const notes = review.findings.filter((f) => f.severity === 'note');
          const clean = review.findings.length === 0;
          const fillNotes = (): void => {
            const body = notes
              .map((f) => `- ${f.file ? (f.line != null ? `${f.file}:${f.line}` : f.file) + ' — ' : ''}${f.note}`)
              .join('\n');
            window.dispatchEvent(
              new CustomEvent('vlm:fill-chat-input', {
                detail: { text: `${tt('turn.reviewNotesPrompt')}\n\n${body}` },
              })
            );
          };
          return (
            <span
              key="self-review"
              role={notes.length > 0 ? 'button' : undefined}
              tabIndex={notes.length > 0 ? 0 : undefined}
              className={cn(
                'ml-2 inline-flex items-center gap-1 font-mono text-[10.5px]',
                notes.length > 0 && 'cursor-pointer underline decoration-dotted underline-offset-2'
              )}
              style={{ color: 'var(--text-muted)' }}
              title={clean ? tt('turn.reviewCleanTitle') : tt('turn.reviewNotesTitle')}
              onClick={notes.length > 0 ? (e) => { e.stopPropagation(); fillNotes(); } : undefined}
              onKeyDown={
                notes.length > 0
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        fillNotes();
                      }
                    }
                  : undefined
              }
            >
              {clean ? '✓ review' : `⌁ review ${notes.length}`}
            </span>
          );
        })();

        // Before/after receipt — when the turn captured 2+ screenshots
        // (the design loop's edit→look→judge cycle), show the first and
        // last frame side by side under the fold header.
        const shotPair = (() => {
          const tc = useChat.getState().toolCalls;
          const shots: Array<{ mediaType: string; base64: string; caption?: string }> = [];
          for (const id of turn.toolCallIds) {
            const d = tc[id]?.display;
            if (d && d.kind === 'image') shots.push(d);
          }
          return shots.length >= 2 ? { before: shots[0]!, after: shots[shots.length - 1]! } : null;
        })();

        // Changed-files chip — how many distinct files this turn touched,
        // click-through to the review overlay. getState() is safe here: the
        // turn is settled, so its tool calls no longer mutate.
        const changedFileCount = (() => {
          const tc = useChat.getState().toolCalls;
          const paths = new Set<string>();
          for (const id of turn.toolCallIds) {
            const t = tc[id];
            if (!t || t.isError || !WRITE_TOOLS.has(t.name)) continue;
            const p = t.finalInput?.['path'];
            if (typeof p === 'string' && p) paths.add(p);
          }
          return paths.size;
        })();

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
              {reviewChip}
              {changedFileCount > 0 && (
                <span
                  role="button"
                  tabIndex={0}
                  className="ml-2 inline-flex cursor-pointer items-center gap-1 font-mono text-[10.5px] text-[var(--text-muted)] underline decoration-dotted underline-offset-2 hover:text-[var(--text-secondary)]"
                  title={tt('turn.filesChangedTitle')}
                  onClick={(e) => {
                    e.stopPropagation();
                    openReviewChanges();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      openReviewChanges();
                    }
                  }}
                >
                  ◇ {tt(pluralKey('turn.filesChanged', changedFileCount), { count: changedFileCount })}
                </span>
              )}
              <ChevronRight size={12} strokeWidth={2} className="vlm-worked-caret" aria-hidden />
            </button>
            {shotPair && <BeforeAfterCard before={shotPair.before} after={shotPair.after} />}
            <div className={cn('vlm-worked-collapse', activityOpen && 'is-open')}>
              <div className="vlm-worked-collapse-inner">
                {thinkingEl}
                {failoverEl}
                {activityBlocks.map(renderBlock)}
                {subagentsEl}
              </div>
            </div>
            {finalTextIdx !== -1 && renderBlock(body[finalTextIdx]!, finalTextIdx)}
            {completionEl}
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

