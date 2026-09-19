import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ChevronRight, Brain, FileText, RotateCw } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { ToolCallCard } from '../ToolCallCard';
import { SubagentsFor } from './SubagentRow';
import { cn } from '@/lib/cn';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { stepMetaOf, summarizeRun } from '@/lib/run-summary';
import {
  presentRun,
  signatureOf,
  windowRun,
  runNeedsHeader,
  type RunStep,
} from '@/lib/run-present';
import { isExploreTool } from '@/lib/explore-tools';
import { DIFF_TOOLS } from '@/lib/tool-view-prefs';
import { describeToolEvent, iconForTool, TOOL_ICONS } from '../ToolCallCard';
import { useT, pluralKey } from '@/i18n';
import { ThoughtDisclosure } from '../message/ThoughtDisclosure';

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
  /** The TURN is still streaming — not just this run. A run that was open
   *  while it was being written stays open until the turn is done. */
  turnStreaming?: boolean;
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

/** Matches --dur-close: how long a detail keeps its content after closing. */
const DETAIL_CLOSE_MS = 340;

/** Matches --dur-reel: how long the outgoing wording stays mounted. */
/** Out (240ms) + in (300ms) + a frame's slack. The outgoing line must be gone
 *  from the DOM once its half of the handoff is over, and no earlier: leaving
 *  it longer is what let a screenshot catch two wordings in one row. */
const SLOT_MS = 560;

/** Separator inside the run's shape key — a character no id, name, path or
 *  command contains. */
const SHAPE_SEP = String.fromCharCode(1);

/**
 * A step's wording, reeled rather than swapped.
 *
 * A row is one piece of work, and the work under it keeps moving: a write
 * streams its path in, a call folds the next identical one into a `×N`, a
 * failed edit is retried and the same row becomes the one that succeeded. All
 * of that used to appear by replacement — the old sentence gone between two
 * frames, the new one simply there.
 *
 * The slot is back for exactly this and nothing else (user call 2026-09-14):
 * the change happens IN the row it belongs to. The outgoing line rolls up and
 * out, and only THEN does the new one roll in — a handoff, not a crossfade.
 * Running both at once left two half-lines in one clipped row, and a live row
 * paints its text through a background-clip gradient, so neither half had an
 * opaque fill to hide the other: they interleaved into one unreadable smear
 * (user screenshot 2026-09-14).
 *
 * It is deliberately not the old behaviour: nothing is removed from the run,
 * no step stands in for another, and a step that is genuinely new still gets
 * its own line.
 */
function SlotText({ text, className }: { text: string; className?: string }) {
  const [leaving, setLeaving] = useState<string | null>(null);
  const shown = useRef(text);
  /** The reel's mount key. It changes only for a real change of wording, so a
   *  sentence still arriving does not restart the animation on every chunk. */
  const reelKey = useRef(text);

  useEffect(() => {
    const prev = shown.current;
    if (prev === text) return;
    shown.current = text;
    // A sentence the model is still writing arrives a few characters at a
    // time — "Creating sr", "Creating src/", "Creating src/x.ts" — and each of
    // those used to reel the row: the old wording animated out, the new one in,
    // with a blur on both, dozens of times for one write. That is a sentence
    // growing, not a row changing its mind, so it simply updates.
    if (text.startsWith(prev) || prev.startsWith(text)) return;
    reelKey.current = text;
    setLeaving(prev);
    const id = setTimeout(() => setLeaving(null), SLOT_MS);
    return () => clearTimeout(id);
  }, [text]);

  return (
    <span className={cn('vlm-run-slot', className)}>
      {leaving !== null && (
        <span className="vlm-run-slot-out" aria-hidden>
          {leaving}
        </span>
      )}
      {/* The roll-in waits for the outgoing line to leave, so it is only worn
          when there IS one: a row appearing for the first time would otherwise
          hold an empty box for the length of a handoff that is not happening. */}
      <span
        key={reelKey.current}
        className={cn('vlm-run-slot-in', leaving !== null && 'is-handoff')}
      >
        {text}
      </span>
    </span>
  );
}

/**
 * The mark a running step wears.
 *
 * It was the elapsed seconds in a bordered chip — a number that changed every
 * second on a row whose words were already saying what was happening, and the
 * eye went to the chip (user call 2026-09-14). A ring that turns says the same
 * thing without a digit: still going. The seconds are not lost, they moved to
 * the title, where they are there for whoever wants them.
 */
function RunSpinner({ startedAt }: { startedAt?: number }) {
  const mount = useRef(Date.now());
  const origin = startedAt ?? mount.current;
  const [elapsed, setElapsed] = useState(() => Date.now() - origin);
  useEffect(() => {
    const id = setInterval(() => setElapsed(Date.now() - origin), 1000);
    return () => clearInterval(id);
  }, [origin]);
  const secs = Math.floor(elapsed / 1000);
  const label = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
  return <span className="vlm-run-spin" role="img" aria-label={label} title={label} />;
}
/** What `ask_followup_question` and `attempt_completion` return: the loop
 *  handles them, so the tool body is a placeholder, never an answer. */
const AGENT_CORE_STUB = '(handled by agent core)';
/**
 * Is there anything under this step worth opening?
 *
 * Three kinds of step have no body, and each of them renders a COPY of the
 * step line when asked for one — which is what put the same sentence twice on
 * the screen (user screenshots 2026-09-14):
 *
 *   - an explore-class call: its output went to the model, and its card is a
 *     single line by design;
 *   - the two interaction calls: the loop handles them, so their tool result
 *     is the placeholder string `(handled by agent core)`, which counts as a
 *     result and is not one;
 *   - `new_task`: the child's report is the body, and it renders as its own
 *     row beneath the step rather than inside it.
 */
const BODYLESS_TOOLS = new Set([
  'ask_followup_question',
  'attempt_completion',
  'new_task',
]);

function toolHasDetail(tool: ToolCallView): boolean {
  if (isExploreTool(tool.name) || BODYLESS_TOOLS.has(tool.name)) return false;
  return tool.result !== undefined || DIFF_TOOLS.has(tool.name);
}

/** The icon and the wording a tool step wears. */
function wordingFor(tool: ToolCallView, live: boolean): { Icon: typeof FileText; sentence: string } {
  if (tool.name === 'ask_followup_question') {
    // A question is its own words, and the answer beside them once given.
    //
    // A question that ENDED the turn is lifted out of the run entirely
    // (lib/turn-body); this is the other case — one the turn outlived — and
    // an unanswered one still carries the tool's own stub as its result,
    // which is how "(handled by agent core)" reached the screen as if the
    // reader had said it (user screenshot 2026-09-14).
    const q =
      typeof tool.finalInput?.['question'] === 'string'
        ? (tool.finalInput['question'] as string).trim()
        : '';
    const answer = tool.result && tool.result !== AGENT_CORE_STUB ? tool.result : '';
    return {
      Icon: TOOL_ICONS['ask_followup_question'] ?? FileText,
      sentence: answer ? `${q} — ${answer}` : q || describeToolEvent(tool, live),
    };
  }
  return { Icon: iconForTool(tool.name), sentence: describeToolEvent(tool, live) };
}

interface StepRowProps {
  id: string;
  stepKey: string;
  count: number;
  retries: number;
  thoughtSecs: number | null;
  open: boolean;
  /** The detail outlives `open` by the length of the close. */
  mounted: boolean;
  onToggle: (key: string) => void;
}

/**
 * One step of a run, and the only thing a streamed chunk should cost.
 *
 * The row used to be built inline by the run, which meant a chunk landing in
 * ANY call rebuilt every row in the stretch — its wording, its stat, its
 * icon — and a model calling tools in parallel multiplied that by however
 * many rows were live. Measured on a 120-step run: 7.3 ms for the frame after
 * a single chunk, and it grew with the run (user report 2026-09-14: "tool
 * rawları işlendikçe kasmaya başlıyor").
 *
 * So the row takes primitives, reads its OWN call out of the store, and is
 * memoised: a chunk re-renders the row it belongs to and nothing else. The
 * run above still re-derives its shape — that part is one pass over the
 * steps — but it no longer re-derives 120 rows to do it.
 */
const StepRow = memo(function StepRow({
  id,
  stepKey,
  count,
  retries,
  thoughtSecs,
  open,
  mounted,
  onToggle,
}: StepRowProps) {
  const tt = useT();
  // Its own call, so a chunk that lands here does not touch the run above.
  const tool = useChat((s) => s.toolCalls[id]);
  if (!tool) return null;

  const live = isLive(tool);
  const { Icon, sentence } = wordingFor(tool, live);
  const meta = live ? null : stepMetaOf(tool);
  // A step the model repeated is the story, not an accident: the count
  // reads danger when what it repeated was failing.
  const repeatTone = meta?.tone === 'fail' ? 'is-fail' : 'is-plain';
  // A step opens only when there is something under it. An explore-class
  // call has no body BY DESIGN — its output was for the model, and the card
  // for one renders a second copy of this very line, which is what put
  // "Searched the web for …" under "Searched the web for …" (user
  // screenshots 2026-09-14).
  const openable = toolHasDetail(tool);
  const isOpen = openable && open;

  return (
    <div className="vlm-run-step">
      <button
        type="button"
        className={cn('vlm-run-line', live && 'is-live', isOpen && 'is-open', !openable && 'is-flat')}
        onClick={openable ? () => onToggle(stepKey) : undefined}
        {...(openable ? { 'aria-expanded': isOpen } : {})}
        aria-label={sentence}
      >
        <Icon className="vlm-run-icon" strokeWidth={1.7} aria-hidden />
        {/* Keyed on what the row currently SAYS. A retried step keeps its row
            and its place in the list, so when the outcome flips the text is
            the only thing that changes — remounting just this span is what
            lets the old wording leave upward and the new one arrive, instead
            of a dead row sitting above a live one. */}
        <SlotText
          text={sentence}
          className={cn('vlm-run-text', live && 'vlm-live-label')}
        />
        {/* How long this step has been going. The clock is half of why a
            running row reads as progress rather than as a row that happens to
            be lit: the words say what, the seconds say still. */}
        {live && <RunSpinner startedAt={tool.createdAt} />}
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
        {thoughtSecs !== null && (
          <span className="vlm-run-think" title={tt('msg.thoughtFor', { duration: `${thoughtSecs}s` })}>
            <Brain strokeWidth={1.7} aria-hidden />
            {thoughtSecs}s
          </span>
        )}
        {meta?.tone === 'diff' ? (
          <span className="vlm-run-meta">
            {meta.added > 0 && <span className="vlm-run-diffstat-add">+{meta.added}</span>}
            {meta.added > 0 && meta.removed > 0 && ' '}
            {meta.removed > 0 && <span className="vlm-run-diffstat-del">−{meta.removed}</span>}
          </span>
        ) : (
          meta && <span className={cn('vlm-run-meta', `is-${meta.tone}`)}>{meta.text}</span>
        )}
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
            <div className="vlm-run-detail-inner">
              {mounted && <ToolCallCard toolId={id} forceOpen headless />}
            </div>
          </div>
        </div>
      )}
      {/* A dispatched child is not the step's DETAIL — it is work of its own,
          and it reports whether anyone opened the step or not. Only a dispatch
          can have one, and asking for every step meant a store subscription
          per row — 120 of them on a long run, all filtering an empty list. */}
      {tool.name === 'new_task' && <SubagentsFor toolId={id} />}
    </div>
  );
});

/** A thought inside a run, with a stable toggle so the panel can memoise. */
const RunThought = memo(function RunThought({
  stepKey,
  label,
  text,
  streaming,
  open,
  onToggle,
}: {
  stepKey: string;
  label: string;
  text: string;
  streaming: boolean;
  open: boolean;
  onToggle: (key: string) => void;
}) {
  return (
    <ThoughtDisclosure
      className="vlm-run-think-block"
      label={label}
      text={text}
      streaming={streaming}
      open={open}
      onToggle={() => onToggle(stepKey)}
    />
  );
});

function ExploreGroupInner({ members, growing = false, turnStreaming = false }: Props) {
  const tt = useT();
  /**
   * The SHAPE of this run, and nothing else.
   *
   * Subscribing to the whole `toolCalls` map re-rendered every run in the turn
   * on every streamed delta; subscribing to this run's calls re-rendered THIS
   * run — all 120 rows of it — on every chunk that landed in any one of them,
   * which is the cost a model calling tools in parallel pays over and over
   * (user report 2026-09-14: "tool rawları işlendikçe kasmaya başlıyor").
   *
   * But nothing the run itself draws depends on a chunk: the steps it groups
   * and the sentence over them are built from a call's name, its target, its
   * outcome and its stated reason — never from the argument JSON still
   * arriving. So the subscription is a key over exactly those, the rows read
   * their own call, and a chunk re-renders one row and no more.
   */
  const ids = useMemo(() => toolIdsOf(members), [members]);
  const shapeKey = useChat((s) => {
    const parts: string[] = [];
    for (const id of ids) {
      const call = s.toolCalls[id];
      if (!call) continue;
      parts.push(id, call.status, call.isError ? '1' : '0', signatureOf(call));
    }
    return parts.join(SHAPE_SEP);
  });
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

  /** True once this run has been the one being written. See `open` below. */
  const wasGrowing = useRef(false);
  if (growing) wasGrowing.current = true;

  /** Stable across renders, so a row's memo survives a chunk landing in the
   *  row next to it. */
  const toggleStep = useCallback(
    (key: string) => setOpenStep((k) => (k === key ? null : key)),
    []
  );

  /**
   * The members, as far as the run's SHAPE is concerned.
   *
   * A live run carries the thinking block the model is writing, so `members`
   * changes on every chunk of reasoning — and that chunk changes nothing the
   * run groups: the steps, their order, and whether a thought is short enough
   * to demote all come from ids and timestamps. The words are the thought
   * panel's business, and it reads them below.
   */
  const membersKey = useMemo(
    () =>
      members
        .map((m) =>
          m.kind === 'tool'
            ? m.id
            : `T${m.startedAt}:${m.endedAt ?? ''}:${m.text.length > 0 ? 1 : 0}`
        )
        .join(SHAPE_SEP),
    [members]
  );

  /** The words each thought currently has, by the moment it began. */
  const liveThoughts = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of members) if (m.kind === 'thinking') map.set(m.startedAt, m.text);
    return map;
  }, [members]);

  // Keyed on the shape, so neither a tool chunk nor a thought chunk rebuilds
  // it. Reading the store directly is what lets the key be the subscription,
  // and `membersKey` stands in for `members` for the same reason: both keys
  // say when the shape moved, which the rule cannot see.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useMemo(() => presentRun(members, useChat.getState().toolCalls), [membersKey, shapeKey]);

  // The head's sentence walks every call in the stretch. Keyed on the tools,
  // it is rebuilt when they move and not when a row's text does.
  const summary = useMemo(() => summarizeRun(run.tools, tt), [run.tools, tt]);

  /**
   * The tool rows, as ELEMENTS, cached.
   *
   * A memoised component stops a row from re-rendering; it does not stop the
   * run from building 120 elements to hand React so it can decide that. When
   * the element itself is the same object React skips the child outright, so
   * a thought streaming inside the run costs the thought and nothing else.
   */
  const toolRows = useMemo(() => {
    const map = new Map<string, ReactElement>();
    for (const step of run.steps) {
      if (step.kind === 'thinking') continue;
      map.set(
        step.key,
        <StepRow
          key={step.key}
          id={step.id}
          stepKey={step.key}
          count={step.count}
          retries={step.retries}
          thoughtSecs={step.thought?.secs ?? null}
          open={openStep === step.key}
          mounted={mountedStep === step.key}
          onToggle={toggleStep}
        />
      );
    }
    return map;
  }, [run, openStep, mountedStep, toggleStep]);

  /**
   * Nothing renderable here at all — every call this run names is gone from
   * the store (a session switch mid-flight) and no thought stands on its own.
   */
  const renderable = run.steps.some((s) => s.kind === 'thinking') || shapeKey !== '';
  if (!renderable) return null;

  const renderLine = (step: RunStep) => {
    if (step.kind === 'thinking') {
      const live = step.endedAt === undefined;
      const secs = live
        ? Math.max(1, Math.round((Date.now() - step.startedAt) / 1000))
        : step.secs;
      return (
        <RunThought
          key={step.key}
          stepKey={step.key}
          label={live ? tt('msg.thinking') : tt('msg.thoughtFor', { duration: `${secs}s` })}
          text={liveThoughts.get(step.startedAt) ?? step.text}
          streaming={live}
          open={openStep === step.key}
          onToggle={toggleStep}
        />
      );
    }
    return toolRows.get(step.key) ?? null;
  };

  /**
   * Every step, live included.
   *
   * For two days a live run showed ONE write, ONE command and ONE plan update
   * — the newest of each — with the earlier ones removed as they were
   * replaced, on the theory that what matters live is what is happening NOW.
   * Watched rather than reasoned about, that is a list that deletes itself
   * while you read it: steps slide away, the run looks half empty, and the
   * record only appears once the turn settles (user screenshot 2026-09-14,
   * "slot gibi kayıyor kayboluyor... çok fazla eksik oluyor ve boş duruyor").
   *
   * A transcript's job is to hold what happened. Nothing is removed now — the
   * window below still folds a long run's middle once it SETTLES, and never
   * while it is being written.
   */


  // One step is the line; two or more is a stretch, and a stretch gets a head.
  if (!runNeedsHeader(run)) {
    return <div className="vlm-run">{run.steps.map(renderLine)}</div>;
  }


  /**
   * Open while the run is being written, open when it failed, folded when it
   * is quiet and done. A manual toggle always wins and sticks.
   *
   * `growing` is true only for the LAST segment of a streaming turn, and the
   * model closes a segment simply by typing a sentence — so a run the reader
   * was watching folded itself the moment the next line of narration landed,
   * mid-work, with the turn still going (user screenshot 2026-09-14). Once a
   * run has been the one being written it stays open for the rest of the
   * turn; when the turn settles, it folds with the others.
   */
  const open =
    openOverride ??
    (growing || (wasGrowing.current && turnStreaming) || run.live || run.failed > 0);
  // While the run is being written every step stays: a window that hid the
  // middle of a growing list would be the same disappearance by another name.
  const view = growing
    ? { head: run.steps, tail: [] as RunStep[], hidden: 0 }
    : windowRun(run.steps, showAll);

  const stepsBody = (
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

/**
 * The same stretch, member for member.
 *
 * `segmentBody` runs on every render of the turn and hands back fresh arrays
 * and fresh literals, so the default shallow compare never held: a text delta
 * — the most frequent event there is — re-rendered every run in the turn and
 * every row under them, for a stretch whose steps had not moved. Content is
 * the only honest question, and it is cheap: a stretch is a handful of ids
 * plus whatever thinking is still being written.
 */
function sameMembers(a: readonly ActivityMember[], b: readonly ActivityMember[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    if (x.kind !== y.kind) return false;
    if (x.kind === 'tool') {
      if (x.id !== (y as { id: string }).id) return false;
      continue;
    }
    const ty = y as { text: string; startedAt: number; endedAt?: number };
    if (x.text !== ty.text || x.startedAt !== ty.startedAt || x.endedAt !== ty.endedAt) return false;
  }
  return true;
}

export const ExploreGroup = memo(
  ExploreGroupInner,
  (prev, next) =>
    prev.growing === next.growing &&
    prev.turnStreaming === next.turnStreaming &&
    sameMembers(prev.members, next.members)
);
