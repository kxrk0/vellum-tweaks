import { Brain, FileText } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { summarizeRun } from '@/lib/run-summary';
import { describeToolEvent, ToolCallCard, TOOL_ICONS } from '../ToolCallCard';
import { SubagentsFor } from '../chat/SubagentRow';
import { parseDiffPreview, countDiff } from '../chat/diff-preview';

/**
 * The rail's Inspect tab: one stretch of work in full. The sentence the
 * transcript showed, then every step as a line — icon, what it did, its
 * stat or exit code — and under the list the step the reader picked: the
 * card that used to open inside the transcript, always expanded, or the
 * reasoning text of a thinking step.
 */

const isLive = (t: ToolCallView): boolean => t.status === 'pending' || t.status === 'running';

function stepMeta(tool: ToolCallView): { text: string; tone: 'add' | 'fail' | 'plain' } | null {
  if (tool.isError || tool.status === 'error') {
    const code = /exited with code (\d+)/.exec(tool.result ?? '');
    return { text: code ? `exit ${code[1]}` : 'failed', tone: 'fail' };
  }
  if (tool.name === 'write_to_file' || tool.name === 'replace_in_file') {
    const d = countDiff(parseDiffPreview(tool.name, tool.finalInput, tool.partialJson).lines);
    if (d.added || d.removed) return { text: `+${d.added}${d.removed ? ` −${d.removed}` : ''}`, tone: 'add' };
  }
  if (tool.name === 'execute_command' && tool.result !== undefined) return { text: 'exit 0', tone: 'plain' };
  return null;
}

function thinkingKey(index: number): string {
  return `t${index}`;
}

export function InspectPanel() {
  const tt = useT();
  const members = useInspect((s) => s.members);
  const selected = useInspect((s) => s.selected);
  const select = useInspect((s) => s.select);
  const toolCalls = useChat((s) => s.toolCalls);

  const tools = toolIdsOf(members).map((id) => toolCalls[id]).filter((t): t is ToolCallView => Boolean(t));
  if (members.length === 0) {
    return <div className="vlm-inspect-empty">{tt('inspect.empty')}</div>;
  }
  const live = tools.some(isLive);
  const picked: ActivityMember | undefined =
    members.find((m, i) => (m.kind === 'tool' ? m.id === selected : thinkingKey(i) === selected)) ??
    members.find((m) => m.kind === 'tool');

  return (
    <div className="vlm-inspect">
      <div className="vlm-inspect-head">
        <span>{summarizeRun(tools, tt)}</span>
        {live && <span className="vlm-inspect-live">{tt('inspect.live')}</span>}
      </div>
      <div className="vlm-inspect-steps">
        {members.map((m, i) => {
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
          const meta = stepMeta(tool);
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
