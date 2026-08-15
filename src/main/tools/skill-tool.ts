import type { Tool, ToolContext, ToolResult } from './types';

/**
 * run_skill — load a packaged skill's instructions into the conversation.
 *
 * A skill is a user- or project-authored procedure (a deploy runbook, a review
 * checklist, a repo-specific workflow) living in `~/.vellum/skills/` or
 * `.vellum/skills/`. Until now the model could not reach them: skills fired
 * only from a slash command, so the agent had no way to notice mid-task that a
 * documented procedure existed and follow it.
 *
 * The tool RETURNS the resolved skill text rather than executing it. That is
 * deliberate — SkillExecutor's inline path drives a fresh agent turn, and
 * calling that from inside a tool would re-enter the loop that is already
 * running. Returning the instructions keeps the model in one turn: it reads
 * the procedure and carries it out with the tools it already has.
 */

interface SkillSummary {
  id: string;
  name: string;
  description: string;
}

/** The skills the model may name, rendered into the tool description. */
export function describeAvailableSkills(skills: readonly SkillSummary[]): string {
  if (skills.length === 0) {
    return 'No skills are installed in this workspace — this tool has nothing to load.';
  }
  return skills.map((s) => `- \`${s.id}\`: ${s.description || s.name}`).join('\n');
}

/** Wrap the resolved body so the model can tell instructions from its own reasoning. */
export function formatSkillBody(id: string, dir: string, body: string): string {
  return [
    `<skill name="${id}">`,
    body.trim(),
    '',
    `Base directory: ${dir}`,
    'Relative paths inside this skill resolve against that directory.',
    '</skill>',
  ].join('\n');
}

export const runSkillTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'run_skill',
    description: [
      'Load a packaged skill — a user- or project-authored procedure for a specific kind of task.',
      'Call it when the work in front of you matches an installed skill; the result is the skill\'s',
      'instructions, which you then follow with your normal tools. Skills are listed in the',
      '"Available skills" section of the system prompt. Use the exact id from that list.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        skill: {
          type: 'string',
          description: 'The skill id, exactly as listed in the system prompt.',
        },
        args: {
          type: 'object',
          description:
            'Optional named arguments the skill declares in its frontmatter. Omit when it takes none.',
          additionalProperties: { type: 'string' },
        },
      },
      required: ['skill'],
    },
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const loader = ctx.skillLoader;
    if (!loader) {
      return { content: 'Skills are not available in this session.', isError: true };
    }
    const id = typeof input['skill'] === 'string' ? input['skill'].trim() : '';
    if (!id) {
      return { content: 'run_skill needs a `skill` id. Pick one from the system prompt list.', isError: true };
    }

    const entry = loader.get(id);
    if (!entry) {
      const known = loader.list().map((s) => s.id);
      const hint = known.length > 0 ? ` Installed: ${known.join(', ')}.` : ' No skills are installed.';
      return { content: `Unknown skill "${id}".${hint}`, isError: true };
    }

    const rawArgs = input['args'];
    const args: Record<string, string> = {};
    if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
      for (const [k, v] of Object.entries(rawArgs as Record<string, unknown>)) {
        if (typeof v === 'string') args[k] = v;
      }
    }

    try {
      const body = await loader.resolve(id, args);
      const dir = entry.path.replace(/[\\/][^\\/]+$/, '');
      return { content: formatSkillBody(id, dir, body) };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: `Could not load skill "${id}": ${message}`, isError: true };
    }
  },
};
