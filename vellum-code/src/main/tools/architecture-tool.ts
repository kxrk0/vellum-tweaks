import type { Tool, ToolContext } from './types';
import type { RuleViolation } from '../architecture/validator';

export const validateAgainstRulesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'validate_against_rules',
    description:
      'Validate the workspace (or specific files) against architectural rules in ' +
      '.vellum/architecture.yaml. Returns a list of violations grouped by severity.',
    input_schema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional list of workspace-relative paths to validate. ' +
            'When omitted, the entire workspace is validated.'
        }
      }
    }
  },

  async execute(input: Record<string, unknown>, ctx: ToolContext) {
    if (!ctx.architectureValidator) {
      return { content: 'Architecture validator unavailable — no workspace open.', isError: true };
    }

    const paths = input['paths'] as string[] | undefined;
    let violations: RuleViolation[];

    if (paths && paths.length > 0) {
      const results = await Promise.all(
        paths.map((p) =>
          ctx.architectureValidator!.validateFile(ctx.workspace.resolvePath(p))
        )
      );
      violations = results.flat();
    } else {
      violations = await ctx.architectureValidator.validateAll();
    }

    if (violations.length === 0) {
      return { content: 'No architectural violations found.' };
    }

    const lines: string[] = [`${violations.length} violation(s):`, ''];
    for (const v of violations) {
      const loc = v.line != null ? `:${v.line}` : '';
      lines.push(
        `${v.severity.toUpperCase()} [${v.ruleKind}] ${v.path}${loc} — ${v.message}`
      );
    }

    return { content: lines.join('\n') };
  }
};
