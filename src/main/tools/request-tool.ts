import type { Tool, ToolContext, ToolResult } from './types';

/**
 * request_tool — the escape hatch from a budgeted tool set.
 *
 * When the loop trims the catalogue for a smaller model, the trimmed tools
 * are not gone: the model names one and it is in the definition list from the
 * next step onward. That keeps the visible surface small without capping what
 * the agent can ultimately do.
 */
export const requestToolTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'request_tool',
    description:
      'Enable a tool that is not in your current list. Pass its exact name; it becomes ' +
      'available on your next step. Use this when the task needs a capability you can ' +
      'see named in an error or in the withheld-tools note.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Exact tool name to enable, e.g. "web_search".' }
      },
      required: ['name']
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const name = typeof input['name'] === 'string' ? input['name'].trim() : '';
    if (!name) {
      return { content: 'request_tool: pass the exact name of the tool to enable.', isError: true };
    }
    if (!ctx.enableTool) {
      return {
        content: 'request_tool: this session exposes every tool already — no need to request one.',
        isError: true
      };
    }
    const result = ctx.enableTool(name);
    if (!result.ok) {
      return {
        content:
          `request_tool: no tool named "${name}"${result.suggestion ? ` (did you mean "${result.suggestion}"?)` : ''}. ` +
          'Names are exact and snake_case.',
        isError: true
      };
    }
    // A near-miss resolves to the real name — say which, so the next call
    // uses it instead of repeating the typo.
    const enabled = result.suggestion ?? name;
    return {
      content:
        result.suggestion && result.suggestion !== name
          ? `No tool named "${name}"; enabled "${enabled}" instead. Call it on your next step.`
          : `"${enabled}" is now available. Call it on your next step.`
    };
  }
};
