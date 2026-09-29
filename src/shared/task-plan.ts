import type { TaskPlanNode } from './types';
import { acceptanceRefusal } from './acceptance';

/**
 * A big request as a tree of fleet tasks.
 *
 * The model drafts the steps; everything a plan must be is checked here,
 * once, for the draft and for what the renderer sends back to start: a
 * handful of steps, each a brief a single agent can finish, each building on
 * at most ONE earlier step. One parent is what makes a step's starting point
 * a branch — the parent's — instead of a merge of several nobody reviewed.
 */

/** Past eight a plan is a project; the review card is read, not skimmed. */
export const MAX_PLAN_NODES = 8;
export const MAX_NODE_BRIEF_CHARS = 4_000;
export const MAX_NODE_TITLE_CHARS = 80;
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export type PlanCheck = { ok: true; nodes: TaskPlanNode[] } | { ok: false; reason: string };

export function checkPlanNodes(raw: unknown): PlanCheck {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, reason: 'A plan needs at least one step.' };
  if (raw.length > MAX_PLAN_NODES) return { ok: false, reason: `A plan has at most ${MAX_PLAN_NODES} steps, not ${raw.length}.` };
  const nodes: TaskPlanNode[] = [];
  for (const [i, item] of raw.entries()) {
    const o = (item ?? {}) as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id.trim() : '';
    if (!NODE_ID.test(id)) return { ok: false, reason: `Step ${i + 1} needs an id of lowercase letters, digits and dashes.` };
    const title = typeof o.title === 'string' ? o.title.trim() : '';
    if (!title) return { ok: false, reason: `Step "${id}" has no title.` };
    if (title.length > MAX_NODE_TITLE_CHARS) return { ok: false, reason: `Step "${id}"'s title is longer than ${MAX_NODE_TITLE_CHARS} characters.` };
    const brief = typeof o.brief === 'string' ? o.brief.trim() : '';
    if (!brief) return { ok: false, reason: `Step "${id}" has no brief.` };
    if (brief.length > MAX_NODE_BRIEF_CHARS) return { ok: false, reason: `Step "${id}"'s brief is longer than ${MAX_NODE_BRIEF_CHARS} characters.` };
    const parent = typeof o.parent === 'string' && o.parent.trim() ? o.parent.trim() : null;
    const done = Array.isArray(o.done) ? o.done.filter((c): c is string => typeof c === 'string').map((c) => c.trim()).filter(Boolean) : [];
    const refusal = done.length ? acceptanceRefusal(done) : null;
    if (refusal) return { ok: false, reason: `Step "${id}": ${refusal}` };
    nodes.push({ id, title, brief, parent, done });
  }
  const ids = new Set<string>();
  for (const n of nodes) {
    if (ids.has(n.id)) return { ok: false, reason: `Two steps are called "${n.id}".` };
    ids.add(n.id);
  }
  for (const n of nodes) {
    if (n.parent === n.id) return { ok: false, reason: `Step "${n.id}" builds on itself.` };
    if (n.parent !== null && !ids.has(n.parent)) return { ok: false, reason: `Step "${n.id}" builds on "${n.parent}", which is not in the plan.` };
  }
  // A parent chain that comes back to where it started is not a tree.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const seen = new Set<string>();
    for (let at: TaskPlanNode | undefined = n; at?.parent; at = byId.get(at.parent)) {
      if (seen.has(at.id)) return { ok: false, reason: `Steps "${n.id}" and "${at.id}" build on each other.` };
      seen.add(at.id);
    }
  }
  return { ok: true, nodes };
}

/** Parents before children, siblings in the order the plan lists them. */
export function planOrder(nodes: readonly TaskPlanNode[]): TaskPlanNode[] {
  const out: TaskPlanNode[] = [];
  const placed = new Set<string>();
  while (out.length < nodes.length) {
    const before = out.length;
    for (const n of nodes) {
      if (placed.has(n.id) || (n.parent !== null && !placed.has(n.parent))) continue;
      out.push(n);
      placed.add(n.id);
    }
    if (out.length === before) break; // checkPlanNodes refuses cycles; never loop on one.
  }
  return out;
}

/** How far each step has got, as the fleet's rows say it. */
export type StepState = 'waiting' | 'running' | 'done' | 'unmet' | 'failed' | 'stopped';

/** One step's state from its task: none yet, running, or how it ended. */
export function stepState(
  task: { status: string; acceptance?: ReadonlyArray<{ status: string }>; check?: { status: string } } | undefined
): StepState {
  if (!task) return 'waiting';
  if (task.status === 'running' || task.status === 'pending') return 'running';
  if (task.status === 'failed') return 'failed';
  if (task.status === 'aborted') return 'stopped';
  if (task.acceptance?.some((r) => r.status === 'running' || r.status === 'pending') || task.check?.status === 'running') {
    return 'running';
  }
  // A step's own bar decides whether what builds on it may start.
  return task.acceptance?.some((r) => r.status === 'fail' || r.status === 'not-run') ? 'unmet' : 'done';
}

/** The steps that may start now: not started, and their parent is done. */
export function readySteps(nodes: readonly TaskPlanNode[], stateOf: (id: string) => StepState): TaskPlanNode[] {
  return planOrder(nodes).filter(
    (n) => stateOf(n.id) === 'waiting' && (n.parent === null || stateOf(n.parent) === 'done')
  );
}

/**
 * Pull the plan's JSON out of a model's answer: a fenced block when there is
 * one, else the first `[`/`{` to the matching end. Models wrap JSON in prose
 * and fences however they are asked not to.
 */
export function extractPlanJson(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text);
  const body = fenced ? fenced[1]! : text.slice(Math.max(0, Math.min(...['[', '{'].map((c) => text.indexOf(c)).filter((i) => i >= 0))));
  try {
    const parsed: unknown = JSON.parse(body.trim());
    // Either the step list itself or `{ "steps": [...] }`.
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray((parsed as { steps?: unknown }).steps)) {
      return (parsed as { steps: unknown }).steps;
    }
    return parsed;
  } catch {
    return null;
  }
}
