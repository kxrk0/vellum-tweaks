import * as path from 'node:path';
import { sanitizeToolName } from './tool-name';
import type { Tool, ToolContext, ToolResult } from './types';
import type { PluginToolContribution } from '@shared/types';
import { runPluginScript } from '../plugins/script-runner';

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const HARD_TIMEOUT_CAP_MS = 30 * 60 * 1000;
const OUTPUT_CHAR_CAP = 32_768;

/** Characters allowed in a substituted value without escaping. Conservative
 *  set that works across both POSIX shells and PowerShell. Anything outside
 *  this set fails the call rather than escaping — declarative plugins
 *  should not be silently quoting user-controlled input. */
const SAFE_VALUE = /^[A-Za-z0-9._:/-]*$/;

/** Tokens of the form {{name}} we'll substitute. Restricted to identifier
 *  characters so a template can't accidentally match longer braces. */
const TEMPLATE_TOKEN = /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g;

/**
 * Convert one PluginToolContribution into a Vellum Tool. The execute()
 * function:
 *   1. Iterates `{{varname}}` tokens in the command template
 *   2. Pulls each var from the input object, validates against SAFE_VALUE
 *   3. Substitutes (or returns isError if any value contains unsafe chars
 *      or is missing)
 *   4. Runs the resulting command via ctx.terminal.run with the plugin's
 *      timeout (capped at HARD_TIMEOUT_CAP_MS)
 *
 * Failures, timeouts, missing inputs all surface as structured tool
 * errors so the agent can recover.
 */
export function buildPluginTool(contribution: PluginToolContribution): Tool {
  const capability = contribution.capability ?? 'execute';
  const timeoutMs = Math.min(
    contribution.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    HARD_TIMEOUT_CAP_MS
  );

  // Default schema is no-args; declared schema is normalised to the
  // ToolDefinition shape (always object-typed with a properties map).
  const declared = contribution.input_schema ?? null;
  const declaredProps =
    declared && typeof declared['properties'] === 'object' && declared['properties'] !== null
      ? (declared['properties'] as Record<string, unknown>)
      : {};
  const declaredRequired = Array.isArray(declared?.['required'])
    ? (declared!['required'] as string[])
    : undefined;
  const inputSchema = {
    type: 'object' as const,
    properties: declaredProps,
    ...(declaredRequired ? { required: declaredRequired } : {}),
  };

  return {
    capability,
    destructive: false,
    definition: {
      // A manifest is written by someone else and `my.plugin.tool` is a
      // natural id to choose; providers reject the dots, and they reject the
      // whole request, not just that tool.
      name: sanitizeToolName(contribution.id),
      description: `${contribution.description}  [plugin: ${contribution.pluginId}]`,
      input_schema: inputSchema,
    },
    async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
      const root = ctx.workspace.getRoot();
      if (!root) {
        return { content: `${contribution.id}: no workspace folder open.`, isError: true };
      }

      // v2 path — script binding takes precedence when both are somehow
      // present (host validator already rejects both-set, but belt + braces).
      if (contribution.script) {
        const scriptPath = path.resolve(contribution.rootDir, contribution.script);
        const r = await runPluginScript(scriptPath, input, timeoutMs, ctx.signal);
        return {
          content: cap(r.content, OUTPUT_CHAR_CAP),
          ...(r.isError ? { isError: true as const } : {}),
        };
      }

      // v1.5/v1.6 path — shell template.
      if (!contribution.command) {
        return {
          content: `${contribution.id}: tool def has neither command nor script.`,
          isError: true,
        };
      }

      let cmd: string;
      try {
        cmd = renderCommand(contribution.command, input, contribution.rootDir);
      } catch (err) {
        return {
          content: `${contribution.id}: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }

      const result = await ctx.terminal.run(cmd, root, {
        signal: ctx.signal,
        timeoutMs,
      });

      if (result.timedOut) {
        return {
          content: `${contribution.id} timed out after ${Math.round(timeoutMs / 1000)}s.\n\n${
            cap(result.output, OUTPUT_CHAR_CAP) || '(no output)'
          }`,
          isError: true,
          errorKind: 'exit',
        };
      }

      const body = cap(result.output, OUTPUT_CHAR_CAP) || '(no output)';
      const status = result.code === 0 ? 'OK' : `exit ${result.code ?? '?'}`;
      // The REASON belongs on the first line. `faultShapeOf` keeps that line
      // and blanks its numbers and paths, and it is the whole of what the
      // telemetry — and therefore Marginalia's pitfalls — ever learns from a
      // failure. While the head was only the command and the exit code, every
      // failing skill tool in a workspace collapsed to one shape whatever had
      // gone wrong: six `design_contrast` failures in one archived
      // conversation, all recorded as `<value> — exit <n>`.
      const head = result.code === 0 ? '' : firstMeaningfulLine(result.output);
      const text = `\`${cmd}\` — ${status}${head ? `: ${head}` : ''}\n\n${body}`;
      // `exit`, not a fault. The distinction already exists for
      // `execute_command` and `ToolMetricsStore` counts only the harness's own
      // failures toward the rate that reaches the system prompt — a command
      // that ran and answered no is the world, not a broken tool. A declared
      // skill tool IS a command, and it never said so: measured on this
      // machine's archive, `design_contrast` read 6 faults in 17 calls, 35%,
      // over ERROR_RATE_FOR_HINT. All six were the tool working — a real ratio,
      // a FAILS verdict, and the nearest ink that would pass. The exit code is
      // the verdict by design; `design_audit` says it outright, "Exit code is
      // the MUST FIX count". So the prompt learned that the one tool enforcing
      // the contrast rule is unreliable, from it succeeding six times.
      return result.code === 0
        ? { content: text }
        : { content: text, isError: true, errorKind: 'exit' as const };
    },
  };
}

/**
 * The first line of output worth putting in a summary.
 *
 * A script's real message is rarely its first BYTE — a blank line, a banner
 * or an indented continuation comes first often enough that taking line zero
 * would put noise where the reason belongs. Bounded, because a script that
 * writes a paragraph without newlines must not push the exit code off screen.
 */
const HEAD_CHARS = 120;
function firstMeaningfulLine(output: string): string {
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    return trimmed.length > HEAD_CHARS ? `${trimmed.slice(0, HEAD_CHARS)}…` : trimmed;
  }
  return '';
}

/** Reserved template variables resolved from host state, never from the
 *  caller's input. These bypass SAFE_VALUE because the host controls the
 *  value (e.g. an absolute path on the user's machine). */
function buildReservedVars(rootDir: string): Record<string, string> {
  return {
    plugin_root: rootDir,
  };
}

function renderCommand(
  template: string,
  input: Record<string, unknown>,
  rootDir: string
): string {
  const reserved = buildReservedVars(rootDir);

  // First pass: enumerate referenced names; reserved tokens skip the
  // SAFE_VALUE check (host-controlled). User-controlled tokens fail
  // fast on unsafe characters.
  const referenced = new Set<string>();
  for (const m of template.matchAll(TEMPLATE_TOKEN)) {
    referenced.add(m[1]!);
  }

  for (const name of referenced) {
    if (name in reserved) continue;
    const raw = input[name];
    if (raw === undefined || raw === null) {
      throw new Error(`missing required template variable "${name}"`);
    }
    const value = typeof raw === 'string' ? raw : String(raw);
    if (!SAFE_VALUE.test(value)) {
      throw new Error(
        `template variable "${name}" contains characters outside the safe set [A-Za-z0-9._:/-]`
      );
    }
  }

  return template.replace(TEMPLATE_TOKEN, (_, name: string) => {
    if (name in reserved) return reserved[name]!;
    const raw = input[name];
    return typeof raw === 'string' ? raw : String(raw);
  });
}

function cap(s: string, max: number): string {
  if (!s) return s;
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n... (truncated; ${s.length - max} more chars)`;
}
