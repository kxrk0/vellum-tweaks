/**
 * The plan-review handshake lives in two places: the composer's "Plan" toggle
 * (producer — asks the agent to emit this marker) and MessageBubble (consumer —
 * surfaces the PlanReviewCard when it sees the marker in completed text). Both
 * sides import the marker from here so the string can't drift apart silently.
 */
export const PLAN_READY_MARKER = '[PLAN_READY]';

/**
 * Wrap a task in a plan-first instruction. The agent answers with a written
 * plan ending in the PLAN_READY marker (no file changes yet); MessageBubble
 * surfaces the PlanReviewCard so the user approves before execution. Keeps the
 * app in agent mode — no mode-lock reversal — and reuses the existing flow.
 */
export function planFirstPrompt(task: string): string {
  return (
    'You are in read-only plan mode — file edits and shell commands are blocked, so do not attempt them. ' +
    'First RESEARCH: read the files and project structure you need to understand this task. ' +
    'Then write a plan as a short spec:\n' +
    '- "Başlık:" a one-line title.\n' +
    '- "Özet:" 2–4 sentences — what you found, the approach, and the key trade-off (the content, not a restatement of the steps).\n' +
    '- "Adımlar:" numbered steps (1., 2., 3., …), each a concrete action.\n' +
    `End with the exact marker ${PLAN_READY_MARKER} on its own line so I can review and approve it before you execute.\n\nTask:\n` +
    task
  );
}

/**
 * The approval half of the handshake: when the user approves the PlanReviewCard,
 * the plan is sent back as a directive to EXECUTE — not as bare text. Sending the
 * plan markdown alone is ambiguous (a weaker model re-acknowledges or re-plans
 * instead of acting); an explicit imperative makes "approve" mean "do it now".
 */
export function approvedPlanPrompt(plan: string): string {
  return (
    'Approved — implement this plan now. As you work, call the update_plan tool to keep the plan live: ' +
    'mark each step "in_progress" when you start it and "completed" when it lands (pass the full step list every call). ' +
    'Make the actual file changes and run whatever is needed; do not just restate the plan. The approved plan:\n\n' +
    plan
  );
}
