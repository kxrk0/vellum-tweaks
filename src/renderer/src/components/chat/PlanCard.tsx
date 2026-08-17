import { memo } from 'react';
import { ListChecks, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ToolCallView } from '@/stores/chat';
import type { PlanStep, PlanStepStatus } from '@shared/types';

function parseSteps(raw: unknown): PlanStep[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec['title'] === 'string' ? rec['title'].trim() : '';
    if (!title) continue;
    const s = rec['status'];
    const status: PlanStepStatus = s === 'in_progress' || s === 'completed' ? s : 'pending';
    out.push({ title, status });
  }
  return out;
}

/**
 * PlanCard — the inline render for an `update_plan` tool call. The agent calls
 * update_plan repeatedly during execution (to flip each step's status), so this
 * deliberately renders as ONE quiet timeline row — a progress tick — not a card.
 * The rich, live plan (title + summary + steps + sources) lives in the top-right
 * pinned summary panel; stacking full cards here was pure redundancy. No expand:
 * the detail surface is the pinned panel.
 */
export const PlanCard = memo(function PlanCard({ tool }: { tool: ToolCallView }) {
  const input = (tool.finalInput ?? {}) as { title?: string; steps?: unknown };
  const steps = parseSteps(input.steps);
  const streaming = !tool.finalInput;
  const total = steps.length;
  const done = steps.filter((s) => s.status === 'completed').length;
  const active = steps.some((s) => s.status === 'in_progress');
  const title = input.title?.trim() || (streaming ? 'Writing plan…' : 'Task plan');
  // Every step landed. This row is where the work was tracked, so it is where
  // finishing shows — the closing summary no longer needs a badge of its own.
  const complete = total > 0 && done === total;

  return (
    <div className={cn('vlm-planline', complete && 'is-complete')}>
      {complete ? (
        <CheckCircle2 size={13} strokeWidth={1.75} className="vlm-planline-icon" aria-hidden="true" />
      ) : (
        <ListChecks size={13} strokeWidth={1.75} className="vlm-planline-icon" aria-hidden="true" />
      )}
      <span className="vlm-planline-eyebrow">Plan</span>
      <span className="vlm-planline-title">{title}</span>
      {total > 0 && <span className="vlm-planline-count">{done}/{total}</span>}
      {active && <span className="vlm-planline-live" aria-hidden="true" />}
    </div>
  );
});
