import type { Tool, ToolContext, ToolResult } from './types';

const MAX_FILES_REPORTED = 25;
const HARD_FILE_CAP = 5000;

/**
 * count_matches — regex search across the workspace that returns ONLY
 * counts: total hits + per-file hit counts. Lighter than search_files
 * (which returns the full preview lines) when you just need to know
 * "is this pattern used? how often?".
 */
export const countMatchesTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'count_matches',
    description: [
      'Regex search across the workspace returning hit COUNTS only',
      '(no preview lines). Total + top 25 files by hit count.',
      'Use to answer "how many places use X?" without burning tokens',
      'on full match content — follow up with search_files when you',
      'need the actual lines.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regex pattern.' },
        glob: { type: 'string', description: 'Optional glob filter, e.g. "**/*.ts".' },
      },
      required: ['pattern'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const pattern = String(input['pattern'] ?? '');
    if (!pattern) {
      return { content: 'count_matches: pattern is required.', isError: true };
    }
    const glob = input['glob'] as string | undefined;

    let matches;
    try {
      matches = await ctx.workspace.searchFiles({
        pattern,
        include: glob ? [glob] : undefined,
        maxMatches: HARD_FILE_CAP,
      });
    } catch (err) {
      return {
        content: `count_matches: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    }
    if (matches.length === 0) {
      return { content: `count_matches: no hits for /${pattern}/.` };
    }

    const byFile = new Map<string, number>();
    for (const m of matches) {
      byFile.set(m.path, (byFile.get(m.path) ?? 0) + 1);
    }
    const top = [...byFile.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_FILES_REPORTED);

    const truncated = matches.length >= HARD_FILE_CAP;
    const lines = [
      `count_matches /${pattern}/${glob ? ` in \`${glob}\`` : ''}:`,
      `- total hits: ${matches.length}${truncated ? '+' : ''}`,
      `- files with hits: ${byFile.size}`,
      ``,
      `## Top ${Math.min(top.length, MAX_FILES_REPORTED)} files`,
      ...top.map(([path, n]) => `- ${n}× \`${path}\``),
    ];
    return { content: lines.join('\n') };
  },
};
