/**
 * Plan follow-through — a plan is a promise to act, not the act.
 *
 * Weaker models reliably call `update_plan`, render a tidy five-step plan, and
 * then stop: sometimes without touching a single step, sometimes after the
 * first one, leaving the user with a to-do list they had asked an agent to
 * execute. The system prompt asks for follow-through; a prompt cannot bind a
 * model that ignores it, so the harness checks at the turn boundary and drives
 * the plan forward one step at a time — which is also the shape a compact
 * model handles best: one step in front of it, not five.
 */

export interface PlanProgress {
  total: number;
  completed: number;
  inProgress: number;
  /** Title of the first step that is not finished, when the plan named one. */
  nextStep?: string;
}

/** How many times the harness will push a stalled plan forward in one turn. */
export const MAX_PLAN_ADVANCES = 4;

/**
 * The nudge to inject when a turn ends on an unfinished plan, or null when the
 * turn is legitimately over.
 *
 * Two distinct stalls:
 *   - nothing done at all — the plan was written and abandoned;
 *   - some steps done, then a stop with steps still open — the model treated
 *     one step as the whole job.
 *
 * A turn that finished every step is done, and so is a turn with no plan.
 */
export function planStallNudge(plan: PlanProgress | null, workedSincePlan: boolean): string | null {
  if (!plan || plan.total === 0) return null;
  const remaining = plan.total - plan.completed;
  if (remaining <= 0) return null;

  const next = plan.nextStep ? `\n\nNext step: ${plan.nextStep}` : '';

  if (plan.completed === 0 && !workedSincePlan) {
    return (
      `[plan] You wrote a ${plan.total}-step plan and ended the turn without executing any of it — ` +
      'no files written, no commands run, no step completed. The plan is not the deliverable.\n\n' +
      'Start now: mark step 1 in_progress with update_plan, do the work, mark it completed, and ' +
      'continue through the plan. If a step turns out to be impossible, say which one and why ' +
      `instead of stopping silently.${next}`
    );
  }

  // Progress was made but the plan is not finished — keep it moving rather
  // than handing back a half-executed plan.
  return (
    `[plan] ${plan.completed} of ${plan.total} steps are done and the turn ended with ` +
    `${remaining} still open. Continue with the next step now — do the work, then mark it ` +
    'completed with update_plan. If a remaining step is no longer needed or cannot be done, ' +
    `say which and why instead of stopping quietly.${next}`
  );
}
