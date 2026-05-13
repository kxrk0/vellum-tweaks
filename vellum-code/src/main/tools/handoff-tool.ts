import type { Tool, ToolContext, ToolResult } from './types';
import type { ModeId } from '../agent/modes';

const PERSONA_MODES = new Set<ModeId>([
  'architect',
  'reviewer',
  'tester',
  'investigator',
  'implementer'
]);

/**
 * handoff — escalate the current task to a specialised persona subagent.
 *
 * The calling agent passes its diagnosis / context and a concrete task.
 * The persona runs in its own isolated session and returns the result via
 * attempt_completion. This enforces clean scope separation — e.g. an
 * Investigator hands a confirmed bug to the Implementer rather than
 * stretching into fix territory itself.
 */
export const handoffTool: Tool = {
  capability: 'subagent',
  destructive: false,
  definition: {
    name: 'handoff',
    description:
      'Hand off the current task to a specialised persona ' +
      '(architect, investigator, implementer, tester, reviewer). ' +
      'Spawns an isolated subagent pre-configured with the persona\'s system prompt and ' +
      'tool restrictions. Use when you\'ve reached the boundary of your current role — ' +
      'e.g. Investigator finished diagnosis, Implementer should carry out the fix.',
    input_schema: {
      type: 'object',
      properties: {
        persona: {
          type: 'string',
          enum: ['architect', 'reviewer', 'tester', 'investigator', 'implementer'],
          description: 'Target persona mode.'
        },
        context: {
          type: 'string',
          description:
            'Everything the persona needs to understand the situation: ' +
            'findings, constraints, relevant file paths, prior decisions.'
        },
        task: {
          type: 'string',
          description: 'Concrete, scoped task the persona must complete.'
        }
      },
      required: ['persona', 'task']
    }
  },

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.subagentManager) {
      return {
        content: 'Handoff unavailable: subagent manager not present. Enable Multitask mode.',
        isError: true
      };
    }

    const persona = input['persona'];
    if (typeof persona !== 'string' || !PERSONA_MODES.has(persona as ModeId)) {
      return {
        content: `handoff: "persona" must be one of ${[...PERSONA_MODES].join(', ')}.`,
        isError: true
      };
    }

    const task = input['task'];
    if (typeof task !== 'string' || task.trim() === '') {
      return { content: 'handoff: "task" must be a non-empty string.', isError: true };
    }

    const context = typeof input['context'] === 'string' ? input['context'].trim() : '';
    const prompt = context ? `${context}\n\nTask: ${task.trim()}` : task.trim();

    const result = await ctx.subagentManager.dispatch(persona, prompt, undefined, ctx.currentToolUseId);
    return { content: `Handoff to ${persona} complete:\n\n${result}` };
  }
};
