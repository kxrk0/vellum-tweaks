import type { Tool, ToolContext, ToolResult } from './types';
import type { ToolDisplaySeverity } from '@shared/types';

const KNOWN_SEVERITIES: ReadonlySet<string> = new Set(['error', 'warning', 'info', 'hint']);

function toDisplaySeverity(raw: string): ToolDisplaySeverity {
  const s = raw.toLowerCase();
  return (KNOWN_SEVERITIES.has(s) ? s : 'info') as ToolDisplaySeverity;
}

export const getDiagnosticsTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'get_diagnostics',
    description:
      'List diagnostics (TypeScript / lint errors and warnings) currently showing in open editor tabs. Reads Monaco markers — the same red/yellow underlines visible in the editor. Optional path filter restricts results to a single file.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Optional. When provided, only diagnostics from files whose path contains this string are returned.'
        }
      }
    }
  },

  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.diagnostics) {
      return { content: 'Diagnostics service unavailable.', isError: true };
    }

    const filter = typeof input['path'] === 'string' ? input['path'] : undefined;
    const markers = await ctx.diagnostics.collect(filter);

    if (markers.length === 0) {
      return {
        content: filter ? `No diagnostics in files matching "${filter}".` : 'No diagnostics.'
      };
    }

    const lines = markers.map((m) => {
      const loc = `${m.path}:${m.line}:${m.col}`;
      const severity = m.severity.toUpperCase();
      const code = m.code ? ` (${m.code})` : '';
      return `${loc}  ${severity}: ${m.message}${code}`;
    });

    return {
      content: lines.join('\n'),
      display: {
        kind: 'diagnostics',
        source: 'editor',
        rows: markers.map((m) => ({
          file: m.path,
          line: m.line,
          col: m.col,
          severity: toDisplaySeverity(m.severity),
          message: m.message,
          ...(m.code ? { code: String(m.code) } : {})
        }))
      }
    };
  }
};
