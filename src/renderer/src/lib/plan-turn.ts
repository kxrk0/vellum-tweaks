import { PLAN_READY_MARKER } from './plan-prompt';

export interface PlanView {
  /** True when this assistant turn should render as the plan-approval card. */
  isPlanTurn: boolean;
  /** Marker-stripped, trailing-trimmed text that drives the plan card. */
  planText: string;
  /** Marker-stripped text shown as normal markdown for a non-plan turn. */
  visibleText: string;
}

/**
 * Decide whether an assistant turn is a "plan turn" — i.e. should render the
 * structured [PLAN_READY] approval card.
 *
 * A plan is produced ONE way only: in plan mode (entered via /plan). So the
 * card appears ONLY when `inPlanMode` is true — a stray `[PLAN_READY]` the model
 * emits in normal mode is NOT treated as a plan (and the marker is stripped so
 * it never leaks into the visible text either). Pure so the gate is unit-tested
 * without mounting the heavy MessageBubble.
 */
export function computePlanView(text: string, inPlanMode: boolean, streaming: boolean): PlanView {
  const stripped = text.replace(PLAN_READY_MARKER, '');
  const planReady = inPlanMode && !streaming && text.includes(PLAN_READY_MARKER);
  const isPlanTurn = inPlanMode && (planReady || (streaming && stripped.trim().length > 0));
  const planText = stripped.trimEnd();
  return { isPlanTurn, planText, visibleText: isPlanTurn ? planText : stripped };
}
