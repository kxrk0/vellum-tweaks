import type { Tool, ToolContext, ToolResult } from './types';

/**
 * current_time — return the host machine's current time as ISO 8601 +
 * the IANA timezone. Useful when the agent reasons about deadlines,
 * "since yesterday", scheduled tasks, etc. — its training cutoff is
 * frozen but the user's wall clock isn't.
 */
export const currentTimeTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'current_time',
    description: [
      "Return the host's current wall-clock time as ISO 8601 plus the",
      'IANA timezone name. Use whenever a request depends on real time',
      "(deadlines, 'since X', release scheduling) — your training cut-off",
      "isn't the user's clock.",
    ].join(' '),
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  async execute(_input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    const now = new Date();
    const iso = now.toISOString();
    const local = now.toLocaleString();
    let tz = 'UTC';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
    } catch {
      // Fallback handled by default value.
    }
    const offset = -now.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const hh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
    const mm = String(Math.abs(offset) % 60).padStart(2, '0');

    return {
      content: [
        `- iso_utc: ${iso}`,
        `- local: ${local}`,
        `- timezone: ${tz}`,
        `- offset: UTC${sign}${hh}:${mm}`,
        `- unix_ms: ${now.getTime()}`,
      ].join('\n'),
    };
  },
};
