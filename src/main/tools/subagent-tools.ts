import type { Tool, ToolContext, ToolResult } from './types';
import type { SubagentDispatchResult } from '../agent/subagent-manager';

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
    // The agent list is named ONCE, in subagent_type where it is chosen.
    // It used to appear here too, verbatim — 40% of this definition was the
    // same twelve names written twice.
    description:
      'Dispatch a self-contained task to a child subagent. It runs isolated from this session (no shared history) and returns only its final result, so a repo-wide survey costs you one answer instead of a dozen file dumps. To parallelise independent work, emit several new_task calls in one turn.',
    input_schema: {
      type: 'object',
      properties: {
        subagent_type: {
          type: 'string',
          description:
            'Built-in: general-purpose (full tool access), explore (read-only survey, never edits or runs commands). Or a custom agent name from `.vellum/agents/`.',
        },
        prompt: {
          type: 'string',
          description:
            'Complete and self-contained — every path, error and piece of context it needs. It shares no history with you.',
        },
        model: {
          type: 'string',
          description:
            'Optional: `inherit` (default), `fast`, or a literal model id for the active provider.',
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
          tasks.map((t) => mgr.dispatch(t.type, t.prompt, t.model, ctx.currentToolUseId, ctx.signal))
        );
        const failed = results.filter((r) => !r.ok);
        const tainted = results.find((r) => r.untrustedSource)?.untrustedSource;
        return {
          ...(tainted ? { untrustedSource: tainted } : {}),
          content: results
            .map((r, i) => `### Subagent ${i + 1} — ${tasks[i]!.type}\n${r.message}`)
            .join('\n\n'),
          // One failure in a batch is still a failure: the parent otherwise
          // reads a wall of sections and cannot tell which of them happened.
          ...(failed.length > 0
            ? {
                isError: true as const,
                errorKind: failed.every((r) => r.reason === 'aborted')
                  ? ('exit' as const)
                  : ('fault' as const),
              }
            : {}),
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

    // ctx.signal is the TURN's abort signal: press Stop and the child stops
    // with it, instead of streaming and writing files behind a turn that is
    // already over.
    const result = await mgr.dispatch(rawType.trim(), prompt.trim(), model, ctx.currentToolUseId, ctx.signal);
    return toToolResult(result);
  },
};

/**
 * A child that timed out, crashed, or was never a real agent type is not a
 * result, and the loop's guards all read `isError` — the stuck detector's
 * same-shape tier, the turn recap, the tool-reliability metric. The salvaged
 * partial still travels in `message`: it is the most useful thing the parent
 * gets out of a timeout, it just no longer arrives labelled a success.
 *
 * A parent Stop is the exception. The tool worked and the user moved; counting
 * it as a fault would push the reliability hint over its threshold for doing
 * exactly what it was told.
 */
function toToolResult(r: SubagentDispatchResult): ToolResult {
  const taint = r.untrustedSource ? { untrustedSource: r.untrustedSource } : {};
  if (r.ok) return { content: r.message, ...taint };
  return {
    content: r.message,
    isError: true,
    errorKind: r.reason === 'aborted' ? 'exit' : 'fault',
    ...taint,
  };
}
