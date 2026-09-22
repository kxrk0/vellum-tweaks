import { PLAN_READY_MARKER } from './plan-prompt';

export interface PlanView {
  /** True when this assistant turn should render as the plan-approval card. */
  isPlanTurn: boolean;
  /** True for a settled [PLAN_READY] turn seen OUTSIDE plan mode — i.e. a
   *  plan that was already approved (approval exits plan mode). Renders as
   *  the compact "approved plan" card instead of raw markdown. */
  isApprovedPlanTurn: boolean;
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
  const hasMarker = text.includes(PLAN_READY_MARKER);
  const stripped = hasMarker ? text.split(PLAN_READY_MARKER).join('') : text;
  const planReady = inPlanMode && !streaming && hasMarker;
  const isPlanTurn = inPlanMode && (planReady || (streaming && stripped.trim().length > 0));
  // Approval exits plan mode, so a settled marker turn outside plan mode is
  // a plan the user already acted on — the timeline shows its afterlife.
  const isApprovedPlanTurn = !inPlanMode && !streaming && hasMarker;
  const planText = stripped.trimEnd();
  return { isPlanTurn, isApprovedPlanTurn, planText, visibleText: isPlanTurn ? planText : stripped };
}
