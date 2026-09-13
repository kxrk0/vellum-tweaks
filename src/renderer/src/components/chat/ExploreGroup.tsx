import { memo, useMemo, useState } from 'react';
import { ChevronRight, Brain, FileText, RotateCw } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { cn } from '@/lib/cn';
import type { ActivityMember } from '@/lib/activity-run';
import { stepMetaOf, summarizeRun } from '@/lib/run-summary';
import {
  presentRun,
  windowRun,
  runNeedsHeader,
  type RunStep,
  type ThoughtChip,
} from '@/lib/run-present';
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
  const toolCalls = useChat((s) => s.toolCalls);
  const openRun = useInspect((s) => s.openRun);
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const [showAll, setShowAll] = useState(false);

  const run = useMemo(() => presentRun(members, toolCalls), [members, toolCalls]);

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
    return (
      <button
        key={key}
        type="button"
        className={cn('vlm-run-line', live && 'is-live')}
        onClick={() => openRun(members, key)}
        title={tt('explore.inspect')}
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
        <span className="vlm-run-open" aria-hidden>
          {tt('explore.inspectShort')}
          <ChevronRight className="vlm-run-open-chev" strokeWidth={2} />
        </span>
      </button>
    );
  };

  const summary = summarizeRun(run.tools, tt);

  // One step is the line; two or more is a stretch, and a stretch gets a head.
  if (!runNeedsHeader(run)) {
    return <div className="vlm-run">{run.steps.map(renderLine)}</div>;
  }

  // Open while the run is being written, open when it failed, folded when it
  // is quiet and done. A manual toggle always wins and sticks.
  const open = openOverride ?? (growing || run.live || run.failed > 0);
  const view = windowRun(run.steps, showAll);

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
            {view.head.map(renderLine)}
            {view.hidden > 0 && (
              <button
                type="button"
                className="vlm-run-more"
                onClick={() => setShowAll(true)}
                aria-label={tt(pluralKey('explore.moreSteps', view.hidden), {
                  count: view.hidden,
                })}
              >
                {tt(pluralKey('explore.moreSteps', view.hidden), { count: view.hidden })}
              </button>
            )}
            {view.tail.map(renderLine)}
          </div>
        </div>
      </div>
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
