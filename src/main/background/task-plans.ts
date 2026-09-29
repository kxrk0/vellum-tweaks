import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { TaskPlan, TaskPlanDraftResult, TaskPlanNode } from '@shared/types';
import { checkPlanNodes, extractPlanJson, planOrder, readySteps, stepState, type StepState } from '@shared/task-plan';
import { TASK_PLAN_SYSTEM, buildTaskPlanPrompt } from '../agent/prompts/tasks';
import { oneShotCompletion, type OneShotDeps } from '../agent/one-shot';
import { tryRepairJson } from '../providers/json-repair';
import { logger } from '../core/logger';

/**
 * A big request as a tree of fleet tasks (shared/task-plan.ts): drafted by
 * the model the user is working with, reviewed on a card, then run — each
 * step as a fleet task whose worktree starts from its parent's branch, each
 * started the moment its parent is done.
 */

/** A plan is a considered answer; it can take longer than a side question. */
export const TASK_PLAN_TIMEOUT_MS = 120_000;
const TASK_PLAN_MAX_TOKENS = 4_000;
export const MAX_PLAN_REQUEST_CHARS = 8_000;
/** The project facts the draft is given: its top level and its scripts. */
const MAX_FACT_ENTRIES = 40;

/** What the planner is told about the project: enough to write real `done` commands. */
export function projectFactsFor(root: string | null): string {
  if (!root) return '';
  const lines: string[] = [`Folder: ${path.basename(root)}`];
  try {
    const entries = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
      .slice(0, MAX_FACT_ENTRIES)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    lines.push(`Top level: ${entries.join(', ')}`);
  } catch (err) {
    logger.warn('[task-plans] could not list the project top level:', err instanceof Error ? err.message : String(err));
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    if (pkg.scripts) lines.push(`npm scripts: ${Object.keys(pkg.scripts).join(', ')}`);
  } catch {
    // No package.json, or not JSON: the planner writes `done` without scripts.
  }
  return lines.join('\n');
}

export async function draftTaskPlan(
  request: string,
  projectFacts: string,
  model: Omit<OneShotDeps, 'system' | 'user' | 'asked' | 'maxTokens' | 'timeoutMs'>
): Promise<TaskPlanDraftResult> {
  const asked = request.trim();
  if (!asked) return { ok: false, reason: 'Say what to build after /plan-tasks.' };
  if (asked.length > MAX_PLAN_REQUEST_CHARS) {
    return { ok: false, reason: `A plan request is at most ${MAX_PLAN_REQUEST_CHARS} characters — point to a file for a longer spec.` };
  }
  const answer = await oneShotCompletion({
    ...model,
    system: TASK_PLAN_SYSTEM,
    user: buildTaskPlanPrompt(asked, projectFacts),
    asked,
    maxTokens: TASK_PLAN_MAX_TOKENS,
    timeoutMs: TASK_PLAN_TIMEOUT_MS,
  });
  if (!answer.ok) return answer;
  const steps = extractPlanJson(answer.text) ?? tryRepairJson(answer.text)?.['steps'] ?? null;
  const check = checkPlanNodes(steps);
  if (!check.ok) {
    return { ok: false, reason: `${model.provider.displayName} (${model.model}) drafted a plan that could not be used: ${check.reason}` };
  }
  return { ok: true, plan: { id: randomUUID(), request: asked, nodes: check.nodes, createdAt: Date.now(), draftedBy: model.model } };
}

/** Plans in userData, like automations: the user's own, never the repository's. */
export class TaskPlanStore {
  private plans: TaskPlan[] = [];

  constructor(private readonly file: string) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { plans?: unknown };
      this.plans = Array.isArray(raw.plans) ? (raw.plans as TaskPlan[]).filter((p) => p && typeof p.id === 'string' && checkPlanNodes(p.nodes).ok) : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn('[task-plans] could not read the plans file:', err instanceof Error ? err.message : String(err));
      }
    }
  }

  list(): TaskPlan[] {
    return [...this.plans];
  }

  get(id: string): TaskPlan | undefined {
    return this.plans.find((p) => p.id === id);
  }

  save(plan: TaskPlan): void {
    this.plans = [...this.plans.filter((p) => p.id !== plan.id), plan];
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ plans: this.plans }, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }
}

/** The fleet as the runner needs it. */
export interface PlanFleet {
  list(): Array<{
    id: string;
    status: string;
    createdAt: number;
    branch?: string;
    landed?: string;
    planId?: string;
    planNode?: string;
    acceptance?: Array<{ status: string }>;
    check?: { status: string };
  }>;
  dispatch(opts: {
    prompt: string;
    isolateInWorktree: boolean;
    branch?: string;
    acceptance?: string[];
    planId: string;
    planNode: string;
  }): Promise<{ id: string }>;
  mergeTask(id: string): Promise<void>;
  onChange(cb: () => void): () => void;
}

/** The brief one step's agent reads: its place in the plan, then the step. */
export function stepBrief(plan: TaskPlan, node: TaskPlanNode): string {
  const parent = node.parent ? plan.nodes.find((n) => n.id === node.parent) : undefined;
  return [
    // First line = the fleet row's title.
    node.title,
    '',
    `This is one step of a plan for: ${plan.request}`,
    ...(parent ? [`It builds on the step "${parent.title}", whose finished work is already on this worktree's branch — build on it, do not redo it.`] : []),
    'Other steps are done by other agents in their own worktrees; do only this one.',
    '',
    node.brief,
  ].join('\n');
}

export class TaskPlanRunner {
  private dispatching = new Set<string>();
  private advancing = false;

  constructor(
    private readonly fleet: PlanFleet,
    private readonly store: TaskPlanStore
  ) {
    fleet.onChange(() => void this.advance());
  }

  /** The newest task for one step, if it has one. */
  private taskFor(planId: string, nodeId: string): ReturnType<PlanFleet['list']>[number] | undefined {
    return this.fleet
      .list()
      .filter((t) => t.planId === planId && t.planNode === nodeId)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }

  stateOf(planId: string, nodeId: string): StepState {
    if (this.dispatching.has(`${planId}:${nodeId}`)) return 'running';
    return stepState(this.taskFor(planId, nodeId));
  }

  /** Validate what the renderer sends back and start it. */
  start(raw: unknown): TaskPlan {
    const r = (raw ?? {}) as Partial<TaskPlan>;
    const request = typeof r.request === 'string' ? r.request.trim() : '';
    if (!request) throw new Error('A plan needs the request it answers.');
    const check = checkPlanNodes(r.nodes);
    if (!check.ok) throw new Error(check.reason);
    const plan: TaskPlan = {
      id: typeof r.id === 'string' && r.id ? r.id : randomUUID(),
      request,
      nodes: check.nodes,
      createdAt: Date.now(),
      ...(typeof r.draftedBy === 'string' ? { draftedBy: r.draftedBy } : {}),
    };
    if (this.store.get(plan.id)) throw new Error('That plan has already started.');
    this.store.save(plan);
    void this.advance();
    return plan;
  }

  list(): TaskPlan[] {
    return this.store.list();
  }

  /** Start every step whose parent is done. Called on every fleet change. */
  async advance(): Promise<void> {
    if (this.advancing) return;
    this.advancing = true;
    try {
      for (const plan of this.store.list()) {
        for (const node of readySteps(plan.nodes, (id) => this.stateOf(plan.id, id))) {
          const key = `${plan.id}:${node.id}`;
          this.dispatching.add(key);
          try {
            const parentBranch = node.parent ? this.taskFor(plan.id, node.parent)?.branch : undefined;
            await this.fleet.dispatch({
              prompt: stepBrief(plan, node),
              isolateInWorktree: true,
              ...(parentBranch ? { branch: parentBranch } : {}),
              ...(node.done.length ? { acceptance: node.done } : {}),
              planId: plan.id,
              planNode: node.id,
            });
          } catch (err) {
            logger.warn(`[task-plans] step "${node.id}" of ${plan.id} could not start:`, err instanceof Error ? err.message : String(err));
          } finally {
            this.dispatching.delete(key);
          }
        }
      }
    } finally {
      this.advancing = false;
    }
  }

  /**
   * Merge every finished step, parents first — a child's branch holds its
   * parent's commits, so merging in order is what keeps each merge small.
   * Stops at the first step that is not done or will not merge, and says which.
   */
  async mergeAll(planId: string): Promise<{ merged: number }> {
    const plan = this.store.get(planId);
    if (!plan) throw new Error('That plan no longer exists.');
    let merged = 0;
    for (const node of planOrder(plan.nodes)) {
      const task = this.taskFor(plan.id, node.id);
      if (task?.landed) continue;
      if (!task || this.stateOf(plan.id, node.id) !== 'done') {
        throw new Error(`Merged ${merged} step(s); "${node.title}" is not done yet, so nothing after it was merged.`);
      }
      try {
        await this.fleet.mergeTask(task.id);
      } catch (err) {
        throw new Error(`Merged ${merged} step(s); "${node.title}" would not merge: ${err instanceof Error ? err.message : String(err)}`);
      }
      merged++;
    }
    return { merged };
  }
}
