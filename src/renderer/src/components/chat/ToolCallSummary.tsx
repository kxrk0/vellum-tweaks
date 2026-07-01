import { memo, useState } from 'react';
import { ChevronRight, Loader2, Wrench, AlertCircle } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { cn } from '@/lib/cn';
import { describeToolEvent } from '../ToolCallCard';

/**
 * ToolCallSummary — Explore-style activity group (Codex register).
 *
 * Wraps an assistant turn's tool calls in ONE collapsible row so the
 * transcript stays calm. Collapsed (the default) it shows a single live
 * status line — the action the model is performing right now ("Reading
 * eslint.config.js", "Searched for '\.ts'") while running, or a step count
 * once finished. Click to expand the step-by-step list of tool cards.
 *
 * A single tool call is rendered directly — it's already a compact,
 * self-collapsing row, so a group wrapper would only add a layer.
 */

interface Props {
  toolCallIds: string[];
  children: React.ReactNode;
  /** True while this is the active tool group of a still-streaming turn. Keeps
   *  the live action label + shimmer visible THROUGHOUT the run instead of
   *  flickering to "N steps" in the gaps between tool iterations (when no tool
   *  is momentarily in-flight but the agent is still working). */
  streaming?: boolean;
}

function ToolCallSummaryInner({ toolCallIds, children, streaming = false }: Props) {
  const toolCalls = useChat((s) => s.toolCalls);
  const [expanded, setExpanded] = useState(false);

  const tools = toolCallIds
    .map((id) => toolCalls[id])
    .filter((t): t is ToolCallView => Boolean(t));

  // One (or zero) calls → no group; the card is already a compact row.
  if (tools.length <= 1) return <>{children}</>;

  const toolInFlight = tools.some((t) => t.status === 'pending' || t.status === 'running');
  // The agent is "working" while a tool is in flight OR the turn is still
  // streaming (between iterations the model is deciding the next call).
  const running = toolInFlight || streaming;
  const errorCount = tools.filter((t) => t.isError || t.status === 'error').length;

  // Live status: the action in flight (latest pending/running call), else the
  // most recent call — so between iterations the label holds the last action
  // ("Read package.json") rather than collapsing to a bare count.
  const active =
    [...tools].reverse().find((t) => t.status === 'running' || t.status === 'pending') ??
    tools[tools.length - 1]!;
  const label = running ? describeToolEvent(active, true) : `${tools.length} steps`;

  return (
    <div className="vlm-explore-group">
      <button
        type="button"
        className="vlm-tool-event-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        {running ? (
          <Loader2 className="vlm-tool-event-icon animate-spin" strokeWidth={1.7} />
        ) : (
          <Wrench className="vlm-tool-event-icon" strokeWidth={1.7} />
        )}
        <span className={cn('vlm-tool-event-label', running && 'vlm-thinking-shimmer')}>
          {label}
        </span>
        {errorCount > 0 && (
          <span
            className="vlm-explore-error"
            title={`${errorCount} tool call${errorCount === 1 ? '' : 's'} failed — expand to inspect.`}
          >
            <AlertCircle className="h-3 w-3" strokeWidth={2} />
            {errorCount}
          </span>
        )}
        {/* The total only adds info WHILE running (the live label shows the
            action, not the count). Once finished the "N steps" label already
            carries it, so the chip would just repeat the number. */}
        {running && <span className="vlm-explore-count">{tools.length}</span>}
        <ChevronRight className={cn('vlm-tool-event-chev', expanded && 'is-open')} />
      </button>

      <div className={cn('vlm-cot-collapse', expanded && 'is-open')} aria-hidden={!expanded}>
        <div className="overflow-hidden">
          <div className="vlm-explore-steps">{children}</div>
        </div>
      </div>
    </div>
  );
}

export const ToolCallSummary = memo(ToolCallSummaryInner);
