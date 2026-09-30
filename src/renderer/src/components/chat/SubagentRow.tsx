import { memo, useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { ChevronRight, Layers, AlertCircle, Ban, X, FileText } from 'lucide-react';
import { useT } from '@/i18n';
import { confirm } from '@/components/ConfirmDialog';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/cn';
import { useSubagents } from '@/stores/subagents';
import type { SubagentSummary } from '@shared/types';
import type { ToolCallView } from '@/stores/chat';
import type { ChatTimelineState } from '@/lib/chat-reducer';
import { describeToolEvent, TOOL_ICONS } from '@/lib/tool-wording';
import { formatElapsed } from '@/lib/format-elapsed';
import { liveStepOf } from '@/lib/subagent-live';

/**
 * SubagentRow — a child agent is one row, in the register of every other
 * row in the transcript: what it was asked, how long it took, a chevron.
 *
 *   ⧉ explore  List every file and summarise the architecture   6s  ›
 *
 * Behind the chevron: the steps it took, one icon-led line each, and its
 * answer once. The previous view printed the child's reasoning as a grey
 * mono paragraph, its answer twice (as text and again as the boxed result
 * with a copy button), a tick on every step, a model chip and an agent chip
 * on the header — six things around one sentence (user call 2026-09-02).
 * The model rides in the tooltip; the reasoning is the child's business.
 */

const TASK_MAX = 120;

/** The task as one line — the first sentence the parent gave the child. */
function taskOf(prompt: string): string {
  const first = prompt.split('\n').find((l) => l.trim()) ?? prompt;
  const sentence = first.split(/(?<=[.!?])\s/)[0] ?? first;
  return sentence.length > TASK_MAX ? `${sentence.slice(0, TASK_MAX - 1)}…` : sentence;
}

/** The child's steps in the order they happened, from its own transcript. */
function stepsOf(transcript: ChatTimelineState | undefined): ToolCallView[] {
  if (!transcript) return [];
  const out: ToolCallView[] = [];
  for (const tn of transcript.turns) {
    if (tn.kind !== 'assistant') continue;
    for (const id of tn.turn.toolCallIds) {
      const call = transcript.toolCalls[id];
      if (call && call.name !== 'attempt_completion') out.push(call);
    }
  }
  return out;
}

function lastText(transcript: ChatTimelineState | undefined): string {
  if (!transcript) return '';
  for (let i = transcript.turns.length - 1; i >= 0; i--) {
    const tn = transcript.turns[i]!;
    if (tn.kind === 'assistant' && tn.turn.text?.trim()) return tn.turn.text.trim();
  }
  return '';
}

function SubagentRowInner({ subagent }: { subagent: SubagentSummary }) {
  // memo keeps the row from re-rendering with its parent, so a language chosen
  // later reaches it only through this subscription.
  const tt = useT();
  const [open, setOpen] = useState(false);
  const transcript = useSubagents((s) => s.transcripts[subagent.id]);
  const live = subagent.status === 'pending' || subagent.status === 'running';

  // The elapsed count ticks while the child runs and freezes when it stops.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [live]);
  const elapsed = formatElapsed((subagent.endedAt ?? Date.now()) - subagent.startedAt);

  const steps = useMemo(() => stepsOf(transcript), [transcript]);
  const result = subagent.result?.trim() || lastText(transcript);
  // While the child runs, the header is its live slot — the same rule as the
  // parent's ticker: the step in flight, in its own words, rising in as it
  // changes. The task sentence returns when the child is done.
  const step = live ? liveStepOf(transcript) : null;
  const headline = step ?? { key: 'task', label: taskOf(subagent.prompt) };

  const abort = async (): Promise<void> => {
    const ok = await confirm({
      title: tt('sub.abortConfirmTitle', { type: subagent.agentType }),
      body: tt('sub.abortConfirmBody'),
      confirmLabel: tt('sub.abort'),
    });
    if (!ok) return;
    try {
      await window.api.subagents.abort(subagent.id);
      toast.info(tt('sub.aborted', { type: subagent.agentType }));
    } catch {
      toast.error(tt('sub.abortFailed'));
    }
  };

  return (
    <div className="vlm-sub" data-subagent-id={subagent.id} data-status={subagent.status}>
      <div className="vlm-sub-head">
        <button
          type="button"
          className="vlm-tool-event-header vlm-sub-toggle"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          title={`${subagent.agentType} · ${subagent.model}\n\n${subagent.prompt}`}
        >
          <Layers className="vlm-tool-event-icon" strokeWidth={1.7} aria-hidden />
          <span className="vlm-sub-kind">{subagent.agentType}</span>
          <span
            key={headline.key}
            className={cn('vlm-tool-event-label vlm-sub-task', live && 'vlm-live-label')}
          >
            {headline.label}{live ? '…' : ''}
          </span>
          {subagent.status === 'error' && (
            <AlertCircle className="vlm-explore-row-fail" strokeWidth={2} aria-label={subagent.error ?? 'error'} />
          )}
          {subagent.status === 'aborted' && (
            <Ban className="vlm-sub-mark" strokeWidth={2} aria-hidden />
          )}
          <span className="vlm-sub-time">{elapsed}</span>
          <ChevronRight className={cn('vlm-tool-event-chev', open && 'is-open')} />
        </button>
        {live && (
          <button
            type="button"
            className="vlm-sub-abort"
            aria-label={tt('sub.abortAria')}
            title={tt('sub.abortTitle')}
            onClick={() => void abort()}
          >
            <X className="h-3 w-3" strokeWidth={2} />
          </button>
        )}
      </div>

      <div className={cn('vlm-cot-collapse', open && 'is-open')} aria-hidden={!open}>
        <div className="overflow-hidden">
          <div className="vlm-explore-rows">
            {steps.length === 0 && (
              <div className="vlm-explore-row-wrap">
                <div className="vlm-explore-row">
                  <span className="vlm-explore-row-label text-text-muted">
                    {live ? tt('sub.starting') : tt('sub.noTranscript')}
                  </span>
                </div>
              </div>
            )}
            {steps.map((call) => {
              const running = call.status === 'pending' || call.status === 'running';
              const failed = call.isError || call.status === 'error';
              const Icon = TOOL_ICONS[call.name] ?? FileText;
              return (
                <div key={call.id} className="vlm-explore-row-wrap">
                  <div className="vlm-explore-row" title={failed && call.result ? call.result.split('\n')[0] : undefined}>
                    <Icon className="vlm-explore-row-icon" strokeWidth={1.7} aria-hidden />
                    <span className={cn('vlm-explore-row-label', running && 'vlm-live-label')}>
                      {describeToolEvent(call, running)}
                    </span>
                    {failed && <AlertCircle className="vlm-explore-row-fail" strokeWidth={2} aria-hidden />}
                  </div>
                  {/* A child's own dispatch (one level; see MAX_SUBAGENT_DEPTH):
                      its subagents sit under the step that sent them, the same
                      rule the top-level transcript follows. */}
                  {call.name === 'new_task' && <SubagentsFor toolId={call.id} />}
                </div>
              );
            })}
            {subagent.error && <div className="vlm-sub-error">{subagent.error}</div>}
            {result && !subagent.error && (
              <div className="vlm-sub-result prose-vellum">
                <ReactMarkdown>{result}</ReactMarkdown>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export const SubagentRow = memo(SubagentRowInner);

/**
 * The child agents a `new_task` call spawned, rendered directly under that
 * call's row — where they happened. They used to collect at the foot of the
 * turn, so the dispatching row sat above and every later step of the parent
 * grew above the child, out of order (user report 2026-09-02).
 */
export function SubagentsFor({ toolId }: { toolId: string }) {
  // Subscribe to the LIST and derive outside the selector. A selector that
  // returns a fresh array hands useSyncExternalStore a new snapshot on every
  // render, and the component re-renders forever ("Maximum update depth
  // exceeded" — the user hit it on the first dispatch).
  const all = useSubagents((s) => s.subagents);
  const children = all.filter((sa) => sa.parentToolId === toolId);
  if (children.length === 0) return null;
  return (
    <div className="vlm-sub-list">
      {children.map((sa) => <SubagentRow key={sa.id} subagent={sa} />)}
    </div>
  );
}
