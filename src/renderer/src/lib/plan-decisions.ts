/**
 * Plan decision memory — which way the user acted on a [PLAN_READY] turn.
 *
 * The decision isn't derivable from the transcript (approve and reject both
 * exit plan mode and leave the same marker text), so the review card records
 * it here at click time. Keyed by a content signature of the plan text and
 * persisted to localStorage so the receipt card stays truthful across
 * reloads. Unknown plans (pre-feature history, storage cleared) render the
 * neutral label — never a claimed decision.
 */

export type PlanDecision = 'approved' | 'rejected';

const LS_KEY = 'vlm-plan-decisions';
const CAP = 100;

/** djb2 over the first 600 chars — cheap, stable, collision-unlikely at
 *  this scale (same-session plans differ early: title/summary lines). */
export function planSig(raw: string): string {
  const s = raw.slice(0, 600);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

function load(): Record<string, PlanDecision> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}') as Record<string, PlanDecision>;
  } catch {
    return {};
  }
}

export function recordPlanDecision(raw: string, decision: PlanDecision): void {
  try {
    const all = load();
    all[planSig(raw)] = decision;
    const keys = Object.keys(all);
    if (keys.length > CAP) {
      for (const k of keys.slice(0, keys.length - CAP)) delete all[k];
    }
    localStorage.setItem(LS_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable — the card falls back to the neutral label */
  }
}

export function getPlanDecision(raw: string): PlanDecision | null {
  return load()[planSig(raw)] ?? null;
}

/** The most recently APPROVED plan's signature — lets its receipt card bind
 *  to the live update_plan stream and show execution progress. */
const LAST_APPROVED_KEY = 'vlm-last-approved-plan-sig';

export function setLastApprovedSig(raw: string): void {
  try {
    localStorage.setItem(LAST_APPROVED_KEY, planSig(raw));
  } catch { /* neutral fallback */ }
}

export function isLastApprovedPlan(raw: string): boolean {
  try {
    return localStorage.getItem(LAST_APPROVED_KEY) === planSig(raw);
  } catch {
    return false;
  }
}
