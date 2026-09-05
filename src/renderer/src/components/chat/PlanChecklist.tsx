import { Check } from 'lucide-react';

/**
 * The body of an `update_plan` row: the list the model sent, one line a step.
 * Read from the call's INPUT, not its text result — the input is structured
 * and survives history replay unchanged.
 */

type Status = 'pending' | 'in_progress' | 'completed';

export interface PlanStep {
  title: string;
  status: Status;
}

export function stepsOf(input: Record<string, unknown> | null | undefined): PlanStep[] {
  const raw = input?.['steps'];
  if (!Array.isArray(raw)) return [];
  const out: PlanStep[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      if (item.trim()) out.push({ title: item.trim(), status: 'pending' });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec['title'] === 'string' ? rec['title'].trim() : '';
    if (!title) continue;
    const s = rec['status'];
    out.push({
      title,
      status: s === 'completed' || s === 'done' ? 'completed' : s === 'in_progress' ? 'in_progress' : 'pending',
    });
  }
  return out;
}

export function PlanChecklist({ input }: { input: Record<string, unknown> | null | undefined }) {
  const steps = stepsOf(input);
  if (steps.length === 0) return null;
  return (
    <ul className="vlm-plan-list" aria-label="Plan">
      {steps.map((s, i) => (
        <li key={i} className="vlm-plan-step" data-status={s.status}>
          <span className="vlm-plan-box" aria-hidden>
            {s.status === 'completed' && <Check className="h-2.5 w-2.5" strokeWidth={2.5} />}
            {s.status === 'in_progress' && <span className="vlm-plan-dot" />}
          </span>
          <span className="vlm-plan-title">{s.title}</span>
        </li>
      ))}
    </ul>
  );
}
