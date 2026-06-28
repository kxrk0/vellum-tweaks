import type { Tool, ToolContext, ToolResult } from './types';

function msAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return `${Math.round(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  return `${Math.round(diff / 3_600_000)}h ago`;
}

/**
 * Pull every top-level `{...}` JSON object out of a string. Used to recover
 * when a model (or a flaky provider) jams several tool-call argument objects
 * into one call's arguments — `{"prompt":...}{"prompt":...}` — which fails to
 * JSON.parse and arrives here as `{ __invalidJson: "<that string>" }`.
 */
export function splitConcatenatedJsonObjects(s: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          const obj = JSON.parse(s.slice(start, i + 1));
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            out.push(obj as Record<string, unknown>);
          }
        } catch {
          // skip this fragment
        }
        start = -1;
      }
    }
  }
  return out;
}

function pickType(o: Record<string, unknown>): string {
  if (typeof o['subagent_type'] === 'string' && o['subagent_type'].trim()) return o['subagent_type'].trim();
  if (typeof o['mode'] === 'string' && o['mode'].trim()) return o['mode'].trim();
  return 'general-purpose';
}

/**
 * new_task — dispatch a self-contained task to a child subagent.
 *
 * `subagent_type` is an agent-definition name: a built-in (`general-purpose`,
 * `explore`, `plan`, `reviewer`, `architect`, `tester`, `implementer`,
 * `debug`, `investigator`, ...) or a custom one from `.vellum/agents/*.md`.
 * The subagent runs isolated (fresh history, no nested dispatch) and returns
 * its `attempt_completion` result. Emit several `new_task` calls in ONE turn
 * to run them concurrently.
 */
export const newTaskTool: Tool = {
  definition: {
    name: 'new_task',
    description:
      'Dispatch a self-contained task to a child subagent. ' +
      '`subagent_type` is an agent name — a built-in (general-purpose, explore, plan, reviewer, architect, tester, implementer, debug, investigator) or a custom agent defined in `.vellum/agents/<name>.md`. ' +
      'The subagent runs isolated from this session (no shared history) and returns its final attempt_completion result. ' +
      'Give it a complete, self-contained `prompt`. To parallelise independent work, emit multiple new_task calls in a single turn.',
    input_schema: {
      type: 'object',
      properties: {
        subagent_type: {
          type: 'string',
          description:
            'Which agent to run: a built-in (general-purpose, explore, plan, reviewer, architect, tester, implementer, debug, investigator, ask, slow, story) or a custom agent name from `.vellum/agents/`.',
        },
        prompt: {
          type: 'string',
          description:
            'Complete, self-contained prompt for the subagent. Include every path, error, and piece of context it needs — it shares no history with you.',
        },
        model: {
          type: 'string',
          description:
            'Optional model override: `inherit` (parent\'s model), `fast` (cheapest/fastest available), or a literal model id for the active provider.',
        },
      },
      required: ['subagent_type', 'prompt'],
    },
  },
  capability: 'subagent',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const mgr = ctx.subagentManager;
    if (!mgr) {
      return {
        content: 'Subagent dispatch is not available in the current mode. Use Agent or Multitask mode.',
        isError: true,
      };
    }

    // Recovery: a flaky provider (or a confused model) sometimes jams several
    // dispatch objects into one call's arguments — it arrives here as
    // `{ __invalidJson: '{"prompt":...}{"prompt":...}' }`. Parse them out and
    // dispatch each; that's what the model meant to do.
    const invalid = input['__invalidJson'];
    if (typeof invalid === 'string') {
      const tasks = splitConcatenatedJsonObjects(invalid)
        .map((o) => ({
          type: pickType(o),
          prompt: typeof o['prompt'] === 'string' ? o['prompt'].trim() : '',
          model: typeof o['model'] === 'string' && o['model'].trim() ? o['model'].trim() : undefined,
        }))
        .filter((t) => t.prompt);
      if (tasks.length > 0) {
        const results = await Promise.all(
          tasks.map((t) => mgr.dispatch(t.type, t.prompt, t.model, ctx.currentToolUseId))
        );
        return {
          content: results.map((r, i) => `### Subagent ${i + 1} — ${tasks[i]!.type}\n${r}`).join('\n\n'),
        };
      }
      return {
        content:
          'new_task: the arguments were not valid JSON. To dispatch multiple subagents, emit a SEPARATE new_task tool_use block for each — one JSON object per call, never several concatenated. Each call: { "subagent_type": "...", "prompt": "..." }.',
        isError: true,
      };
    }

    const rawType = input['subagent_type'] ?? input['mode'];
    if (typeof rawType !== 'string' || rawType.trim() === '') {
      return { content: 'new_task: "subagent_type" must be a non-empty string.', isError: true };
    }
    const prompt = input['prompt'];
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      return { content: 'new_task: "prompt" must be a non-empty string.', isError: true };
    }
    const rawModel = input['model'];
    const model = typeof rawModel === 'string' && rawModel.trim() ? rawModel.trim() : undefined;

    const result = await mgr.dispatch(rawType.trim(), prompt.trim(), model, ctx.currentToolUseId);
    return { content: result };
  },
};

/**
 * list_subagents — show all running/completed subagents in this session.
 */
export const listSubagentsTool: Tool = {
  definition: {
    name: 'list_subagents',
    description: 'List all subagents dispatched in this session with their current status.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  capability: 'read',
  destructive: false,

  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.subagentManager) {
      return { content: 'No subagents have been dispatched in this session.' };
    }
    const sessions = ctx.subagentManager.list();
    if (sessions.length === 0) {
      return { content: 'No subagents have been dispatched in this session.' };
    }
    const lines = sessions.map((s) => {
      const preview = s.prompt.length > 80 ? s.prompt.slice(0, 77) + '…' : s.prompt;
      const age = msAgo(s.startedAt);
      const duration = s.endedAt !== undefined ? ` (${Math.round((s.endedAt - s.startedAt) / 1000)}s)` : '';
      return `[${s.id.slice(0, 8)}] ${s.status.toUpperCase()} | ${s.agentType} (mode=${s.mode}, model=${s.model}) | started ${age}${duration}\n  "${preview}"`;
    });
    return { content: lines.join('\n\n') };
  },
};

/**
 * abort_subagent — cancel a running subagent by id.
 */
export const abortSubagentTool: Tool = {
  definition: {
    name: 'abort_subagent',
    description: 'Abort a running subagent. Has no effect if already completed or aborted.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The subagent session id (from list_subagents).' },
      },
      required: ['id'],
    },
  },
  capability: 'interact',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.subagentManager) {
      return { content: 'No subagents are active in this session.', isError: true };
    }
    const id = input['id'];
    if (typeof id !== 'string' || id.trim() === '') {
      return { content: 'abort_subagent: "id" must be a non-empty string.', isError: true };
    }
    const found = ctx.subagentManager.list().find((s) => s.id === id.trim());
    if (!found) {
      return { content: `abort_subagent: no subagent with id "${id.trim()}" found.`, isError: true };
    }
    ctx.subagentManager.abort(id.trim());
    return { content: `Subagent ${id.trim()} aborted.` };
  },
};
