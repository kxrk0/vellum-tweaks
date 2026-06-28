import type { Tool, ToolContext, ToolResult } from './types';
import type { ModeId } from '../agent/modes';

const VALID_MODES = new Set<string>(['agent', 'plan', 'debug', 'multitask', 'ask']);

function msAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return `${Math.round(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  return `${Math.round(diff / 3_600_000)}h ago`;
}

/**
 * dispatch_background_task — launch a long-running agent in a background
 * task, optionally isolated inside a dedicated git worktree.
 */
export const dispatchBackgroundTaskTool: Tool = {
  definition: {
    name: 'dispatch_background_task',
    description:
      'Dispatch a prompt to a background agent that runs independently of this session. ' +
      'Optionally isolates work inside a git worktree on a new branch and can auto-open a PR on completion. ' +
      'Use list_background_tasks to monitor status.',
    input_schema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'Complete, self-contained prompt for the background agent. Include all context it needs.'
        },
        mode: {
          type: 'string',
          enum: ['agent', 'plan', 'debug', 'multitask', 'ask'],
          description: 'Mode to run the agent in. Defaults to "agent".'
        },
        branch: {
          type: 'string',
          description:
            'Base branch for the worktree. Defaults to the current HEAD. Only relevant when isolateInWorktree is true.'
        },
        isolateInWorktree: {
          type: 'boolean',
          description:
            'When true, creates an isolated git worktree for the task. Falls back gracefully if not in a git repo.'
        },
        autoOpenPR: {
          type: 'boolean',
          description:
            'When true and the task completes in a worktree, attempts to open a GitHub PR via the gh CLI.'
        }
      },
      required: ['prompt']
    }
  },
  capability: 'subagent',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.backgroundManager) {
      return {
        content:
          'Background task dispatch is not available in this context. BackgroundManager was not wired in.',
        isError: true
      };
    }

    const prompt = input['prompt'];
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      return {
        content: 'dispatch_background_task: "prompt" must be a non-empty string.',
        isError: true
      };
    }

    let mode: ModeId | undefined;
    const rawMode = input['mode'];
    if (rawMode !== undefined) {
      if (typeof rawMode !== 'string' || !VALID_MODES.has(rawMode)) {
        return {
          content: `dispatch_background_task: invalid mode "${String(rawMode)}". Must be one of: ${[...VALID_MODES].join(', ')}.`,
          isError: true
        };
      }
      mode = rawMode as ModeId;
    }

    const branch = typeof input['branch'] === 'string' ? input['branch'] : undefined;
    const isolateInWorktree = input['isolateInWorktree'] === true;
    const autoOpenPR = input['autoOpenPR'] === true;

    const task = await ctx.backgroundManager.dispatch({
      prompt: prompt.trim(),
      mode,
      branch,
      isolateInWorktree,
      autoOpenPR
    });

    return {
      content:
        `Started background task ${task.id}. Status: ${task.status}. ` +
        (task.branch ? `Branch: ${task.branch}. ` : '') +
        `Use list_background_tasks to monitor.`
    };
  }
};

/**
 * list_background_tasks — show all background tasks with current status.
 */
export const listBackgroundTasksTool: Tool = {
  definition: {
    name: 'list_background_tasks',
    description: 'List all background tasks dispatched in this session with their current status.',
    input_schema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  capability: 'read',
  destructive: false,

  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.backgroundManager) {
      return { content: 'No background tasks have been dispatched in this session.' };
    }

    const tasks = ctx.backgroundManager.list();
    if (tasks.length === 0) {
      return { content: 'No background tasks have been dispatched in this session.' };
    }

    const lines = tasks.map((t) => {
      const preview = t.prompt.length > 80 ? t.prompt.slice(0, 77) + '…' : t.prompt;
      const age = msAgo(t.startedAt ?? t.createdAt);
      const duration =
        t.endedAt !== undefined && t.startedAt !== undefined
          ? ` (${Math.round((t.endedAt - t.startedAt) / 1000)}s)`
          : '';
      const branch = t.branch ? ` | branch=${t.branch}` : '';
      const pr = t.prUrl ? ` | PR=${t.prUrl}` : '';
      return (
        `[${t.id.slice(0, 8)}] ${t.status.toUpperCase()} | mode=${t.mode}${branch}${pr} | started ${age}${duration}\n` +
        `  "${preview}"`
      );
    });

    return { content: lines.join('\n\n') };
  }
};

/**
 * abort_background_task — cancel a running background task by id.
 */
export const abortBackgroundTaskTool: Tool = {
  definition: {
    name: 'abort_background_task',
    description:
      'Abort a running background task. Has no effect if already completed, failed, or aborted.',
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The background task id (from list_background_tasks).'
        }
      },
      required: ['id']
    }
  },
  capability: 'interact',
  destructive: false,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.backgroundManager) {
      return { content: 'No background tasks are active in this session.', isError: true };
    }

    const id = input['id'];
    if (typeof id !== 'string' || id.trim() === '') {
      return {
        content: 'abort_background_task: "id" must be a non-empty string.',
        isError: true
      };
    }

    const trimmed = id.trim();
    const task = ctx.backgroundManager.list().find((t) => t.id === trimmed);
    if (!task) {
      return {
        content: `abort_background_task: no task with id "${trimmed}" found.`,
        isError: true
      };
    }

    ctx.backgroundManager.abort(trimmed);
    return { content: `Background task ${trimmed} aborted.` };
  }
};

/**
 * merge_background_branch — merge a completed worktree branch back to the
 * current workspace via git fetch + merge.
 */
export const mergeBackgroundBranchTool: Tool = {
  definition: {
    name: 'merge_background_branch',
    description:
      'Merge the branch from a completed background worktree task back into the current workspace. ' +
      'The task must be completed and must have been dispatched with isolateInWorktree=true.',
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The background task id (from list_background_tasks).'
        }
      },
      required: ['id']
    }
  },
  capability: 'execute',
  destructive: true,

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.backgroundManager) {
      return { content: 'No background tasks are active in this session.', isError: true };
    }

    const id = input['id'];
    if (typeof id !== 'string' || id.trim() === '') {
      return {
        content: 'merge_background_branch: "id" must be a non-empty string.',
        isError: true
      };
    }

    try {
      await ctx.backgroundManager.mergeTask(id.trim());
      return { content: `Branch for task ${id.trim()} merged successfully.` };
    } catch (err) {
      return {
        content: `merge_background_branch: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
