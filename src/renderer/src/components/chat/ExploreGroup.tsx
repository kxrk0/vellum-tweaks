import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ChevronRight, Brain, FileText, RotateCw } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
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
import { describeToolEvent, iconForTool, TOOL_ICONS } from '@/lib/tool-wording';
import { peekPathOf } from '@/lib/tool-target';
import { peekFile } from '@/lib/file-peek';
import { useT, pluralKey } from '@/i18n';
import { ThoughtDisclosure } from '../message/ThoughtDisclosure';
import { RunOrb } from './RunOrb';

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
 *   ▸ Ran 2 commands (4 failed), read styles.css, edited styles.css   ◍
 *       ▷ Read styles.css                                    ⟳ 1s
 *       ▷ Edit card:hover selector          ×4   ⟳ 1s      failed
 *       … 6 more steps
 *       ▷ Read index.html                                    ⟳ 1s
 *
 * The head is the whole control (user call 2026-09-22). A run is CLOSED until
 * somebody opens it — nothing auto-opens while the work flows past and nothing
 * auto-folds when it stops — and `RunOrb` is the `◍`: the one moving thing in
 * the stretch, showing the class of the call in flight and present only while
 * there is one.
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

/** Separator inside the run's shape key — a character no id, name, path or
 *  command contains. */
const SHAPE_SEP = String.fromCharCode(1);

/**
 * A step's wording.
 *
 * It used to REEL: the outgoing sentence rolled up and out of an absolutely
 * positioned copy while the new one waited on a delay and rolled in. Two
 * wordings in one clipped row, separated only by a timer — and a second
 * change arriving inside that window put both on screen at once, which is
 * the overlap that kept coming back (user reports 2026-09-14, 2026-09-21).
 *
 * A row is a basic indicator now, so the wording simply IS the text. One
 * element, one sentence, nothing stacked and nothing to time.
 */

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
  count,
  retries,
  thoughtSecs,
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
  // A row is a basic indicator: no disclosure, no body, nothing under the
  // line (user call 2026-09-21). What a click can still do is the one thing
  // `explore-tools.ts` already wrote down for itself — open the file — so a
  // row that names one is a button and a row that does not is plain text.
  const peekPath = peekPathOf(tool);

  const inner = (
    <>
      <Icon className="vlm-run-icon" strokeWidth={1.7} aria-hidden />
      <span className={cn('vlm-run-text', live && 'vlm-live-label')}>{sentence}</span>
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
    </>
  );

  return (
    <div className="vlm-run-step">
      {peekPath ? (
        <button
          type="button"
          className={cn('vlm-run-line', live && 'is-live')}
          onClick={() => peekFile(peekPath)}
          title={tt('turn.previewFile', { path: peekPath })}
          aria-label={sentence}
        >
          {inner}
        </button>
      ) : (
        <div className={cn('vlm-run-line', 'is-flat', live && 'is-live')}>{inner}</div>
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

function ExploreGroupInner({ members, growing = false }: Props) {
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
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const [showAll, setShowAll] = useState(false);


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
        />
      );
    }
    return map;
  }, [run]);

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
   * CLOSED until somebody opens it (user call 2026-09-22). Nothing auto-opens
   * and nothing auto-folds.
   *
   * Every earlier rule here was an attempt to guess the moment a reader wants
   * the steps, and each guess moved the page under them. `growing` folded a
   * run mid-work the moment the model typed a sentence (2026-09-14);
   * `wasGrowing && turnStreaming` kept every run of a long turn open at once
   * (2026-09-21); `run.live` was the honest version of that and still opened
   * a dozen stretches on a design loop and shut each one the instant its last
   * call landed. The steps flowing past while the work happens is the wall
   * this register exists to avoid, and a fold that predicts is a fold that is
   * sometimes wrong.
   *
   * So the head is the whole control: the orb says a run is live, the
   * sentence says what it did, and the steps are one press away. A failed run
   * does not open itself either — its head already counts the failures into
   * the sentence, so nothing is hidden by leaving it shut.
   */
  const open = openOverride === true;
  /** Whether anything about this run is still moving — see the head below. */
  const live = growing || run.live;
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
        aria-busy={live}
        aria-label={open ? tt('explore.collapseRun') : tt('explore.expandRun')}
        onClick={() => setOpenOverride(!open)}
      >
        {/* One leading slot, and the orb stands IN it — at the head of the
            row, not adrift at the far right where `margin-left: auto` had put
            it (user screenshots, 2026-09-22). While the run is live the mark
            is what leads the line; when it settles the chevron takes the slot
            back. The slot is a fixed box so the sentence does not move on the
            swap, which is the one thing a live indicator must not do.

            `growing || run.live`, not `run.live` alone: `growing` is the run
            the turn is still writing, and between two steps the model is
            thinking or typing with nothing pending — which is most of a turn,
            and is exactly the state the orb is FOR. It is the same fact
            `run.live` alone got wrong for the fold on 2026-09-10. */}
        <span className="vlm-run-lead" aria-hidden>
          {live ? (
            <RunOrb tools={run.tools} live />
          ) : (
            <ChevronRight className={cn('vlm-run-chev', open && 'is-open')} strokeWidth={2} />
          )}
        </span>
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
    sameMembers(prev.members, next.members)
);
