import type { Tool } from './types';
import { CoverageParser } from '../coverage/parser';

const parser = new CoverageParser();

/**
 * coverage_report — parse the workspace's latest coverage report and return
 * a summary of the top under-tested files. Supports lcov, istanbul json-final,
 * and istanbul json-summary formats detected under coverage/.
 */
export const coverageReportTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'coverage_report',
    description:
      'Parse the workspace coverage report (lcov, istanbul JSON) and return top under-tested files sorted by coverage percentage. Returns at most 20 entries. Returns an empty summary if no report is found.',
    input_schema: {
      type: 'object',
      properties: {
        top: {
          type: 'number',
          description: 'Maximum number of files to return (default 20, max 50).'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const root = ctx.workspace.getRoot();
    if (!root) {
      return { content: 'No workspace open.', isError: true };
    }

    const limit = Math.min(
      50,
      typeof input['top'] === 'number' && input['top'] > 0 ? input['top'] : 20
    );

    const files = await parser.parseLatest(root);
    if (!files || files.length === 0) {
      return {
        content:
          'No coverage report found. Run your test suite with coverage enabled (e.g. `jest --coverage`) to generate one under `coverage/`.'
      };
    }

    // Sort by coverage % ascending — lowest coverage first.
    const sorted = [...files]
      .filter((f) => f.totalLines > 0)
      .map((f) => ({
        ...f,
        pct: Math.round((f.coveredLines / f.totalLines) * 100)
      }))
      .sort((a, b) => a.pct - b.pct)
      .slice(0, limit);

    if (sorted.length === 0) {
      return { content: 'Coverage report parsed but no files with line data found.' };
    }

    const totalFiles = files.length;
    const globalCovered = files.reduce((a, f) => a + f.coveredLines, 0);
    const globalTotal = files.reduce((a, f) => a + f.totalLines, 0);
    const globalPct =
      globalTotal > 0 ? Math.round((globalCovered / globalTotal) * 100) : 0;

    const rows = sorted
      .map((f) => {
        const rel = f.path.startsWith(root)
          ? f.path.slice(root.length).replace(/^[/\\]/, '')
          : f.path;
        const uncovCount = f.uncoveredLines.length;
        const uncovHint =
          uncovCount > 0
            ? ` (uncovered lines: ${f.uncoveredLines.slice(0, 8).join(', ')}${uncovCount > 8 ? ` … +${uncovCount - 8} more` : ''})`
            : '';
        return `- **${rel}** — ${f.pct}% (${f.coveredLines}/${f.totalLines} lines)${uncovHint}`;
      })
      .join('\n');

    return {
      content: [
        `### Coverage Summary (${globalPct}% overall, ${totalFiles} files)`,
        '',
        `Top ${sorted.length} under-tested files:`,
        '',
        rows
      ].join('\n')
    };
  }
};
