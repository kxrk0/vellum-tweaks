import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Tool, ToolContext } from './types';
import type { ComposerPlan, ComposerFileChange } from '@shared/types';
import { logger } from '../core/logger';

/**
 * Apply a single file change. Switches on action:
 *   create / modify → write full content to disk
 *   delete          → unlink (log + continue on error)
 *   rename          → fs.rename (requires newPath)
 */
async function applyChange(ctx: ToolContext, change: ComposerFileChange): Promise<void> {
  const resolvedPath = ctx.workspace.resolvePath(change.path);

  switch (change.action) {
    case 'create':
    case 'modify': {
      await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
      await fs.writeFile(resolvedPath, change.proposed, 'utf-8');
      break;
    }
    case 'delete': {
      try {
        await fs.unlink(resolvedPath);
      } catch (err) {
        logger.error(`composer: delete failed for ${resolvedPath}:`, err);
      }
      break;
    }
    case 'rename': {
      if (!change.newPath) {
        logger.error(`composer: rename missing newPath for ${change.path}`);
        break;
      }
      const resolvedNew = ctx.workspace.resolvePath(change.newPath);
      await fs.mkdir(path.dirname(resolvedNew), { recursive: true });
      try {
        await fs.rename(resolvedPath, resolvedNew);
      } catch (err) {
        logger.error(`composer: rename failed ${resolvedPath} → ${resolvedNew}:`, err);
      }
      break;
    }
  }
}

export const composeChangesTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'compose_changes',
    description:
      'Propose a multi-file change plan as a single atomic transaction. Use when a request requires coordinated edits across 3+ files. The user reviews the entire plan + diffs in one overlay and applies all-or-nothing.',
    input_schema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short plan title (one line).'
        },
        summary: {
          type: 'string',
          description: '2-3 sentence description of what the plan accomplishes and why.'
        },
        steps: {
          type: 'array',
          description: 'Ordered steps. Each step groups related file changes.',
          items: {
            type: 'object',
            properties: {
              step: { type: 'number', description: '1-based step number.' },
              title: { type: 'string', description: 'Short step title.' },
              description: { type: 'string', description: 'Markdown description of this step.' },
              files: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    path: { type: 'string', description: 'Workspace-relative or absolute path.' },
                    action: {
                      type: 'string',
                      enum: ['create', 'modify', 'delete', 'rename'],
                      description: 'What to do with the file.'
                    },
                    newPath: {
                      type: 'string',
                      description: 'Destination path when action is "rename".'
                    },
                    proposed: {
                      type: 'string',
                      description: 'Full proposed file content (for create/modify).'
                    }
                  },
                  required: ['path', 'action', 'proposed']
                }
              }
            },
            required: ['step', 'title', 'description', 'files']
          }
        }
      },
      required: ['title', 'summary', 'steps']
    }
  },

  async execute(input, ctx) {
    const plan = input as unknown as ComposerPlan;

    if (!ctx.composerQueue) {
      return { content: 'Composer service unavailable.', isError: true };
    }

    const decision = await ctx.composerQueue.request(plan, ctx.signal);
    const allFiles = plan.steps.flatMap((s) => s.files);

    if (decision.kind === 'apply') {
      let errorCount = 0;
      for (const step of plan.steps) {
        for (const file of step.files) {
          try {
            await applyChange(ctx, file);
          } catch (err) {
            errorCount++;
            logger.error(`composer: applyChange failed for ${file.path}:`, err);
          }
        }
      }
      const note = errorCount > 0 ? ` (${errorCount} error(s) — check logs)` : '';
      return {
        content: `Applied composer plan "${plan.title}" — ${plan.steps.length} steps, ${allFiles.length} file changes${note}.`
      };
    }

    if (decision.kind === 'apply-selected') {
      const allowed = new Set(decision.acceptedFilePaths ?? []);
      let count = 0;
      let errorCount = 0;
      for (const step of plan.steps) {
        for (const file of step.files) {
          if (!allowed.has(file.path)) continue;
          try {
            await applyChange(ctx, file);
            count++;
          } catch (err) {
            errorCount++;
            logger.error(`composer: applyChange failed for ${file.path}:`, err);
          }
        }
      }
      const note = errorCount > 0 ? ` (${errorCount} error(s) — check logs)` : '';
      return {
        content: `Applied ${count} of ${allFiles.length} changes${note}.`
      };
    }

    // kind === 'reject'
    return { content: 'User rejected the composer plan.', isError: true };
  }
};
