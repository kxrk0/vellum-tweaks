import type { Tool, ToolContext, ToolResult } from '../tools/types';
import { sanitizeToolName } from '../tools/tool-name';
import { commandToolOutcome } from '../tools/command-tool-result';
import type { SkillToolDef } from '@shared/types';

/**
 * A skill's own tools — real tool definitions that exist ONLY in a session
 * that loaded the skill.
 *
 * The registry is capped at 20 for a measured reason: definitions are billed
 * on every request (the sixteen cost ~2.5k tokens) and selection accuracy
 * falls as the list grows. That cap is about the list every session carries,
 * not about capability. A skill's tools are scoped — they appear when the
 * model loads the procedure that needs them, and no other session pays a
 * token for them. A design skill can ship its auditor as a tool without
 * spending one of the twenty slots forever.
 *
 * The command runs through the same shell the agent already uses, with the
 * same substitution discipline as a declarative plugin tool: `{{name}}`
 * tokens are filled from the call's input and every value is checked against
 * a conservative safe set rather than escaped, because a skill should not be
 * silently quoting model-controlled text into a shell.
 */

const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
const HARD_TIMEOUT_CAP_MS = 10 * 60 * 1000;
const OUTPUT_CHAR_CAP = 16_384;

/**
 * Values that need no escaping in both POSIX shells and PowerShell.
 *
 * Written as CLASSES, not as a list of Latin characters. `\p{L}` and `\p{N}`
 * because a product is called Sırt or 山手 as often as Acme, and an allow-list
 * of ASCII letters refused the name and sent the model transliterating instead
 * of designing (eval run 2026-09-14, four wasted calls). `#` because colours
 * are arguments; `\\` because this runs on Windows and these tools take paths.
 *
 * None of it can break out: the set has no quote, no `;`, no `|`, no `&`, no
 * `$`, no backtick, no newline — so a value is always exactly one argument,
 * whatever alphabet it is written in.
 */
const SAFE_VALUE = /^[\p{L}\p{N}._:/#\\\- ]*$/u;
const TEMPLATE_TOKEN = /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g;

export function renderSkillCommand(
  template: string,
  input: Record<string, unknown>,
  skillDir: string
): string {
  const referenced = new Set<string>();
  for (const m of template.matchAll(TEMPLATE_TOKEN)) referenced.add(m[1]!);

  for (const name of referenced) {
    if (name === 'skill_dir') continue;
    const raw = input[name];
    if (raw === undefined || raw === null || raw === '') {
      throw new Error(`missing required argument "${name}"`);
    }
    const value = typeof raw === 'string' ? raw : String(raw);
    // `$` in JS matches before a TRAILING newline, so the class alone lets
    // one through at the end of a value. A newline in an argument is a
    // second command on most shells.
    if (/[\r\n]/.test(value) || !SAFE_VALUE.test(value)) {
      throw new Error(
        `argument "${name}" contains a character that cannot be passed to a shell ` +
          `safely (quotes, ; | & $ \` or a newline). Letters, digits, spaces and ` +
          `. _ : / # \\ - are fine in any alphabet.`
      );
    }
  }

  return template.replace(TEMPLATE_TOKEN, (_m, name: string) => {
    if (name === 'skill_dir') return skillDir;
    const raw = input[name];
    return typeof raw === 'string' ? raw : String(raw);
  });
}

function cap(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n… (truncated; ${s.length - max} more chars)`;
}

export function buildSkillTool(skillId: string, def: SkillToolDef, skillDir: string): Tool {
  const timeoutMs = Math.min(def.timeoutMs ?? DEFAULT_TIMEOUT_MS, HARD_TIMEOUT_CAP_MS);
  const declared = def.input_schema ?? {};
  const properties =
    typeof declared['properties'] === 'object' && declared['properties'] !== null
      ? (declared['properties'] as Record<string, unknown>)
      : {};
  const required = Array.isArray(declared['required'])
    ? (declared['required'] as string[])
    : undefined;

  return {
    capability: 'execute',
    destructive: false,
    definition: {
      // Skill frontmatter is hand-written; the same provider rule applies.
      name: sanitizeToolName(def.name),
      description: `${def.description}  [skill: ${skillId}]`,
      input_schema: {
        type: 'object' as const,
        properties,
        ...(required ? { required } : {}),
      },
    },
    async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
      const root = ctx.workspace.getRoot();
      if (!root) return { content: `${def.name}: no workspace folder open.`, isError: true };

      let command: string;
      try {
        command = renderSkillCommand(def.command ?? '', input, skillDir);
      } catch (err) {
        return {
          content: `${def.name}: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }

      const result = await ctx.terminal.run(command, root, { signal: ctx.signal, timeoutMs });
      // Shared with the plugin builder, which is the same idea with a second
      // implementation — see `tools/command-tool-result.ts` for what the two
      // copies cost while only one of them carried the head line.
      return commandToolOutcome({
        name: def.name,
        command,
        code: result.code,
        timedOut: result.timedOut,
        timeoutMs,
        output: result.output,
        body: cap(result.output, OUTPUT_CHAR_CAP),
      });
    },
  };
}
