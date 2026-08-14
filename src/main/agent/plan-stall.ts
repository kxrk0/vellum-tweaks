/**
 * Plan-stall guard — a plan is a promise to act, not the act.
 *
 * Weaker models reliably call `update_plan`, render a tidy five-step plan, and
 * end the turn having done none of it: the UI shows "0/5" and the user is left
 * with a to-do list they asked an agent to execute. The system prompt already
 * asks for follow-through; a prompt cannot bind a model that ignores it, so
 * the harness checks the same thing at the turn boundary.
 */

export interface PlanProgress {
  total: number;
  completed: number;
  inProgress: number;
}

/**
 * The nudge to inject when a turn ends on an untouched plan, or null when the
 * turn is fine. "Fine" means any of: no plan this turn, at least one step
 * finished, or real work (a write or a command) happened after the plan was
 * written — a turn can legitimately end mid-step.
 */
export function planStallNudge(plan: PlanProgress | null, workedSincePlan: boolean): string | null {
  if (!plan || plan.total === 0) return null;
  if (plan.completed > 0 || workedSincePlan) return null;
  return (
    `[plan] You wrote a ${plan.total}-step plan and ended the turn without executing any of it — ` +
    'no files written, no commands run, no step completed. The plan is not the deliverable.\n\n' +
    'Start now: mark step 1 in_progress with update_plan, do the work, mark it completed, and ' +
    'continue through the plan. If a step turns out to be impossible, say which one and why ' +
    'instead of stopping silently.'
  );
}
