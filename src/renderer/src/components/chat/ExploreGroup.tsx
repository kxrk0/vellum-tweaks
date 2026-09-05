import { memo } from 'react';
import { ChevronRight, Brain, FileText } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { cn } from '@/lib/cn';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { summarizeRun, dominantClass, diffStatOf, exitCodeOf, RUN_CLASS_ICON } from '@/lib/run-summary';
import { describeToolEvent, TOOL_ICONS } from '../ToolCallCard';
import { useT } from '@/i18n';

/**
 * ExploreGroup — one stretch of work is ONE line, and nothing sits under it
 * (user call 2026-09-05, twice: "dümdüz, single'da ilerlesin"):
 *
 *   ▷ Created index.html, style.css                              +40 −2
 *   ▷ Ran 3 commands (1 failed), read 2 files                    exit 1
 *   ▷ Ran a command — creating test_file_3.txt
 *   ◌ Thought for 4s — My search blocks were identical to the…
 *
 * The line is a sentence; a write names its file, a failure carries its
 * exit code, a call in flight ends the sentence with what it is doing under
 * its own icon. A stretch of reasoning with no call is the same line with
 * its first words. Nothing opens in place: the line opens the stretch in the
 * rail's Inspect tab. The plan is not here either — it docks over the
 * composer (`PlanDock`), where the reader's map belongs.
 */
interface Props {
  members: ActivityMember[];
}

const isLive = (t: ToolCallView): boolean => t.status === 'pending' || t.status === 'running';
const EXCERPT_CHARS = 120;

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1)}…` : flat;
}

function ExploreGroupInner({ members }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const openRun = useInspect((s) => s.openRun);
  const tools = toolIdsOf(members)
    .map((id) => toolCalls[id])
    .filter((t): t is ToolCallView => Boolean(t));
  const thoughts = members.filter((m): m is Extract<ActivityMember, { kind: 'thinking' }> => m.kind === 'thinking');

  if (tools.length === 0 && thoughts.length === 0) return null;

  const live = tools.find(isLive);
  const settled = tools.filter((t) => !isLive(t));
  const thinkingLive = tools.length === 0 && thoughts.some((m) => m.endedAt === undefined);

  let sentence: string;
  let Icon: typeof FileText;
  const ask = tools.length === 1 && tools[0]!.name === 'ask_followup_question' ? tools[0]! : null;
  if (ask) {
    // A question is its own words, and the answer beside them once given.
    const q = typeof ask.finalInput?.['question'] === 'string' ? (ask.finalInput['question'] as string).trim() : '';
    sentence = ask.result ? `${q} — ${ask.result}` : q || describeToolEvent(ask, false);
    Icon = TOOL_ICONS['ask_followup_question'] ?? FileText;
  } else if (tools.length === 0) {
    // Reasoning alone: how long, then its first words.
    const first = thoughts[0]!;
    const last = thoughts[thoughts.length - 1]!;
    const ms = (last.endedAt ?? Date.now()) - first.startedAt;
    const secs = Math.max(1, Math.round(ms / 1000));
    const head = thinkingLive ? tt('msg.thinking') : tt('msg.thoughtFor', { duration: `${secs}s` });
    const words = excerpt(thoughts.map((m) => m.text).join(' '));
    sentence = words ? `${head} — ${words}` : head;
    Icon = Brain;
  } else {
    const livePhrase = live ? describeToolEvent(live, true) : '';
    sentence =
      settled.length === 0 && live
        ? livePhrase
        : live
          ? `${summarizeRun(settled, tt)} — ${livePhrase.charAt(0).toLowerCase()}${livePhrase.slice(1)}`
          : summarizeRun(tools, tt);
    // The icon is the state: the live call's mark while one runs, the mark
    // of the work that dominates the stretch once it is done.
    Icon = live ? (TOOL_ICONS[live.name] ?? FileText) : RUN_CLASS_ICON[dominantClass(tools)];
  }

  const stat = diffStatOf(settled);
  const exit = live ? null : exitCodeOf(tools);
  const moving = Boolean(live) || thinkingLive;

  return (
    <div className="vlm-run">
      <button
        type="button"
        className={cn('vlm-run-line', moving && 'is-live')}
        onClick={() => openRun(members)}
        title={tt('explore.inspect')}
        aria-label={tt('explore.ariaSteps', { title: sentence, count: tools.length })}
      >
        <Icon className="vlm-run-icon" strokeWidth={1.7} aria-hidden />
        <span className={cn('vlm-run-text', moving && 'vlm-thinking-shimmer')}>{sentence}</span>
        {(stat.added > 0 || stat.removed > 0) && (
          <span className="vlm-run-stat">
            {stat.added > 0 && <span className="vlm-run-diffstat-add">+{stat.added}</span>}
            {stat.removed > 0 && <span className="vlm-run-diffstat-del">−{stat.removed}</span>}
          </span>
        )}
        {exit && <span className="vlm-run-exit">{exit}</span>}
        <span className="vlm-run-open" aria-hidden>
          {tt('explore.inspectShort')}
          <ChevronRight className="vlm-run-open-chev" strokeWidth={2} />
        </span>
      </button>
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
