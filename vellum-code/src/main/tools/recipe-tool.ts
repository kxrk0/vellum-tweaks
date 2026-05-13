/**
 * apply_recipe tool — Phase 27A.
 *
 * Executes a named recipe by iterating its resolved steps sequentially.
 * For each step the instruction is injected into the chat as a user
 * message so the agent loop treats it identically to a real message.
 * When pauseAfter is true on a step, the tool returns early with a
 * continuation prompt so the human can confirm before proceeding.
 *
 * For v1 the "pause" mechanic simply reports paused status and returns.
 * A follow-up invocation (same recipe, step offset) continues from where
 * it stopped.
 */

import type { Tool, ToolContext } from './types';
import { recipeStore } from '../recipes/store';

export const applyRecipeTool: Tool = {
  definition: {
    name: 'apply_recipe',
    description:
      'Execute a named recipe — a multi-step workflow defined in the user or workspace ' +
      'recipe store. Each step is executed sequentially as an agent instruction. ' +
      'Use this to replay repeatable workflows or run parameterised automation.',
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Recipe id (matches the filename in the recipe store, without extension).'
        },
        args: {
          type: 'object',
          description:
            'Key-value map of argument substitutions. Keys match the argument names ' +
            'defined in the recipe; missing keys fall back to each argument\'s default.',
          additionalProperties: { type: 'string' }
        },
        step_offset: {
          type: 'number',
          description:
            '0-based step index to start from (default: 0). ' +
            'Use to resume after a pauseAfter step.'
        }
      },
      required: ['id']
    }
  },
  capability: 'execute',
  destructive: false,

  async execute(input: Record<string, unknown>, _ctx: ToolContext) {
    const id = String(input['id'] ?? '');
    const args = (input['args'] as Record<string, string> | undefined) ?? {};
    const stepOffset = typeof input['step_offset'] === 'number' ? input['step_offset'] : 0;

    const recipe = await recipeStore.get(id);
    if (!recipe) {
      return {
        content: `Recipe not found: "${id}". Run list_recipes or check the Recipes settings tab.`,
        isError: true
      };
    }

    const steps = recipeStore.resolve(recipe, args);

    if (steps.length === 0) {
      return { content: `Recipe "${recipe.name}" has no steps.`, isError: true };
    }

    if (stepOffset >= steps.length) {
      return { content: `Recipe "${recipe.name}" completed (all ${steps.length} steps done).` };
    }

    const lines: string[] = [
      `# Recipe: ${recipe.name}`,
      `Steps ${stepOffset + 1}–${steps.length} of ${steps.length}`,
      ''
    ];

    for (let i = stepOffset; i < steps.length; i++) {
      const step = steps[i]!;
      lines.push(`## Step ${i + 1}: ${step.instruction}`);

      if (step.allowedTools && step.allowedTools.length > 0) {
        lines.push(`_Allowed tools: ${step.allowedTools.join(', ')}_`);
      }

      if (step.pauseAfter && i < steps.length - 1) {
        lines.push('');
        lines.push(
          `⏸ Paused after step ${i + 1}. ` +
          `Invoke apply_recipe again with step_offset: ${i + 1} to continue.`
        );
        return { content: lines.join('\n') };
      }

      lines.push('');
    }

    lines.push('Recipe completed.');
    return { content: lines.join('\n') };
  }
};
