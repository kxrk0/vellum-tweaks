import { memo } from 'react';
import { ChevronRight, Brain, FileText } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { cn } from '@/lib/cn';
import type { ActivityMember } from '@/lib/activity-run';
import { stepMetaOf, thinkingKey } from '@/lib/run-summary';
import { describeToolEvent, TOOL_ICONS } from '../ToolCallCard';
import { useT } from '@/i18n';

/**
 * ExploreGroup — every step of a stretch is its own line, and nothing sits
 * under any of them (user call 2026-09-06, reversing the one-sentence
 * stretch of 09-05: "her toolun rawı gözükecek, alt alta chevron yok"):
 *
 *   ◌ Thought for 4s — My search blocks were identical to the…
 *   ▷ Created index.html                                         +16
 *   ▷ Ran python3 -m http.server 8000                         failed
 *   ▷ Ran ps aux | grep 8000                                  exit 1
 *
 * A line is the call's own description, its stat or exit code at the end,
 * shimmering while it runs. Nothing opens in place: a line opens the
 * stretch in the rail's Inspect tab with that step picked. The plan is not
 * here — it docks over the composer (`PlanDock`).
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

  const rows = members.map((m, i) => {
    if (m.kind === 'thinking') {
      const live = m.endedAt === undefined;
      const secs = Math.max(1, Math.round(((m.endedAt ?? Date.now()) - m.startedAt) / 1000));
      const head = live ? tt('msg.thinking') : tt('msg.thoughtFor', { duration: `${secs}s` });
      const words = excerpt(m.text);
      return { key: thinkingKey(i), Icon: Brain, sentence: words ? `${head} — ${words}` : head, live, meta: null };
    }
    const tool = toolCalls[m.id];
    if (!tool) return null;
    const live = isLive(tool);
    if (tool.name === 'ask_followup_question') {
      // A question is its own words, and the answer beside them once given.
      const q = typeof tool.finalInput?.['question'] === 'string' ? (tool.finalInput['question'] as string).trim() : '';
      const sentence = tool.result ? `${q} — ${tool.result}` : q || describeToolEvent(tool, live);
      return { key: tool.id, Icon: TOOL_ICONS['ask_followup_question'] ?? FileText, sentence, live, meta: null };
    }
    return {
      key: tool.id,
      Icon: TOOL_ICONS[tool.name] ?? FileText,
      sentence: describeToolEvent(tool, live),
      live,
      meta: live ? null : stepMetaOf(tool),
    };
  });

  if (rows.every((r) => r === null)) return null;

  return (
    <div className="vlm-run">
      {rows.map((row) => {
        if (!row) return null;
        const { key, Icon, sentence, live, meta } = row;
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
            <span className={cn('vlm-run-text', live && 'vlm-thinking-shimmer')}>{sentence}</span>
            {meta && <span className={cn('vlm-run-meta', `is-${meta.tone}`)}>{meta.text}</span>}
            <span className="vlm-run-open" aria-hidden>
              {tt('explore.inspectShort')}
              <ChevronRight className="vlm-run-open-chev" strokeWidth={2} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
