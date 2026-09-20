import type { Tool, ToolContext, ToolResult } from './types';

/**
 * update_plan — the agent's task list, in the register Claude Code's TodoWrite
 * and Cursor's agent to-dos share: the model sends the COMPLETE list each
 * call, the latest call is the truth, and a step moves pending →
 * in_progress → completed as the work lands.
 *
 * This tool existed before and was removed on 2026-08-17 ("the plan is prose,
 * not a widget") because nothing rendered it. The reason it is back is not the
 * widget. With the plan in prose the harness could not see it: the recap could
 * not say which steps remained, and attempt_completion could not be held to
 * the list the model itself wrote. Now the row in the transcript IS the tool
 * call (no store, no broadcast, nothing to drift), and the loop reads the same
 * list to hand back the open steps when the model declares the turn done with
 * work still pending — the case where a three-part request comes back with
 * two parts.
 *
 * Kept small on purpose: titles, statuses, an optional note. The old version
 * demanded a summary paragraph on every call, which was the resend cost the
 * removal measured.
 */

export type PlanStepStatus = 'pending' | 'in_progress' | 'completed';

export interface PlanStep {
  title: string;
  status: PlanStepStatus;
}

export const MAX_PLAN_STEPS = 20;
const MAX_TITLE_CHARS = 120;
/** The keys a model reaches for when it means `title`. */
const TITLE_KEYS = ['title', 'name', 'step', 'task', 'action', 'text', 'description'] as const;

function coerceStatus(raw: unknown): PlanStepStatus {
  return raw === 'in_progress' || raw === 'completed' || raw === 'done' ? (raw === 'done' ? 'completed' : raw) : 'pending';
}

/** The keys a model reaches for when it means the LIST. */
const LIST_KEYS = ['steps', 'plan', 'items', 'tasks', 'todos'] as const;

/**
 * Find the list inside whatever wrapper the model put it in.
 *
 * `parsePlanSteps` was already generous about what a STEP looks like and
 * rigid about the wrapper, so a model that got the plan right and the
 * envelope wrong had the whole plan thrown away — measured on `gpt-oss:20b`
 * in eval `plan-the-work`, where it reached for the tool the task is about
 * and was refused. Three wrappers, and the bound matters: a plan is not
 * nested three deep, so unwrapping stops rather than chasing shapes.
 */
function unwrapSteps(raw: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (depth >= 2) return null;
  if (typeof raw === 'string') {
    try {
      return unwrapSteps(JSON.parse(raw), depth + 1);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  for (const key of LIST_KEYS) {
    if (key in rec) return unwrapSteps(rec[key], depth + 1);
  }
  // A single step, sent without its array.
  if (TITLE_KEYS.some((k) => typeof rec[k] === 'string' && rec[k].trim())) return [rec];
  return null;
}

/** The cleaned list, or null when there is not one usable step. */
export function parsePlanSteps(input: unknown): PlanStep[] | null {
  const raw = unwrapSteps(input);
  if (!raw) return null;
  const steps: PlanStep[] = [];
  for (const item of raw) {
    if (steps.length >= MAX_PLAN_STEPS) break;
    if (typeof item === 'string') {
      const title = item.trim().slice(0, MAX_TITLE_CHARS);
      if (title) steps.push({ title, status: 'pending' });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    // gpt-oss:20b sent `name` for every step of a five-step plan and was
    // refused whole (eval plan-the-work, 2026-09-02). The word is not the
    // information; the step is.
    const rawTitle = TITLE_KEYS.map((k) => rec[k]).find((v) => typeof v === 'string' && v.trim());
    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, MAX_TITLE_CHARS) : '';
    if (!title) continue;
    steps.push({ title, status: coerceStatus(rec['status']) });
  }
  return steps.length > 0 ? steps : null;
}

/**
 * What actually arrived, for a refusal that teaches instead of repeating the
 * rule. The same reason `diagnoseSearchReplace` exists: a model told "the
 * markers are wrong" without being shown its own markers sent the identical
 * broken block three times.
 */
export function describePlanInput(raw: unknown): string {
  if (raw === undefined) return 'nothing';
  if (raw === null) return 'null';
  if (typeof raw === 'string') {
    return `a string (${JSON.stringify(raw.slice(0, 60))}) that is not a JSON list`;
  }
  if (typeof raw !== 'object') return `a ${typeof raw}`;
  if (Array.isArray(raw)) {
    // Counted the way the parser reads them, or the refusal describes a
    // stricter tool than the one that refused: a bare non-empty string IS a
    // step.
    const untitled = raw.filter((item) => {
      if (typeof item === 'string') return !item.trim();
      if (!item || typeof item !== 'object') return true;
      return !TITLE_KEYS.some((k) => {
        const v = (item as Record<string, unknown>)[k];
        return typeof v === 'string' && v.trim();
      });
    }).length;
    return (
      `an array of ${raw.length}, ${untitled} of which carry no step text ` +
      `under any of ${TITLE_KEYS.join(', ')}`
    );
  }
  const keys = Object.keys(raw as Record<string, unknown>);
  return `an object with keys ${keys.join(', ') || '(none)'}`;
}

/** Steps not yet completed, in order. */
export function openSteps(steps: readonly PlanStep[]): PlanStep[] {
  return steps.filter((s) => s.status !== 'completed');
}

/** "Plan 2/5 · next: Wire the route" — one line, the shape the model reads back. */
export function planLine(steps: readonly PlanStep[]): string {
  const done = steps.length - openSteps(steps).length;
  const next = steps.find((s) => s.status === 'in_progress') ?? steps.find((s) => s.status === 'pending');
  return `Plan ${done}/${steps.length}${next ? ` · next: ${next.title}` : ' · all steps completed'}`;
}

const GLYPH: Record<PlanStepStatus, string> = { completed: '[x]', in_progress: '[>]', pending: '[ ]' };

export function renderPlan(steps: readonly PlanStep[], note?: string): string {
  const lines = [planLine(steps)];
  for (const s of steps) lines.push(`${GLYPH[s.status]} ${s.title}`);
  if (note) lines.push('', note);
  const active = steps.filter((s) => s.status === 'in_progress').length;
  if (active > 1) lines.push('', `${active} steps are in_progress; keep one.`);
  return lines.join('\n');
}

export const updatePlanTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'update_plan',
    description:
      'Your task list. Use it when the request ENUMERATES several jobs — "three things", a numbered list, jobs separated by semicolons — or when the work runs past about three steps. ' +
      'Send the COMPLETE list every call (the latest call replaces the previous one). ' +
      'Call it once up front with every step pending, then again ONLY when a step changes state: in_progress when you start it, completed when it lands. ' +
      'Not after every action — a call whose list is the same as the last one is wasted. Keep one step in_progress. The list is what the user watches and what you are held to at attempt_completion — an unfinished step there is unfinished work.',
    input_schema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: 'The full ordered list.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'One short line, in the language the user writes in.' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            },
            required: ['title', 'status'],
          },
        },
        note: {
          type: 'string',
          description: 'Optional: one sentence on what changed since the last call.',
        },
      },
      required: ['steps'],
    },
  },
  async execute(input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const note = typeof input['note'] === 'string' ? input['note'].trim() : '';
    // `{"steps": [], "note": "All steps completed"}` — gpt-oss:120b's way of
    // saying the list is done (three times in one eval run). It is a clear
    // statement, not a malformed one; the loop reads it as no open steps.
    if (Array.isArray(input['steps']) && input['steps'].length === 0) {
      return { content: `Plan cleared${note ? `: ${note}` : ''}.` };
    }
    const steps = parsePlanSteps(input['steps']);
    if (!steps) {
      return {
        content:
          'update_plan: "steps" must be an array of { title, status } objects ' +
          `(an empty array clears the plan). Got ${describePlanInput(input['steps'])}.`,
        isError: true,
        errorKind: 'fault',
      };
    }
    return { content: renderPlan(steps, note || undefined) };
  },
};
