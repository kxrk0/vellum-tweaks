import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Brain, FileText, RotateCw } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useShallow } from 'zustand/react/shallow';
import { ToolCallCard } from '../ToolCallCard';
import { SubagentsFor } from './SubagentRow';
import { cn } from '@/lib/cn';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { stepMetaOf, summarizeRun } from '@/lib/run-summary';
import {
  presentRun,
  windowRun,
  runNeedsHeader,
  type RunStep,
  type ThoughtChip,
} from '@/lib/run-present';
import { stepFlow, type StepFlow } from '@/lib/run-flow';
import { isExploreTool } from '@/lib/explore-tools';
import { DIFF_TOOLS } from '@/lib/tool-view-prefs';
import { describeToolEvent, TOOL_ICONS } from '../ToolCallCard';
import { useT, pluralKey } from '@/i18n';

/**
 * ExploreGroup — a stretch of work reads as a shape, not a list.
 *
 * The register is still one line per step (user call 2026-09-06), but the
 * line list is no longer what the reader meets first. A real turn is mostly
 * repetition and one-second pauses, so `presentRun` folds consecutive
 * identical calls into `×N` and demotes a short thought to a `⟳ 2s` chip on
 * the step it led to; what is left gets a header sentence — "Ran 2 commands
 * (4 failed), edited styles.css" — and folds under it.
 *
 *   ▸ Ran 2 commands (4 failed), read styles.css, edited styles.css   ●
 *       ▷ Read styles.css                                    ⟳ 1s
 *       ▷ Edit card:hover selector          ×4   ⟳ 1s      failed
 *       … 6 more steps
 *       ▷ Read index.html                                    ⟳ 1s
 *
 * A run is open the whole time it is being written — watching it work is the
 * point of the live view — and it opens itself when it failed, because that is
 * when the detail is worth a click. The moment the work finishes it folds on
 * its own. The header is the control either way, and every step is one line
 * behind it.
 */
interface Props {
  members: ActivityMember[];
  /**
   * This is the run the turn is still writing: the turn streams and no text
   * has closed it. It stays open for as long as that lasts.
   *
   * Deliberately NOT derived from whether a call happens to be in flight.
   * Between two steps the model is thinking or typing, nothing is pending, and
   * a run keyed on that snapped open and shut all turn long with the progress
   * invisible in between (user report 2026-09-10).
   */
  growing?: boolean;
}

const isLive = (t: ToolCallView): boolean => t.status === 'pending' || t.status === 'running';
const EXCERPT_CHARS = 120;

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1)}…` : flat;
}

/** The reel's travel — matches --dur-reel. The outgoing step is mounted for
 *  exactly as long as it takes to roll out of the window. */
const SLOT_LEAVE_MS = 760;

/** Matches --dur-close: how long a detail keeps its content after closing. */
const DETAIL_CLOSE_MS = 340;

/**
 * One place where work-in-place happens.
 *
 * A write, a command, a dispatch: while the run is live these do not stack.
 * The slot holds one, and when the next arrives the old wording fades out and
 * the new fades in where it stood — a progression rather than a page that
 * grows nine rows while you watch it.
 *
 * Both are mounted during the swap so the height never collapses between
 * them: the outgoing one is taken out of flow and fades where it was, and the
 * incoming one takes its place immediately.
 */
function RunSlot({ stepKey, children }: { stepKey: string; children: React.ReactNode }) {
  const [leaving, setLeaving] = useState<{ key: string; node: React.ReactNode } | null>(null);
  const prev = useRef<{ key: string; node: React.ReactNode }>({ key: stepKey, node: children });

  useEffect(() => {
    if (prev.current.key === stepKey) {
      prev.current = { key: stepKey, node: children };
      return;
    }
    setLeaving(prev.current);
    prev.current = { key: stepKey, node: children };
    const id = setTimeout(() => setLeaving(null), SLOT_LEAVE_MS);
    return () => clearTimeout(id);
  }, [stepKey, children]);

  return (
    <div className="vlm-run-slot">
      {leaving && (
        <div className="vlm-run-slot-leaving" aria-hidden>
          {leaving.node}
        </div>
      )}
      <div key={stepKey} className="vlm-run-slot-current">
        {children}
      </div>
    </div>
  );
}

/**
 * The live view, in order.
 *
 * The trail keeps every step it holds; the slot keeps only the newest of its
 * own. What matters is that the slot stays WHERE IT HAPPENED: rendering it
 * after every line put a thought, or a write, below reads that came after it
 * — the run said one thing and the order said another (user report
 * 2026-09-14). So the lines split around it: those before the current slot
 * step stay above, those after stay below.
 */
function splitLive(
  steps: readonly RunStep[],
  flowOf: (step: RunStep) => StepFlow
): { before: RunStep[]; slot: RunStep | null; after: RunStep[] } {
  let slotIndex = -1;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (flowOf(steps[i]!) === 'slot') { slotIndex = i; break; }
  }
  const before: RunStep[] = [];
  const after: RunStep[] = [];
  steps.forEach((step, i) => {
    if (i === slotIndex || flowOf(step) !== 'line') return;
    (slotIndex === -1 || i < slotIndex ? before : after).push(step);
  });
  return { before, slot: slotIndex === -1 ? null : steps[slotIndex]!, after };
}

/**
 * Is there anything under this step worth opening?
 *
 * An explore-class call has no body by design — its output was for the model
 * — and its card renders a copy of the step line, so a step that opened one
 * showed the same sentence twice.
 */
function stepHasDetail(step: RunStep, tool: ToolCallView | undefined): boolean {
  if (step.kind === 'thinking') return step.text.trim().length > 0;
  if (!tool) return false;
  if (isExploreTool(tool.name)) return false;
  return tool.result !== undefined || DIFF_TOOLS.has(tool.name);
}

interface Line {
  key: string;
  Icon: typeof FileText;
  sentence: string;
  live: boolean;
  meta: { text: string; tone: 'add' | 'fail' | 'plain' } | null;
  count: number;
  thought: ThoughtChip | null;
}

function ExploreGroupInner({ members, growing = false }: Props) {
  const tt = useT();
  /**
   * Only this run's calls, and only when one of THEM changes.
   *
   * Subscribing to the whole `toolCalls` map meant every mounted run in the
   * turn re-rendered on every streamed delta — the map's identity changes on
   * each one — and each re-render recomputed `presentRun` from scratch. A
   * long turn with twenty stretches paid that twenty times a frame, sixty
   * times a second, which is why a fast provider with many small steps locked
   * the window (user report 2026-09-14: deepseek-flash). Now a stretch
   * re-renders when a step inside IT moves, and the one being written is the
   * only one that moves.
   */
  const ids = useMemo(() => toolIdsOf(members), [members]);
  const toolCalls = useChat(
    useShallow((s) => {
      const subset: Record<string, ToolCallView> = {};
      for (const id of ids) {
        const call = s.toolCalls[id];
        if (call) subset[id] = call;
      }
      return subset;
    })
  );
  /** The step whose detail is open, by key. One at a time: a run with three
   *  diffs open at once is the wall this register exists to avoid. */
  const [openStep, setOpenStep] = useState<string | null>(null);
  /**
   * The step whose detail is still MOUNTED — which outlives the open one by
   * the length of the close.
   *
   * Rendering the body only while open meant closing unmounted it on the
   * first frame: the grid row had nothing left to give up height for, so it
   * went to zero at once and the fold snapped shut while the opening was
   * smooth (user report 2026-09-14: "kapatırken tak diye kapatıyor").
   */
  const [mountedStep, setMountedStep] = useState<string | null>(null);
  useEffect(() => {
    if (openStep !== null) {
      setMountedStep(openStep);
      return;
    }
    const id = setTimeout(() => setMountedStep(null), DETAIL_CLOSE_MS);
    return () => clearTimeout(id);
  }, [openStep]);
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const [showAll, setShowAll] = useState(false);

  const run = useMemo(
    () => presentRun(members, toolCalls, { live: growing }),
    [members, toolCalls, growing]
  );

  const lineOf = (step: RunStep): Line | null => {
    if (step.kind === 'thinking') {
      const live = step.endedAt === undefined;
      const secs = live
        ? Math.max(1, Math.round((Date.now() - step.startedAt) / 1000))
        : step.secs;
      const head = live ? tt('msg.thinking') : tt('msg.thoughtFor', { duration: `${secs}s` });
      const words = excerpt(step.text);
      return {
        key: step.key,
        Icon: Brain,
        sentence: words ? `${head} — ${words}` : head,
        live,
        meta: null,
        count: 1,
        thought: null,
      };
    }

    const tool = toolCalls[step.id];
    if (!tool) return null;
    const live = isLive(tool);
    if (tool.name === 'ask_followup_question') {
      // A question is its own words, and the answer beside them once given.
      const q =
        typeof tool.finalInput?.['question'] === 'string'
          ? (tool.finalInput['question'] as string).trim()
          : '';
      return {
        key: step.key,
        Icon: TOOL_ICONS['ask_followup_question'] ?? FileText,
        sentence: tool.result ? `${q} — ${tool.result}` : q || describeToolEvent(tool, live),
        live,
        meta: null,
        count: step.count,
        thought: step.thought,
      };
    }
    return {
      key: step.key,
      Icon: TOOL_ICONS[tool.name] ?? FileText,
      sentence: describeToolEvent(tool, live),
      live,
      meta: live ? null : stepMetaOf(tool),
      count: step.count,
      thought: step.thought,
    };
  };

  const lines = run.steps.map(lineOf);
  if (lines.every((l) => l === null)) return null;

  const renderLine = (step: RunStep) => {
    const line = lineOf(step);
    if (!line) return null;
    const { key, Icon, sentence, live, meta, count, thought } = line;
    const retries = step.kind === 'tool' ? step.retries : 0;
    // A step the model repeated is the story, not an accident: the count
    // reads danger when what it repeated was failing.
    const repeatTone = meta?.tone === 'fail' ? 'is-fail' : 'is-plain';
    // A step opens only when there is something under it. An explore-class
    // call has no body BY DESIGN — its output was for the model, and the card
    // for one renders a second copy of this very line, which is what put
    // "Searched the web for …" under "Searched the web for …" (user
    // screenshots 2026-09-14).
    const openable = stepHasDetail(step, toolCalls[step.kind === 'tool' ? step.id : '']);
    const isOpen = openable && openStep === key;
    const body =
      step.kind === 'thinking' ? (
        <div className="vlm-run-detail-thought">{step.text}</div>
      ) : (
        <>
          <ToolCallCard toolId={step.id} forceOpen headless />
          <SubagentsFor toolId={step.id} />
        </>
      );
    return (
      <div key={key} className="vlm-run-step">
      <button
        type="button"
        className={cn('vlm-run-line', live && 'is-live', isOpen && 'is-open', !openable && 'is-flat')}
        onClick={openable ? () => setOpenStep(isOpen ? null : key) : undefined}
        {...(openable ? { 'aria-expanded': isOpen } : {})}
        aria-label={sentence}
      >
        <Icon className="vlm-run-icon" strokeWidth={1.7} aria-hidden />
        {/* Keyed on what the row currently SAYS. A retried step keeps its row
            and its place in the list, so when the outcome flips the text is
            the only thing that changes — remounting just this span is what
            lets the old wording leave upward and the new one arrive, instead
            of a dead row sitting above a live one. */}
        <span
          key={`${sentence}|${meta?.text ?? ''}`}
          className={cn('vlm-run-text', 'vlm-run-swap', live && 'vlm-thinking-shimmer')}
        >
          {sentence}
        </span>
        {count > 1 && <span className={cn('vlm-run-count', repeatTone)}>×{count}</span>}
        {retries > 0 && (
          <span
            className="vlm-run-retry"
            title={tt(pluralKey('explore.retried', retries), { count: retries })}
          >
            <RotateCw strokeWidth={2} aria-hidden />
            {retries}
          </span>
        )}
        {thought && (
          <span
            className="vlm-run-think"
            title={tt('msg.thoughtFor', { duration: `${thought.secs}s` })}
          >
            <Brain strokeWidth={1.7} aria-hidden />
            {thought.secs}s
          </span>
        )}
        {meta && <span className={cn('vlm-run-meta', `is-${meta.tone}`)}>{meta.text}</span>}
        {openable && (
          <ChevronRight
            className={cn('vlm-run-open-chev', isOpen && 'is-open')}
            strokeWidth={2}
            aria-hidden
          />
        )}
      </button>
      {/* Kept mounted so it folds both ways, like every other disclosure. */}
      {openable && (
      <div className={cn('vlm-run-detail', isOpen && 'is-open')} aria-hidden={!isOpen}>
        <div>
          <div className="vlm-run-detail-inner">{mountedStep === key && body}</div>
        </div>
      </div>
      )}
      </div>
    );
  };

  /**
   * The live split. A trail accumulates; work-in-place replaces (lib/run-flow).
   *
   * Only while the run is being written — a settled run renders every step as
   * a line, in order, because a calm progression must not cost the record of
   * what happened.
   */
  // Reasoning belongs with the work, not with the trail: it IS the model
  // working in place. Left on the trail it was drawn ABOVE the step it led to
  // — a thought appearing behind the last tool and then vanishing when the
  // next one arrived (user report 2026-09-14).
  const flowOf = (step: RunStep): StepFlow =>
    step.kind === 'thinking' ? 'slot' : stepFlow(toolCalls[step.id]?.name ?? '');
  const liveSteps = growing ? splitLive(run.steps, flowOf) : null;

  const summary = summarizeRun(run.tools, tt);

  // One step is the line; two or more is a stretch, and a stretch gets a head.
  if (!runNeedsHeader(run)) {
    return <div className="vlm-run">{run.steps.map(renderLine)}</div>;
  }


  // Open while the run is being written, open when it failed, folded when it
  // is quiet and done. A manual toggle always wins and sticks.
  const open = openOverride ?? (growing || run.live || run.failed > 0);
  const view = windowRun(run.steps, showAll);

  const stepsBody = liveSteps ? (
    <>
      {liveSteps.before.map(renderLine)}
      {liveSteps.slot && <RunSlot stepKey={liveSteps.slot.key}>{renderLine(liveSteps.slot)}</RunSlot>}
      {liveSteps.after.map(renderLine)}
    </>
  ) : (
    <>
      {view.head.map(renderLine)}
      {view.hidden > 0 && (
        <button
          type="button"
          className="vlm-run-more"
          onClick={() => setShowAll(true)}
          aria-label={tt(pluralKey('explore.moreSteps', view.hidden), { count: view.hidden })}
        >
          {tt(pluralKey('explore.moreSteps', view.hidden), { count: view.hidden })}
        </button>
      )}
      {view.tail.map(renderLine)}
    </>
  );

  return (
    <div className="vlm-run">
      <button
        type="button"
        className={cn('vlm-run-head', run.failed > 0 && 'is-trouble')}
        aria-expanded={open}
        aria-label={open ? tt('explore.collapseRun') : tt('explore.expandRun')}
        onClick={() => setOpenOverride(!open)}
      >
        <ChevronRight className={cn('vlm-run-chev', open && 'is-open')} strokeWidth={2} aria-hidden />
        <span className="vlm-run-head-text">{summary}</span>
        {run.failed > 0 && <span className="vlm-run-alert" aria-hidden />}
      </button>

      {/* Kept mounted so the fold animates both ways — a grid row that goes
          1fr → 0fr and back, the same trick the turn fold uses. */}
      <div className={cn('vlm-run-steps', open && 'is-open')} aria-hidden={!open}>
        <div>
          <div className="vlm-run-steps-inner">
            {stepsBody}
          </div>
        </div>
      </div>
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
