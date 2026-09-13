import { useMemo } from 'react';
import { Brain, FileText } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { summarizeRun, stepMetaOf, thinkingKey } from '@/lib/run-summary';
import { describeToolEvent, ToolCallCard, TOOL_ICONS } from '../ToolCallCard';
import { SubagentsFor } from '../chat/SubagentRow';

/**
 * The rail's Inspect tab: one stretch of work in full. The sentence the
 * transcript showed, then every step as a line — icon, what it did, its
 * stat or exit code — and under the list the step the reader picked: the
 * card that used to open inside the transcript, always expanded, or the
 * reasoning text of a thinking step.
 */

const isLive = (t: ToolCallView): boolean => t.status === 'pending' || t.status === 'running';

/** What a thinking step says right now, by the moment it started. */
type LiveThought = { text: string; endedAt?: number };

/**
 * Reasoning arrives as a stream, and a thinking member is a COPY of it taken
 * when the run was opened. So the panel showed the first words the model had
 * written at that instant and then sat there — the one part of a turn a person
 * opens Inspect to watch was the one part that never moved (user report
 * 2026-09-14). Tool steps never had this problem: they are stored as an id and
 * read live out of the chat store.
 *
 * The turn still streaming is the only one that can change, and `startedAt` is
 * the thinking block's identity, so the fresh text is one map away.
 */
function liveThoughtsOf(turns: ReturnType<typeof useChat.getState>['turns']): Map<number, LiveThought> {
  const map = new Map<number, LiveThought>();
  const last = turns[turns.length - 1];
  if (!last || last.kind !== 'assistant') return map;
  for (const block of last.turn.body) {
    if (block.kind !== 'thinking') continue;
    map.set(
      block.startedAt,
      block.endedAt !== undefined
        ? { text: block.text, endedAt: block.endedAt }
        : { text: block.text }
    );
  }
  return map;
}

export function InspectPanel() {
  const tt = useT();
  const members = useInspect((s) => s.members);
  const selected = useInspect((s) => s.selected);
  const select = useInspect((s) => s.select);
  const toolCalls = useChat((s) => s.toolCalls);
  const turns = useChat((s) => s.turns);
  const liveThoughts = useMemo(() => liveThoughtsOf(turns), [turns]);
  /** The member as it stands NOW — a thought that is still being written
   *  reads from the running turn, not from the copy taken when it opened. */
  const fresh = (m: ActivityMember): ActivityMember =>
    m.kind === 'thinking' ? { ...m, ...(liveThoughts.get(m.startedAt) ?? {}) } : m;

  const tools = toolIdsOf(members).map((id) => toolCalls[id]).filter((t): t is ToolCallView => Boolean(t));
  if (members.length === 0) {
    return <div className="vlm-inspect-empty">{tt('inspect.empty')}</div>;
  }
  const live = tools.some(isLive);
  const pickedRaw: ActivityMember | undefined =
    members.find((m, i) => (m.kind === 'tool' ? m.id === selected : thinkingKey(i) === selected)) ??
    members.find((m) => m.kind === 'tool');
  const picked = pickedRaw ? fresh(pickedRaw) : undefined;

  return (
    <div className="vlm-inspect">
      <div className="vlm-inspect-head">
        <span>{summarizeRun(tools, tt)}</span>
        {live && <span className="vlm-inspect-live">{tt('inspect.live')}</span>}
      </div>
      <div className="vlm-inspect-steps">
        {members.map((raw, i) => {
          const m = fresh(raw);
          if (m.kind === 'thinking') {
            const key = thinkingKey(i);
            const secs = m.endedAt && m.endedAt > m.startedAt ? Math.max(1, Math.round((m.endedAt - m.startedAt) / 1000)) : null;
            return (
              <button
                key={key}
                type="button"
                className={cn('vlm-inspect-step', selected === key && 'is-selected')}
                onClick={() => select(key)}
              >
                <Brain className="vlm-inspect-step-icon" strokeWidth={1.7} aria-hidden />
                <span className="vlm-inspect-step-label">{secs ? tt('msg.thinkingFor', { duration: `${secs}s` }) : tt('msg.thinking')}</span>
              </button>
            );
          }
          const tool = toolCalls[m.id];
          if (!tool) return null;
          const Icon = TOOL_ICONS[tool.name] ?? FileText;
          const meta = stepMetaOf(tool);
          const running = isLive(tool);
          return (
            <button
              key={tool.id}
              type="button"
              className={cn('vlm-inspect-step', (picked?.kind === 'tool' && picked.id === tool.id) && 'is-selected')}
              onClick={() => select(tool.id)}
            >
              <Icon className="vlm-inspect-step-icon" strokeWidth={1.7} aria-hidden />
              <span className={cn('vlm-inspect-step-label', running && 'vlm-thinking-shimmer')}>{describeToolEvent(tool, running)}</span>
              {running ? (
                <span className="vlm-inspect-step-meta">{tt('inspect.running')}</span>
              ) : (
                meta && <span className={cn('vlm-inspect-step-meta', `is-${meta.tone}`)}>{meta.text}</span>
              )}
            </button>
          );
        })}
      </div>
      {picked && (
        <div className="vlm-inspect-body">
          {picked.kind === 'thinking' ? (
            <div className="vlm-inspect-thought">{picked.text}</div>
          ) : (
            <>
              <ToolCallCard toolId={picked.id} forceOpen />
              <SubagentsFor toolId={picked.id} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
