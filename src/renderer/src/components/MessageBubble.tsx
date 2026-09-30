import { memo, useCallback, useMemo, useState } from 'react';
import {
  Copy,
  Check,
  AlertTriangle,
  CircleSlash,
  RotateCcw,
  RefreshCw,
  Repeat,
  Settings,
  Star,
  Minimize2
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { AssistantTurn } from '@/stores/chat';
import type { ProviderErrorKind } from '@shared/types';
import { useChat } from '@/stores/chat';
import {
  healSplitWords,
  splitCompletion,
} from '@/lib/turn-body';
import { useChatSessions } from '@/stores/chat-sessions';
import { usePermissions } from '@/stores/permissions';
import { TurnEndCard } from './chat/TurnEndCard';
import { ExploreGroup } from './chat/ExploreGroup';
import { TurnBody } from './chat/TurnBody';
import { usePendingQuestion } from '@/lib/pending-question';
import { TurnFilesCard, type ChangedFile } from './chat/TurnFilesCard';
import { diffMetaOf } from './chat/diff-preview';
import { segmentBody } from '@/lib/activity-run';
import { pickAnswerIndex } from '@/lib/turn-answer';
import { SubagentRow } from './chat/SubagentRow';
import { useSubagents } from '@/stores/subagents';
import { useStarred } from '@/stores/starred';
import { host } from '@/lib/host';
import { computePlanView } from '@/lib/plan-turn';
import { useT, useLocaleStore, type TranslationKey } from '@/i18n';
import { AssistantText } from './message/AssistantBody';
import { PlanEditor, PlanApprovedCard } from './message/PlanReviewCard';
import { PLAN_READY_MARKER } from '@/lib/plan-prompt';
import { TurnShotsCard } from './message/TurnShotsCard';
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
  // Null unless the LAST turn in the chat is holding an unanswered question;
  // derived, so answering it clears this without any state to reset.
  const pendingQuestion = usePendingQuestion();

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
  // Children with a known parent render under that call's row (SubagentsFor);
  // only one whose parent is unknown still collects at the foot of the turn.
  const turnSubagents = useMemo(
    () => allSubagents.filter((sa) => sa.parentToolId === undefined),
    [allSubagents]
  );


  // Star bookmark data — the hover toggle button was removed in the calm-UI
  // pass (to be redesigned); already-starred turns keep their accent edge.
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const starred = useStarred((s) => s.starred.has(`${activeChatId ?? '_'}:${turnIndex}`));

  /**
   * The answer has finished REVEALING — which is later than the stream
   * ending: the reveal drains for a beat afterwards, and the receipts used to
   * arrive over an answer still typing itself out.
   */
  const [answerRevealed, setAnswerRevealed] = useState(false);
  const markAnswerRevealed = useCallback(() => setAnswerRevealed(true), []);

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
        const compactedEl = turn.compacted ? <CompactedLine compacted={turn.compacted} /> : null;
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
        const { activity: bodyWithoutCompletion, completionIds, questionIds } = splitCompletion(
          healSplitWords(turn.body),
          nameOfTool
        );
        const body = bodyWithoutCompletion;
        const completionEl =
          completionIds.map((id) => <TurnEndCard key={id} toolId={id} />);
        // The question the turn ended on — its own row under the answer, not a
        // step folded into the work. Answering it happens at the composer.
        const questionEl = questionIds.map((id) => <TurnEndCard key={id} toolId={id} />);
        /** Render ONE text block. Tools and thinking go through renderBlocks,
         *  which segments them; this only ever sees prose. */
        const renderBlock = (block: { kind: 'text'; text: string }, i: number, isAnswer = false) => {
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
              {...(isAnswer ? { onRevealed: markAnswerRevealed } : {})}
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
        const awaitingAnswer =
          pendingQuestion !== null && turn.toolCallIds.includes(pendingQuestion.id);
        const segments = segmentBody(body);
        const answerIndex = pickAnswerIndex(segments, {
          streaming: turn.streaming,
          hasSignoff: completionIds.length > 0,
          interrupted: Boolean(turn.error || turn.aborted),
        });
        const renderBlocks = () => {
          // The turn is one flat flow of lines and ends in prose. Only the
          // LAST text segment is the answer; every text segment before it is
          // the model talking to itself between calls ("I'll rewrite it
          // correctly now") and reads as a quiet line like the steps around
          // it (user screenshot 2026-09-05: six paragraphs of narration
          // between six identical writes). While the turn streams the last
          // text is still full, since it may yet become the answer.
          // When the turn signs off through attempt_completion, THAT is the
          // answer and every text before it is narration — including the
          // last one, which used to stand in full next to the sign-off and
          // then shrink at turn end.
          // And a text with a step after it is narration even while the turn
          // streams: only the text that ENDS the body can be the answer
          // (screenshot 2026-09-06 — a full paragraph stood between two
          // steps because it was the last text, not the last thing).

          const nodes = segments.map((seg, i) => {
            // The run still being written is the one the reader is watching;
            // every earlier one was closed by a text block and is history. This
            // is keyed on the TURN, not on whether a call happens to be in
            // flight — a run that folded itself shut whenever the model paused
            // to think snapped open and closed all turn long, and the progress
            // vanished in between (user report 2026-09-10).
            const growing = turn.streaming && i === segments.length - 1;
            if (seg.kind === 'activity') {
              return <ExploreGroup key={`s${i}`} members={seg.members} growing={growing} />;
            }
            if (seg.kind === 'tool') {
              // A sign-off the turn outlived: the summary it wrote too early,
              // as a quiet line where it happened.
              const call = useChat.getState().toolCalls[seg.id];
              if (call?.name === 'attempt_completion') {
                const result = call.finalInput?.['result'];
                return typeof result === 'string' && result.trim()
                  ? <AssistantText key={`s${i}`} text={result} streaming={false} />
                  : null;
              }
              // A lone step is a stretch of one — the same line.
              return (
                <ExploreGroup key={`s${i}`} members={[{ kind: 'tool', id: seg.id }]} growing={growing} />
              );
            }
            if (seg.kind === 'thinking') {
              // Reasoning on its own is a line too: its duration and first words.
              return <ExploreGroup key={`s${i}`} members={[seg]} growing={growing} />;
            }
            // What the model says between steps is prose like any other
            // (user call 2026-09-06: "if it is not a thinking chunk, it is
            // plain chat"); the fold is what keeps it out of the way later.
            return renderBlock({ kind: 'text', text: seg.text }, seg.blockIndex, i === answerIndex);
          });
          return {
            activity: nodes.filter((_, i) => i !== answerIndex),
            answer: answerIndex === -1 ? null : nodes[answerIndex],
            // The turn currently ends in prose. TurnBody waits out the dwell
            // before treating that as "the work is over" — mid-run narration
            // looks identical from here (see lib/turn-fold).
            answering: answerIndex !== -1,
            stepCount: segments.length,
          };
        };

        // Live and settled draw the same thing in the same order: a run in
        // flight is open with its live step as its last row, and closes in
        // place when it settles. Nothing jumps. The cards below are for a
        // settled turn only; reading the store directly is fine because a
        // settled turn's calls no longer mutate.
        const settledCalls = useChat.getState().toolCalls;
        // The screenshots this turn took, in order — the design loop's
        // edit→look→judge cycle, shown rather than summarised.
        // Both receipts below are drawn only once the turn has SETTLED, and
        // both used to be computed on every frame of it — the diff parse in
        // particular, for every write in the turn, sixty times a second,
        // thrown away each time. A streaming turn now computes neither.
        // Nothing is drawn under the answer until the answer is on screen.
        // A turn holding a question is PAUSED, not finished. Its receipts —
        // the shots it took, the files it changed — are a closing summary,
        // and arriving under an unanswered question they read as "that was
        // the last of it" while the model is standing there waiting (user
        // screenshot 2026-09-14). They come when the turn actually ends.
        const receipts =
          !turn.streaming && !awaitingAnswer && (answerIndex === -1 || answerRevealed);
        const shots: Array<{ mediaType: string; base64: string; caption?: string; path?: string }> = [];
        if (receipts) {
          for (const id of turn.toolCallIds) {
            const d = settledCalls[id]?.display;
            if (d && d.kind === 'image') shots.push(d);
          }
        }
        // The distinct files this turn changed — one quiet line under the
        // reply, the review panel one click away.
        const turnHadSteps = turn.toolCallIds.length > 0;
        // The files this turn changed, with the lines each write added and
        // removed — the closing card's rows.
        let edited = false;
        const changedFiles: ChangedFile[] = (() => {
          if (!receipts) return [];
          const byPath = new Map<string, ChangedFile>();
          for (const id of turn.toolCallIds) {
            const t = settledCalls[id];
            if (!t || t.isError || !WRITE_TOOLS.has(t.name)) continue;
            const p = t.finalInput?.['path'];
            if (typeof p !== 'string' || !p) continue;
            if (t.name === 'replace_in_file') edited = true;
            const d = diffMetaOf(t) ?? { added: 0, removed: 0 };
            const cur = byPath.get(p) ?? { path: p, added: 0, removed: 0 };
            byPath.set(p, { path: p, added: cur.added + d.added, removed: cur.removed + d.removed });
          }
          return [...byPath.values()];
        })();

        return (
          <>
            {failoverEl}
            {compactedEl}
            {/* The clock stays over a turn that ended in an error or an abort:
                it worked for that long, and hiding the head left the last
                "Working for" the eye had seen standing. */}
            {(() => {
              const { activity, answer, answering, stepCount } = renderBlocks();
              // A turn that ended by ASKING is paused, not finished: the
              // question is still on screen and the reader has not answered.
              // Folding its work away and calling it "Worked for 19s" breaks
              // one run in half — which is what findPendingQuestion's own
              // comment says this is here to prevent, and it was never wired.
              const awaiting = awaitingAnswer;
              return (
                <TurnBody
                  turn={turn}
                  hasSteps={turnHadSteps}
                  awaiting={awaiting}
                  answering={answering}
                  stepCount={stepCount}
                  activity={activity}
                  answer={answer}
                />
              );
            })()}
            {subagentsEl}
            {/* The sign-off IS the answer: it streams in as the last thing
                the model says, so it comes before the receipts. Rendered
                after them, the files card popped in ABOVE the words still
                arriving at turn end (user report 2026-09-06). */}
            {completionEl}
            {questionEl}
            {!turn.streaming && shots.length > 0 && <TurnShotsCard shots={shots} />}
            {!turn.streaming && changedFiles.length > 0 && <TurnFilesCard files={changedFiles} edited={edited} />}
          </>
        );
      })()}
      {!turn.streaming && !!turn.text && (
        <AssistantActionRow text={turn.text} turnIndex={turnIndex} />
      )}
      {turn.error && (
        <ErrorBlock message={turn.error} onRetry={handleRetry} kind={turn.errorKind} provider={turn.errorProvider} />
      )}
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



/** The sentence each provider failure is said in, in the reader's language. */
const ERROR_HEADLINE: Record<ProviderErrorKind, TranslationKey> = {
  auth: 'error.auth',
  billing: 'error.billing',
  'rate-limit': 'error.rateLimit',
  'model-not-found': 'error.modelNotFound',
  'bad-request': 'error.badRequest',
  'provider-error': 'error.providerError',
  'local-only': 'error.localOnly',
};

/** The one way back from each failure. A retry is offered only where the
 *  same request could succeed; a key or an empty account will not change by
 *  asking again. */
function errorAction(kind: ProviderErrorKind | undefined): 'retry' | 'model' | 'providers' | 'privacy' {
  if (kind === 'billing' || kind === 'model-not-found') return 'model';
  if (kind === 'auth') return 'providers';
  if (kind === 'local-only') return 'privacy';
  return 'retry';
}

function ErrorBlock({
  message,
  onRetry,
  kind,
  provider,
}: {
  message: string;
  onRetry?: () => void;
  kind?: ProviderErrorKind;
  provider?: string;
}) {
  const tt = useT();
  // One line. The eyebrow, the provider badge, the code box and the
  // "try a cheaper model" button were four things around one sentence
  // (user call 2026-09-02). The sentence, and the way back: that is all.
  const [open, setOpen] = useState(false);
  // A classified failure is said in the reader's language; the host's own
  // words (the provider's message among them) are one click away.
  const headline = kind ? tt(ERROR_HEADLINE[kind], { provider: provider ?? '' }) : null;
  const first = headline ?? message.split('\n')[0]!.trim();
  const isLong = headline !== null || message.length > first.length || first.length > 160;
  const shown = open
    ? headline ? `${headline}\n${message}` : message
    : first.slice(0, 160) + (first.length > 160 ? '…' : '');
  const action = errorAction(kind);
  return (
    <div className="vlm-chat-error" role="alert">
      <AlertTriangle className="vlm-chat-error-icon" strokeWidth={1.8} aria-hidden />
      <span
        className={cn('vlm-chat-error-text', isLong && 'vlm-chat-error-text--more')}
        title={isLong && !open ? tt('msg.showDetails') : undefined}
        onClick={() => { if (isLong) setOpen((o) => !o); }}
      >
        {shown}
      </span>
      {action === 'model' ? (
        <button
          type="button"
          className="vlm-chat-error-retry"
          onClick={() => window.dispatchEvent(new CustomEvent('vlm:open-model-picker'))}
        >
          <Repeat className="h-3 w-3" strokeWidth={2} aria-hidden />
          {tt('msg.changeModel')}
        </button>
      ) : action === 'providers' || action === 'privacy' ? (
        <button
          type="button"
          className="vlm-chat-error-retry"
          onClick={() => window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: action } }))}
        >
          <Settings className="h-3 w-3" strokeWidth={2} aria-hidden />
          {tt('msg.openSettings')}
        </button>
      ) : onRetry && (
        <button type="button" className="vlm-chat-error-retry" onClick={onRetry} title={tt('msg.retryTitle')}>
          <RotateCcw className="h-3 w-3" strokeWidth={2} aria-hidden />
          {tt('common.retry')}
        </button>
      )}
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

/**
 * One quiet sentence where the context was made smaller, in the turn it
 * happened: what it was before and after, and what the model will do about
 * it. A notice, not a card — nothing to click, and it must not compete with
 * the answer.
 */
function CompactedLine({ compacted: c }: { compacted: NonNullable<AssistantTurn['compacted']> }): React.ReactElement {
  const tt = useT();
  const locale = useLocaleStore((s) => s.locale);
  // Whole numbers, grouped: the compact notation writes "118 B" in Turkish (bin),
  // which reads as bytes.
  const n = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const vars = { before: n.format(c.beforeTokens), after: n.format(c.afterTokens), kept: c.keptTurns };
  const text =
    c.kind === 'summarised'
      ? tt('msg.compactSummarised', vars)
      : c.forgottenFiles
        ? `${tt('msg.compactPruned', vars)} ${tt('msg.compactPrunedFiles', { count: c.forgottenFiles })}`
        : tt('msg.compactPruned', vars);
  return (
    <p className="vlm-compacted-line" role="note">
      <Minimize2 className="h-3 w-3 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  );
}
