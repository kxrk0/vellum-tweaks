import type { Tool, ToolContext, ToolResult } from './types';
import type { AgentPlan } from '@shared/types';
import { IPC } from '@shared/ipc-channels';

/**
 * update_plan — the agent's living task plan (Codex / Claude-Code TodoWrite
 * register). The model passes the COMPLETE current plan on every call; the
 * tool is stateless, so there is no server-side drift to reconcile — the most
 * recent call is the source of truth. The agent uses it to make a multi-step
 * task legible: lay the plan out up front, flip a step to `in_progress` as it
 * starts, `completed` as it lands.
 *
 * The result is a formatted checklist so it renders inline in the timeline via
 * the existing tool-result surface, and a structured copy is broadcast to the
 * renderer's pinned plan summary (top-right of the conversation).
 */

type StepStatus = 'pending' | 'in_progress' | 'completed';

const STATUS: Record<StepStatus, { glyph: string; rank: number }> = {
  completed: { glyph: '✓', rank: 0 },
  in_progress: { glyph: '▸', rank: 1 },
  pending: { glyph: '○', rank: 2 },
};

interface PlanStep {
  title: string;
  status: StepStatus;
}

function coerceStatus(raw: unknown): StepStatus {
  return raw === 'in_progress' || raw === 'completed' ? raw : 'pending';
}

/**
 * Parse + validate the model-supplied steps. Returns the cleaned list, or null
 * when there isn't a single usable step (caller turns that into an error).
 */
export function parsePlanSteps(raw: unknown): PlanStep[] | null {
  if (!Array.isArray(raw)) return null;
  const steps: PlanStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec['title'] === 'string' ? rec['title'].trim() : '';
    if (!title) continue;
    steps.push({ title, status: coerceStatus(rec['status']) });
  }
  return steps.length > 0 ? steps : null;
}

/** Render a plan as a markdown checklist with a progress header. */
export function renderPlan(
  steps: PlanStep[],
  explanation?: string,
  title?: string,
  summary?: string,
): string {
  const done = steps.filter((s) => s.status === 'completed').length;
  const inProgress = steps.filter((s) => s.status === 'in_progress').length;

  const heading = title && title.trim() ? title.trim() : 'Plan';
  const lines = [`### ${heading} — ${done}/${steps.length} done`];
  if (summary && summary.trim()) lines.push('', summary.trim());
  if (explanation) lines.push('', explanation);
  lines.push('');

  for (const s of steps) {
    const { glyph } = STATUS[s.status];
    // Bold the active step, strike completed ones — quick scan of "where are we".
    const body =
      s.status === 'in_progress' ? `**${s.title}**`
      : s.status === 'completed' ? `~~${s.title}~~`
      : s.title;
    lines.push(`- ${glyph} ${body}`);
  }

  if (inProgress > 1) {
    lines.push('', `_Note: ${inProgress} steps marked in_progress — keep exactly one active so progress stays legible._`);
  }
  return lines.join('\n');
}

export const updatePlanTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'update_plan',
    description: [
      'Maintain a visible, structured task plan for a multi-step job. Pass the',
      'COMPLETE current plan every call (this tool is stateless — the latest call',
      'wins). Lay out the steps up front, flip a step to "in_progress" when you',
      'start it and "completed" when it lands. Keep exactly one step in_progress.',
      'Use for any task past a few steps so the user can see the shape and track',
      'progress; skip it for trivial one-shot requests.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Optional short plan title (e.g. "Add test suite"). Shown in the pinned summary.',
        },
        summary: {
          type: 'string',
          description:
            'REQUIRED. A 2–4 sentence plan overview: the approach and WHY, plus any key decision or ' +
            'trade-off — NOT a restatement of the steps. This is what makes the plan more than a ' +
            'checklist; without it the plan is just a todo list. Resend it on every update call.',
        },
        steps: {
          type: 'array',
          description: 'The full ordered list of plan steps.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short, action-oriented step description.' },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'completed'],
                description: 'Step state. Default "pending".',
              },
            },
            required: ['title'],
          },
        },
        explanation: {
          type: 'string',
          description: 'Optional one-line note on what changed or what is next.',
        },
      },
      required: ['steps', 'summary'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const steps = parsePlanSteps(input['steps']);
    if (!steps) {
      return {
        content: 'update_plan: "steps" must be a non-empty array of { title, status } objects.',
        isError: true,
      };
    }
    const explanation = typeof input['explanation'] === 'string' ? input['explanation'].trim() : '';
    const title = typeof input['title'] === 'string' ? input['title'].trim() : '';
    const summary = typeof input['summary'] === 'string' ? input['summary'].trim() : '';

    // A plan is more than a checklist — the summary is what carries the approach
    // and the reasoning. Enforce it at runtime so a provider that doesn't honour
    // the schema's `required` (or a model that skips it) still can't ship a bare
    // todo list. Resent on every update call since the tool is stateless.
    if (!summary) {
      return {
        content:
          'update_plan: a "summary" is required — write a 2–4 sentence overview of the approach ' +
          'and the key decision/trade-off (not a restatement of the steps), then call update_plan again.',
        isError: true,
      };
    }

    const plan: AgentPlan = {
      steps,
      title: title || undefined,
      summary: summary || undefined,
      explanation: explanation || undefined,
      updatedAt: Date.now(),
    };

    // The tool is stateless — the model resends the whole plan every call — but
    // the PLAN is not: it has to survive a session switch and a restart, or the
    // user loses track of where a long job stands. Last write wins, which is
    // exactly the tool's own contract.
    if (ctx.chatPersistence && ctx.currentChatId) {
      ctx.chatPersistence.saveUiMeta(ctx.currentChatId, 'plan', 'current', plan);
    }

    // Broadcast so the composer's plan chip updates live. The markdown return
    // still renders inline via the tool-result card, so the feature works even
    // without a renderer listening (CLI, api-server).
    const win = ctx.mainWindow;
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.Plan.Update, plan, ctx.currentChatId ?? null);
    }

    return { content: renderPlan(steps, explanation || undefined, title || undefined, summary || undefined) };
  },
};
