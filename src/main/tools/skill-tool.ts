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

/**
 * Wrap the resolved body so the model can tell instructions from its own
 * reasoning — and lead with the procedure as a LIST.
 *
 * A skill body is prose, and prose is what a weak model skims. Measured with
 * the design skill on deepseek-flash: handed six pages it wrote the page first
 * and read the procedure afterwards; handed the same procedure as numbered
 * steps with an instruction to put them in `update_plan`, it worked through
 * them in order. The body still travels in full — the steps are the index to
 * it, not a replacement for it.
 */
export function formatSkillBody(
  id: string,
  dir: string,
  body: string,
  steps: readonly string[] = []
): string {
  const head =
    steps.length > 0
      ? [
          `This skill is ${steps.length} steps. Put them in \`update_plan\` before you start, ` +
            'and mark each one completed as you finish it:',
          ...steps.map((s, i) => `${i + 1}. ${s}`),
          '',
          'The steps are the contract. The body below is how to carry each one out.',
          '',
        ]
      : [];
  return [
    `<skill name="${id}">`,
    ...head,
    body.trim(),
    '',
    `Base directory: ${dir}`,
    'Relative paths inside this skill resolve against that directory. It sits ' +
      'OUTSIDE the workspace, so read_file and list_files will refuse it — that ' +
      'is the sandbox working, not the skill being unavailable. Run its scripts ' +
      'with this skill\'s own tools, or with execute_command using the absolute ' +
      'path above.',
    '</skill>',
  ].join('\n');
}

/** The harness's own run of a `when: load` check, appended to the result. */
export function formatCheckOutput(
  results: readonly { name: string; output: string; code: number | null }[]
): string {
  if (results.length === 0) return '';
  return [
    '',
    '<skill-checks ran-by="harness">',
    ...results.map((r) =>
      [`$ ${r.name} — ${r.code === 0 ? 'OK' : `exit ${r.code ?? '?'}`}`, r.output.trim() || '(no output)'].join(
        '\n'
      )
    ),
    '</skill-checks>',
  ].join('\n');
}

export const runSkillTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'run_skill',
    description:
      "Load a packaged skill — a user- or project-authored procedure for a kind of task. Returns the skill's instructions, which you then follow with your normal tools. Call it when the work in front of you matches one of the ids under \"Available skills\".",
    input_schema: {
      type: 'object',
      properties: {
        skill: {
          type: 'string',
          description: 'The skill id, exactly as listed under "Available skills".',
        },
        args: {
          type: 'object',
          description: 'Optional named arguments the skill declares. Omit when it takes none.',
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
      const steps = loader.stepsFor(id);

      // `when: load` checks run HERE, in the harness, and their output rides
      // back with the instructions. A skill that needs a number before the
      // work starts (the direction generator, an environment probe) gets it
      // without asking the model to remember to run anything.
      const checks = loader.checksFor(id, 'load');
      const results: Array<{ name: string; output: string; code: number | null }> = [];
      const root = ctx.workspace.getRoot();
      for (const check of checks) {
        if (!root) break;
        try {
          const run = await ctx.terminal.run(check.command, root, {
            signal: ctx.signal,
            timeoutMs: 120_000,
          });
          results.push({
            name: check.name,
            output: run.output,
            code: run.timedOut ? null : run.code ?? 0,
          });
        } catch (err) {
          results.push({
            name: check.name,
            output: err instanceof Error ? err.message : String(err),
            code: null,
          });
        }
      }

      return {
        content: formatSkillBody(id, dir, body, steps) + formatCheckOutput(results),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: `Could not load skill "${id}": ${message}`, isError: true };
    }
  },
};
